import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { SV_ITEM } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import { CrumpledMemo, resetCrumpledMemo, takeZadimusCorpse } from '#/bot/api/ai/quests/defs/shilo/ahzarhoon.js';
import { craftDeadBeads } from '#/bot/api/ai/quests/defs/shilo/cairn.js';
import * as prompts from '#/bot/api/ai/quests/exec/prompts.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import Tile from '#/bot/geometry/Tile.js';

const held = new Set<number>();
let said: string[] = [];
let pages: string[] = [];
let uses = 0;

beforeEach(() => {
    held.clear();
    said = [];
    pages = [];
    uses = 0;
    resetCrumpledMemo();
    spyOn(Game, 'tile').mockReturnValue(new Tile(2935, 9326, 0));
    spyOn(Inventory, 'isFull').mockReturnValue(false);
    spyOn(Inventory, 'countById').mockImplementation(id => held.has(id) ? 1 : 0);
    spyOn(Inventory, 'items').mockImplementation(() => [...held].map(id => ({
        id, name: String(id), count: 1,
        useOn: async () => { uses++; said.push("You're not really sure how this would fit together.", 'Maybe Ah Za Rhoon has some instructions on this?'); return true; }
    })) as unknown as ReturnType<typeof Inventory.items>);
    spyOn(GameMessages, 'sawSince').mockImplementation((_mark, line) => said.some(text => line.test(text)));
    spyOn(GameMessages, 'since').mockReturnValue([]);
    spyOn(ChatDialog, 'texts').mockImplementation(() => pages);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async ready => ready());
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(prompts, 'clearBoxes').mockResolvedValue(undefined);
});
afterEach(() => {
    mock.restore();
    resetCrumpledMemo();
});

test('the gallows are searched again after a swing closes the chat', async () => {
    let searches = 0;
    spyOn(prompts, 'promptLoc').mockImplementation(async () => {
        if (++searches === 3) held.add(SV_ITEM.ZADIMUS_CORPSE.id);
        return searches === 3;
    });
    expect(await takeZadimusCorpse(() => {})).toBe(true);
    expect(searches).toBe(3);
});

test('the gallows are left at once when they say a copy is owned', async () => {
    let searches = 0;
    const lines: string[] = [];
    spyOn(prompts, 'promptLoc').mockImplementation(async spot => {
        searches++;
        pages = ['You search but find nothing.'];
        return spot.expect();
    });
    expect(await takeZadimusCorpse(line => lines.push(line))).toBe(false);
    expect(searches).toBe(1);
    expect(lines.at(-1)).toContain('check the bank');
});

test('a wire refused for the unread scroll is not resent, and asks for the scroll', async () => {
    held.add(SV_ITEM.BRONZE_WIRE.id).add(SV_ITEM.BONE_BEADS.id);
    CrumpledMemo.read = true;
    expect(await craftDeadBeads(() => {})).toBe(false);
    expect(uses).toBe(1);
    expect(CrumpledMemo).toEqual({ read: false, refused: true });
});
