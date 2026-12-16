import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { HERO_ID, HERO_TILE } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { blackarmArmbandStep, lootCandlesticks } from '#/bot/api/ai/quests/defs/heroquest/blackarm.js';
import * as doors from '#/bot/api/ai/quests/defs/heroquest/doors.js';
import { eelStep } from '#/bot/api/ai/quests/defs/heroquest/eel.js';
import { HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/journal.js';
import { roomStep } from '#/bot/api/ai/quests/defs/heroquest/room.js';
import * as legs from '#/bot/api/ai/quests/exec/legs.js';
import * as prompts from '#/bot/api/ai/quests/exec/prompts.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { heroSnapshot as snap } from './heroquest-snapshot.fixture.js';

const LOBSTER = 379;
const ROPE = 954;
const chosenFood = QuestFood.name;

beforeEach(() => { QuestFood.name = 'Lobster'; });
afterEach(() => mock.restore());
afterAll(() => { QuestFood.name = chosenFood; });

const stage = HERO_STAGE.BLACKARM_PAPERS_GIVEN;
const pack = (...stacks: [number, number][]) => ({ invIds: new Map(stacks), freeSlots: 28 - stacks.reduce((sum, [, count]) => sum + count, 0) });

test('three slots are made before the keyring and the chest, two with the keyring held', () => {
    const none = blackarmArmbandStep(snap(pack([ROPE, 26])), stage);
    expect(none).toMatchObject({ kind: 'deposit', keepIds: [] });
    const keyed = blackarmArmbandStep(snap(pack([HERO_ID.GRIP_KEYS, 1], [ROPE, 25])), stage);
    expect(keyed).toMatchObject({ kind: 'custom', name: 'open the treasure room and the chest' });
    const full = blackarmArmbandStep(snap(pack([HERO_ID.GRIP_KEYS, 1], [ROPE, 26])), stage);
    expect(full).toMatchObject({ kind: 'deposit', keepIds: [HERO_ID.GRIP_KEYS] });
});

test('a bank trip for room keeps the quest items and caps the food', () => {
    expect(roomStep(snap(pack([HERO_ID.GRIP_KEYS, 1], [LOBSTER, 27])), 2, 'the chest'))
        .toMatchObject({ keepIds: [HERO_ID.GRIP_KEYS, LOBSTER], caps: [{ id: LOBSTER, qty: 10 }] });
    expect(roomStep(snap(pack([LOBSTER, 5])), 2, 'the chest')).toBeNull();
});

test("a full pack is banked before Gerrant's jar", () => {
    const full = pack([HERO_ID.HARRALANDER_VIAL, 1], [ROPE, 27]);
    const levels = { herblore: 60, fishing: 60, cooking: 60 };
    expect(eelStep(snap(full), levels)).toMatchObject({ kind: 'deposit', keepIds: [HERO_ID.HARRALANDER_VIAL] });
    expect(eelStep(snap(pack([HERO_ID.HARRALANDER_VIAL, 1])), levels)).toMatchObject({ kind: 'custom' });
});

test('the chest is not searched without room for both candlesticks', async () => {
    spyOn(Game, 'tile').mockReturnValue(HERO_TILE.CHEST_STAND);
    spyOn(Inventory, 'countById').mockReturnValue(0);
    spyOn(Inventory, 'items').mockReturnValue([]);
    const free = spyOn(Inventory, 'free').mockReturnValue(1);
    spyOn(legs, 'openContainer').mockResolvedValue(true);
    const out = spyOn(doors, 'crossTreasureDoorOut').mockResolvedValue(true);
    const search = spyOn(prompts, 'promptLoc').mockResolvedValue(false);
    expect(await lootCandlesticks(() => {})).toBe(false);
    expect(search).not.toHaveBeenCalled();
    expect(out).toHaveBeenCalledTimes(1);
    free.mockReturnValue(2);
    await lootCandlesticks(() => {});
    expect(search).toHaveBeenCalledTimes(1);
});
