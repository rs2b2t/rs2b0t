import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { bus } from '#/bot/api/events/EventBus.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import BrimhavenMossGiants from '#/bot/scripts/BrimhavenMossGiants/BrimhavenMossGiants.js';
import { cfg } from '#/bot/scripts/BrimhavenMossGiants/config.js';
import { eatOnce, needEat } from '#/bot/scripts/BrimhavenMossGiants/shared.js';
import { stubProps } from '../../lib/stubSingletons.js';
import FireGiant from '#/bot/scripts/FireGiant/FireGiant.js';
import MossGiant from '#/bot/scripts/MossGiant/MossGiant.js';

const field = new Tile(2553, 3406);
const bots: (MossGiant | FireGiant)[] = [];

afterEach(() => {
    for (const bot of bots.splice(0)) bot.disposeSubscriptions();
    mock.restore();
});

async function start(bot: MossGiant | FireGiant, settings: Record<string, unknown> = {}) {
    bots.push(bot);
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(field);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Quests, 'status').mockReturnValue('complete');
    bot.bindLog(() => {});
    bot.settings = new SettingsBag(settings);
    await bot.onStart();
    return (name: string) => bot['tasks'].find(task => task.constructor.name === name)!;
}

test('moss giants refill darts only when empty and close the booth before wielding', async () => {
    let worn = 5;
    let carried = 3;
    let open = false;
    const darts = { id: 811, name: 'Rune dart', slot: 0, ops: ['Wield'], comId: 1 };
    const lobster = { id: 379, name: 'Lobster', slot: 1, count: 1, ops: ['Eat'], comId: 1 };
    const inventory = () => carried ? [lobster, { ...darts, count: carried }] : [lobster];
    spyOn(reader, 'inventory').mockImplementation(inventory);
    spyOn(reader, 'bankSideItems').mockImplementation(inventory);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 1 : -1);
    spyOn(reader, 'equipment').mockImplementation(() => worn ? [{ ...darts, count: worn }] : []);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Bank, 'openNearest').mockImplementation(async () => { open = true; return true; });
    spyOn(Bank, 'depositAllMatching').mockResolvedValue();
    const withdraw = spyOn(Bank, 'withdrawX').mockImplementation(async (_, amount) => {
        expect(open).toBe(true);
        carried += amount;
        return true;
    });
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    spyOn(Input, 'heldOp').mockImplementation(() => {
        expect(open).toBe(false);
        worn += carried;
        carried = 0;
        return true;
    });
    const task = await start(new MossGiant(), { combatStyle: 'range', bow: darts.name, ammoWithdraw: 50, foodWithdraw: 1 });
    const gear = task('GearEquip');
    expect(gear.validate()).toBe(false);
    worn = 0;
    expect(gear.validate()).toBe(true);
    await gear.execute();
    expect(worn).toBe(3);
    worn = 0;
    const bank = task('BankRun');
    expect(bank.validate()).toBe(true);
    await bank.execute();
    expect(withdraw).toHaveBeenCalledTimes(1);
    expect(withdraw).toHaveBeenCalledWith(darts.name, 50);
    expect(worn).toBe(50);
    expect(bank.validate()).toBe(false);
    expect(walk.mock.calls.at(-1)?.[0]).toEqual(field);
});

test('death parks the dungeon run while the moss giant run recovers at its field', async () => {
    const fire = new FireGiant();
    const moss = new MossGiant();
    const parked = (await start(fire))('Parked');
    const recover = (await start(moss))('DeathRecovery');
    spyOn(Game, 'tile').mockReturnValue(new Tile(3222, 3218));
    bus.emit('chat.message', { type: 0, username: null, text: 'Oh dear, you are dead!' });
    expect(parked.validate()).toBe(true);
    expect(moss.died).toBe(true);
    expect(recover.validate()).toBe(true);
    spyOn(Game, 'tile').mockReturnValue(field);
    expect(recover.validate()).toBe(false);
    expect(moss.died).toBe(false);
    expect(parked.validate()).toBe(true);
});

test.each([
    { hp: 68, eaten: 'Lobster' },
    { hp: 76, eaten: 'Slice of cake' },
    { hp: 80, eaten: 'Slice of cake' }
])('Brimhaven chooses the right bite at $hp HP and confirms a free slot even at full health', async ({ hp, eaten }) => {
    const restore = stubProps(cfg, { foodName: 'Lobster', cake: true });
    const pack = ['Lobster', 'Slice of cake'].map((name, slot) => ({ name, id: slot + 1, slot, comId: 1, count: 1, ops: ['Eat'] }));
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(Skills, 'level').mockReturnValue(80);
    spyOn(Skills, 'effective').mockReturnValue(hp);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(Input, 'heldOp').mockImplementation((_, slot) => {
        expect(pack.splice(slot, 1)[0]?.name).toBe(eaten);
        return true;
    });
    try {
        expect(needEat()).toBe(hp < 80);
        expect(await eatOnce(new BrimhavenMossGiants(), hp === 80)).toBe(true);
    } finally {
        restore();
    }
});
