import { afterEach, beforeEach, expect, test } from 'bun:test';
import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import Tile from '#/bot/geometry/Tile.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { Input } from '#/bot/input/Input.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { ARENA_COVER } from '#/bot/api/ai/quests/strikeCombat.js';
import { FA_FIGHT, runFight } from '#/bot/api/ai/quests/defs/fightarena/fights.js';
import { fightWithRelease } from '#/bot/api/ai/quests/defs/fightarena/legs.js';
import { FA_NPC } from '#/bot/api/ai/quests/defs/fightarena/areas.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

let restore: (() => void)[];
let here: Tile;
let tick: number;
let walks: number;
let npcs: () => NpcSnapshot[];

function scorpion(x: number, z: number): NpcSnapshot {
    const tile = { x, z, level: 0 };
    return { index: 1, id: FA_NPC.SCORPION, name: 'Khazard Scorpion', anim: -1, level: 44,
        size: 2, tile, networkTile: tile, distance: 12, ops: ['Attack'], inCombat: false,
        health: 0, totalHealth: 0, faceEntity: -1 };
}

beforeEach(() => {
    here = ARENA_COVER;
    tick = 0;
    walks = 0;
    npcs = () => [scorpion(2602, 3166)];
    restore = [
        stubProps(reader, { npcs: () => npcs(), serverTile: () => here }),
        stubProps(Game, { tile: () => here, tick: () => tick, autoRetaliateOn: () => false,
            setAutoRetaliate: () => true, inCombat: () => false }),
        stubProps(reader, { equipment: () => [], inventorySize: () => 28, bankComId: () => -1, inventory: () => [
            { id: 558, name: 'Mind rune', count: 150, slot: 0, comId: 3214, ops: [] },
            { id: 556, name: 'Air rune', count: 300, slot: 1, comId: 3214, ops: [] }
        ] }),
        stubProps(Autocast, { armed: () => false }),
        stubProps(Skills, { level: () => 1, effective: () => 1 }),
        stubProps(Prayer, { active: () => false }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Sustain, { run: async () => {} }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false }),
        stubProps(Reachability, { lineOfSight: () => false }),
        stubProps(Execution, {
            delayTicks: async n => { tick += n; },
            delayUntil: async condition => condition(),
            delayUntilTicks: async (condition, n) => {
                if (condition()) return true;
                tick += n;
                return condition();
            }
        }),
        stubProps(Traversal, { walkResilient: async tile => {
            here = new Tile(tile.x, tile.z, tile.level);
            tick += 5;
            walks++;
            return true;
        } })
    ];
});

afterEach(() => { for (const undo of restore.reverse()) undo(); });

test('the ogre fight reaches cover and casts with a full pack and equipped arrows', async () => {
    here = new Tile(2603, 3155, 0);
    const ogre = { ...scorpion(2602, 3167), id: FA_NPC.OGRE, name: 'Khazard Ogre' };
    const pack = reader.inventory();
    for (const id of [995, 3848, 3841, 279, 284, 1127, 423, 430, 1079, 285, 3105, 1303,
        ...Array<number>(8).fill(385), 426, 1506, 76, 74, 75, 428]) {
        pack.push({ id, name: String(id), count: id === 995 ? 995 : 1, slot: pack.length, comId: 3214, ops: [] });
    }
    const worn = [
        { id: 1478, name: 'Amulet of accuracy', count: 1, slot: 2 },
        { id: 1393, name: 'Fire battlestaff', count: 1, slot: 3 },
        { id: 890, name: 'Adamant arrow', count: 197, slot: 13 }
    ].map(item => ({ ...item, comId: 1688, ops: ['Remove'] }));
    const removals: number[] = [];
    const casts: string[] = [];
    // Why: the first cast calls the ogre round to the rock, and the two after it are the fight.
    npcs = () => casts.length < 3 ? [{ ...ogre, faceEntity: casts.length > 0 ? 32769 : -1 }] : [];
    restore.push(
        stubProps(reader, { inventory: () => pack, equipment: () => worn, selfSlot: () => 1 }),
        stubProps(Input, { invButton: id => { removals.push(id); return !Inventory.isFull(); } }),
        stubProps(Skills, { effective: () => 30 }),
        stubProps(Reachability, { lineOfSight: () => true }),
        stubProps(Game, { castOnNpc: async spell => {
            casts.push(spell);
            pack[0]!.count--;
            pack[1]!.count -= 2;
            return true;
        } })
    );
    expect(Inventory.isFull()).toBe(true);
    const log: string[] = [];
    const won = await fightWithRelease(FA_FIGHT.ogre, FA_NPC.JEREMY_ARENA, line => log.push(line));
    expect(won, log.join('\n')).toBe(true);
    expect(removals).toEqual([]);
    expect(here).toEqual(ARENA_COVER);
    expect(casts).toEqual(['Fire Strike', 'Fire Strike', 'Fire Strike']);
});

test('a beast returning to its cage during a fight requests release instead of repeating the lure', async () => {
    let reads = 0;
    npcs = () => [++reads === 1 ? scorpion(2602, 3166) : scorpion(2609, 3160)];
    expect(await runFight({ ...FA_FIGHT.scorpion, guard: 2 }, () => {})).toBe('unengaged');
    expect(walks).toBe(0);
});

test('long lure walks count toward the fight tick budget', async () => {
    expect(await runFight({ ...FA_FIGHT.scorpion, guard: 20 }, () => {})).toBe('stuck');
    expect(walks).toBe(4);
});

test('a visible caged beast cannot satisfy the post-dialogue release wait', async () => {
    npcs = () => [scorpion(2609, 3160)];
    const observations: boolean[] = [];
    restore.push(
        stubProps(Reach, { entityOp: async () => 'done' as const }),
        stubProps(Execution, { delayUntil: async (condition, timeout) => {
            const ready = condition();
            if (timeout === 20_000) observations.push(ready);
            return ready;
        } })
    );
    expect(await fightWithRelease(FA_FIGHT.scorpion, FA_NPC.JUSTIN, () => {})).toBe(false);
    expect(observations).toEqual([false]);
    expect(walks).toBe(0);
});
