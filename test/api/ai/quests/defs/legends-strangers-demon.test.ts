import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { demonNear, fight } from '#/bot/api/ai/quests/defs/legends/fight.js';
import { QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

const HERE = new Tile(2793, 9334, 0);
const STRANGER = 7;
const OWN = 8;

let tick = 0;
let struck: number[] = [];
/** Health of each demon in the scene, by npc index. */
let demons = new Map<number, number>();

const demon = (index: number, health: number, distance: number) => ({
    index, id: 934, name: 'Nezikchened', anim: -1, level: 187, size: 1, tile: HERE.translate(0, distance), networkTile: HERE.translate(0, distance), distance,
    ops: [null, 'Attack'], inCombat: index === OWN && health < 40, health, totalHealth: index === OWN && health < 40 ? 40 : 0, faceEntity: -1
});

async function pass(ticks = 1): Promise<void> {
    for (let i = 0; i < ticks; i++) {
        tick++;
        for (const [index, health] of demons) if (health <= 0) demons.delete(index);
    }
}

beforeEach(() => {
    // Why: demons stay known for 500 ticks, so each test starts well past the last one's.
    tick += 5000;
    struck = [];
    demons = new Map([[STRANGER, 40]]);
    spyOn(performance, 'now').mockImplementation(() => tick * 600);
    spyOn(reader, 'npcs').mockImplementation(() => [...demons].map(([index, health]) => demon(index, health, index === STRANGER ? 1 : 2)) as never);
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 });
    spyOn(reader, 'selfAnim').mockReturnValue(-1);
    spyOn(reader, 'selfFaceEntity').mockReturnValue(-1);
    spyOn(Reachability, 'probeable').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Equipment, 'items').mockReturnValue([]);
    spyOn(Inventory, 'items').mockReturnValue([]);
    spyOn(Game, 'tile').mockReturnValue(HERE);
    spyOn(Game, 'tick').mockImplementation(() => tick);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Skills, 'level').mockReturnValue(70);
    spyOn(Skills, 'effective').mockReturnValue(70);
    spyOn(Prayer, 'active').mockReturnValue(true);
    spyOn(Prayer, 'set').mockResolvedValue(true);
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(Execution, 'delayTicks').mockImplementation(pass);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async (check, ticks) => {
        for (let i = 0; i < ticks && !check(); i++) await pass();
        return check();
    });
    spyOn(Input, 'interactNpc').mockImplementation((...args: unknown[]) => {
        const index = args.map(arg => (typeof arg === 'number' ? arg : (arg as { index?: number })?.index)).find(i => i === STRANGER || i === OWN)!;
        struck.push(index);
        if (index === STRANGER) GameMessages.record("It's not after you...");
        else demons.set(OWN, (demons.get(OWN) ?? 0) - 20);
        return true;
    });
});

afterEach(() => {
    QuestPrayerState.held = null;
    mock.restore();
});

test('a demon that answers it is not after this account is left at once, and is no win', async () => {
    const started = tick;
    expect(demonNear()).toBe(true);
    expect(await fight({ npc: 'Nezikchened', done: () => !demonNear() }, () => {})).toBe(false);
    expect(struck).toEqual([STRANGER]);
    expect(tick - started).toBeLessThan(20);
    // It still stands there, and no longer keeps the account from calling its own.
    expect(demons.has(STRANGER)).toBe(true);
    expect(demonNear()).toBe(false);
});

test('its own demon beside a stranger\'s is the one it fights', async () => {
    demons.set(OWN, 40);
    expect(await fight({ npc: 'Nezikchened', done: () => !demonNear() }, () => {})).toBe(true);
    expect(struck.filter(index => index === STRANGER)).toHaveLength(1);
    expect(demons.has(OWN)).toBe(false);
});

test('an npc index is looked at again once the refused demon\'s time is out', async () => {
    await fight({ npc: 'Nezikchened', done: () => !demonNear() }, () => {});
    expect(demonNear()).toBe(false);
    tick += 501;
    expect(demonNear()).toBe(true);
});
