import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { orbsAway, takeTrappedOrb } from '#/bot/api/ai/quests/defs/upass/area1.js';
import { UP_ITEM, UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { UPASS } from '#/bot/api/ai/quests/defs/upass/journal.js';
import { stalledApproach } from '#/bot/api/ai/quests/defs/upass/stall.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';

afterEach(() => { mock.restore(); });

describe('the floor orbs of the Underground Pass', () => {
    const orbs = [UP_ITEM.ORB1, UP_ITEM.ORB2, UP_ITEM.ORB3, UP_ITEM.ORB4];
    const nothing = () => false;

    test('an orb off its tile is missed only where you would see it', () => {
        // The log trap's pocket: the second and third orbs are close by, the fourth is 33 tiles off.
        expect(orbsAway(UP_TILE.LOGTRAP, orbs, nothing, nothing)).toEqual([UP_ITEM.ORB2, UP_ITEM.ORB3]);
        expect(orbsAway({ x: 2450, z: 9680 }, orbs, nothing, nothing)).toEqual([]);
    });

    test('one in the pack or on the floor is not waited for', () => {
        expect(orbsAway(UP_TILE.LOGTRAP, orbs, orb => orb.id === UP_ITEM.ORB2.id, nothing)).toEqual([UP_ITEM.ORB3]);
        expect(orbsAway(UP_TILE.LOGTRAP, orbs, nothing, orb => orb.id === UP_ITEM.ORB3.id)).toEqual([UP_ITEM.ORB2]);
    });
});

describe('a stalled walk beside a monster', () => {
    /** Walks one tile, then stands; the journal is up for one poll and shut by a hit at every one after it. Returns the polls taken. */
    async function underBlows(seenUp: boolean): Promise<number> {
        let at = { x: 2400, z: 9680, level: 0 };
        let polls = 0;
        spyOn(reader, 'worldTile').mockImplementation(() => at as never);
        spyOn(reader, 'modals').mockImplementation(() => ({ main: seenUp && polls === 1 ? 5 : -1, side: -1, chat: -1 }) as never);
        spyOn(reader, 'questStatuses').mockReturnValue([{ name: UPASS, comId: 7 }] as never);
        spyOn(actions, 'ifButton').mockReturnValue(true);
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async cond => cond());
        spyOn(Execution, 'delayTicks').mockImplementation(async () => {
            if (++polls > 40) {
                throw new Error('still standing there');
            }
        });
        const walked = await stalledApproach({
            send: async () => {
                at = { x: 2386, z: 9677, level: 0 };
                return true;
            },
            what: 'the orb',
            arrived: () => false,
            hold: true,
            log: () => {}
        });
        expect(walked).toBe(false);
        return polls;
    }

    test('it ends once you stand still, though every hit shuts the journal', async () => {
        expect(await underBlows(true)).toBeLessThan(8);
    });

    test('a journal that never came up is still waited for', async () => {
        await expect(underBlows(false)).rejects.toThrow('still standing there');
    });
});

describe('the log trap that holds the first orb', () => {
    test('a question box that opens late is still answered, and a failure is followed by the next try at once', async () => {
        const verdicts = ['...and fail, activating the trap!', '...and succeed long enough to take the Orb.'];
        const said: string[] = [];
        let orb = false;
        let ticks = 0;
        let opensAt = 0; // the box comes 5 ticks after the click: the walk back from where the log threw the player
        spyOn(Game, 'tile').mockReturnValue(UP_TILE.LOGTRAP as never);
        spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 } as never);
        const rock = {
            id: 1, actions: () => ['Search'], interact: async () => {
                opensAt = ticks + 5;
                return true;
            }
        };
        const found = { where: () => found, action: () => found, name: () => found, within: () => found, nearest: () => rock, results: () => [rock] };
        spyOn(Locs, 'query').mockReturnValue(found as never);
        spyOn(Inventory, 'items').mockImplementation(() =>
            orb ? [new InvItem({ id: UP_ITEM.ORB1.id, slot: 0, count: 1, name: 'Orb of light', ops: [], comId: 3214 })] : []);
        spyOn(GameMessages, 'mark').mockImplementation(() => said.length);
        spyOn(GameMessages, 'sawSince').mockImplementation((mark, pattern) => said.slice(mark).some(line => pattern.test(line)));
        const open = () => opensAt >= 0 && ticks >= opensAt;
        spyOn(ChatDialog, 'isOpen').mockImplementation(open);
        spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
        spyOn(ChatDialog, 'options').mockImplementation(() => (open() ? ["Yes, I'll give it a go.", "No thanks, I'll leave it alone."] : []));
        const answers: string[] = [];
        spyOn(ChatDialog, 'chooseOption').mockImplementation(async option => {
            answers.push(String(option));
            opensAt = -1;
            const verdict = verdicts.shift() ?? '';
            said.push(verdict);
            orb = verdict.includes('take the Orb');
            return true;
        });
        spyOn(Execution, 'delayTicks').mockImplementation(async n => { ticks += n ?? 1; });
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async (cond, n) => {
            for (let i = 0; i < n && !cond(); i++) {
                ticks++;
            }
            return cond();
        });
        const log: string[] = [];
        expect(await takeTrappedOrb(line => log.push(line))).toBe(true);
        expect(answers).toHaveLength(2);
        expect(answers.every(answer => answer.startsWith('Yes'))).toBe(true);
        expect(log.filter(line => line.includes('sprang'))).toHaveLength(1);
        expect(ticks).toBeLessThan(40);
    });
});
