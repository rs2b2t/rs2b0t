// docs/reference/quest-death-guard.md#the-dropped-pile
import type { WorldTile } from '../../../../adapter/ClientAdapter.js';
import { Navigator } from '../../../../event/webwalk/Navigator.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Skills } from '../../../skills/Skills.js';
import { NAV_PURE_WALK, Traversal } from '../../../walking/Traversal.js';
import { PILE_MS, type DeathPile, type PileItem } from '../engine/deathPile.js';

/** Share of hitpoints below which the rest of the pile is left, as whatever killed the account may still stand there. */
const LEAVE_BELOW_HP = 0.5;
const TAKE_MS = 4000;

/** Tiles of path from one place to another without a teleport, or null when no walk leads there. */
export async function pathTiles(from: WorldTile, to: WorldTile): Promise<number | null> {
    const path = await Navigator.findPath(from, to, NAV_PURE_WALK);
    return path.ok ? path.cost : null;
}

function lying(id: number, tile: WorldTile) {
    return GroundItems.query().where(item => item.id === id && item.tile().equals(tile)).nearest();
}

async function takeAll(item: PileItem, tile: WorldTile, stop: () => boolean): Promise<number> {
    const start = Inventory.countById(item.id);
    while (!stop() && Inventory.countById(item.id) - start < item.count) {
        const drop = lying(item.id, tile);
        const before = Inventory.countById(item.id);
        if (!drop || !(await drop.interact('Take'))) break;
        if (!(await Execution.delayUntil(() => Inventory.countById(item.id) > before, TAKE_MS))) break;
    }
    return Inventory.countById(item.id) - start;
}

async function wearAgain(worn: readonly PileItem[]): Promise<void> {
    for (const { id } of worn) {
        const item = Inventory.items().find(held => held.id === id);
        const op = item?.actions().find(action => /^(?:wield|wear|equip)$/i.test(action));
        if (!item || !op || !(await item.interact(op))) continue;
        await Execution.delayUntil(() => Equipment.items().some(piece => piece.id === id), TAKE_MS);
    }
}

/** Runs back to a death pile, picks it up in the given order and puts the gear back on; true when something was saved. */
export async function fetchDeathPile(pile: DeathPile, wanted: readonly PileItem[], log: (m: string) => void): Promise<boolean> {
    const left = (): number => pile.at + PILE_MS - Date.now();
    if (!(await Traversal.walkResilient(pile.tile, { ...NAV_PURE_WALK, radius: 1, attempts: 2, timeoutMs: Math.max(1000, left()), log }))) {
        log('could not get back to the pile in time');
        return false;
    }
    const stop = (): boolean => left() <= 0 || EventSignal.pending() || Skills.hpFraction() < LEAVE_BELOW_HP;
    const saved: string[] = [];
    for (const item of wanted) {
        if (stop()) break;
        const got = await takeAll(item, pile.tile, stop);
        if (got > 0) saved.push(`${got} ${item.name ?? `obj ${item.id}`}`);
    }
    await wearAgain(pile.worn);
    log(saved.length > 0 ? `took back ${saved.join(', ')}` : 'the pile was gone');
    return saved.length > 0;
}
