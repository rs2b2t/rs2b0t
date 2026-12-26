import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide, piratestreasure } from '#/bot/api/ai/quests/defs/piratestreasure/index.js';
import { PT_ID, PT_STAGE } from '#/bot/api/ai/quests/defs/piratestreasure/areas.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import * as prompts from '#/bot/api/ai/quests/exec/prompts.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { pirateSnapshot } from './piratestreasure-snapshot.fixture.js';

const FUNDED: [number, number][] = [[PT_ID.COINS, 5000]];
const PORT_SARIM = { x: 3014, z: 3204, level: 0 };
const PLANTATION = { x: 2943, z: 3151, level: 0 };

const snap = (
    journal: QuestSnapshot['journal'],
    stage: number,
    flags: string[] = [],
    ids: [number, number][] = FUNDED,
    over: Partial<QuestSnapshot> = {}
): QuestSnapshot => pirateSnapshot({
    journal,
    inv: new Map(ids.map(([id, n]) => [String(id), n])),
    invIds: new Map(ids),
    bankCoins: 100_000,
    stage,
    progress: { stage, flags: new Set(flags) },
    bank: new Map([['coins', 100_000]]),
    tile: PORT_SARIM as QuestSnapshot['tile'],
    ...over
});

describe('pirate decide — guards', () => {
    test('complete is done and unknown waits', () => {
        expect(decide(snap('complete', PT_STAGE.COMPLETE)).kind).toBe('done');
        expect(decide(snap('unknown', PT_STAGE.NOT_STARTED)).kind).toBe('wait');
    });
    test('an unreadable journal waits rather than restarting the quest', () => {
        const s = snap('inProgress', PT_STAGE.FETCH_RUM);
        s.progress = undefined;
        s.stage = undefined;
        expect(decide(s).kind).toBe('wait');
    });
});

describe('pirate decide — the smuggle ladder', () => {
    test('not started talks to Frank with the treasure line', () => {
        const s = decide(snap('notStarted', PT_STAGE.NOT_STARTED));
        expect(s.kind === 'talk' && s.stop.npc).toBe('Redbeard Frank');
        expect(s.kind === 'talk' && s.stop.prefer[0]).toBe("I'm in search of treasure.");
    });
    test('need-rum with no apron buys the apron first', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['need-rum']));
        expect(s.kind === 'buy' && s.item).toBe('White apron');
    });
    test('need-rum with the apron held buys the rum at Zambo', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['need-rum'], [...FUNDED, [PT_ID.WHITE_APRON, 1]]));
        expect(s.kind === 'buy' && s.shop.npc).toBe('Zambo');
    });
    test('rum held but unemployed talks to Luthas', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['rum-held-unemployed'], [...FUNDED, [PT_ID.WHITE_APRON, 1], [PT_ID.RUM, 1]]));
        expect(s.kind === 'talk' && s.stop.npc).toBe('Luthas');
    });
    test('employed with the rum ships the crate', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['rum-held-employed'], [...FUNDED, [PT_ID.WHITE_APRON, 1], [PT_ID.RUM, 1]]));
        expect(s.kind === 'custom' && s.name).toMatch(/ship/i);
    });
    test('rum in the crate ships it', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['rum-in-crate'], [...FUNDED, [PT_ID.WHITE_APRON, 1]]));
        expect(s.kind === 'custom' && s.name).toMatch(/ship/i);
    });
    test('a full crate ships it', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['crate-full'], [...FUNDED, [PT_ID.WHITE_APRON, 1]]));
        expect(s.kind === 'custom' && s.name).toMatch(/ship/i);
    });
    test('shipped takes the job at Wydin', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['rum-shipped'], [...FUNDED, [PT_ID.WHITE_APRON, 1]]));
        expect(s.kind === 'talk' && s.stop.npc).toBe('Wydin');
    });
    test('store-job equips the apron before the door refuses it', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['store-job'], [...FUNDED, [PT_ID.WHITE_APRON, 1]]));
        expect(s.kind === 'equip' && s.item).toBe('White apron');
    });
    test('store-job with the apron worn searches the back room', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['store-job'], FUNDED, { wornIds: new Set([PT_ID.WHITE_APRON]) }));
        expect(s.kind === 'custom' && s.name).toMatch(/back room/i);
    });
    test('store-job on Karamja ships the crate rather than searching an empty back room', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['store-job'], FUNDED, {
            wornIds: new Set([PT_ID.WHITE_APRON]),
            tile: PLANTATION as QuestSnapshot['tile']
        }));
        expect(s.kind === 'custom' && s.name).toMatch(/ship/i);
    });
    test('rum in hand on the mainland goes back to Frank', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['rum-in-hand'], [...FUNDED, [PT_ID.RUM, 1]]));
        expect(s.kind === 'talk' && s.stop.npc).toBe('Redbeard Frank');
    });
    test('rum in hand on Karamja ships it rather than carrying it past the customs officer', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['rum-in-hand'], [...FUNDED, [PT_ID.RUM, 1]], {
            tile: PLANTATION as QuestSnapshot['tile']
        }));
        expect(s.kind === 'custom' && s.name).toMatch(/ship/i);
    });
    test('lost rum restarts the smuggle rather than parking', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['rum-lost'], [...FUNDED, [PT_ID.WHITE_APRON, 1]]));
        expect(s.kind === 'buy' && s.shop.npc).toBe('Zambo');
    });
    test('a Tai Bwo Wannai look-alike is not the quest rum', () => {
        const s = decide(snap('inProgress', PT_STAGE.FETCH_RUM, ['rum-held-employed'], [...FUNDED, [PT_ID.WHITE_APRON, 1], [3164, 1]]));
        expect(s.kind === 'custom' && s.name).toMatch(/ship/i);
    });
});

describe('pirate decide — the treasure', () => {
    test('the key is re-issued by Frank when neither key nor note is held', () => {
        const s = decide(snap('inProgress', PT_STAGE.RECEIVED_KEY));
        expect(s.kind === 'talk' && s.stop.npc).toBe('Redbeard Frank');
    });
    test('the key opens the chest', () => {
        const s = decide(snap('inProgress', PT_STAGE.RECEIVED_KEY, [], [...FUNDED, [PT_ID.CHEST_KEY, 1]]));
        expect(s.kind === 'custom' && s.name).toMatch(/chest/i);
    });
    test('the note is read', () => {
        const s = decide(snap('inProgress', PT_STAGE.RECEIVED_KEY, [], [...FUNDED, [PT_ID.PIRATE_MESSAGE, 1]]));
        expect(s.kind === 'custom' && s.name).toMatch(/read/i);
    });
    test('a read note with no spade fetches one before digging', () => {
        const s = decide(snap('inProgress', PT_STAGE.READ_NOTE, [], [...FUNDED, [PT_ID.PIRATE_MESSAGE, 1]]));
        expect(s.kind).toBe('grabGround');
    });
    test('spade in hand digs', () => {
        const s = decide(snap('inProgress', PT_STAGE.READ_NOTE, [], [...FUNDED, [PT_ID.SPADE, 1]]));
        expect(s.kind === 'custom' && s.name).toMatch(/dig/i);
    });
});

describe('pirate decide: the gardener on the X', () => {
    const food = QuestFood.name;
    beforeEach(() => { QuestFood.name = 'Lobster'; });
    afterEach(() => {
        QuestFood.name = food;
        mock.restore();
    });

    const LOBSTER = 379;
    const digger = (level: number, over: Partial<QuestSnapshot> = {}) => snap('inProgress', PT_STAGE.READ_NOTE, [], [...FUNDED, [PT_ID.SPADE, 1]], {
        worn: new Set(['bronze sword']), wornIds: new Set([1277]), bank: new Map([['coins', 100_000], ['lobster', 50]]), bankIds: new Map([[LOBSTER, 50]]),
        attack: level, strength: level, defence: level, hitpoints: Math.max(10, level + 3), magic: 1, prayer: 1, prayerLevel: 1, ...over
    });

    test('a new account brings food for him, and one of level 10 digs at once', () => {
        const pack = decide(digger(1));
        expect(pack.kind === 'withdraw' && pack.items).toEqual([{ name: 'Lobster', qty: 4 }]);
        expect(decide(digger(10))).toMatchObject({ kind: 'custom', name: 'dig up the treasure' });
    });

    test('he is fought to his death before the spade goes in', async () => {
        const order: string[] = [];
        spyOn(Sustain, 'run').mockResolvedValue(undefined);
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        spyOn(prompts, 'settleScene').mockResolvedValue(undefined as never);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
        spyOn(reader, 'npcs').mockReturnValue([{
            id: PT_ID.GARDENER, index: 1, name: 'Gardener', tile: { x: 3000, z: 3380, level: 0 }, distance: 3, level: 3, size: 1,
            ops: ['Talk-to', 'Attack'], anim: -1, inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
        }] as never);
        spyOn(Inventory, 'countById').mockReturnValue(1);
        spyOn(Inventory, 'items').mockReturnValue([{ id: PT_ID.SPADE, name: 'Spade', interact: async () => { order.push('dig'); return true; } }] as never);
        spyOn(GameMessages, 'mark').mockReturnValue(0 as never);
        spyOn(GameMessages, 'sawSince').mockReturnValue(true);
        const fight = spyOn(openFight, 'runOpenFight').mockImplementation(async () => { order.push('fight'); return true; });
        const step = decide(digger(10));
        expect(step.kind === 'custom' && await step.run(() => {})).toBe(true);
        expect(order).toEqual(['fight', 'dig']);
        expect(fight.mock.calls[0]![1]).toBe('melee');
    });
});

describe('pirate module wiring', () => {
    test('owns its inventory so every leg is re-derived on resume', () => {
        expect(piratestreasure.ownsInventory).toBe(true);
        expect(piratestreasure.record.id).toBe('hunt');
        expect(piratestreasure.record.name).toBe("Pirate's Treasure");
    });
});
