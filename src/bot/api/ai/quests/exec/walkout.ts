// docs/reference/quest-stranded.md
import type { WorldTile } from '../../../../adapter/ClientAdapter.js';
import { DirectNavigator } from '../../../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../../../event/webwalk/geometry/Reachability.js';
import { Navigator } from '../../../../event/webwalk/Navigator.js';
import { executeTeleportHop } from '../../../../event/webwalk/teleportExecute.js';
import { pickUnstickStep } from '../../../../event/webwalk/walkLadder.js';
import { nearestBanks } from '../../../bank/BankLocations.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { Game } from '../../../game/Game.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Skills } from '../../../skills/Skills.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import {
    MAX_POCKET_CHAIN, TELEPORT_SENDS, bankRouteVerdict, leftTile, payableTeleports, pocketAt,
    type BankRoute, type StrandLedger
} from '../engine/stranded.js';
import type { QuestModule, QuestPocket } from '../engine/types.js';

/** Banks asked for a path before a tile counts as stranded, nearest by air first. */
const BANK_PROBES = 6;

function packCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const item of Inventory.items()) {
        if (!item.name) continue;
        const key = item.name.toLowerCase();
        counts.set(key, (counts.get(key) ?? 0) + item.count);
    }
    return counts;
}

const SIDE_STEP_MS = 3000;

/** The live half of a walk-out: the planner's verdict on the banks, the declared ways out, and the teleport behind them. */
export const WalkOut = {
    /** Steps onto an open neighbouring tile, a different way round each time. */
    async sideStep(turn: number): Promise<void> {
        const here = Game.tile();
        const step = here && pickUnstickStep((dx, dz) => Reachability.canStep(here, { x: here.x + dx, z: here.z + dz, level: here.level }), (turn * 3) % 8);
        if (step) await DirectNavigator.walkTo({ x: here.x + step.dx, z: here.z + step.dz, level: here.level }, 0, SIDE_STEP_MS);
    },

    async bankRoute(from: WorldTile): Promise<BankRoute> {
        const answers: ({ ok: true } | { ok: false; reason: string })[] = [];
        for (const bank of nearestBanks(from).slice(0, BANK_PROBES)) {
            const path = await Navigator.findPath(from, bank.tile, { useTeleportCatalog: false, policy: { useTeleports: false } });
            answers.push(path.ok ? { ok: true } : { ok: false, reason: path.reason });
            if (path.ok || path.reason !== 'unreachable') break;
        }
        return bankRouteVerdict(answers);
    },

    /** Leaves each declared pocket in turn by its own way out; the tile the account ends on. */
    async leavePockets(modules: readonly QuestModule[], ledger: StrandLedger, from: WorldTile, log: (m: string) => void): Promise<WorldTile> {
        let here = from;
        for (let hop = 0; hop < MAX_POCKET_CHAIN; hop++) {
            const pocket = pocketAt(modules, here);
            if (!pocket || ledger.leaveHeld(pocket.name, here, Date.now())) break;
            log(`standing in ${pocket.name}, which no walk leaves: going out by its own way out`);
            const out = await pocket.leave(log);
            const now = Game.tile() ?? here;
            if (!out || pocket.contains(now)) {
                ledger.noteLeaveFailed(pocket.name, now, Date.now());
                log(`could not leave ${pocket.name}; its way out is not tried again from here for a while`);
                break;
            }
            ledger.clearLeave(pocket.name);
            here = now;
        }
        return here;
    },

    /** Sends the teleports the pack pays for, in turn, until one lands away from `from` and outside `pocket`. */
    async teleportOut(from: WorldTile, pocket: QuestPocket | null, log: (m: string) => void): Promise<boolean> {
        const worn = Equipment.items().flatMap(item => item.name ? [item.name] : []);
        const ways = payableTeleports({ items: packCounts(), magic: Skills.effective('magic'), worn, questDone: q => Quests.status(q) === 'complete', from },
            tile => pocket?.contains(tile) ?? false);
        if (ways.length === 0) {
            log('no teleport the pack pays for leaves from here');
            return false;
        }
        for (const dest of ways.slice(0, TELEPORT_SENDS)) {
            const landed = await executeTeleportHop({
                kind: 'teleport', teleportId: dest.teleportId, action: dest.family === 'spell' ? 'Cast' : 'Rub', locName: dest.label,
                locX: 0, locZ: 0, toTile: dest.to, toLevel: dest.to.level
            }, log);
            const now = Game.tile();
            if (landed && now && leftTile(from, now)) {
                log(`teleported out by ${dest.label}`);
                return true;
            }
        }
        return false;
    }
};
