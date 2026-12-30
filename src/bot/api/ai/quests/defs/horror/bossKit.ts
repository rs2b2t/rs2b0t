import { ITEM_BONUS_DB } from '../../../../../data/itembonusdb.js';
import { ITEMS_BY_ID } from '../../../../../data/itemIndex.js';
import { nearestAltar } from '../../../../altar/Altars.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Game } from '../../../../game/Game.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Reach } from '../../../../walking/Reach.js';
import { customStep, waitStep } from '../../engine/questSteps.js';
import { BANK_SLOTS, ROOM_FOOD_FLOOR } from '../../engine/room.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { FOOD_FLOAT } from '../../food.js';
import { BOSS_FOOD, fightFood, healFood } from './food.js';
import { ZAFF } from '../witchshouse/areas.js';
import { BETTY, HD_ID, HD_STAGE } from './areas.js';
import { leaveForSupplies } from './dungeon.js';
import { countDoses, dosesFor, PRAYER_DOSES, MISSILES_PRAYER_LEVEL } from './prayer.js';
import { prayerKit, TRAVEL_FOOD } from './supplies.js';
import { healNeeded, NO_PRAYER_LEVELS } from './noPrayer.js';

const STAFF = [1381, 1387, 1383, 1385, 1389, 1379, 772];
const BATTLESTAFF = [1397, 1393, 1395, 1399, 1391, 3053];
const MYSTIC = [1405, 1401, 1403, 1407, 3054];
const ROBES = [577, 581, 1033, 1035, 426, 428, 544, 542, 540, 538];
const HATS = [579, 1017, 656, 658, 660, 662, 664, 2900, 2910, 2920, 2930, 2940];
const AMULETS = [1727, 1478, 616, 1704, 1706, 1708, 1710, 1712, 1731];

const CAVERN_ITEMS = [HD_ID.KEY, HD_ID.COINS,
    HD_ID.DAGGER, HD_ID.ARROW, HD_ID.LAW_RUNE, HD_ID.DEATH_RUNE, HD_ID.CHAOS_RUNE, HD_ID.FIRE_RUNE,
    HD_ID.EARTH_RUNE, HD_ID.AIR_RUNE, HD_ID.WATER_RUNE, 558, ...BOSS_FOOD.map(f => f.id), ...PRAYER_DOSES.map(p => p.id)];
const LAMP_ITEMS = [HD_ID.TINDERBOX, HD_ID.MOLTEN_GLASS, HD_ID.SWAMP_TAR];
const SINGLE_ITEMS: readonly number[] = [HD_ID.KEY, HD_ID.DAGGER, ...LAMP_ITEMS];

function needsLight(snap: QuestSnapshot): boolean {
    return (snap.progress?.stage ?? snap.stage ?? HD_STAGE.STARTED) < HD_STAGE.REPAIRED_LIGHTHOUSE;
}

function roomDeposit(snap: QuestSnapshot): QuestStep | null {
    let slots = BANK_SLOTS - (snap.bankIds?.size ?? 0);
    const keepIds = needsLight(snap) ? [...CAVERN_ITEMS, ...LAMP_ITEMS] : [...CAVERN_ITEMS];
    const caps = [];
    let deposit = false;
    for (const [id, count] of snap.invIds ?? []) {
        const keep = keepIds.includes(id);
        if (keep && (count <= 1 || !SINGLE_ITEMS.includes(id))) continue;
        if (!snap.bankIds?.has(id)) {
            if (slots <= 0) {
                if (!keep) keepIds.push(id);
                continue;
            }
            slots--;
        }
        if (keep) caps.push({ id, qty: 1 });
        deposit = true;
    }
    return deposit ? { kind: 'deposit', keep: [], keepIds, caps } : null;
}

function makeRoom(snap: QuestSnapshot, inside: boolean): QuestStep {
    if (inside) return exitForKit();
    return roomDeposit(snap) ?? waitStep('need more pack space for the cavern fight kit');
}

const exitForKit = () => customStep('leave the lighthouse to prepare for the cavern fight', leaveForSupplies);

function castingGear(snap: QuestSnapshot, inside: boolean): QuestStep | null {
    const level = Math.min(snap.attack ?? 0, snap.magic ?? 0);
    const staves = [...(level >= 50 ? [1409] : []), ...(level >= 40 ? MYSTIC : []), ...(level >= 30 ? BATTLESTAFF : []), ...STAFF];
    const worn = [...snap.wornIds ?? []];
    const splitbark = Math.min(snap.magic ?? 0, snap.defence ?? 0) >= 40 ? [3385, 3387, 3389, 3391, 3393] : [];
    const boots = (snap.magic ?? 0) >= 20 ? [2579] : [];
    const choices = [...staves, ...ROBES, ...HATS, ...AMULETS, ...boots, ...splitbark]
        .filter(id => snap.invIds?.get(id) || (!inside && snap.bankIds?.get(id)));
    const isStaff = (id: number) => staves.includes(id) || /staff/i.test(ITEMS_BY_ID.get(id)?.name ?? '');
    const score = (id: number) => (ITEM_BONUS_DB[id]?.magicAttack ?? 0) * 100 + (ITEM_BONUS_DB[id]?.prayer ?? 0);
    for (const id of choices.sort((a, b) => score(b) - score(a))) {
        const item = ITEMS_BY_ID.get(id)!;
        const current = worn.find(other => ITEMS_BY_ID.get(other)?.slot === item.slot);
        if (current !== undefined && score(current) >= score(id) && (item.slot !== 'righthand' || isStaff(current))) continue;
        if (snap.invIds?.get(id)) return customStep('equip ' + item.name, () => Equipment.equipById(id));
        return { kind: 'withdraw', items: [{ name: item.name, id, qty: 1 }] };
    }
    if (!worn.some(isStaff)) return { kind: 'buy', item: 'Staff of air', qty: 1, shop: ZAFF, estGp: 2000 };
    for (const id of worn) {
        const item = ITEMS_BY_ID.get(id);
        if (item && (ITEM_BONUS_DB[id]?.magicAttack ?? 0) < 0) {
            if (snap.freeSlots === 0) return makeRoom(snap, inside);
            return customStep('remove ' + item.name + ' for spellcasting', () => Equipment.unequip(item.name));
        }
    }
    if (!worn.some(id => ITEMS_BY_ID.get(id)?.slot !== 'righthand' && (ITEM_BONUS_DB[id]?.magicAttack ?? 0) > 0)) {
        return { kind: 'buy', item: 'Wizards hat', qty: 1, shop: BETTY, estGp: 10 };
    }
    return null;
}

async function restorePrayer(log: (message: string) => void): Promise<boolean> {
    const here = Game.tile();
    const altar = here && await nearestAltar(here);
    return !!altar && await Reach.locOp({ name: altar.loc, near: altar.tile, op: 'Pray-at', expect: () => Prayer.full(), log }) === 'done';
}

function kitSlots(step: QuestStep | null): number {
    return step?.kind === 'withdraw' ? step.items.reduce((n, item) => n + item.qty, 0) : Number(step?.kind === 'buy');
}

/** Why the mother is not fought without Protect from Missiles, or null when the levels do. */
export function noPrayerShort(levels: { magic?: number; defence?: number; hitpoints?: number }): string | null {
    const short = (['hitpoints', 'defence', 'magic'] as const).filter(skill => (levels[skill] ?? 0) < NO_PRAYER_LEVELS[skill]);
    if (!short.length) return null;
    return `the cavern fight requires Prayer ${MISSILES_PRAYER_LEVEL}, or without it Hitpoints ${NO_PRAYER_LEVELS.hitpoints}, Defence ${NO_PRAYER_LEVELS.defence} and Magic ${NO_PRAYER_LEVELS.magic}`;
}

export function bossKit(snap: QuestSnapshot, junior: boolean, inside: boolean): QuestStep | null {
    if ((snap.magic ?? 0) < 13) return waitStep('the cavern fight requires Magic 13 for Fire Strike');
    const level = snap.prayerLevel ?? 0;
    const prayed = level >= MISSILES_PRAYER_LEVEL;
    if (!prayed) {
        const short = noPrayerShort(snap);
        if (short) return waitStep(short);
    }
    if (prayed && snap.prayer === undefined) return waitStep('waiting for prayer points');
    if (!inside && !snap.bankKnown) return { kind: 'scanBank' };
    const refill = prayed ? dosesFor(level, snap.prayer ?? 0, level) : 0;
    if (refill && !inside) return customStep('restore full prayer at an altar', restorePrayer);
    if (inside && countDoses(snap.invIds) < refill) return exitForKit();
    const potions = prayed ? prayerKit(snap, junior, level) : null;
    let target = FOOD_FLOAT;
    if (snap.bankIds?.size === BANK_SLOTS && !roomDeposit(snap)) {
        const held = BOSS_FOOD.reduce((n, item) => n + (snap.invIds?.get(item.id) ?? 0), 0);
        const capacity = held + (snap.freeSlots ?? 28);
        if (needsLight(snap)) {
            if (capacity >= TRAVEL_FOOD && capacity < FOOD_FLOAT) {
                if (held >= TRAVEL_FOOD) return null;
                return inside ? exitForKit() : fightFood(snap, false, TRAVEL_FOOD);
            }
        } else {
            const spentDagger = inside && !snap.invIds?.has(HD_ID.DAGGER);
            const available = capacity - kitSlots(potions) - Number(spentDagger);
            if (available >= ROOM_FOOD_FLOOR) target = Math.min(FOOD_FLOAT, available);
        }
    }
    const step = (prayed ? fightFood(snap, inside, target) : healFood(snap, inside, healNeeded(snap.magic ?? 0, snap.defence ?? 0, snap.hitpoints ?? 0))) ?? castingGear(snap, inside) ?? potions;
    if (inside && step && step.kind !== 'custom' && !(step.kind === 'wait' && !step.prepareItems && !step.prepareFood)) return exitForKit();
    if (step?.kind === 'deposit' && snap.bankIds?.size === BANK_SLOTS && step.caps?.some(cap => !snap.bankIds?.has(cap.id))) {
        return makeRoom(snap, inside);
    }
    if (kitSlots(step) > (snap.freeSlots ?? 28)) return makeRoom(snap, inside);
    return step;
}
