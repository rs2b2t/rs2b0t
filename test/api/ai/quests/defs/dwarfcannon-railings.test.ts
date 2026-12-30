import { afterEach, beforeEach, expect, test } from 'bun:test';
import { RAILINGS } from '#/bot/api/ai/quests/defs/dwarfcannon/areas.js';
import { fixOne, fixRailings } from '#/bot/api/ai/quests/defs/dwarfcannon/repair.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const SEARCH = 'You search the railing...';
const FAILED = 'but fail and cut yourself trying.';
const FIXED = 'You replace the railing with no problems.';

let messages: string[];
/** What each Inspect prints, in order; past the end the railing is fixed. */
let answers: string[][];
let inspects: number;
let hitpoints: number;
let food: number;
let now: number;
let restores: (() => void)[] = [];

beforeEach(() => {
    messages = [];
    answers = [];
    inspects = 0;
    hitpoints = 10;
    food = 0;
    now = 0;
    const railing = {
        interact: async () => {
            const lines = answers[inspects++] ?? [SEARCH, FIXED];
            messages.push(...lines);
            if (lines.includes(FAILED)) hitpoints -= 1;
            return true;
        }
    };
    const query = { where: () => query, nearest: () => railing };
    restores = [
        stubProps(performance, { now: () => now }),
        stubProps(Locs, { query: () => query as never }),
        stubProps(Game, { tile: () => null }),
        stubProps(Traversal, { walkResilient: async () => true }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, options: () => [] }),
        stubProps(GameMessages, {
            mark: () => messages.length,
            sawSince: (mark, pattern) => messages.slice(mark).some(line => pattern.test(line))
        }),
        stubProps(Skills, { effective: () => hitpoints, level: () => 10 }),
        stubProps(Sustain, {
            run: async () => {
                if (hitpoints <= 5 && food > 0) {
                    food--;
                    hitpoints += 4;
                }
            }
        }),
        stubProps(Execution, {
            delayUntil: async (check, ms = 0) => {
                if (!check()) now += ms;
                return check();
            },
            delayTicks: async ticks => {
                now += ticks * 600;
            }
        })
    ];
});

afterEach(() => {
    for (const restore of restores.reverse()) restore();
});

const failures = (count: number): string[][] => Array.from({ length: count }, () => [SEARCH, FAILED]);

test('failed rolls do not use up the tries of a railing, and food is eaten between them', async () => {
    answers = failures(12);
    food = 5;
    expect(await fixOne(RAILINGS[0]!, () => {})).toBe(true);
    expect(inspects).toBe(13);
    expect(food).toBeLessThan(5);
});

test('an Inspect that nothing answers is made again within seconds', async () => {
    answers = [[], []];
    expect(await fixOne(RAILINGS[0]!, () => {})).toBe(true);
    expect(inspects).toBe(3);
    expect(now).toBeLessThan(15_000);
});

test('a railing that never answers is left after four Inspects', async () => {
    answers = Array.from({ length: 20 }, () => []);
    expect(await fixOne(RAILINGS[0]!, () => {})).toBe(false);
    expect(inspects).toBe(4);
});

test('the round stops when the next failed roll would kill and no hitpoint comes back', async () => {
    answers = failures(50);
    expect(await fixRailings(() => {})).toBe(false);
    expect(hitpoints).toBe(1);
    expect(inspects).toBe(9);
});
