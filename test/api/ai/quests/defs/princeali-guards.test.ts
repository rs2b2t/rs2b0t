import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { PA_ITEM } from '#/bot/api/ai/quests/defs/princeali/areas.js';
import { guardRations, needsCover } from '#/bot/api/ai/quests/defs/princeali/guards.js';
import { princeali } from '#/bot/api/ai/quests/defs/princeali/index.js';
import { decideJailbreak } from '#/bot/api/ai/quests/defs/princeali/jailbreak.js';
import { PRINCE_STAGE } from '#/bot/api/ai/quests/defs/princeali/journal.js';
import { takeKeyPrint } from '#/bot/api/ai/quests/defs/princeali/key.js';
import { questFoodRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { QUEST_RATIONS } from '#/bot/api/ai/quests/food.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { knownDangerZone } from '#/bot/event/webwalk/data/dangerZones.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName, talkTarget } from '../../../../lib/questSteps.js';

afterEach(() => mock.restore());

const I = PA_ITEM;
const S = PRINCE_STAGE;
const LOBSTER = 379;
const GUARD = 917;

const KIT: [number, number][] = [
    [I.BLOND_WIG.id, 1], [I.PINK_SKIRT.id, 1], [I.PASTE.id, 1], [I.PRINCE_KEY.id, 1], [I.ROPE.id, 2]
];

function at(stage: number, combatLevel: number | undefined, invIds: [number, number][] = [], bankIds: [number, number][] = [], freeSlots = 12): QuestSnapshot {
    return {
        journal: 'inProgress', inv: new Map(), invIds: new Map(invIds), worn: new Set(), wornIds: new Set(), noProgress: 0, bankCoins: 0,
        bank: new Map(), bankIds: new Map(bankIds), bankKnown: true, stage, progress: { stage, flags: new Set() }, combatLevel, freeSlots
    };
}

describe('who the jail guards change the quest for', () => {
    const clay: [number, number][] = [[I.SOFT_CLAY.id, 1]];
    const beers: [number, number][] = [[I.BEER.id, 3]];

    test('an account above the level the walker keeps off them talks to Lady Keli and Joe as before', () => {
        const line = knownDangerZone('draynor-jail-guards')!.avoidAtOrBelowCombat!;
        expect(needsCover(line)).toBe(true);
        expect(needsCover(line + 1)).toBe(false);
        expect(needsCover(undefined)).toBe(false);
        expect(talkTarget(takeKeyPrint(at(S.SPOKEN_OSMAN, 51, clay))!)).toBe('Lady Keli');
        expect(talkTarget(decideJailbreak(at(S.PREP_FINISHED, 51, beers)))).toBe('Joe');
        expect(guardRations(at(S.GUARD_DRUNK, 51, [], [[LOBSTER, 100]]))).toBeNull();
    });

    test('a low one shuts itself in for both talks', () => {
        expect(customName(takeKeyPrint(at(S.SPOKEN_OSMAN, 20, clay))!)).toContain("Lady Keli's key");
        expect(customName(decideJailbreak(at(S.PREP_FINISHED, 20, beers)))).toContain('Joe');
    });

    test('a low one takes food along when the bank has some', () => {
        for (const [stage, pack] of [[S.PREP_FINISHED, beers], [S.GUARD_DRUNK, KIT]] as const) {
            expect(decideJailbreak(at(stage, 20, [...pack], [[LOBSTER, 100]])))
                .toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 8 }] });
            expect(decideJailbreak(at(stage, 20, [...pack])).kind).toBe('custom');
            expect(decideJailbreak(at(stage, 20, [...pack, [LOBSTER, 3]], [[LOBSTER, 100]])).kind).toBe('custom');
        }
        expect(takeKeyPrint(at(S.SPOKEN_OSMAN, 20, clay, [[LOBSTER, 100]]))?.kind).toBe('withdraw');
    });

    test('food is fitted into the room there is and never fetched while Lady Keli sits tied', () => {
        expect(guardRations(at(S.GUARD_DRUNK, 20, [], [[LOBSTER, 100]], 4))).toMatchObject({ items: [{ qty: 3 }] });
        expect(guardRations(at(S.GUARD_DRUNK, 20, [], [[LOBSTER, 100]], 1))).toBeNull();
        expect(decideJailbreak(at(S.TIED_KELI, 20, KIT, [[LOBSTER, 100]])).kind).toBe('custom');
    });

    test('whatever food was drawn is eaten, and nothing the quest needs is', () => {
        const foods = princeali.sustain?.foods ?? [];
        const parts: string[] = Object.values(PA_ITEM).map(item => item.name);
        expect(QUEST_RATIONS.filter(food => !foods.includes(food))).toEqual([]);
        expect(foods.filter(food => parts.includes(food))).toEqual([]);
    });

    test('nobody is sent to make food for this quest', () => {
        expect(questFoodRequest(princeali, 'Lobster')).toBeUndefined();
    });
});

interface House {
    now: number;
    doorOpen: boolean;
    pack: { id: number; count: number }[];
    /** Talks and boxes that a guard's blow still cuts short. */
    blows: number;
    ropeUses: number;
    keliHere: boolean;
    talks: { npc: string; doorOpen: boolean }[];
    chat: null | 'keli' | 'rope';
}

function house(over: Partial<House> = {}): House {
    const w: House = { now: 0, doorOpen: true, pack: [], blows: 0, ropeUses: 0, keliHere: true, talks: [], chat: null, ...over };
    let here = new Tile(3128, 3250, 0);
    const has = (id: number) => w.pack.find(item => item.id === id && item.count > 0);
    const take = (id: number, n = 1) => { const item = has(id); if (item) item.count -= n; };
    const door = {
        tile: () => new Tile(3128, 3247, 0),
        interact: async () => { w.doorOpen = false; return true; }
    };
    const keli = { name: 'Lady Keli', id: 919, tile: () => new Tile(3127, 3244, 0), distance: () => 1, actions: () => ['Talk-to'], targetsMe: () => false };
    const query = (rows: () => { name?: string; id?: number }[]): object => ({
        name: (name: string) => query(() => rows().filter(row => row.name === undefined || row.name === name)),
        action: (op: string) => query(() => rows().filter(() => op !== 'Close' || w.doorOpen)),
        within: () => query(rows),
        where: (test: (row: never) => boolean) => query(() => rows().filter(row => test(row as never))),
        nearest: () => rows()[0] ?? null
    });
    spyOn(Game, 'tile').mockImplementation((() => here) as never);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Skills, 'effective').mockReturnValue(20);
    spyOn(Skills, 'level').mockReturnValue(20);
    spyOn(Traversal, 'walkResilient').mockImplementation((async (dest: Tile) => { here = dest; return true; }) as never);
    spyOn(Reachability, 'probeable').mockReturnValue(false);
    spyOn(Locs, 'query').mockImplementation((() => query(() => [door as never])) as never);
    spyOn(Npcs, 'query').mockImplementation((() => query(() => w.keliHere ? [keli as never] : [])) as never);
    spyOn(Npcs, 'all').mockReturnValue([]);
    spyOn(Inventory, 'items').mockImplementation((() => w.pack.filter(item => item.count > 0).map(item => ({
        ...item,
        useOn: async () => { w.ropeUses++; w.chat = 'rope'; return true; }
    }))) as never);
    spyOn(Reach, 'entityOp').mockImplementation((async (o: { what: string }) => {
        w.talks.push({ npc: o.what, doorOpen: w.doorOpen });
        w.chat = 'keli';
        return 'done';
    }) as never);
    // Why: a blow shuts the chat before the page is read; a page that is read does what the script behind it does.
    spyOn(ChatDialog, 'isOpen').mockImplementation(() => {
        if (w.chat !== null && w.blows > 0) { w.blows--; w.chat = null; }
        return w.chat !== null;
    });
    spyOn(ChatDialog, 'canContinue').mockImplementation(() => w.chat !== null && w.blows === 0);
    spyOn(ChatDialog, 'options').mockReturnValue([]);
    spyOn(ChatDialog, 'continue').mockImplementation(async () => {
        if (w.chat === 'keli') { take(I.SOFT_CLAY.id); w.pack.push({ id: I.KEY_PRINT.id, count: 1 }); }
        if (w.chat === 'rope') { take(I.ROPE.id); w.keliHere = false; }
        w.chat = null;
        return true;
    });
    spyOn(performance, 'now').mockImplementation(() => w.now);
    spyOn(Execution, 'delayTicks').mockImplementation((async (ticks: number) => { w.now += ticks * 600; }) as never);
    spyOn(Execution, 'delayUntil').mockImplementation((async (cond: () => boolean, ms = 0) => {
        const end = w.now + ms;
        while (!cond() && w.now < end) w.now += 200;
        return cond();
    }) as never);
    return w;
}

async function run(step: QuestStep | null): Promise<boolean> {
    if (step?.kind !== 'custom') throw new Error(`expected a custom step, got ${step?.kind}`);
    return step.run(() => {});
}

describe('inside the jail house', () => {
    test("a low account talks behind the shut door, and again when a guard's blow cut the talk short", async () => {
        const w = house({ pack: [{ id: I.SOFT_CLAY.id, count: 1 }], blows: 1 });
        expect(await run(takeKeyPrint(at(S.SPOKEN_OSMAN, 20, [[I.SOFT_CLAY.id, 1]])))).toBe(true);
        expect(w.talks.length).toBe(2);
        expect(w.talks.every(talk => !talk.doorOpen)).toBe(true);
        expect(w.pack.some(item => item.id === I.KEY_PRINT.id)).toBe(true);
    });

    test('the rope is tried again at once when a blow shuts its box, and Lady Keli ends up tied', async () => {
        const w = house({ pack: [{ id: I.ROPE.id, count: 2 }], blows: 3 });
        await run(decideJailbreak(at(S.GUARD_DRUNK, 20, KIT)));
        expect(w.keliHere).toBe(false);
        expect(w.ropeUses).toBeGreaterThan(1);
        expect(w.ropeUses).toBeLessThanOrEqual(6);
        expect(w.doorOpen).toBe(false);
    });

    test('a strong account uses its rope once a pass and leaves the door as it is', async () => {
        const w = house({ pack: [{ id: I.ROPE.id, count: 2 }], blows: 1 });
        await run(decideJailbreak(at(S.GUARD_DRUNK, 80, KIT)));
        expect(w.ropeUses).toBe(1);
        expect(w.doorOpen).toBe(true);
    });
});

test('the guards of the content are the ones the module names', async () => {
    const { NPC_COMBAT_DB } = await import('#/bot/data/npccombatdb.js') as unknown as { NPC_COMBAT_DB: Record<number, { npc: string }> };
    expect(NPC_COMBAT_DB[GUARD]?.npc).toBe('jailguard');
});
