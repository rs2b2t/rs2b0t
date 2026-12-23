// docs/QUESTS.md
import { customStep, journalStep, talkTo, waitStep } from '../../engine/questSteps.js';
import { questRecord } from '../../data/quests.js';
import { bankedId, heldId as held } from '../../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import {
    BAILEY,
    CAROLINE,
    HOLGART_LAND,
    JIMINUA_SHOP,
    KHAZARD_SHOP,
    SS_ITEM,
    SS_OBJ,
    SS_TILE,
    onIsland,
    onPlatform
} from './areas.js';
import { SS_STAGE, readSeaSlugProgress } from './journal.js';
import { callKennith, climbTo, findKent, openPanelAndCall, rotateCrane, rubSticks, sailTo } from './legs.js';

const PASTE_GP = 1000;
const TORCH_GP = 10;
const TOOLS = ['torch', 'damp sticks', 'dry sticks', 'broken glass', 'swamp paste', 'coins'];

function sailStep(): QuestStep {
    return { kind: 'custom', name: 'sail to the fishing platform', run: log => sailTo('platform', log) };
}

function ashoreStep(why: string): QuestStep {
    return { kind: 'custom', name: `sail ashore for ${why}`, run: log => sailTo('mainland', log) };
}

/** Pack slots the torch's makings still want: the torch, then a damp stick and the glass until the sticks are dry. */
function torchRoom(snap: QuestSnapshot): number {
    const torch = held(snap, SS_OBJ.TORCH_LIT) + held(snap, SS_OBJ.TORCH_UNLIT) > 0 ? 0 : 1;
    if (held(snap, SS_OBJ.DRY_STICKS) > 0) {
        return torch;
    }
    return torch + (held(snap, SS_OBJ.DAMP_STICKS) > 0 ? 0 : 1) + (held(snap, SS_OBJ.BROKEN_GLASS) > 0 ? 0 : 1);
}

// Why: Bailey hands a torch over from stage 6 to 9 only, and Jiminua's Jungle Store stocks unlit ones; lit or unlit, both are named "Torch".

/** A torch from the bank, else Jiminua's counter, for an account Bailey will no longer give one. */
function sourceTorch(snap: QuestSnapshot): QuestStep {
    if (snap.bankKnown !== true) {
        return { kind: 'scanBank' };
    }
    for (const id of [SS_OBJ.TORCH_LIT, SS_OBJ.TORCH_UNLIT]) {
        if (bankedId(snap, id) > 0) return { kind: 'withdraw', items: [{ name: 'Torch', id, qty: 1 }] };
    }
    return { kind: 'buy', item: 'Torch', qty: 1, shop: JIMINUA_SHOP, estGp: TORCH_GP };
}

export function sourcePaste(snap: QuestSnapshot): QuestStep | null {
    if (held(snap, SS_OBJ.SWAMP_PASTE) > 0) {
        return null;
    }
    if (snap.bankKnown !== true) {
        return { kind: 'scanBank' };
    }
    if ((snap.bank?.get(SS_ITEM.SWAMP_PASTE.toLowerCase()) ?? 0) > 0) {
        return { kind: 'withdraw', items: [{ name: SS_ITEM.SWAMP_PASTE, qty: 1 }] };
    }
    return { kind: 'buy', item: SS_ITEM.SWAMP_PASTE, qty: 1, shop: KHAZARD_SHOP, estGp: PASTE_GP };
}

export function torchStep(snap: QuestSnapshot): QuestStep {
    const offshore = onPlatform(snap.tile) || onIsland(snap.tile);
    const noTorch = held(snap, SS_OBJ.TORCH_LIT) + held(snap, SS_OBJ.TORCH_UNLIT) === 0;
    const replaceTorch = noTorch && snap.stage === SS_STAGE.NEED_KENNITH_PATH;
    if (replaceTorch && offshore) {
        return ashoreStep('a torch Bailey no longer hands over');
    }
    // Why: every grab on the deck waits forever on a full pack, and the platform has no bank, so the room is made ashore; a banked torch's withdraw needs it too.
    if ((snap.freeSlots ?? 28) < torchRoom(snap)) {
        return offshore ? ashoreStep("room for the torch's makings") : { kind: 'deposit', keep: TOOLS };
    }
    if (replaceTorch) {
        return sourceTorch(snap);
    }
    if (!onPlatform(snap.tile)) {
        return sailStep();
    }
    if (snap.tile && snap.tile.level !== 0) {
        return { kind: 'custom', name: 'climb down to the lower deck', run: log => climbTo(0, log) };
    }
    if (noTorch) {
        return talkTo(BAILEY);
    }
    if (held(snap, SS_OBJ.DRY_STICKS) > 0) {
        return customStep('rub the dry sticks together', rubSticks);
    }
    if (held(snap, SS_OBJ.DAMP_STICKS) === 0) {
        return { kind: 'grabGround', item: SS_ITEM.DAMP_STICKS, anchor: SS_TILE.DAMP_STICKS_SPAWN, waitIfMissing: true };
    }
    if (held(snap, SS_OBJ.BROKEN_GLASS) === 0) {
        return { kind: 'grabGround', item: SS_ITEM.BROKEN_GLASS, anchor: SS_TILE.BROKEN_GLASS_SPAWN, waitIfMissing: true };
    }
    return {
        kind: 'useOn',
        item: SS_ITEM.BROKEN_GLASS,
        targetKind: 'item',
        target: SS_ITEM.DAMP_STICKS,
        anchor: SS_TILE.BROKEN_GLASS_SPAWN,
        product: SS_ITEM.DRY_STICKS
    };
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') { return talkTo(CAROLINE); }

    const progress = snap.progress;
    if (progress === undefined) { return waitStep('Sea Slug journal stage unavailable'); }
    const stage = progress.stage;

    if (stage === SS_STAGE.NOT_STARTED) { return talkTo(CAROLINE); }
    if (stage === SS_STAGE.STARTED) { return talkTo(HOLGART_LAND); }
    if (stage === SS_STAGE.SPOKEN_HOLGART) { return sourcePaste(snap) ?? talkTo(HOLGART_LAND); }
    if (stage === SS_STAGE.BOAT_REPAIRED) {
        return customStep('call to Kennith behind the crates', callKennith);
    }
    if (stage === SS_STAGE.SPOKEN_KENNITH || stage === SS_STAGE.SAILED_KENT) {
        return customStep('find Kent on the island', findKent);
    }

    // Why: only the ladder asks for the lit torch; Kennith, the panel and the crane don't, so an account already upstairs goes on without one.
    const litTorch = held(snap, SS_OBJ.TORCH_LIT) > 0;
    const upstairs = onPlatform(snap.tile) && snap.tile?.level === 1;
    if (stage === SS_STAGE.SPOKEN_KENT || (stage <= SS_STAGE.NEED_KENNITH_PATH && stage >= SS_STAGE.LIT_TORCH && !litTorch && !upstairs)) {
        return torchStep(snap);
    }

    if (stage === SS_STAGE.LIT_TORCH) {
        return customStep('show Kennith the lit torch', callKennith);
    }
    if (stage === SS_STAGE.KENNITH_NEED_ESCAPE || stage === SS_STAGE.PANEL_OPENED) {
        return customStep('kick the panel open and call Kennith through', openPanelAndCall);
    }
    if (stage === SS_STAGE.NEED_KENNITH_PATH) {
        return customStep('swing the crane over to Kennith', rotateCrane);
    }
    if (stage === SS_STAGE.SAVED_KENNITH) {
        if (onPlatform(snap.tile) || onIsland(snap.tile)) {
            return { kind: 'custom', name: 'sail back to the Ardougne shore', run: log => sailTo('mainland', log) };
        }
        return talkTo(CAROLINE);
    }
    return waitStep(`unhandled Sea Slug stage ${stage}`);
}

export const seaslug: QuestModule = {
    record: questRecord('seaslug'),
    bank: SS_TILE.BANK,
    tools: TOOLS,
    readProgress: readSeaSlugProgress,
    decide
};
