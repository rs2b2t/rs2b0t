import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { customStep, prepareItem } from '../../engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { promptLoc } from '../../exec/prompts.js';
import { inMortton, SM_ID, SM_LOC, SM_LOC_ID, SM_NAME, SM_STAGE, SM_TILE } from './areas.js';

/** What the table says to a character that has had its herbs. */
const NOTHING_LEFT = /search the table but find nothing/i;

// Why: the table hands out its 3 herbs once per character and the client is never told whether it has, so its answer is kept for the session.
const emptied = new Set<string>();

/** Whether the smashed table is known to have nothing left for this character. */
function tableEmpty(): boolean {
    return emptied.has(Game.myName() ?? '');
}

// Why: the nearest bank is 200 tiles north through Mort Myre, and the table holds a tarromin for each of the 2 serums.
/** Whether the player stands in town with the table's herbs still to be had. */
export function herbsAtHand(snap: QuestSnapshot, stage: number): boolean {
    return stage < SM_STAGE.MADE_SERUM && inMortton(snap.tile) && !tableEmpty();
}

/** The tarromin for the serums still to brew: off the smashed table, or asked for by name once it is empty. */
export function tableHerbs(serums: number): QuestStep {
    return tableEmpty()
        ? { ...prepareItem(SM_NAME.TARROMIN, serums), reason: `the smashed table has no herbs left: ${serums} Tarromin wanted in the bank` }
        : customStep('search the smashed table for herbs', searchTable);
}

/** Search the smashed table for the 2 tarromin the serums need. */
async function searchTable(log: (m: string) => void): Promise<boolean> {
    const before = Inventory.countById(SM_ID.UNID_TARROMIN);
    const mark = GameMessages.mark();
    const found = await promptLoc({
        name: SM_LOC.TABLE,
        op: 'Search',
        near: SM_TILE.TABLE,
        id: SM_LOC_ID.TABLE,
        within: 8,
        expect: () => Inventory.countById(SM_ID.UNID_TARROMIN) > before,
        expectMs: 15_000,
        refused: NOTHING_LEFT
    }, log);
    const name = Game.myName();
    if (name && GameMessages.sawSince(mark, NOTHING_LEFT)) {
        log('the smashed table has already given this character its herbs');
        emptied.add(name);
    }
    await Modals.closeIfOpen();
    return found;
}
