import { MiniMenuAction } from '#/client/shell/MiniMenuAction.js';

import { actions } from '../adapter/ClientAdapter.js';

const NPC_OPS = [MiniMenuAction.OP_NPC1, MiniMenuAction.OP_NPC2, MiniMenuAction.OP_NPC3, MiniMenuAction.OP_NPC4, MiniMenuAction.OP_NPC5];
const PLAYER_OPS = [MiniMenuAction.OP_PLAYER1, MiniMenuAction.OP_PLAYER2, MiniMenuAction.OP_PLAYER3, MiniMenuAction.OP_PLAYER4, MiniMenuAction.OP_PLAYER5];
const LOC_OPS = [MiniMenuAction.OP_LOC1, MiniMenuAction.OP_LOC2, MiniMenuAction.OP_LOC3, MiniMenuAction.OP_LOC4, MiniMenuAction.OP_LOC5];
const OBJ_OPS = [MiniMenuAction.OP_OBJ1, MiniMenuAction.OP_OBJ2, MiniMenuAction.OP_OBJ3, MiniMenuAction.OP_OBJ4, MiniMenuAction.OP_OBJ5];
const HELD_OPS = [MiniMenuAction.OP_HELD1, MiniMenuAction.OP_HELD2, MiniMenuAction.OP_HELD3, MiniMenuAction.OP_HELD4, MiniMenuAction.OP_HELD5];
const INV_BUTTONS = [MiniMenuAction.INV_BUTTON1, MiniMenuAction.INV_BUTTON2, MiniMenuAction.INV_BUTTON3, MiniMenuAction.INV_BUTTON4, MiniMenuAction.INV_BUTTON5];

function select(useObjId: number, useSlot: number, useComId: number): boolean {
    return actions.menuAction(MiniMenuAction.USEHELD_START, useObjId, useSlot, useComId);
}

/**
 * Every action the bot can send, as the client's own menu options.
 * @see docs/decisions/architecture.md#interact-to-packet
 */
export const Input = {
    interactNpc(index: number, op: number): boolean {
        return actions.menuAction(NPC_OPS[op - 1], index, 0, 0);
    },

    interactPlayer(index: number, op: number): boolean {
        return actions.menuAction(PLAYER_OPS[op - 1], index, 0, 0);
    },

    interactLoc(lx: number, lz: number, typecode: number, op: number): boolean {
        return actions.menuAction(LOC_OPS[op - 1], typecode, lx, lz);
    },

    takeObj(lx: number, lz: number, objId: number, op: number): boolean {
        return actions.menuAction(OBJ_OPS[op - 1], objId, lx, lz);
    },

    heldOp(objId: number, slot: number, comId: number, op: number): boolean {
        return actions.menuAction(HELD_OPS[op - 1], objId, slot, comId);
    },

    invButton(objId: number, slot: number, comId: number, op: number): boolean {
        return actions.menuAction(INV_BUTTONS[op - 1], objId, slot, comId);
    },

    useItemOnLoc(useObjId: number, useSlot: number, useComId: number, lx: number, lz: number, typecode: number): boolean {
        return select(useObjId, useSlot, useComId) && actions.menuAction(MiniMenuAction.USEHELD_ONLOC, typecode, lx, lz);
    },

    useItemOnNpc(useObjId: number, useSlot: number, useComId: number, index: number): boolean {
        return select(useObjId, useSlot, useComId) && actions.menuAction(MiniMenuAction.USEHELD_ONNPC, index, 0, 0);
    },

    useItemOnObj(useObjId: number, useSlot: number, useComId: number, targetObjId: number, lx: number, lz: number): boolean {
        return select(useObjId, useSlot, useComId) && actions.menuAction(MiniMenuAction.USEHELD_ONOBJ, targetObjId, lx, lz);
    },

    useItemOnItem(useObjId: number, useSlot: number, useComId: number, targetObjId: number, targetSlot: number, targetComId: number): boolean {
        return select(useObjId, useSlot, useComId) && actions.menuAction(MiniMenuAction.USEHELD_ONHELD, targetObjId, targetSlot, targetComId);
    },

    castOnNpc(spellComId: number, index: number): boolean {
        return actions.menuAction(MiniMenuAction.TGT_BUTTON, 0, 0, spellComId) && actions.menuAction(MiniMenuAction.TGT_NPC, index, 0, 0);
    },

    castOnLoc(spellComId: number, lx: number, lz: number, typecode: number): boolean {
        return actions.menuAction(MiniMenuAction.TGT_BUTTON, 0, 0, spellComId) && actions.menuAction(MiniMenuAction.TGT_LOC, typecode, lx, lz);
    },

    castOnObj(spellComId: number, lx: number, lz: number, objId: number): boolean {
        return actions.menuAction(MiniMenuAction.TGT_BUTTON, 0, 0, spellComId) && actions.menuAction(MiniMenuAction.TGT_OBJ, objId, lx, lz);
    },

    castOnItem(spellComId: number, itemId: number, itemSlot: number, itemComId: number): boolean {
        return actions.menuAction(MiniMenuAction.TGT_BUTTON, 0, 0, spellComId) && actions.menuAction(MiniMenuAction.TGT_HELD, itemId, itemSlot, itemComId);
    },

    walk(lx: number, lz: number): boolean {
        return actions.walkTo(lx, lz);
    },

    continueDialog(): boolean {
        return actions.continueDialog();
    }
};
