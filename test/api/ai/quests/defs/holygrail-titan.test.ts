import { describe, expect, test } from 'bun:test';
import { TITAN_GUARD_TICKS, TitanDance, titanTicks, type TitanMove } from '#/bot/api/ai/quests/defs/holygrail/titan.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const TICKS = 1000;
const EXCALIBUR_TICKS = 5;
const TITAN_ATTACK_TICKS = 7;

/** The server's tick, packets then the npc then the player, with each click `lag` ticks late. */
function fight(lag: number): { swings: number; blows: number } {
    const dance = new TitanDance();
    const sent: { at: number; move: TitanMove }[] = [];
    let order: TitanMove = 'wait';
    let gap = 2, ready = 0, ours = 0, struck = false, turned = false, swings = 0, blows = 0;
    for (let tick = 0; tick < TICKS; tick++) {
        for (const click of sent) if (click.at === tick) order = click.move;
        if (struck && !turned) {
            ready = tick + Math.floor(TITAN_ATTACK_TICKS / 2);
            turned = true;
        }
        struck = false;
        if (turned && gap > 1) turned = false;
        if (turned && ready <= tick) {
            blows++;
            ready = tick + TITAN_ATTACK_TICKS;
        }
        if (order === 'back') gap = 2;
        if (order === 'swing') {
            gap = 1;
            if (ours <= tick) {
                swings++;
                ours = tick + EXCALIBUR_TICKS;
                struck = true;
            }
        }
        const move = dance.next({ tick, beside: gap === 1, turned });
        if (move !== 'wait') sent.push({ at: tick + 1 + lag, move });
    }
    return { swings, blows };
}

function account(attack: number, strength: number): QuestSnapshot {
    return { attack, strength, defence: 1, hitpoints: 20, magic: 1 } as unknown as QuestSnapshot;
}

describe('the titan', () => {
    test('is hit at the full speed of the sword and never lands a blow', () => {
        const { swings, blows } = fight(0);
        expect(blows).toBe(0);
        expect(swings).toBeGreaterThanOrEqual(TICKS / EXCALIBUR_TICKS - 1);
    });

    test('lands none either when every click is a tick late', () => {
        const { swings, blows } = fight(1);
        expect(blows).toBe(0);
        expect(swings).toBeGreaterThan(TICKS / 8);
    });

    test('is clicked again when a click goes unanswered', () => {
        const dance = new TitanDance();
        const look = { beside: false, turned: false };
        expect(dance.next({ ...look, tick: 0 })).toBe('swing');
        expect(dance.next({ ...look, tick: 7 })).toBe('wait');
        expect(dance.next({ ...look, tick: 8 })).toBe('swing');
    });

    test('falls within the hour from Attack and Strength 20, and outheals Strength 1', () => {
        expect(titanTicks(account(20, 20))!).toBeLessThan(TITAN_GUARD_TICKS);
        expect(titanTicks(account(40, 40))!).toBeLessThan(1000);
        expect(titanTicks(account(20, 1))!).toBeGreaterThan(TITAN_GUARD_TICKS);
        expect(titanTicks({} as QuestSnapshot)).toBeNull();
    });
});
