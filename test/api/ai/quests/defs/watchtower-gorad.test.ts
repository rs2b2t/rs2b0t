import { describe, expect, spyOn, test, afterEach, beforeEach, mock } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { WT_ITEM, WT_LOC, WT_TILE, watchtowerArea } from '#/bot/api/ai/quests/defs/watchtower/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { killGorad, GORAD_FIGHT } from '#/bot/api/ai/quests/defs/watchtower/tribes.js';
import * as dialogue from '#/bot/api/ai/quests/exec/primitives.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { decisionSnapshot } from './decision-snapshot.fixture.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import { wearing } from '#/bot/api/ai/quests/fight/plan.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { customName, nameCounts } from '../../../../lib/questSteps.js';

const LOBSTER = 379;
const RUNE_SCIMITAR = 1333;
const RUNE = ['Rune scimitar', 'Rune chainbody', 'Rune platelegs', 'Rune full helm', 'Rune kiteshield'];
const quiet = () => {};

/** An account at the Yanille bank whom Grew has asked for the tooth. */
function account(level: number, prayer = 1, extra: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', stage: 2, progress: { stage: 2, flags: new Set(['helped-og', 'helped-toban', 'spoken-grew']) },
        inv: new Map(), invIds: new Map(), worn: new Set(), noProgress: 0,
        bank: nameCounts(Array<string>(20).fill('Lobster')), bankIds: new Map(), bankKnown: true, bankCoins: 100_000,
        freeSlots: 28, tile: WT_TILE.YANILLE_BANK, attack: level, strength: level, defence: level, hitpoints: level + 3, magic: 14,
        prayerLevel: prayer, prayer, ...extra
    };
}

let food: string | null;
beforeEach(() => {
    food = QuestFood.name;
    QuestFood.name = 'Lobster';
});
afterEach(() => {
    QuestFood.name = food;
    mock.restore();
});

/** The style the camp step hands to the fight. */
async function styleOf(step: QuestStep): Promise<unknown> {
    const styles: unknown[] = [];
    spyOn(Inventory, 'countById').mockReturnValue(0);
    spyOn(Inventory, 'free').mockReturnValue(20);
    spyOn(Game, 'tile').mockReturnValue(WT_TILE.GORAD);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(openFight, 'runOpenFight').mockImplementation(async (fight, style) => {
        styles.push([fight, style]);
        return true;
    });
    expect(customName(step)).toContain('Gorad');
    if (step.kind === 'custom') await step.run(quiet);
    return styles;
}

describe('how the account goes for the tooth', () => {
    test('a new caster packs one set of Strikes and no food', async () => {
        expect(decide(account(20))).toMatchObject({ kind: 'buy', item: 'Mind rune' });
        const packed = account(20, 1, { inv: new Map([['mind rune', 60], ['air rune', 120], ['fire rune', 180]]) });
        expect(await styleOf(decide(packed))).toEqual([[GORAD_FIGHT, 'cast']]);
    });

    test('the relic parts stay in a pack that is cleared for the runes', () => {
        const step = decide(account(20, 1, {
            inv: nameCounts([WT_ITEM.RELIC_PART1.name, 'Bronze sword']), invIds: new Map([[WT_ITEM.RELIC_PART1.id, 1], [1277, 1]]), freeSlots: 2
        }));
        const keep = step.kind === 'deposit' ? step.keep : [];
        expect(keep).not.toContain('bronze sword');
        expect(keep).toEqual(expect.arrayContaining(['relic part 1', 'rope', 'lobster']));
    });

    test('Protect from Melee wins it by hand with nothing packed', async () => {
        expect(await styleOf(decide(wearing(account(25, 43), ['Mithril scimitar'])))).toEqual([[GORAD_FIGHT, 'melee']]);
    });

    test('a strong account puts its own kit on and packs the food the fight takes', () => {
        const banked = new Map([...nameCounts(Array<string>(20).fill('Lobster')), ...nameCounts(RUNE)]);
        const draw = decide(account(50, 1, { bank: banked, bankIds: new Map([[RUNE_SCIMITAR, 1]]) }));
        expect(draw.kind === 'withdraw' && draw.items.map(({ name }) => name).sort()).toEqual([...RUNE].sort());
        expect(customName(decide(wearing(account(50), RUNE)))).toContain('Gorad');
        expect(decide(wearing(account(40), RUNE))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 3 }] });
    });

    test('the food planned for him is not banked again as clutter', () => {
        const packed = account(40, 1, { inv: nameCounts(Array<string>(12).fill('Lobster')), invIds: new Map([[LOBSTER, 12]]), freeSlots: 16 });
        expect(customName(decide(wearing(packed, RUNE)))).toContain('Gorad');
        const later = { ...packed, progress: { stage: 2, flags: new Set(['helped-og', 'helped-toban', 'helped-grew']) } };
        expect(decide(wearing(later, RUNE))).toMatchObject({ kind: 'deposit' });
    });
});

describe('the fight for the tooth', () => {
    let teeth: number;

    beforeEach(() => {
        teeth = 0;
        spyOn(Inventory, 'countById').mockImplementation(id => id === WT_ITEM.OGRE_TOOTH.id ? teeth : 0);
        spyOn(Inventory, 'free').mockReturnValue(20);
        spyOn(Game, 'tile').mockReturnValue(WT_TILE.GORAD);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    });

    test('is over when the tooth is in the pack', async () => {
        const fight = spyOn(openFight, 'runOpenFight').mockImplementation(async () => { teeth = 1; return true; });
        expect(await killGorad('cast', quiet)).toBe(true);
        expect(await killGorad('cast', quiet)).toBe(true);
        expect(fight).toHaveBeenCalledTimes(1);
    });

    test('starts over when he fell to someone else or left', async () => {
        spyOn(openFight, 'runOpenFight').mockResolvedValue(false);
        expect(await killGorad('melee', quiet)).toBe(false);
    });

    test('waits for a free slot, since the tooth never falls to the floor', async () => {
        spyOn(Inventory, 'free').mockReturnValue(0);
        const fight = spyOn(openFight, 'runOpenFight').mockResolvedValue(true);
        expect(await killGorad('melee', quiet)).toBe(false);
        expect(fight).not.toHaveBeenCalled();
    });
});

test('leaving Gorad on the last bite preserves enough HP for the ladder and bank walk', async () => {
    let tile = { x: 2577, z: 3023, level: 0 };
    const hits: Record<number, number> = { 5989: 7, 5997: 1, 6001: 1, 6005: 3, 6034: 4, 6049: 1, 6057: 1, 6066: 1, 6072: 2 };
    let tick = 5980;
    let hp = 26;
    const pack = [{ id: 385, name: 'Shark', slot: 0, count: 1, comId: 3214, ops: ['Eat'] }];
    const next = () => decide(decisionSnapshot(tile, {
        progress: { stage: 2, flags: new Set(['helped-og', 'spoken-grew', 'helped-toban', 'spoken-og', 'spoken-toban']) },
        bankKnown: false, invIds: new Map(pack.map(item => [item.id, item.count])),
        inv: new Map(pack.map(item => [item.name.toLowerCase(), item.count]))
    }));
    const talk = spyOn(dialogue, 'talkThrough').mockResolvedValue(true);
    const restore = [
        stubProps(Reach, { npcDialog: async () => 'done' }),
        stubProps(reader, {
            worldTile: () => tile, inventorySize: () => 28, inventory: () => pack, npcs: () => [], selfFaceEntity: () => -1,
            locs: () => [{ id: WT_LOC.TOBAN_LADDER_DOWN, typecode: 0, name: 'Ladder', tile: WT_TILE.TOBAN_LADDER, distance: 1, ops: ['Climb-down'] }]
        }),
        stubProps(Game, { tick: () => tick, inCombat: () => true }),
        stubProps(Skills, { effective: () => hp, level: () => 46 }),
        stubProps(Sustain, { hook: async () => { if (pack.shift()) tick++; } }),
        stubProps(EventSignal, { pending: () => tick > 6072 }),
        stubProps(Traversal, { walkResilient: async target => { tile = target; return true; } }),
        stubProps(Loc.prototype, { interact: async () => { hp -= 4; tile = WT_TILE.TOBAN_CAVE; return true; } }),
        stubProps(Banking, { open: async () => { hp -= 1; return hp > 0; } }),
        stubProps(Execution, {
            delayUntil: async done => done(),
            delayTicks: async () => {
                hp -= hits[++tick] ?? 0;
                if (tick === 6072) pack.push({ ...WT_ITEM.OGRE_TOOTH, slot: 0, count: 1, comId: 3214, ops: [] });
            }
        })
    ];
    try {
        const log = () => {};
        const fight = next();
        expect(fight).toMatchObject({ kind: 'custom', name: "knock out one of Gorad's teeth" });
        const won = await executeStep(fight, [], log);
        if (watchtowerArea(tile) === 'tobanCamp') {
            const exit = next();
            expect(exit).toMatchObject({ kind: 'custom', name: "leave Toban's camp" });
            await executeStep(exit, [], log);
        }
        expect(tile).toEqual(WT_TILE.TOBAN_CAVE);
        const bank = next();
        expect(bank.kind).toBe('scanBank');
        const banked = await executeStep(bank, [], log);
        expect({ won, hp, banked }).toEqual({ won: false, hp: 21, banked: true });
    } finally {
        restore.reverse().forEach(reset => reset());
        talk.mockRestore();
    }
});

test('the player eats sharks and survives the camp hits while fighting Gorad', async () => {
    const bot = new AIOQuester();
    bot['runningId'] = 'itwatchtower';
    const tile = { x: 2577, z: 3025, level: 0 };
    const pack = Array.from({ length: 7 }, (_, slot) => ({ id: 385, name: 'Shark', slot, count: 1, comId: 3214, ops: ['Eat'] }));
    const hits: Record<number, number> = { 3393: 6, 3401: 4, 3405: 7, 3421: 3, 3426: 6, 3437: 6, 3445: 2, 3457: 1, 3469: 3, 3477: 1 };
    let tick = 3389;
    let hp = 39;
    let eating = false;
    const advance = () => {
        if (eating) {
            pack.shift();
            hp = Math.min(46, hp + 20);
            eating = false;
        }
        hp -= hits[++tick] ?? 0;
    };
    const talk = spyOn(dialogue, 'talkThrough').mockResolvedValue(true);
    const restore = [
        stubProps(Reach, { npcDialog: async () => 'done' }),
        stubProps(reader, {
            worldTile: () => tile, inventorySize: () => 28, inventory: () => pack, selfFaceEntity: () => 5, selfSlot: () => 0,
            npcs: () => [{
                index: 5, name: 'Gorad', id: 1, anim: -1, level: 68, size: 2, tile: { ...tile, z: 3023 },
                distance: 2, ops: ['Attack'], inCombat: true, health: 40, totalHealth: 80, faceEntity: 32768
            }]
        }),
        stubProps(Game, { tick: () => tick, inCombat: () => true }),
        stubProps(Skills, { effective: () => hp, level: () => 46 }),
        stubProps(Sustain, { hook: () => bot.eatOnce() }),
        stubProps(Input, { heldOp: (id, slot) => {
            eating = id === 385 && slot === pack[0]?.slot;
            return eating;
        } }),
        stubProps(EventSignal, { pending: () => hp <= 0 || tick >= 3477 }),
        stubProps(Execution, {
            delayTicks: async n => { for (let i = 0; i < n; i++) advance(); },
            delayUntilTicks: async (done, n) => {
                for (let i = 0; i < n && !done(); i++) advance();
                return done();
            }
        })
    ];
    try {
        await killGorad('melee', () => {});
        expect(tick).toBe(3477);
        expect({ hp, sharks: pack.length }).toEqual({ hp: 40, sharks: 5 });
    } finally {
        restore.reverse().forEach(reset => reset());
        talk.mockRestore();
    }
});
