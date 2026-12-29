import { Game } from '../../../../game/Game.js';
import { hasFlag, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { FOOD_FLOAT } from '../../food.js';
import { SV_ITEM, type ShiloItem } from './areas.js';
import { banked, foodHeld, held, roomForItems, scanBank, sourceFood, withdrawFrom } from './supplies.js';

export { roomForItems as roomForFinds };

/** One of Ah Za Rhoon's finds, the spot that gives it, and what that spot counts as already having it. */
export interface AhZaRhoonFind {
    item: ShiloItem;
    spot: string;
    /** Every item the spot's `~obj_gettotal` counts, the furthest along first. */
    counts: readonly ShiloItem[];
    /** The spot's answer while one of `counts` is held, banked or worn. */
    nothing: RegExp;
}

// Why: quest_zombiequeen.rs2 gives each find only while `~obj_gettotal` (pack, bank and worn) counts none of it, so a banked copy turns the spot into "nothing here".

/** The loose rocks, the old sacks and the gallows, and what each counts. */
export const AH_ZA_RHOON_FINDS = {
    TATTERED: {
        item: SV_ITEM.TATTERED_SCROLL,
        spot: 'the loose rocks',
        counts: [SV_ITEM.TATTERED_SCROLL],
        nothing: /nothing here but an empty bookcase/i
    },
    CRUMPLED: {
        item: SV_ITEM.CRUMPLED_SCROLL,
        spot: 'the old sacks',
        counts: [SV_ITEM.CRUMPLED_SCROLL],
        nothing: /find nothing in the sacks/i
    },
    CORPSE: {
        item: SV_ITEM.ZADIMUS_CORPSE,
        spot: 'the ancient gallows',
        counts: [SV_ITEM.BONE_KEY, SV_ITEM.BONE_SHARD, SV_ITEM.ZADIMUS_CORPSE],
        nothing: /search but find nothing/i
    }
} as const satisfies Record<string, AhZaRhoonFind>;

function carried(snap: QuestSnapshot, find: AhZaRhoonFind): boolean {
    return find.counts.some(item => held(snap, item.id) > 0);
}

/** The finds a trip into Ah Za Rhoon is still for: each unread scroll before the dolmen, and Zadimus until the corpse, shard or key is held. */
export function findsWanted(snap: QuestSnapshot): AhZaRhoonFind[] {
    const { TATTERED, CRUMPLED, CORPSE } = AH_ZA_RHOON_FINDS;
    const wanted: AhZaRhoonFind[] = [];
    if (!hasFlag(snap.progress, 'pommel-taken')) {
        if (!hasFlag(snap.progress, 'read-tattered') && !carried(snap, TATTERED)) wanted.push(TATTERED);
        if (!hasFlag(snap.progress, 'read-crumpled') && !carried(snap, CRUMPLED)) wanted.push(CRUMPLED);
    }
    if (!carried(snap, CORPSE)) wanted.push(CORPSE);
    return wanted;
}

/** One withdrawal line per wanted find found in the bank, the furthest along of what its spot counts. */
export function bankedFinds(snap: QuestSnapshot, wanted: readonly AhZaRhoonFind[]): { name: string; id: number; qty: number }[] {
    return wanted.flatMap(find => {
        const item = find.counts.find(entry => banked(snap, entry.id) > 0);
        return item ? [{ name: item.name, id: item.id, qty: 1 }] : [];
    });
}

// Why: each spot's `inv_add` drops a find a full pack cannot take on the floor, where `~obj_gettotal` no longer counts it, so the find is lost.

/** Before a trip down: room for every find, then whatever of them is banked; null once the trip can go. */
export function prepareFindsTrip(snap: QuestSnapshot, inCaves: boolean): QuestStep | null {
    const wanted = findsWanted(snap);
    if (wanted.length === 0) {
        return null;
    }
    if (!inCaves) {
        const room = roomForItems(snap, wanted.length);
        if (room) {
            return room;
        }
        if (!snap.bankKnown) {
            return scanBank();
        }
    }
    const draw = bankedFinds(snap, wanted);
    if (draw.length > 0) return withdrawFrom(draw);
    if (wanted[0] === AH_ZA_RHOON_FINDS.CORPSE && foodHeld(snap) === 0 && (!inCaves || Game.inCombat())) {
        return sourceFood(snap, FOOD_FLOAT);
    }
    return null;
}
