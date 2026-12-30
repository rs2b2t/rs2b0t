import { customStep, talkTo, waitForJournal } from '../engine/questSteps.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { Inventory, type InvItem } from '../../../inventory/Inventory.js';
import { Skills } from '../../../skills/Skills.js';
import { Npcs } from '../../../npcs/Npcs.js';
import { Traversal } from '../../../walking/Traversal.js';
import Tile from '../../../../geometry/Tile.js';
import { ITEMS_BY_ID } from '../../../../data/itemIndex.js';
import { ITEM_DB } from '../../../../data/itemdb.js';
import { afterDialogueAction, gotoNpc, talkThrough, type NpcStop } from '../exec/primitives.js';
import { executeStep } from '../exec/steps.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../engine/types.js';
import { questRecord } from '../data/quests.js';
import { QuestFood } from '../food.js';
import { normalizeJournal } from '../journalText.js';
import { questDone, wieldable } from '../weapons.js';
import { farmGoblinMail, inGoblinMailField, resetGoblinMailCombat } from './goblindiplomacy/combat.js';
import { acquireRedberries } from './goblindiplomacy/redberries.js';

/** Named so the step literals below get a Tile type. */
const DRAYNOR_BANK = new Tile(3093, 3243, 0);

const BARTENDER: NpcStop = { npc: 'Bartender', anchor: new Tile(3045, 3257, 0), leash: 8, prefer: ['Not very busy in here today, is it?'] };

const GENERAL: NpcStop = { npc: 'General Wartface', anchor: new Tile(2957, 3510, 0), leash: 6, prefer: ['Do you want me to pick an armour colour for you?'] };

const AGGIE_ANCHOR = new Tile(3086, 3259, 0);
const AGGIE_RED: NpcStop = { npc: 'Aggie', anchor: AGGIE_ANCHOR, leash: 6, prefer: ['Can you make dyes for me please?', 'What do you need to make red dye?', 'Okay, make me some red dye please.'] };
const AGGIE_YELLOW: NpcStop = { npc: 'Aggie', anchor: AGGIE_ANCHOR, leash: 6, prefer: ['Can you make dyes for me please?', 'What do you need to make yellow dye?', 'Okay, make me some yellow dye please.'] };
const AGGIE_BLUE: NpcStop = { npc: 'Aggie', anchor: AGGIE_ANCHOR, leash: 6, prefer: ['Can you make dyes for me please?', 'What do you need to make blue dye?', 'Okay, make me some blue dye please.'] };

const WYSON: NpcStop = { npc: 'Wyson the gardener', anchor: new Tile(3027, 3379, 0), leash: 10, prefer: ["I'm looking for woad leaves.", 'How about 20 coins?'] };

const ONION_PATCH = new Tile(3188, 3267, 0);
const VARROCK_FUNDING_MAN = new Tile(3240, 3405, 0);
const AL_KHARID_FUNDING_MAN = new Tile(3279, 3188, 0);
const KEBAB_SELLER = new Tile(3272, 3182, 0);

export const GOBLIN_DIPLOMACY_COIN_TARGET = 200;
export const GOBLIN_DIPLOMACY_QUEST_COIN_RESERVE = 100;
const FALLBACK_FOOD = 'Kebab';
const AL_KHARID_TOLL = 10;
const AL_KHARID_ENTRY_CASH = AL_KHARID_TOLL + 3;
const GOBLIN_DIPLOMACY_FUNDING_TARGET = GOBLIN_DIPLOMACY_COIN_TARGET + AL_KHARID_TOLL;
const FUNDING_MAN_LEASH = 24;
const SAFE_PICKPOCKET_HP = 3;
const FUNDING_STALL_MS = 120_000;
const FUNDING_REGEN_WAIT_MS = 60_000;
const has = (snap: QuestSnapshot, name: string): boolean => (snap.inv.get(name) ?? 0) > 0;
const qty = (snap: QuestSnapshot, name: string): number => snap.inv.get(name) ?? 0;

function combatFoodNames(): string[] {
    const configured = QuestFood.name?.trim();
    return [...new Map([configured, FALLBACK_FOOD].filter((name): name is string => Boolean(name)).map(name => [name.toLowerCase(), name])).values()];
}

function liveCombatFoodCount(): number {
    return combatFoodNames().reduce((total, food) => total + Inventory.count(food, 'unnoted'), 0);
}

function liveItem(name: string): InvItem | null {
    return Inventory.items().find(item => item.name?.toLowerCase() === name.toLowerCase()) ?? null;
}

function inAlKharidFundingArea(tile: ReturnType<typeof Game.tile>): boolean {
    return tile !== null && tile.level === 0 && tile.x >= 3230 && tile.x <= 3330 && tile.z >= 3120 && tile.z <= 3227;
}

function fundingMan(anchor: Tile) {
    return Npcs.query()
        .name('Man')
        .action('Pickpocket')
        .where(npc => npc.tile().distanceTo(anchor) <= FUNDING_MAN_LEASH)
        .nearest();
}

async function reachFundingMan(anchor: Tile, log: (message: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(anchor, { radius: 6, attempts: 4, timeoutMs: 180_000, log }))) {
        return false;
    }
    if (fundingMan(anchor) || (await Execution.delayUntil(() => fundingMan(anchor) !== null, 15_000))) {
        return true;
    }
    log(`no pickpocketable Man returned within ${FUNDING_MAN_LEASH} tiles of (${anchor.x},${anchor.z})`);
    return false;
}

async function clearFundingDialog(): Promise<void> {
    for (let pages = 0; pages < 12 && ChatDialog.canContinue(); pages++) {
        await afterDialogueAction(await ChatDialog.continue(), 1);
    }
}

async function pickpocketFundingMan(anchor: Tile, log: (message: string) => void): Promise<boolean> {
    let man = fundingMan(anchor);
    if (!man) {
        if (!(await reachFundingMan(anchor, log))) {
            return false;
        }
        man = fundingMan(anchor);
    }
    if (!man) {
        return false;
    }

    const coinsBefore = Inventory.count('Coins');
    const xpBefore = Skills.xp('thieving');
    const hpBefore = Skills.effective('hitpoints');
    if (!(await man.interact('Pickpocket'))) {
        await Execution.delayTicks(2);
        return true;
    }
    const resolved = await Execution.delayUntil(() => Inventory.count('Coins') > coinsBefore || Skills.xp('thieving') > xpBefore || Skills.effective('hitpoints') < hpBefore || ChatDialog.canContinue(), 8000);
    if (!resolved) {
        log(`pickpocketing Man at ${man.tile()} produced no coin, XP, health, or dialogue change`);
        await Execution.delayTicks(2);
        return true;
    }
    await clearFundingDialog();
    if (Skills.effective('hitpoints') < hpBefore) {
        await Execution.delayTicks(8);
    }
    return true;
}

async function buyOneKebab(log: (message: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(KEBAB_SELLER, { radius: 2, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const seller = Npcs.query().name('Kebab seller').action('Talk-to').within(8).nearest();
    if (!seller) {
        log(`no talkable Kebab seller near (${KEBAB_SELLER.x},${KEBAB_SELLER.z})`);
        return false;
    }
    const before = Inventory.count(FALLBACK_FOOD);
    if (!(await seller.interact('Talk-to'))) {
        return false;
    }
    for (let step = 0; step < 40; step++) {
        if (Inventory.count(FALLBACK_FOOD) > before) {
            return true;
        }
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        const options = ChatDialog.options();
        if (options.length > 0) {
            const yes = options.find(option => option.trim().toLowerCase() === 'yes please.');
            if (!yes || !(await ChatDialog.chooseOption(yes))) {
                log(`Kebab seller offered unexpected options: [${options.join(' | ')}]`);
                return false;
            }
        }
        await Execution.delayTicks(1);
    }
    log('Kebab seller did not complete a purchase within 40 dialogue steps');
    return false;
}

async function eatFundingKebab(): Promise<boolean> {
    const kebab = liveItem(FALLBACK_FOOD);
    if (!kebab) {
        return false;
    }
    const before = Inventory.count(FALLBACK_FOOD);
    if (!(await kebab.interact('Eat'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.count(FALLBACK_FOOD) < before, 5000);
}

async function eatCarriedCombatFood(): Promise<boolean> {
    const item = Inventory.items().find(candidate => {
        const name = candidate.name?.toLowerCase();
        return name !== undefined && combatFoodNames().some(food => food.toLowerCase() === name) && candidate.actions().some(action => /^(eat|drink)$/i.test(action));
    });
    if (!item) {
        return false;
    }
    const action = item.actions().find(candidate => /^(eat|drink)$/i.test(candidate));
    if (!action) {
        return false;
    }
    const before = liveCombatFoodCount();
    if (!(await item.interact(action))) {
        return false;
    }
    return Execution.delayUntil(() => liveCombatFoodCount() < before, 5000);
}

async function restoreFundingHealth(canBuyKebabs: boolean, log: (message: string) => void): Promise<boolean> {
    while (Skills.effective('hitpoints') < SAFE_PICKPOCKET_HP) {
        if (await eatCarriedCombatFood()) {
            continue;
        }
        if (canBuyKebabs && Inventory.count('Coins') > 0) {
            if (!(await buyOneKebab(log)) || !(await eatFundingKebab())) {
                return false;
            }
            continue;
        }
        log(`waiting up to ${FUNDING_REGEN_WAIT_MS / 1000}s for ${SAFE_PICKPOCKET_HP} Hitpoints before another Man pickpocket`);
        if (!(await Execution.delayUntil(() => Skills.effective('hitpoints') >= SAFE_PICKPOCKET_HP, FUNDING_REGEN_WAIT_MS))) {
            log(`still below ${SAFE_PICKPOCKET_HP} Hitpoints with no usable food or Kebab funds — pausing funding`);
            return false;
        }
    }
    return true;
}

async function farmFundingCoins(anchor: Tile, target: number, canBuyKebabs: boolean, log: (message: string) => void): Promise<boolean> {
    if (!(await reachFundingMan(anchor, log))) {
        return false;
    }
    let reportedHundreds = Math.floor(Inventory.count('Coins') / 100);
    let lastEvidenceAt = performance.now();
    while (Inventory.count('Coins') < target) {
        const coinsBefore = Inventory.count('Coins');
        const xpBefore = Skills.xp('thieving');
        const hpBefore = Skills.effective('hitpoints');
        if (!(await restoreFundingHealth(canBuyKebabs, log)) || !(await pickpocketFundingMan(anchor, log))) {
            return false;
        }
        if (Inventory.count('Coins') !== coinsBefore || Skills.xp('thieving') !== xpBefore || Skills.effective('hitpoints') !== hpBefore) {
            lastEvidenceAt = performance.now();
        } else if (performance.now() - lastEvidenceAt >= FUNDING_STALL_MS) {
            log(`no cash, Thieving XP, or Hitpoints change for ${FUNDING_STALL_MS / 1000}s at the verified Man`);
            return false;
        }
        const hundreds = Math.floor(Inventory.count('Coins') / 100);
        if (hundreds > reportedHundreds) {
            reportedHundreds = hundreds;
            log(`Goblin Diplomacy funding: ${Inventory.count('Coins')}/${target} gp`);
        }
    }
    return true;
}

async function earnGoblinDiplomacyCoins(log: (message: string) => void): Promise<boolean> {
    if (Inventory.count('Coins') >= GOBLIN_DIPLOMACY_FUNDING_TARGET) {
        return true;
    }
    if (!inAlKharidFundingArea(Game.tile())) {
        if (Inventory.count('Coins') < AL_KHARID_ENTRY_CASH) {
            log(`earning ${AL_KHARID_ENTRY_CASH} gp for the Al Kharid toll and a food reserve`);
            if (!(await farmFundingCoins(VARROCK_FUNDING_MAN, AL_KHARID_ENTRY_CASH, false, log))) {
                return false;
            }
        }
        if (!(await Traversal.walkResilient(AL_KHARID_FUNDING_MAN, { radius: 6, attempts: 4, timeoutMs: 240_000, log }))) {
            return false;
        }
        if (!inAlKharidFundingArea(Game.tile())) {
            log('did not cross the Al Kharid toll gate into the verified Man/Kebab area');
            return false;
        }
    }

    log(`pickpocketing the Al Kharid Man to ${GOBLIN_DIPLOMACY_FUNDING_TARGET} gp, buying exact Kebabs when hurt`);
    return farmFundingCoins(AL_KHARID_FUNDING_MAN, GOBLIN_DIPLOMACY_FUNDING_TARGET, true, log);
}

function foodAcquisitionSpace(snap: QuestSnapshot, slots: number): QuestStep | null {
    if (snap.freeSlots === undefined || snap.freeSlots >= slots) {
        return null;
    }
    const mail = ['goblin mail', 'orange goblin mail', 'blue goblin mail'];
    const supplies = [...mail, 'orange dye', 'blue dye', 'red dye', 'yellow dye', 'redberries', 'onion', 'woad leaf'];
    const withFood = ['coins', ...supplies, ...combatFoodNames().map(name => name.toLowerCase())];
    const hasSpillover = [...snap.inv.keys()].some(name => !withFood.includes(name.toLowerCase()));
    return {
        kind: 'deposit',
        keep: hasSpillover ? withFood : ['coins', ...supplies],
        bank: DRAYNOR_BANK,
        exactKeep: true
    };
}

// Why: the coins buy Aggie's dyes, so they stay a requirement; the food never was one, and a free quest fought at low level against goblins pays for it in slots the mail needs.
export function goblinMailGatherStep(snap: QuestSnapshot, need = 1): QuestStep {
    const heldCoins = qty(snap, 'coins');
    if (!inGoblinMailField(snap.tile)) {
        resetGoblinMailCombat();
    }
    if (!snap.bankKnown) return { kind: 'scanBank', bank: DRAYNOR_BANK };
    const bankedMail = snap.bank?.get('goblin mail') ?? 0;
    if (bankedMail > 0) {
        const amount = Math.min(need, bankedMail);
        return foodAcquisitionSpace(snap, amount)
            ?? { kind: 'withdraw', items: [{ name: 'Goblin mail', qty: amount }], bank: DRAYNOR_BANK };
    }
    if (heldCoins >= GOBLIN_DIPLOMACY_QUEST_COIN_RESERVE) {
        const weapon = wieldable(snap.attack ?? Skills.level('attack'), questDone, true).find(weapon =>
            snap.wornIds?.has(weapon.id) || snap.worn.has(weapon.name.toLowerCase())
            || (snap.invIds?.get(weapon.id) ?? snap.inv.get(weapon.name.toLowerCase()) ?? 0) > 0
            || (snap.bankIds?.get(weapon.id) ?? snap.bank?.get(weapon.name.toLowerCase()) ?? 0) > 0);
        if (weapon && !snap.wornIds?.has(weapon.id) && !snap.worn.has(weapon.name.toLowerCase())) {
            if ((snap.invIds?.get(weapon.id) ?? snap.inv.get(weapon.name.toLowerCase()) ?? 0) > 0) {
                const displaced = new Set(ITEM_DB.filter(item => (item.slot === 'righthand' || item.slot === 'lefthand')
                    && (snap.wornIds?.has(item.id) || snap.worn.has(item.name.toLowerCase()))).map(item => item.slot)).size;
                if (ITEMS_BY_ID.get(weapon.id)?.twoHanded && displaced > (snap.freeSlots ?? 28) + 1) {
                    return foodAcquisitionSpace(snap, displaced - 1)!;
                }
                return { kind: 'equip', item: weapon.name };
            }
            return foodAcquisitionSpace(snap, Math.max(need + 2, 3))
                ?? { kind: 'withdraw', items: [{ name: weapon.name, id: weapon.id, qty: 1 }], bank: DRAYNOR_BANK };
        }
    }
    const makeMailSpace = foodAcquisitionSpace(snap, Math.max(1, need) + (heldCoins > 0 ? 0 : 1));
    if (makeMailSpace) {
        return makeMailSpace;
    }
    if (heldCoins >= GOBLIN_DIPLOMACY_QUEST_COIN_RESERVE) {
        return customStep('farm goblin mail', farmGoblinMail);
    }
    return dyeCoins(snap);
}

/** Coins for the farm and Aggie's dyes, out of the bank or earned. */
function dyeCoins(snap: QuestSnapshot): QuestStep {
    const heldCoins = qty(snap, 'coins');
    if (heldCoins < GOBLIN_DIPLOMACY_COIN_TARGET && snap.bankCoins > 0) {
        return {
            kind: 'withdraw',
            items: [
                {
                    name: 'Coins',
                    qty: Math.min(GOBLIN_DIPLOMACY_COIN_TARGET - heldCoins, snap.bankCoins)
                }
            ],
            bank: DRAYNOR_BANK
        };
    }
    return customStep(`earn ${GOBLIN_DIPLOMACY_COIN_TARGET} gp`, earnGoblinDiplomacyCoins);
}

function bankedDyeSupplies(snap: QuestSnapshot, dye: 'Orange dye' | 'Blue dye'): QuestStep | null {
    if (!snap.bankKnown) return { kind: 'scanBank', bank: DRAYNOR_BANK };
    const stocked = (name: string): number => snap.bank?.get(name.toLowerCase()) ?? 0;
    const needs = stocked(dye) > 0 ? [{ name: dye, qty: 1 }] : dye === 'Blue dye'
        ? [{ name: 'Woad leaf', qty: 2 }]
        : [
            ...(has(snap, 'red dye') ? [] : stocked('Red dye') > 0 ? [{ name: 'Red dye', qty: 1 }] : [{ name: 'Redberries', qty: 3 }]),
            ...(has(snap, 'yellow dye') ? [] : stocked('Yellow dye') > 0 ? [{ name: 'Yellow dye', qty: 1 }] : [{ name: 'Onion', qty: 2 }])
        ];
    const items = needs.map(item => ({name: item.name, qty: Math.min(Math.max(0, item.qty - qty(snap, item.name.toLowerCase())), stocked(item.name))}))
        .filter(item => item.qty > 0);
    return items.length > 0
        ? foodAcquisitionSpace(snap, items.reduce((sum, item) => sum + item.qty, 0)) ?? { kind: 'withdraw', items, bank: DRAYNOR_BANK }
        : null;
}

async function makeBlueDye(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains('Blue dye')) {
        return true;
    }
    if (Inventory.count('Woad leaf') < 2) {
        if (Inventory.count('Coins') < 20) {
            log('need ~20 coins for woad leaves');
            return false;
        }
        if (!(await gotoNpc(WYSON, [], log))) {
            return false;
        }
        await talkThrough(WYSON.npc, WYSON.prefer, log);
        return false;
    }
    if (Inventory.count('Coins') < 5) {
        log('need ~5 coins for blue dye');
        return false;
    }
    if (!(await gotoNpc(AGGIE_BLUE, [], log))) {
        return false;
    }
    await talkThrough(AGGIE_BLUE.npc, AGGIE_BLUE.prefer, log);
    return Execution.delayUntil(() => Inventory.contains('Blue dye'), 8000);
}

async function makeOrangeDye(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains('Orange dye')) {
        return true;
    }
    if (!Inventory.contains('Red dye')) {
        if (Inventory.count('Redberries') < 3) {
            return acquireRedberries(log);
        }
        if (Inventory.count('Coins') < 5) {
            log('need ~5 coins for red dye');
            return false;
        }
        if (!(await gotoNpc(AGGIE_RED, [], log))) {
            return false;
        }
        await talkThrough(AGGIE_RED.npc, AGGIE_RED.prefer, log);
        return Execution.delayUntil(() => Inventory.contains('Red dye'), 8000);
    }
    if (!Inventory.contains('Yellow dye')) {
        if (Inventory.count('Onion') < 2) {
            return executeStep({ kind: 'pickLoc', loc: 'Onion', op: 'Pick', item: 'Onion', anchor: ONION_PATCH }, [], log);
        }
        if (Inventory.count('Coins') < 5) {
            log('need ~5 coins for yellow dye');
            return false;
        }
        if (!(await gotoNpc(AGGIE_YELLOW, [], log))) {
            return false;
        }
        await talkThrough(AGGIE_YELLOW.npc, AGGIE_YELLOW.prefer, log);
        return Execution.delayUntil(() => Inventory.contains('Yellow dye'), 8000);
    }
    return executeStep({ kind: 'useOn', item: 'Red dye', targetKind: 'item', target: 'Yellow dye', anchor: AGGIE_ANCHOR, product: 'Orange dye' }, [], log);
}

/** `%goblinquest`, off the journal. */
export const GOBLIN_STAGE = { STARTED: 1, WILL_BRING: 2, GAVE_ORANGE: 3, GAVE_BLUE: 4, GAVE_BROWN: 5 } as const;

// Why: earlier lines stay on the page struck through, so the newest is looked for first.
const GOBLIN_STAGES: readonly [string, number][] = [
    ['i gave general wartface and general bentnoze some of their original brown', GOBLIN_STAGE.GAVE_BROWN],
    ['bring them some of their original brown goblin armour', GOBLIN_STAGE.GAVE_BLUE],
    ['bring them some blue goblin armour', GOBLIN_STAGE.GAVE_ORANGE],
    ['i should bring the goblins some orange goblin armour', GOBLIN_STAGE.WILL_BRING],
    ['i should investigate', GOBLIN_STAGE.STARTED]
];

export function parseGoblinJournal(lines: readonly string[] | string): number | undefined {
    const text = normalizeJournal(lines);
    return GOBLIN_STAGES.find(([needle]) => text.includes(needle))?.[1];
}

async function readGoblinStage(): Promise<number | undefined> {
    const quest = goblindiplomacy.record.name;
    if (Quests.status(quest) !== 'inProgress') {
        return undefined;
    }
    const stage = parseGoblinJournal(await Quests.journal(quest));
    await Modals.closeIfOpen();
    return stage;
}

/** What one dye costs at the most: 2 dyes at Aggie's, or the woad leaves and the dye. */
const DYE_GP = 25;
/** Aggie's price once the leaves are in the pack. */
const AGGIE_GP = 5;

// Why: the engine gathers a quest's items only before it starts, so mail or dye lost on the way is sourced here.

/** The next mail or dye the generals are still owed, or null with it all in the pack. */
function sourceArmour(snap: QuestSnapshot, stage: number): QuestStep | null {
    const orange = stage < GOBLIN_STAGE.GAVE_ORANGE && !has(snap, 'orange goblin mail');
    const blue = stage < GOBLIN_STAGE.GAVE_BLUE && !has(snap, 'blue goblin mail');
    const need = Number(orange) + Number(blue) + 1;
    if (!orange && !blue && has(snap, 'goblin mail')) {
        return null;
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank', bank: DRAYNOR_BANK };
    }
    const dyed = [...orange ? ['Orange goblin mail'] : [], ...blue ? ['Blue goblin mail'] : []]
        .find(name => (snap.bank?.get(name.toLowerCase()) ?? 0) > 0);
    if (dyed) {
        return foodAcquisitionSpace(snap, 1) ?? { kind: 'withdraw', items: [{ name: dyed, qty: 1 }], bank: DRAYNOR_BANK };
    }
    const mail = qty(snap, 'goblin mail');
    if (mail < need) {
        return goblinMailGatherStep(snap, need - mail);
    }
    const dye = orange ? 'Orange dye' : 'Blue dye';
    const supplies = bankedDyeSupplies(snap, dye);
    if (supplies) {
        return supplies;
    }
    const gp = !orange && qty(snap, 'woad leaf') >= 2 ? AGGIE_GP : DYE_GP;
    if (qty(snap, 'coins') < gp) {
        return dyeCoins(snap);
    }
    return orange ? customStep('make orange dye', makeOrangeDye) : customStep('make blue dye', makeBlueDye);
}

export function decide(snap: QuestSnapshot): QuestStep {
    if (snap.journal === 'complete') {
        resetGoblinMailCombat();
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') { return waitForJournal(); }
    if (snap.journal === 'notStarted') { return talkTo(BARTENDER); }

    const plainMail = qty(snap, 'goblin mail');
    const stage = snap.stage ?? GOBLIN_STAGE.STARTED;
    const orangeMail = stage >= GOBLIN_STAGE.GAVE_ORANGE || has(snap, 'orange goblin mail');
    const blueMail = stage >= GOBLIN_STAGE.GAVE_BLUE || has(snap, 'blue goblin mail');

    if (has(snap, 'orange dye') && !orangeMail && plainMail >= 1) {
        return { kind: 'useOn', item: 'Orange dye', targetKind: 'item', target: 'Goblin mail', anchor: GENERAL.anchor, product: 'Orange goblin mail' };
    }
    if (has(snap, 'blue dye') && !blueMail && plainMail >= 2) {
        return { kind: 'useOn', item: 'Blue dye', targetKind: 'item', target: 'Goblin mail', anchor: GENERAL.anchor, product: 'Blue goblin mail' };
    }

    const owed = stage >= GOBLIN_STAGE.WILL_BRING && stage < GOBLIN_STAGE.GAVE_BROWN ? sourceArmour(snap, stage) : null;
    return owed ?? talkTo(GENERAL);
}

export const goblindiplomacy: QuestModule = {
    record: questRecord('gobdip'),
    travelArea: tile => inGoblinMailField(tile) ? 'goblinMailField' : 'unknown',
    bank: DRAYNOR_BANK,
    onStart: resetGoblinMailCombat,
    readStage: readGoblinStage,
    sustain: { foods: [FALLBACK_FOOD], eatBelowHp: 0.6 },
    get tools() {
        return ['goblin mail', 'dye', 'woad', 'redberries', 'onion', 'coins', ...combatFoodNames().map(name => name.toLowerCase())];
    },
    grind: ['Goblin'],
    gather: {
        'goblin mail': goblinMailGatherStep,
        'orange dye': snap => bankedDyeSupplies(snap, 'Orange dye') ?? (customStep('make orange dye', makeOrangeDye)),
        'blue dye': snap => bankedDyeSupplies(snap, 'Blue dye') ?? (customStep('make blue dye', makeBlueDye))
    },
    decide
};
