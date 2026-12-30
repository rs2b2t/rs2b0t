import { afterAll, beforeEach, expect, test } from 'bun:test';

import { InvItem, Inventory } from '#/bot/api/inventory/Inventory.js';
import { ARDRIGAL } from '#/bot/api/ai/quests/data/jungleHerbs.js';
import { LQ_ID, LQ_TILE } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { askForSeeds, finishBraveryPotion, speakToUngadulu, summonDemon } from '#/bot/api/ai/quests/defs/legends/shaman.js';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { clearBoxes, driveBoxes } from '#/bot/api/ai/quests/exec/prompts.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

/** Boxes shown by `search_outer_ancient_gate`, ending with its result. */
let chain: string[];
let ticks: number;
let closes: number;

const restore = [
    stubProps(Execution, {
        delayTicks: async (): Promise<void> => { ticks++; },
        delayUntil: async (fn: () => boolean): Promise<boolean> => fn()
    }),
    stubProps(Modals, {
        isOpen: () => chain.length > 0,
        close: async (): Promise<boolean> => { closes++; chain.shift(); return true; }
    }),
    stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, texts: () => (chain[0] ? [chain[0]] : []) }),
    stubProps(Sustain, { run: async (): Promise<void> => {} })
];

afterAll(() => restore.forEach(fn => fn()));
beforeEach(() => { ticks = 0; closes = 0; });

// Why: `~mesbox` uses the main modal, which the chat driver cannot advance.
test('clicks the box chain through to its result', async () => {
    chain = [
        'You attempt to pick the lock...',
        'It looks very sophisticated...',
        'You carefully insert your lockpick into the lock.',
        'You feel for the pins and levers in the mechanism.',
        'But you fail to pick the lock.'
    ];
    const got = await driveBoxes(() => /fail to pick the lock/.test(chain[0] ?? ''), 30_000);

    expect(got).toBe(true);
    // Leave the result visible for the caller.
    expect(closes).toBe(4);
    expect(chain[0]).toBe('But you fail to pick the lock.');
});

// Why: a failed close must yield instead of spinning until the deadline.
test('a box that will not close yields instead of spinning', async () => {
    chain = ['a box with no close button'];
    const stuck = stubProps(Modals, { isOpen: () => true, close: async (): Promise<boolean> => { closes++; return false; } });
    const got = await driveBoxes(() => false, 60);

    expect(got).toBe(false);
    expect(ticks).toBeGreaterThan(0);
    stuck();
});

// Why: recheck the goal before advancing past the result message.
test('stops on the goal box when the chain renders as chat continues', async () => {
    chain = [
        'You ripple your muscles.',
        'You brace yourself against the doors.',
        'You start to force the doors open.',
        'And you just manage to force the doors open slightly.'
    ];
    let continues = 0;
    const asChat = [
        stubProps(Modals, { isOpen: () => false }),
        stubProps(ChatDialog, {
            isOpen: () => chain.length > 0,
            canContinue: () => chain.length > 0,
            options: () => [],
            continue: async (): Promise<boolean> => { continues++; chain.shift(); return true; }
        })
    ];
    const got = await driveBoxes(() => /manage to force the doors open/.test(chain[0] ?? ''), 30_000);

    expect(got).toBe(true);
    expect(continues).toBe(3);
    expect(chain[0]).toBe('And you just manage to force the doors open slightly.');
    asChat.forEach(fn => fn());
});

// Why: chat continues can suspend the server script that performs the crossing.
test('clearBoxes dismisses a chain that rendered as chat continues', async () => {
    chain = ['You see a lever which you pull on to open the door.'];
    let continues = 0;
    const asChat = [
        stubProps(Modals, { isOpen: () => false }),
        stubProps(ChatDialog, {
            canContinue: () => chain.length > 0,
            continue: async (): Promise<boolean> => { continues++; chain.shift(); return true; }
        })
    ];
    await clearBoxes();

    expect(continues).toBe(1);
    expect(chain).toHaveLength(0);
    asChat.forEach(fn => fn());
});

// Why: an unmatched choice cannot progress, so fail without spending the full budget.
test('an option list nothing matches gives up at once, and says what it saw', async () => {
    chain = [];
    const said: string[] = [];
    const asChat = [
        stubProps(Modals, { isOpen: () => false }),
        stubProps(ChatDialog, {
            isOpen: () => true,
            canContinue: () => false,
            options: () => ['Sorry for bothering you.', "Ungadulu mumbled something about 'pure' water?"]
        })
    ];
    const got = await driveBoxes(() => false, 30_000, ['I need some pure water to douse some magic flames.'], m => said.push(m));

    expect(got).toBe(false);
    expect(said[0]).toContain('no preferred option');
    expect(said[0]).toContain('mumbled');
    asChat.forEach(fn => fn());
});

// Why: clearing after success closed the combination lock the caller needed.
test('a prompt whose goal is an open panel leaves it open', async () => {
    let panel = -1;
    const opened = (): boolean => panel === 42;
    const asPanel = [
        stubProps(Modals, {
            isOpen: () => panel !== -1,
            main: () => panel,
            close: async (): Promise<boolean> => { panel = -1; return true; }
        }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, options: () => [] })
    ];
    panel = 42;
    const got = await driveBoxes(opened, 5000);

    expect(got).toBe(true);
    expect(panel).toBe(42);
    asPanel.forEach(fn => fn());
});

test.each([false, true])('bravery potion survives a pending journal close and clears the result (already mixing: %s)', async pending => {
    chain = [];
    let prompt = pending ? 'mix' : '';
    const continued: string[] = [];
    const item = (id: number, slot: number) => new InvItem({ id, slot, count: 1, name: '', comId: 3214, ops: [] });
    const herb = item(ARDRIGAL.id, 0);
    const mixture = item(LQ_ID.SNAKEWEED_MIXTURE, 1);
    let pack = [herb, mixture];
    let clicks = 0;
    const undo = [
        stubProps(Execution, { delayTicks: async n => { ticks += n; } }),
        stubProps(performance, { now: () => ticks * 600 }),
        stubProps(Inventory, { items: () => pack }),
        stubProps(herb, { useOn: target => {
            expect(target).toBe(mixture);
            clicks++;
            if (ticks >= 2) prompt = 'mix';
            return true;
        } }),
        stubProps(ChatDialog, {
            options: () => [],
            canContinue: () => Boolean(prompt),
            continue: async () => {
                continued.push(prompt);
                if (prompt === 'mix') {
                    pack = [item(LQ_ID.BRAVERY_POTION, 0)];
                    prompt = 'result';
                } else prompt = '';
                return true;
            }
        })
    ];
    try {
        expect(await finishBraveryPotion(ARDRIGAL, mixture.id, () => {})).toBe(true);
        expect(clicks).toBe(pending ? 0 : 1);
        expect(continued).toEqual(['mix', 'result']);
        expect(pack.map(i => i.id)).toEqual([LQ_ID.BRAVERY_POTION]);
    } finally {
        undo.forEach(fn => fn());
    }
});


test('bravery potion resumes the main mix and result boxes when chat is empty', async () => {
    chain = [];
    const item = (id: number, slot: number) => new InvItem({ id, slot, count: 1, name: '', comId: 3214, ops: [] });
    const herb = item(1528, 1);
    const mixture = item(737, 0);
    let pack = [mixture, herb];
    const undo = [
        stubProps(performance, { now: () => ticks * 600 }),
        stubProps(Inventory, { items: () => pack }),
        stubProps(herb, { useOn: target => {
            if (target !== mixture) return false;
            chain = ['mix', 'result'];
            return true;
        } }),
        stubProps(Modals, { main: () => chain.length ? 42 : -1, close: async () => false }),
        stubProps(reader, { modalButtons: root => root === 42 ? [
            { comId: 43, label: 'Click here to continue', menu: 'Continue', hidden: true, pause: true },
            { comId: 44, label: 'Click here to continue', menu: 'Continue', hidden: false, pause: true }
        ] : [] }),
        stubProps(actions, { pauseButton: id => {
            if (id !== 44) return false;
            if (chain.shift() === 'mix') pack = [item(739, 0)];
            return true;
        } })
    ];
    try {
        expect(await finishBraveryPotion(ARDRIGAL, mixture.id, () => {})).toBe(true);
        expect(pack.map(i => i.id)).toEqual([739]);
        expect(chain).toBeEmpty();
    } finally {
        undo.forEach(fn => fn());
    }
});

test.each([true, false])('the fire wall prompts for attention before Ungadulu questions (questions offered: %p)', async questions => {
    chain = [];
    const tile = LQ_TILE.FIRE_WALL_WEST;
    const attention = "Attract the shaman's attention.";
    const who = 'Who are you?';
    const water = 'Where do I get pure water from?';
    const menus = [['Leap out of the flaming octagram.', attention]];
    if (questions) menus.push([water, who], [water]);
    const choices: string[] = [];
    const undo = [
        stubProps(Game, { tile: () => tile }),
        stubProps(Traversal, { walkResilient: async () => true }),
        stubProps(reader, { locs: () => [{ typecode: 0, id: 1, name: 'Fire Wall', ops: ['Investigate'], tile, distance: 0 }] }),
        stubProps(Loc.prototype, { interact: async op => op === 'Investigate' }),
        stubProps(ChatDialog, {
            isOpen: () => menus.length > 0,
            options: () => menus[0] ?? [],
            chooseOption: async selected => {
                choices.push(selected ?? '');
                menus.shift();
                return true;
            }
        })
    ];
    try {
        const log: string[] = [];
        const result = await speakToUngadulu(m => log.push(m));
        expect(choices, log.join('\n')).toEqual(questions ? [attention, who, water] : [attention]);
        expect(result).toBe(questions);
    } finally {
        undo.forEach(fn => fn());
    }
});

test.each([true, false])('a refused bowl crossing never falls back to Touch before the demon fight (wall clears: %p)', async clears => {
    chain = [];
    let tile = LQ_TILE.FIRE_WALL_WEST;
    const events: string[] = [];
    const bowl = new InvItem({ id: 726, slot: 4, count: 1, name: '', comId: 3214, ops: [] });
    const book = new InvItem({ id: 730, slot: 13, count: 1, name: '', comId: 3214, ops: [] });
    let summoned = false;
    const undo = [
        stubProps(performance, { now: () => ticks * 600 }),
        stubProps(Execution, { delayUntil: async (done, ms = 6000) => {
            if (!done()) ticks += ms / 600;
            return done();
        } }),
        stubProps(Game, { tile: () => tile }),
        stubProps(Traversal, { walkResilient: async () => true }),
        stubProps(Inventory, { items: () => [bowl, book] }),
        stubProps(reader, {
            locs: () => [{ typecode: 0, id: 2908, name: 'Fire Wall', ops: ['Touch', 'Investigate'], tile, distance: 0 }],
            npcs: () => [{ id: 1, index: 1, name: summoned ? 'Nezikchened' : 'Ungadulu', anim: -1, level: 0, size: 1,
                tile: LQ_TILE.UNGADULU, distance: 3, ops: [], inCombat: false, health: 1, totalHealth: 1, faceEntity: -1 }]
        }),
        stubProps(Loc.prototype, { interact: op => { events.push(op); return true; } }),
        stubProps(bowl, { useOn: target => {
            if (!(target instanceof Loc) || target.id !== 2908) return false;
            events.push('splash');
            if (clears && events.length === 2) tile = LQ_TILE.OCTAGRAM_INSIDE;
            return true;
        } }),
        stubProps(book, { useOn: target => {
            summoned = target instanceof Npc && target.name === 'Ungadulu';
            return summoned;
        } })
    ];
    try {
        const result = await summonDemon(() => {});
        expect(events, `${ticks * 600}ms at the wall`).toEqual(['splash', 'splash']);
        expect(result).toBe(clears);
        expect(summoned).toBe(clears);
    } finally {
        undo.forEach(fn => fn());
    }
});

test('the freed shaman gives replacement seeds through the stage 25 box and menu', async () => {
    chain = [];
    let tile = LQ_TILE.CAVE_LANDING;
    const events: string[] = [];
    const option = 'I need more Yommi tree seeds.';
    const item = (id: number) => new InvItem({ id, slot: 0, count: 1, name: '', comId: 3214, ops: [] });
    const bowl = item(LQ_ID.GOLD_BOWL_BLESSED_PURE);
    const pack = [bowl];
    const undo = [
        stubProps(Game, { tile: () => tile }),
        stubProps(Traversal, { walkResilient: async () => true }),
        stubProps(Inventory, { items: () => pack }),
        stubProps(Reach, { locOp: async ({ op }) => {
            events.push(op);
            tile = LQ_TILE.OCTAGRAM_INSIDE;
            return 'done';
        } }),
        stubProps(reader, { npcs: () => [{ id: 1, index: 1, name: 'Ungadulu', anim: -1, level: 0, size: 1, tile,
            distance: 1, ops: ['Talk-to'], inCombat: false, health: 1, totalHealth: 1, faceEntity: -1 }] }),
        stubProps(Npc.prototype, { interact: op => {
            events.push(op);
            chain = ['intro', 'menu'];
            return true;
        } }),
        stubProps(ChatDialog, {
            options: () => chain[0] === 'menu' ? ["Yes, I've got the water.", option] : [],
            chooseOption: async selected => {
                if (selected !== option) return false;
                events.push(selected);
                pack.push(item(LQ_ID.YOMMI_SEEDS));
                chain = ['reward'];
                return true;
            }
        })
    ];
    try {
        expect(await askForSeeds(() => {})).toBe(true);
        expect(events).toEqual(['Touch', 'Talk-to', option]);
        expect(pack.map(i => i.id)).toEqual([LQ_ID.GOLD_BOWL_BLESSED_PURE, LQ_ID.YOMMI_SEEDS]);
        expect(chain).toBeEmpty();
    } finally {
        undo.forEach(fn => fn());
    }
});
