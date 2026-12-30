// docs/reference/quest-covers.md
import Tile from '../../../../../geometry/Tile.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import { castsAvailable } from '../../../../combat/CombatStyleLogic.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Reach } from '../../../../walking/Reach.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { CoverCaster } from '../../coverFight.js';
import { driveDialog } from '../../exec/primitives.js';
import { settleScene } from '../../exec/prompts.js';
import { holdProtection, PROTECTION_NAME, raiseProtection } from '../../prayer.js';
import { HD_ID } from './areas.js';
import { shouldTopUpEat } from './prayer.js';
import { COVERS } from '../../fight/covers.js';
import { atCover, readyToCast } from '../../strikeCombat.js';
import { leaveForSupplies } from './dungeon.js';
import { BOSS_FOOD } from './food.js';
import { fightPrayerNeed, TOP_UP_SLACK } from './prayer.js';

type Log = (m: string) => void;

/** The attackable junior. jr1..jr3 are the 3 ticks of its spawn animation. */
const DAGANNOTH_JR = 1347;

// Why: `npc_max_dealt` zeroes every hit the current form isn't weak to, so the form's npc id from `npc_changetype` picks the spell.

// The mother's 6 forms.
export const FORM_ELEMENT: Record<number, 'Wind' | 'Water' | 'Earth' | 'Fire'> = {
    1348: 'Wind',
    1349: 'Wind',
    1350: 'Wind',
    1351: 'Wind',
    1352: 'Water',
    1353: 'Fire',
    1354: 'Earth'
};

// Why: no spell touches `horror_dagganoth_ranged` (1355) or `horror_dagganoth_melee` (1356), named in `npc.dat` for the style they're weak to, and at Defence 81 a staff lands one swing in seven, so both windows are waited out in cover.
export const RANGED_FORM = 1355;
export const MELEE_FORM = 1356;
export const IMMUNE_FORMS = new Set([RANGED_FORM, MELEE_FORM]);

/** Her ids from the water to her death; she can be cast at from 1351 on. */
export const MOTHER_IDS = [1348, 1349, 1350, 1351, 1352, 1353, 1354, 1355, 1356];
const FIRST_FIGHTING_FORM = 1351;

/** Best tier the account can cast, highest first, and the casts one element of it takes off the mother in her own colour. */
const TIERS = [
    { suffix: 'Blast', level: 59, formCasts: 12 },
    { suffix: 'Bolt', level: 35, formCasts: 12 },
    { suffix: 'Strike', level: 13, formCasts: 30 }
] as const;
type Tier = typeof TIERS[number];

const ELEMENTS = ['Fire', 'Earth', 'Water', 'Wind'] as const;

export function spellTier(magic: number): Tier | null {
    return TIERS.find(t => magic >= t.level) ?? null;
}

/** Casts of a spell the pack and the worn staff pay for. */
const pays = (spell: string): number =>
    castsAvailable(spell, Equipment.items().flatMap(({ name }) => name ? [name] : []), rune => Inventory.count(rune));

/** The strongest spell that still leaves the mother her share of its element; every spell hurts the junior. */
function juniorSpell({ suffix, formCasts }: Tier): string | null {
    const spells = ELEMENTS.map(element => `${element} ${suffix}`);
    return spells.find(spell => pays(spell) > formCasts) ?? spells.findLast(spell => pays(spell) > 0) ?? null;
}

function motherSpell({ suffix }: Tier, form: Npc): string | null {
    const spell = `${FORM_ELEMENT[form.id]} ${suffix}`;
    return FORM_ELEMENT[form.id] && pays(spell) > 0 ? spell : null;
}

const byIds = (fits: (id: number) => boolean) => (): Npc | null => Npcs.query()
    .where(npc => fits(npc.id) && !npc.targetsAnotherPlayer() && !(npc.health === 0 && npc.snap.totalHealth > 0)).nearest();

const junior = byIds(id => id === DAGANNOTH_JR);
const mother = byIds(id => MOTHER_IDS.includes(id));
const motherAshore = byIds(id => MOTHER_IDS.includes(id) && id >= FIRST_FIGHTING_FORM);

export const cavernBossPresent = (): boolean => mother() !== null || junior() !== null;

function bestFood() {
    const pack = Inventory.items();
    for (const food of BOSS_FOOD) {
        const item = pack.find(entry => entry.id === food.id && !entry.noted);
        if (item) return item;
    }
    return null;
}

async function eat(): Promise<boolean> {
    const before = Skills.effective('hitpoints');
    const food = bestFood();
    return food !== null && await food.interact('Eat')
        && await Execution.delayUntilTicks(() => Skills.effective('hitpoints') > before, 3);
}

/** What one volley of the mother takes at most, two hits of 12. */
const VOLLEY = 24;
/** A tuna's worth of damage; waiting for a shark's worth spends the margin a bad run eats through. */
const EAT_AT_MISSING = 12;

/** Why: she volleys in the first turn that finds Missiles down, so the account does not stand where one volley kills. */
function hungry(): boolean {
    const max = Skills.level('hitpoints');
    return max > 0 && Skills.effective('hitpoints') <= Math.max(max * 0.6, max - EAT_AT_MISSING, Math.min(VOLLEY, max - TOP_UP_SLACK - 1));
}

async function rested(log: Log): Promise<boolean> {
    while (shouldTopUpEat(Skills.effective('hitpoints'), Skills.level('hitpoints'))) {
        if (!(await eat())) break;
    }
    const ready = !shouldTopUpEat(Skills.effective('hitpoints'), Skills.level('hitpoints'))
        && bestFood() !== null && Prayer.points() >= fightPrayerNeed(Skills.level('magic'));
    if (!ready) log('need boss food, hitpoints and prayer before talking to Jossik');
    return ready;
}

// Why: `ai_applayer2` puts her back on melee once missiles are protected and she cannot get beside the stand, so she lands nothing at all while the prayer is up; the upkeep raises it when it drops, and the caster presses it afresh.
/** Protect from Missiles up and held. False with no points left for it. */
const raiseMissiles = () => raiseProtection('missiles');

/** Ends the hold, unless a random event broke the fight off with the mother still there to shoot. */
async function standDown(): Promise<void> {
    if (mother()) return;
    holdProtection(null);
    await Prayer.set(PROTECTION_NAME.missiles, false);
}

const STAND = COVERS.dagannoth.stands[0];
/** North of Jossik, on the side of him the stand is on. */
const BESIDE_JOSSIK = new Tile(2519, 4635, 0);
/** The page on which the next dagannoth is already on its way. */
const SCENE_PAGE = /can't leave me now|you do not understand/i;
const PAGES = 12;
/** From that page to the dagannoth's first step. */
const SCENE_TICKS = 14;
/** What a dying dagannoth takes to bring on the page or the end that follows it. */
const DEATH_TICKS = 8;

/** Turns Jossik's pages up to the one the scene starts behind. */
async function hearOut(): Promise<void> {
    for (let page = 0; page < PAGES && ChatDialog.canContinue(); page++) {
        if (ChatDialog.texts().some(line => SCENE_PAGE.test(line))) return;
        await ChatDialog.continue();
        await Execution.delayUntilTicks(() => ChatDialog.canContinue(), 3);
    }
}

// Why: the scene holds the account still and then sets the junior down two to five tiles from it, but a walk clicked on Jossik's last page closes that page and goes on under the hold, so the account is back on the stand by then.
/** Talk Jossik into the next dagannoth, and be on the stand when it comes. */
async function bringOn(shoots: boolean, log: Log): Promise<boolean> {
    if (!ChatDialog.isOpen()) {
        if (!(await Traversal.walkResilient(BESIDE_JOSSIK, { radius: 0, attempts: 4, timeoutMs: 120_000, log }))) return false;
        await settleScene();
        if (!(await rested(log)) || (shoots && !(await raiseMissiles()))) return false;
        const status = await Reach.entityOp({
            find: () => Npcs.query().name('Jossik').nearest(),
            op: 'Talk-to',
            expect: () => ChatDialog.isOpen() || ChatDialog.canContinue(),
            what: 'Jossik',
            log
        });
        if (status !== 'done') return false;
    }
    await hearOut();
    if (shoots && !(await raiseMissiles())) return false;
    return atCover(STAND) ? driveDialog([], log) : DirectNavigator.walk(STAND);
}

interface CavernFight {
    what: string;
    foe: () => Npc | null;
    tier: Tier;
    /** The spell to throw at the foe as it stands; null while none hurts it. */
    spell: (foe: Npc) => string | null;
    /** It shoots, so Protect from Missiles stays up. */
    shoots: boolean;
}

const GUARD_TICKS = 6000;

/** Shoots one dagannoth from cover until it is gone, or leaves when the pack has nothing more to win with. */
async function shoot({ what, foe, tier, spell, shoots }: CavernFight, log: Log): Promise<'down' | 'left' | 'stuck'> {
    if ((shoots && !(await raiseMissiles())) || !(await readyToCast(log))) return 'stuck';
    if (!(await Execution.delayUntilTicks(() => foe() !== null, SCENE_TICKS))) return 'stuck';
    const caster = new CoverCaster(COVERS.dagannoth, log, spell);
    const started = Game.tick();
    while (Game.tick() - started < GUARD_TICKS && !EventSignal.pending()) {
        await Sustain.run();
        const target = foe();
        if (!target) {
            log(`${what} is gone after ${caster.casts} casts from cover`);
            return 'down';
        }
        const spent = ELEMENTS.every(element => pays(`${element} ${tier.suffix}`) === 0);
        if (spent || (shoots && !(await raiseMissiles())) || (hungry() && !(await eat()))) {
            log(`${what}: out of ${spent ? 'runes' : 'food or prayer'} after ${caster.casts} casts`);
            return await leaveForSupplies(log) ? 'left' : 'stuck';
        }
        if (spell(target)) await caster.act(target);
        else await caster.hold();
    }
    return 'stuck';
}

function castingTier(log: Log): Tier | null {
    const magic = Skills.level('magic');
    const tier = spellTier(magic);
    if (!tier) log(`magic ${magic} cannot cast Fire Strike, and her fire form takes nothing less`);
    return tier;
}

/** Kill the junior. It only becomes attackable on the 4th tick of its spawn, and has no way to the stand. */
export async function fightJunior(log: Log): Promise<boolean> {
    const tier = castingTier(log);
    if (!tier) return false;
    holdProtection('none');
    try {
        if (!cavernBossPresent() && !(await bringOn(false, log))) return false;
        const outcome = await shoot({ what: 'the dagannoth junior', foe: junior, tier, spell: () => juniorSpell(tier), shoots: false }, log);
        if (outcome !== 'down') return outcome === 'left';
        // Why: his death opens the page his mother comes on, and she volleys from her first turn, so Missiles goes up in this step and not in the next.
        if (await Execution.delayUntilTicks(() => ChatDialog.isOpen(), DEATH_TICKS) && await bringOn(true, log)) {
            await Execution.delayUntilTicks(() => mother() !== null, SCENE_TICKS);
        }
        return true;
    } finally {
        await standDown();
    }
}

// Why: the casket lands in the pack and the completion teleport leaves the cavern, so either proves the win; a full pack only gets the teleport.
const won = (): boolean => Inventory.countById(HD_ID.CASKET) > 0 || (Game.tile()?.z ?? 0) >= 9984;

/** Kill the Dagannoth mother: each colour with its own element, under Protect from Missiles. */
export async function fightMother(log: Log): Promise<boolean> {
    const tier = castingTier(log);
    if (!tier) return false;
    try {
        if (!mother() && !(await bringOn(true, log))) return false;
        const outcome = await shoot({ what: 'the Dagannoth mother', foe: motherAshore, tier, spell: form => motherSpell(tier, form), shoots: true }, log);
        return outcome === 'left' || (outcome === 'down' && await Execution.delayUntilTicks(won, DEATH_TICKS));
    } finally {
        await standDown();
    }
}
