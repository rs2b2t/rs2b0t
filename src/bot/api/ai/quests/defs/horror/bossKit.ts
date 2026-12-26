import { ITEM_BONUS_DB } from '../../../../../data/itembonusdb.js';
import { ITEMS_BY_ID } from '../../../../../data/itemIndex.js';
import Tile from '../../../../../geometry/Tile.js';
import { nearestAltar } from '../../../../altar/Altars.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Game } from '../../../../game/Game.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Reach } from '../../../../walking/Reach.js';
import { customStep, waitStep } from '../../engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { BOSS_FOOD, fightFood, healFood } from './food.js';
import { ZAFF } from '../witchshouse/areas.js';
import { HD_ID } from './areas.js';
import { leaveForSupplies } from './dungeon.js';
import { healNeeded, NO_PRAYER_LEVELS } from './noPrayer.js';
import { countDoses, dosesFor, PRAYER_DOSES, MISSILES_PRAYER_LEVEL } from './prayer.js';
import { prayerKit } from './supplies.js';

const STAFF = [1381, 1387, 1383, 1385, 1389, 1379, 772];
const BATTLESTAFF = [1397, 1393, 1395, 1399, 1391, 3053];
const MYSTIC = [1405, 1401, 1403, 1407, 3054];
const HAT_SHOP = { npc: 'Betty', anchor: new Tile(3012, 3259, 0) };
const ROBES = [577, 581, 1033, 1035, 426, 428, 544, 542, 540, 538];
const HATS = [579, 1017, 656, 658, 660, 662, 664, 2900, 2910, 2920, 2930, 2940];
const AMULETS = [1727, 1478, 616, 1704, 1706, 1708, 1710, 1712, 1731];

const CAVERN_ITEMS = [HD_ID.KEY, HD_ID.COINS, HD_ID.TINDERBOX, HD_ID.MOLTEN_GLASS, HD_ID.SWAMP_TAR,
    HD_ID.DAGGER, HD_ID.ARROW, HD_ID.LAW_RUNE, HD_ID.DEATH_RUNE, HD_ID.CHAOS_RUNE, HD_ID.FIRE_RUNE,
    HD_ID.EARTH_RUNE, HD_ID.AIR_RUNE, HD_ID.WATER_RUNE, 558, ...BOSS_FOOD.map(f => f.id), ...PRAYER_DOSES.map(p => p.id)];

function makeRoom(snap: QuestSnapshot, inside: boolean): QuestStep {
    if (inside) return exitForKit();
    if ([...snap.invIds?.keys() ?? []].some(id => !CAVERN_ITEMS.includes(id))) {
        return { kind: 'deposit', keep: [], keepIds: CAVERN_ITEMS };
    }
    const caps = [HD_ID.KEY, HD_ID.TINDERBOX, HD_ID.MOLTEN_GLASS, HD_ID.SWAMP_TAR, HD_ID.DAGGER]
        .filter(id => (snap.invIds?.get(id) ?? 0) > 1).map(id => ({ id, qty: 1 }));
    if (caps.length) return { kind: 'deposit', keep: [], keepIds: CAVERN_ITEMS, caps };
    return waitStep('need more pack space for the cavern fight kit');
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
        return { kind: 'buy', item: 'Wizards hat', qty: 1, shop: HAT_SHOP, estGp: 10 };
    }
    return null;
}

async function restorePrayer(log: (message: string) => void): Promise<boolean> {
    const here = Game.tile();
    const altar = here && await nearestAltar(here);
    return !!altar && await Reach.locOp({ name: altar.loc, near: altar.tile, op: 'Pray-at', expect: () => Prayer.full(), log }) === 'done';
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
    const step = (prayed ? fightFood(snap, inside) : healFood(snap, inside, healNeeded(snap.magic ?? 0, snap.defence ?? 0, snap.hitpoints ?? 0)))
        ?? castingGear(snap, inside) ?? (prayed ? prayerKit(snap, junior, level) : null);
    if (inside && step && step.kind !== 'custom' && !(step.kind === 'wait' && !step.prepareItems && !step.prepareFood)) return exitForKit();
    const slots = step?.kind === 'withdraw' ? step.items.reduce((n, item) => n + item.qty, 0) : Number(step?.kind === 'buy');
    if (slots > (snap.freeSlots ?? 28)) return makeRoom(snap, inside);
    return step;
}
