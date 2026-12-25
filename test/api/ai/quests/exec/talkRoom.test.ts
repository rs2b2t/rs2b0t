import { afterEach, beforeEach, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, type InvItem } from '#/bot/api/inventory/Inventory.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { talkStrict, talkThrough } from '#/bot/api/ai/quests/exec/primitives.js';
import { wantsRoom } from '#/bot/api/ai/quests/exec/talkRoom.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const PACK_SLOTS = 28;
const REFUSAL = ["Ok, here's another cage.", "Oh, wait, I don't have space to carry one.", 'Then you had better free some space and come back!'];

let restore: (() => void)[] = [];
let pack: string[];
let eaten: string[];
let pages: string[];
let food: string | null;

beforeEach(() => {
    pack = Array<string>(PACK_SLOTS).fill('Rope');
    eaten = [];
    food = QuestFood.name;
    QuestFood.name = 'Lobster';
    const item = (name: string): InvItem => ({
        id: 1, name, count: 1, noted: false, actions: () => ['Eat', 'Drop'],
        interact: async () => {
            eaten.push(name);
            pack.splice(pack.indexOf(name), 1);
            return true;
        }
    }) as unknown as InvItem;
    restore = [
        stubProps(Inventory, { free: () => PACK_SLOTS - pack.length, items: () => pack.map(item) }),
        stubProps(ChatDialog, {
            isOpen: () => pages.length > 0, canContinue: () => pages.length > 0, options: () => [],
            texts: () => pages.slice(0, 1), continue: async () => { pages.shift(); return true; }
        }),
        stubProps(reader, { npcs: () => [] }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async (condition: () => boolean) => condition() })
    ];
});

afterEach(() => {
    for (const undo of restore.reverse()) undo();
    QuestFood.name = food;
});

test('a refusal for want of room eats one of the quests\' food, whichever way the talk is driven', async () => {
    for (const talk of [talkThrough, talkStrict]) {
        pack = [...Array<string>(PACK_SLOTS - 2).fill('Rope'), 'Lobster', 'Lobster'];
        eaten = [];
        pages = [...REFUSAL];
        expect(await talk('Thormac', [], () => {})).toBe(true);
        expect(eaten).toEqual(['Lobster']);
        expect(Inventory.free()).toBe(1);
    }
});

test('a quest item that carries Eat is left alone, and the log names who wants the room', async () => {
    pack[0] = 'Cabbage';
    pages = [...REFUSAL];
    const said: string[] = [];
    await talkThrough('Thormac', [], m => said.push(m));
    expect(eaten).toEqual([]);
    expect(said.join()).toContain('Thormac wants room in the pack (0 free slots)');
});

test('a talk without a refusal, or a pack with the room, costs no food', async () => {
    pack[0] = 'Lobster';
    pages = ['How goes your quest?'];
    await talkThrough('Thormac', [], () => {});
    pack = [...Array<string>(PACK_SLOTS - 5).fill('Rope'), 'Lobster'];
    pages = [...REFUSAL];
    await talkThrough('Thormac', [], () => {});
    expect(eaten).toEqual([]);
});

test('the refusals of the quest scripts are told from other lines about rooms and space', () => {
    for (const line of [
        "Hmm. Looks like you can't carry anymore. Put 4 things down and come back to me.",
        "It's lucky I had a scribe make a few copies. Clear some space in your inventory so that I can give you a replacement.",
        'I will give you a token by which you may prove your allegience, but you must first clear some inventory space.',
        "You don't have enough space to carry what I want to give you!",
        "Looks like you don't have any room to carry it just now, come back when you do.",
        "Sure thing buddy, but it doesn't look like you got the room to take one from me!",
        'I have one to give you but it seems as though your inventory is too full to accept it.',
        'Please make yourself some space,|I have something for you.',
        'Free up a little space so I can give you a present.',
        'Come back and see me when you have some|inventory space to take it off of me.',
        "I know it's only a flower, but I haven't got enough space..."
    ]) {
        expect(wantsRoom(line), line).toBe(true);
    }
    for (const line of [
        'Have you managed to open the equipment room?',
        'No, I only have space for one.',
        'I am the beginning of eternity and the end of time and|space.',
        'You should be able to carry them one at a time.'
    ]) {
        expect(wantsRoom(line), line).toBe(false);
    }
});
