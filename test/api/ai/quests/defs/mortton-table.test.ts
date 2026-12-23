import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { SM_ID, SM_LOC, SM_LOC_ID, SM_STAGE, SM_TILE } from '#/bot/api/ai/quests/defs/mortton/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/mortton/index.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const FOOD = 'Trout';
const SEARCH = 'search the smashed table for herbs';

function snap(o: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', stage: SM_STAGE.READ_DIARY, tile: SM_TILE.TOWN,
        inv: new Map([[FOOD.toLowerCase(), 6]]),
        invIds: new Map([[SM_ID.COINS, 30_000], [SM_ID.TINDERBOX, 1], [SM_ID.ASHES, 2], [SM_ID.LOGS, 1]]),
        worn: new Set(), wornIds: new Set(), noProgress: 0, bankCoins: 0, bank: new Map(), bankIds: new Map(), bankKnown: true, freeSlots: 14,
        ...o
    };
}

const next = (o: Partial<QuestSnapshot> = {}): string => {
    const step = decide(snap(o));
    return step.kind === 'custom' ? step.name : step.kind;
};

describe("the smashed table in Herbi Flax's house", () => {
    const item = (id: number): InvItemSnapshot => ({ id, slot: 0, count: 1, name: '', comId: 3214, ops: [] });

    let characters = 0;
    let ticks: number;
    let pack: InvItemSnapshot[];
    let box: boolean;
    let searches: number;
    /** What the table answers a Search with. */
    let answer: () => void;
    let who: string;
    let undo: (() => void)[];

    const gives = (): void => {
        pack = [...pack, item(SM_ID.UNID_TARROMIN), item(SM_ID.UNID_ROGUES_PURSE), item(SM_ID.UNID_TARROMIN)];
        box = true;
    };
    const nothingLeft = (): void => GameMessages.record('You search the table but find nothing.');

    beforeEach(() => {
        ticks = 0;
        pack = [];
        box = false;
        searches = 0;
        answer = gives;
        who = `Character ${++characters}`;
        const wait = async (cond: () => boolean, n: number): Promise<boolean> => {
            for (let i = 0; i < n && !cond(); i++) ticks++;
            return cond();
        };
        undo = [
            stubProps(QuestFood, { name: FOOD }),
            stubProps(performance, { now: () => ticks * 600 }),
            stubProps(Execution, {
                delayTicks: async n => { ticks += n; },
                delayUntil: (cond, ms = 6000) => wait(cond, Math.ceil(ms / 600)),
                delayUntilTicks: wait
            }),
            stubProps(reader, {
                inventory: () => pack,
                inventorySize: () => 28,
                modals: () => ({ main: -1, side: -1, chat: -1 }),
                bankComId: () => -1,
                locs: () => [{ typecode: 1, id: SM_LOC_ID.TABLE, name: SM_LOC.TABLE, ops: ['Search'], tile: SM_TILE.TABLE, distance: 1 }],
                toLocal: () => ({ lx: 1, lz: 1 })
            }),
            stubProps(Game, { myName: () => who }),
            stubProps(Sustain, { run: async () => {} }),
            stubProps(Traversal, { walkResilient: async () => true }),
            stubProps(ChatDialog, {
                isOpen: () => box,
                canContinue: () => box,
                options: () => [],
                continue: async () => {
                    box = false;
                    return true;
                }
            }),
            stubProps(Input, {
                interactLoc: () => {
                    searches++;
                    answer();
                    return true;
                }
            })
        ];
    });

    afterEach(() => {
        undo.reverse().forEach(fn => fn());
        GameMessages.reset();
    });

    /** Run the step the quest chooses in town with no herb in the pack. */
    async function search(): Promise<boolean> {
        const step = decide(snap());
        if (step.kind !== 'custom' || step.name !== SEARCH) throw new Error(`Expected the search, got ${step.kind}`);
        return step.run(() => {});
    }

    test('a full table gives its herbs', async () => {
        expect(await search()).toBe(true);
        expect(pack.map(i => i.id)).toEqual([SM_ID.UNID_TARROMIN, SM_ID.UNID_ROGUES_PURSE, SM_ID.UNID_TARROMIN]);
    });

    // Why: the table never fills again, and each search of it used to be a minute and a half of waiting after a crossing of the swamp.
    test('an emptied table is searched once, and the herbs are asked for by name from then on', async () => {
        answer = nothingLeft;
        expect(await search()).toBe(false);
        expect(searches).toBe(1);
        expect(ticks).toBeLessThan(10);

        const wanted: QuestStep = { kind: 'wait', reason: 'the smashed table has no herbs left: 2 Tarromin wanted in the bank', prepareItems: [{ item: 'Tarromin', count: 2 }] };
        expect(decide(snap())).toEqual(wanted);
        expect(decide(snap({ tile: SM_TILE.VARROCK_BANK }))).toEqual(wanted);
        const one = decide(snap({ stage: SM_STAGE.MADE_SERUM, invIds: new Map([...snap().invIds!, [SM_ID.SERUM3, 1]]) }));
        expect(one).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Tarromin', count: 1 }] });

        who = 'Somebody else';
        expect(next()).toBe(SEARCH);
    });

    test('in town the table comes before the bank, whether the bank has herbs or was never read', async () => {
        const banked = { bankIds: new Map([[SM_ID.UNID_TARROMIN, 37]]) };
        expect(next(banked)).toBe(SEARCH);
        expect(next({ bankKnown: false })).toBe(SEARCH);
        expect(next({ ...banked, tile: SM_TILE.VARROCK_BANK })).toBe('withdraw');
        expect(next({ ...banked, stage: SM_STAGE.MADE_SERUM })).toBe('withdraw');

        answer = nothingLeft;
        await search();
        expect(next(banked)).toBe('withdraw');
        expect(next({ bankKnown: false })).toBe('scanBank');
    });

    test('the herbs off the table are all brewed before an unread bank is looked at', () => {
        const holding = (stage: number, ...ids: [number, number][]): string =>
            next({ stage, bankKnown: false, invIds: new Map([...snap().invIds!, ...ids]) });
        expect(holding(SM_STAGE.READ_DIARY, [SM_ID.UNID_TARROMIN, 2])).toBe('identify the tarromin');
        expect(holding(SM_STAGE.MADE_SERUM, [SM_ID.SERUM3, 1], [SM_ID.UNID_TARROMIN, 1])).toBe('identify the tarromin');
        expect(holding(SM_STAGE.MADE_SERUM, [SM_ID.UNID_TARROMIN, 1])).toBe('scanBank');
    });

    // Why: a pack with fewer than 3 free slots gets a box and no herbs, and the table keeps them for the next search.
    test('a table that wants more pack room is not an empty one', async () => {
        answer = () => { box = true; };
        expect(await search()).toBe(false);
        expect(next()).toBe(SEARCH);
    });

    describe('with a pack short of the 3 slots', () => {
        const FOOD_OPS = ['Eat', null, null, null, 'Drop'];
        const LOBSTER: Partial<InvItemSnapshot> = { id: 379, name: 'Lobster', ops: FOOD_OPS };
        const RATION: Partial<InvItemSnapshot> = { id: 333, name: FOOD, ops: FOOD_OPS };
        const held = (id: number): Partial<InvItemSnapshot> => ({ id, name: 'Something held', ops: [null, null, null, null, 'Drop'] });

        /** Fill the pack to the count with what the quest keeps, the given items first. */
        const fill = (size: number, ...first: Partial<InvItemSnapshot>[]): void => {
            pack = Array.from({ length: size }, (_, slot) => ({ ...item(SM_ID.LOGS), ...first[slot], slot }));
        };
        let used: string[];

        beforeEach(() => {
            used = [];
            answer = () => {
                if (pack.length <= 25) gives();
                else box = true;
            };
            undo.push(stubProps(Input, {
                heldOp: (id, slot, _com, op) => {
                    used.push(`${op === 1 ? 'Eat' : 'Drop'} ${id}`);
                    pack = pack.filter(i => i.slot !== slot);
                    return true;
                }
            }));
        });

        test('the read diary and rotten food go before any food', async () => {
            fill(27, RATION, RATION, LOBSTER, held(SM_ID.DIARY), held(SM_ID.ROTTEN_FOOD));
            expect(await search()).toBe(true);
            expect(used).toEqual([`Drop ${SM_ID.DIARY}`, `Drop ${SM_ID.ROTTEN_FOOD}`]);
        });

        // Why: with the last ration gone the kit is 200 tiles away again.
        test('then the worst food is eaten, but not the last ration', async () => {
            fill(28, LOBSTER, RATION, LOBSTER, RATION, LOBSTER);
            expect(await search()).toBe(true);
            expect(used).toEqual(['Eat 333', 'Eat 379', 'Eat 379']);
        });

        test('a pack with nothing to spare is not taken to the table', async () => {
            fill(28, RATION);
            expect(await search()).toBe(false);
            expect(used).toEqual([]);
            expect(searches).toBe(0);
        });
    });
});
