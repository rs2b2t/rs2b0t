import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import type { QuestSnapshot } from '../../engine/types.js';
import { fightChain, type FightOdds } from '../../fight/chain.js';
import { fighterVs, foeByNpc, wornBonuses } from '../../fight/melee.js';
import { foodBites, prayerDosePoints, type PrayerSupply } from '../../fight/model.js';
import { QuestFood, QUEST_RATIONS } from '../../food.js';
import { PRAYER_POTION_IDS } from '../../prayer.js';
import type { MeleeWeapon } from '../../weapons.js';
import { FREMENNIK_TRIALS, MY_NPC_ID, MY_TILE } from './areas.js';
import { FOOD_ASK, PRAYER_POTS, PROTECT_MELEE, potionDoses, toppedBar } from './supplies.js';

/** The hitpoints fraction the quest eats under, as the hound is priced. */
export const EAT_BELOW = 0.5;

/** What the decision reads live, apart from the snapshot; tests stand their own in. */
export interface MyEnv {
    agility(): number;
    strength(): number;
    /** Current hitpoints. */
    hp(): number;
    houndNear(): boolean;
    fremennikDone(): boolean;
    /** The ration the engine's food float draws. */
    foodName(): string;
}

export function houndNear(): boolean {
    return Npcs.query().where(n => n.id === MY_NPC_ID.HELLHOUND).within(15).nearest() !== null;
}

export const LIVE_ENV: MyEnv = {
    agility: () => Skills.level('agility'),
    strength: () => Skills.level('strength'),
    hp: () => Skills.effective('hitpoints'),
    houndNear,
    fremennikDone: () => Quests.status(FREMENNIK_TRIALS) === 'complete',
    foodName: () => QuestFood.name ?? 'Lobster'
};

export interface HoundAccount {
    attack: number;
    strength: number;
    defence: number;
    magic: number;
    hp: number;
    maxHp: number;
    wornIds: Iterable<number>;
    /** Pack counts keyed by lowercase name. */
    inv: ReadonlyMap<string, number>;
    prayer?: PrayerSupply;
}

/** The Skeleton Hellhound priced on a pack: the account's own swing, eating at the quest's line, under Protect from Melee while the bar holds. */
export function houndOdds(a: HoundAccount): FightOdds {
    const foe = foeByNpc(MY_NPC_ID.HELLHOUND);
    if (!foe) return { ok: true, judged: false, why: 'no content stats for the Skeleton Hellhound', sims: [] };
    const levels = { attack: a.attack, strength: a.strength, defence: a.defence, magic: a.magic };
    return fightChain({
        foes: [foe],
        fighter: fighterVs(levels, wornBonuses(a.wornIds), foe),
        hp: a.hp,
        maxHp: a.maxHp,
        bites: foodBites(a.inv, QUEST_RATIONS),
        eatLine: () => Math.ceil(a.maxHp * EAT_BELOW),
        prayer: a.prayer && a.prayer.level >= PROTECT_MELEE ? a.prayer : undefined
    });
}

function snapAccount(snap: QuestSnapshot, env: MyEnv): HoundAccount {
    const level = snap.prayerLevel ?? 0;
    return {
        attack: snap.attack ?? 0,
        strength: env.strength(),
        defence: snap.defence ?? 1,
        magic: snap.magic ?? 1,
        hp: env.hp(),
        maxHp: snap.hitpoints ?? 0,
        wornIds: snap.wornIds ?? [],
        inv: snap.inv,
        prayer: level >= PROTECT_MELEE ? { points: Math.min(snap.prayer ?? level, level), level, doses: potionDoses(snap.invIds) } : undefined
    };
}

/** The hound priced on the account as it stands. */
export function houndNow(snap: QuestSnapshot, env: MyEnv): FightOdds {
    return houndOdds(snapAccount(snap, env));
}

// Why: the quest runs for an hour before the hound, so pricing it at the start on the hitpoints then parked an account at 15 of 60 that would have regenerated.
/** The hound priced as the account will meet it: full hitpoints, the food float and the potions drawn, the bar filled at an altar. */
export function houndAtQuestEnd(snap: QuestSnapshot, env: MyEnv): FightOdds {
    const a = snapAccount(snap, env);
    const inv = new Map(a.inv);
    if (foodBites(inv, QUEST_RATIONS).length < FOOD_ASK) {
        const food = env.foodName().toLowerCase();
        inv.set(food, (inv.get(food) ?? 0) + FOOD_ASK);
    }
    let prayer = a.prayer;
    if (prayer) {
        const banked = snap.bankKnown ? snap.bankIds?.get(PRAYER_POTION_IDS[0]!) ?? 0 : 0;
        const held = PRAYER_POTION_IDS.reduce((sum, id) => sum + (snap.invIds?.get(id) ?? 0), 0);
        prayer = { points: prayer.level, level: prayer.level, doses: prayer.doses + 4 * Math.min(Math.max(PRAYER_POTS - held, 0), banked) };
    }
    return houndOdds({ ...a, hp: a.maxHp, inv, prayer });
}

export function houndWhy(odds: FightOdds, snap: QuestSnapshot, env: MyEnv): string {
    const bar = (snap.prayerLevel ?? 0) >= PROTECT_MELEE ? `prayer ${snap.prayer ?? 0}/${snap.prayerLevel}` : 'no Protect from Melee';
    return `${odds.why} (the Skeleton Hellhound: Attack ${snap.attack ?? 0}, Strength ${env.strength()}, Defence ${snap.defence ?? 0}, `
        + `hitpoints ${env.hp()}/${snap.hitpoints ?? 0}, ${bar})`;
}

/** The hound priced on the live client, after the drinks. */
function liveOdds(): FightOdds {
    const level = Skills.level('prayer');
    const inv = new Map<string, number>();
    const ids = new Map<number, number>();
    for (const item of Inventory.items()) {
        if (item.name) inv.set(item.name.toLowerCase(), (inv.get(item.name.toLowerCase()) ?? 0) + item.count);
        ids.set(item.id, (ids.get(item.id) ?? 0) + item.count);
    }
    return houndOdds({
        attack: Skills.level('attack'),
        strength: Skills.level('strength'),
        defence: Skills.level('defence'),
        magic: Skills.level('magic'),
        hp: Skills.effective('hitpoints'),
        maxHp: Skills.level('hitpoints'),
        wornIds: Equipment.items().map(item => item.id),
        inv,
        prayer: level >= PROTECT_MELEE ? { points: Prayer.points(), level, doses: potionDoses(ids) } : undefined
    });
}

/** Fewest doses first, so the vials empty and the slots come back. */
const DRINK_ORDER: readonly number[] = [...PRAYER_POTION_IDS].reverse();

async function topUpPrayer(log: (m: string) => void): Promise<void> {
    const level = Skills.level('prayer');
    if (level < PROTECT_MELEE) return;
    for (let i = 0; i < 8 && toppedBar(Prayer.points(), level, 1) > Prayer.points(); i++) {
        const dose = DRINK_ORDER.map(id => Inventory.items().find(item => item.id === id)).find(item => item !== undefined);
        if (!dose) return;
        const before = Prayer.points();
        log(`drinking a prayer dose before the hound (${before}/${level}, ${prayerDosePoints(level)} a dose)`);
        if (!(await dose.interact('Drink'))) return;
        await Execution.delayUntil(() => Prayer.points() > before, 3000);
    }
}

// Why: the hound hits from the tick it appears; an account that drank with it on lost 23 hitpoints before the prayer was up.
/** Wields the hound weapon and drinks before anything summons the hound; false when the price then refuses it. */
export async function readyForHound(wield: MeleeWeapon | undefined, log: (m: string) => void): Promise<boolean> {
    if (wield && !Equipment.items().some(item => item.id === wield.id)) {
        if (!(await Equipment.equipById(wield.id))) {
            log(`could not wield the ${wield.name}: not bringing the hound on`);
            return false;
        }
        await Execution.delayUntil(() => Equipment.items().some(item => item.id === wield.id), 3000);
    }
    await topUpPrayer(log);
    const odds = liveOdds();
    if (!odds.ok) {
        log(`not bringing the hound on: ${odds.why}`);
        return false;
    }
    return true;
}

/** Where the hound is fought, on the level 0 copy of the room. */
export const HOUND_ANCHOR = MY_TILE.HOUND;
