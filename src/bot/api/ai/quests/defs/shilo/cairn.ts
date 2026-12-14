import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { SV_ITEM, SV_LOC, SV_TILE } from './areas.js';
import { CrumpledMemo, readScroll } from './ahzarhoon.js';
import { SHILO_QUEST } from './journal.js';
import { driveUntil, heldId, here, promptLoc, settleScene, useOnLoc } from './scene.js';

const YES_CRAWL = ['Yes Please, I can think of nothing nicer!'];
const YES_NOTES = ["Yes, I'll make some notes."];

/** Crawling in needs the tattered scroll read; the pack routes over the log bridge. */
async function enterBerviriusTomb(log: (m: string) => void): Promise<boolean> {
    if (here() === 'berviriusTomb') {
        return true;
    }
    const ok = await promptLoc(
        {
            name: SV_LOC.WELL_STACKED_ROCKS,
            op: 'Search',
            near: SV_TILE.WELL_STACKED_ROCKS,
            prefer: YES_CRAWL,
            // A failed Agility roll briefly traps the player in the crevice before returning them.
            expect: () => here() === 'berviriusTomb'
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

export async function leaveBerviriusTomb(log: (m: string) => void): Promise<boolean> {
    if (here() !== 'berviriusTomb') {
        return true;
    }
    const ok = await promptLoc(
        {
            name: SV_LOC.HANDHOLDS,
            op: 'Climb',
            near: SV_TILE.HANDHOLDS,
            expect: () => here() !== 'berviriusTomb'
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

// Why: The first search gives three items and sets `used_dolmen_paper`; later searches request papyrus and charcoal.

/** Search the Bervirius dolmen. */
export async function searchBerviriusDolmen(log: (m: string) => void): Promise<boolean> {
    if (heldId(SV_ITEM.SWORD_POMMEL.id) > 0 || heldId(SV_ITEM.BONE_BEADS.id) > 0 || heldId(SV_ITEM.DEAD_BEADS.id) > 0) {
        return true;
    }
    if (!(await enterBerviriusTomb(log))) {
        return false;
    }
    return promptLoc(
        {
            name: SV_LOC.BERVIRIUS_DOLMEN,
            op: 'Search',
            near: SV_TILE.BERVIRIUS_DOLMEN,
            prefer: YES_NOTES,
            expect: () => heldId(SV_ITEM.SWORD_POMMEL.id) > 0
        },
        log
    );
}

async function useItemOnItem(sourceId: number, targetId: number, want: number, log: (m: string) => void): Promise<boolean> {
    if (heldId(want) > 0) {
        return true;
    }
    const source = Inventory.items().find(item => item.id === sourceId);
    const target = Inventory.items().find(item => item.id === targetId);
    if (!source || !target) {
        log(`missing ${sourceId} or ${targetId} for the craft`);
        return false;
    }
    if (!(await source.useOn(target))) {
        return false;
    }
    return driveUntil(() => heldId(want) > 0, [], log);
}

export function craftBoneBeads(log: (m: string) => void): Promise<boolean> {
    return useItemOnItem(SV_ITEM.CHISEL.id, SV_ITEM.SWORD_POMMEL.id, SV_ITEM.BONE_BEADS.id, log);
}

const UNREAD = /instructions on this/i;

/** Refused until the crumpled scroll has been read, whatever the Crafting level; a refusal reads a held scroll and wires once more. */
export async function craftDeadBeads(log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
        const mark = GameMessages.mark();
        if (await useItemOnItem(SV_ITEM.BRONZE_WIRE.id, SV_ITEM.BONE_BEADS.id, SV_ITEM.DEAD_BEADS.id, log)) {
            return true;
        }
        if (!GameMessages.sawSince(mark, UNREAD)) {
            return false;
        }
        CrumpledMemo.read = false;
        if (attempt > 0 || heldId(SV_ITEM.CRUMPLED_SCROLL.id) === 0) {
            CrumpledMemo.refused = true;
            log('the wire wants the crumpled scroll read; fetching it from the bank or the old sacks');
            return false;
        }
        log('the wire wants the crumpled scroll read; reading it again');
        if (!(await readScroll(SV_ITEM.CRUMPLED_SCROLL.id)(log))) {
            return false;
        }
    }
    return false;
}

/** Refused until the carved doors have been searched, whatever the Crafting level. */
export function craftBoneKey(log: (m: string) => void): Promise<boolean> {
    return useItemOnItem(SV_ITEM.CHISEL.id, SV_ITEM.BONE_SHARD.id, SV_ITEM.BONE_KEY.id, log);
}

/** The quest ends by laying Rashiliyia beside her son on the Bervirius dolmen. */
export async function deliverCorpse(log: (m: string) => void): Promise<boolean> {
    if (!(await enterBerviriusTomb(log))) {
        return false;
    }
    return useOnLoc(
        SV_ITEM.RASH_CORPSE.id,
        { name: SV_LOC.BERVIRIUS_DOLMEN, near: SV_TILE.BERVIRIUS_DOLMEN },
        [],
        () => Quests.status(SHILO_QUEST) === 'complete',
        log
    );
}
