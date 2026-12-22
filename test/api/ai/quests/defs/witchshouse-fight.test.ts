import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { EXPERIMENT_IDS } from '#/bot/api/ai/quests/defs/witchshouse/areas.js';
import { fightExperiment } from '#/bot/api/ai/quests/defs/witchshouse/garden.js';
import { EXPERIMENT_COVER, EXPERIMENT_TRAP, readyStrikes } from '#/bot/api/ai/quests/strikeCombat.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const CORNER = new Tile(2937, 3465, 0);
const SELF = 7;

let restore: (() => void)[];
let here: Tile;
let wolf: Tile;
let chasing: boolean;
let mind: number;
let casts: { spell: string; at: string }[];
let logs: string[];

const staff = (name: string, id: number) => new InvItem({ id, name, count: 1, slot: 3, comId: 1688, ops: [] });
const at = (tile: Tile): string => `${tile.x},${tile.z}`;

/** The wolf walks up beside the corner, then steps into it once the player stands under it. */
function step(): void {
    if (chasing) wolf = CORNER.equals(here) ? EXPERIMENT_TRAP : CORNER;
}

beforeEach(() => {
    here = new Tile(2935, 3461, 0);
    wolf = new Tile(2935, 3463, 0);
    chasing = false;
    mind = 150;
    casts = [];
    logs = [];
    restore = [
        stubProps(reader, {
            serverTile: () => here,
            selfSlot: () => SELF,
            npcs: () => [{ index: 1, id: EXPERIMENT_IDS[3]!, name: 'Witches experiment fourth form', anim: -1, level: 53, size: 1,
                tile: wolf, networkTile: wolf, distance: 2, ops: ['Attack'], inCombat: true, health: 50, totalHealth: 50,
                faceEntity: chasing ? 32768 + SELF : -1 }]
        }),
        stubProps(Reachability, { lineOfSight: () => true }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Autocast, { armed: () => false }),
        stubProps(Game, {
            tile: () => here, autoRetaliateOn: () => false, setAutoRetaliate: () => true,
            castOnNpc: async spell => {
                casts.push({ spell, at: at(here) });
                mind--;
                chasing = true;
                if (EXPERIMENT_COVER.equals(here)) GameMessages.record('You finally kill the shapeshifter once and for all.');
                return true;
            }
        }),
        stubProps(Inventory, { count: name => name === 'Mind rune' ? mind : 0 }),
        stubProps(Equipment, { items: () => [staff('Staff of air', 1381)] }),
        stubProps(Skills, { effective: () => 1 }),
        stubProps(Sustain, { run: async () => {} }),
        stubProps(Execution, { delayTicks: async () => { step(); }, delayUntilTicks: async condition => condition() }),
        stubProps(Traversal, { walkResilient: async tile => { here = new Tile(tile.x, tile.z, tile.level); return true; } }),
        stubProps(DirectNavigator, { walk: async tile => { here = new Tile(tile.x, tile.z, tile.level); return true; } })
    ];
});
afterEach(() => { for (const undo of restore.reverse()) undo(); });

const fight = () => fightExperiment(message => logs.push(message));

describe("Witch's House last experiment form", () => {
    test('a worn air staff alone lures the wolf and kills it from the corner', async () => {
        expect(await fight()).toBe(true);
        expect(casts).toEqual([
            { spell: 'Wind Strike', at: at(EXPERIMENT_TRAP) },
            { spell: 'Wind Strike', at: at(EXPERIMENT_COVER) }
        ]);
    });

    test('a wolf that already hunts the player is lured without a cast', async () => {
        chasing = true;
        expect(await fight()).toBe(true);
        expect(casts).toEqual([{ spell: 'Wind Strike', at: at(EXPERIMENT_COVER) }]);
    });

    test('a hunting wolf is still led to the corner when no Strike is left', async () => {
        chasing = true;
        restore.push(stubProps(Traversal, { walkResilient: async tile => { here = new Tile(tile.x, tile.z, tile.level); mind = 0; return true; } }));
        expect(await fight()).toBe(false);
        expect(here.equals(EXPERIMENT_COVER)).toBe(true);
        expect(casts).toEqual([]);
    });

    test('says why when no Strike can lure the wolf', async () => {
        restore.push(stubProps(Traversal, { walkResilient: async tile => { here = new Tile(tile.x, tile.z, tile.level); mind = 0; return true; } }));
        expect(await fight()).toBe(false);
        expect(logs.join('\n')).toContain('no Strike to lure the experiment with');
    });

    test('says why when no Strike is castable before the fight', async () => {
        restore.push(stubProps(Equipment, { items: () => [] }));
        expect(await readyStrikes(message => logs.push(message))).toBe(false);
        expect(logs.join('\n')).toContain('no Strike can be cast');
    });
});
