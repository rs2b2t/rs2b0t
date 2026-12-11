import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { attach, detach, reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import * as dialogue from '#/bot/api/ai/quests/exec/primitives.js';
import { DS_NPC } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Game } from '#/bot/api/game/Game.js';
import { Input } from '#/bot/input/Input.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import CollisionMap from '#/client/dash3d/CollisionMap.js';
import { dragonArmourTrip, type ArmourTripStatus } from '#/bot/runtime/WorldSwitch.js';
import * as armourShop from '#/bot/scripts/JiveDragons/redArmourShop.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import GreenDragon from '#/bot/scripts/JiveDragons/wildernessHunt.js';
import { prepareHuntArmour } from '#/bot/scripts/JiveDragons/huntArmour.js';
import Tile from '#/bot/geometry/Tile.js';
import { fullMapFinder, hasCollisionPack } from '../../lib/navCollision.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import { richTransportQuestMap } from '#/bot/event/webwalk/transportQuestReqs.js';

const browser = Reflect.get(window, 'happyDOM') as { setURL(url: string): void };
const initialUrl = location.href;
afterEach(() => { browser.setURL(initialUrl); mock.restore(); });

const here = { x: 3216, z: 3820, level: 0 };
const me = 32768 + 9;

function red(index: number, dx: number, dz: number, faceEntity = -1): NpcSnapshot {
    return { index, id: 53, name: 'Red dragon', anim: -1, level: 152, size: 4,
        tile: { x: here.x + dx, z: here.z + dz, level: 0 }, distance: Math.max(Math.abs(dx), Math.abs(dz)),
        inCombat: false, faceEntity, ops: [null, 'Attack'], health: 0, totalHealth: 0 };
}

const armour = [
    { id: 1161, name: 'Adamant full helm', slot: 0 },
    { id: 1123, name: 'Adamant platebody', slot: 4 },
    { id: 1073, name: 'Adamant platelegs', slot: 7 }
].map(item => ({ ...item, count: 1, comId: 1688, ops: ['Remove'] }));

async function hunt(dragons: NpcSnapshot[], useCannon = false, combatStyle = 'melee') {
    spyOn(Game, 'tile').mockReturnValue(here);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(reader, 'selfSlot').mockReturnValue(9);
    spyOn(reader, 'npcs').mockImplementation(() => dragons);
    spyOn(Equipment, 'contains').mockImplementation(name => name === 'Dragonfire shield');
    spyOn(reader, 'equipment').mockReturnValue(armour);
    const level = Skills.level.bind(Skills);
    spyOn(Skills, 'level').mockImplementation(name => name === 'defence' ? 50 : level(name));
    const bot = new GreenDragon();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ target: 'Red dragon', combatStyle, useCannon, useSpecial: false, usePotions: false, solveClues: false });
    await bot.onStart();
    bot.noteBankEmpty(true);
    const attack = spyOn(Input, 'interactNpc').mockReturnValue(true);
    const wait = spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(EventSignal, 'pending').mockImplementation(() => attack.mock.calls.length > 0 || wait.mock.calls.length > 0);
    const task = (name: string) => bot['tasks'].find(task => Reflect.get(task, 'name') === name);
    return { task, attack, wait, bot };
}

test('an unequipped Wilderness hunter banks before returning or attacking', async () => {
    const { task, attack } = await hunt([red(1, 8, 0)]);
    spyOn(Equipment, 'contains').mockReturnValue(false);
    expect(await task('BankRun')!.validate()).toBe(true);
    expect(await task('Fight')!.validate()).toBe(false);
    await task('Fight')!.execute();
    expect(attack).not.toHaveBeenCalled();
    spyOn(Game, 'tile').mockReturnValue({ x: 3094, z: 3493, level: 0 });
    expect(await task('ReturnToField')!.validate()).toBe(false);
});

test.each(['missing', 'from duke', 'wear refused', 'wear unconfirmed', 'already in backpack', 'worn after withdrawal'])('bank departure with a dragonfire shield %s', async state => {
    const { bot, task } = await hunt([]);
    const shield = 'Dragonfire shield';
    const bank = { x: 3094, z: 3493, level: 0 };
    let held = state === 'already in backpack';
    const shouldLeave = state === 'from duke' || held || state === 'worn after withdrawal';
    let worn = false;
    spyOn(Game, 'tile').mockReturnValue(bank);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    const field = spyOn(Traversal, 'walkTo').mockResolvedValue(true);
    spyOn(Bank, 'openNearest').mockResolvedValue(true);
    spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'countById').mockImplementation(id => id === 1540 && state !== 'from duke' && state !== 'missing' ? 1 : 0);
    spyOn(Bank, 'close').mockResolvedValue(true);
    const duke = spyOn(dialogue, 'talkStrict').mockImplementation(async () => {
        if (state === 'from duke') held = true;
        return held;
    });
    spyOn(Bank, 'withdraw').mockImplementation(name => {
        if (name === shield && state !== 'missing' && state !== 'from duke') held = true;
        return held;
    });
    spyOn(reader, 'inventory').mockImplementation(() => held ? [{ id: 1540, name: shield, slot: 0, count: 1, comId: 1, ops: ['Wear'] }] : []);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => !!check());
    spyOn(Equipment, 'contains').mockImplementation(name => name === shield ? worn : true);
    spyOn(Equipment, 'equip').mockImplementation(async name => {
        if (name === shield && held && shouldLeave) worn = true;
        return worn || state === 'wear unconfirmed';
    });
    const finish = mock((_reason: string) => {});
    bot.bindFinish(finish);
    await task('BankRun')!.execute();
    expect(walk.mock.calls[0]?.[1].policy?.denyTransportNames).toContain('Spirit Tree');
    const destinations = walk.mock.calls.map(([tile]) => [tile.x, tile.z]);
    expect(duke).toHaveBeenCalledTimes(state === 'from duke' || state === 'missing' ? 1 : 0);
    if (state === 'from duke') {
        expect(destinations.slice(0, 3)).toEqual([[bank.x, bank.z], [DS_NPC.DUKE.x, DS_NPC.DUKE.z], [bank.x, bank.z]]);
    }
    if (shouldLeave) {
        expect(field.mock.calls[0]?.[0]).toEqual(expect.objectContaining(here));
        expect(field.mock.calls[0]?.[1]?.avoidZones).toHaveLength(2);
        expect(worn).toBe(true);
    } else {
        expect(field).not.toHaveBeenCalled();
        expect(destinations).not.toContainEqual([here.x, here.z]);
        expect(finish.mock.calls[0]?.[0]).toMatch(/dragonfire shield/i);
    }
});

test.each(['mage', 'melee'])('a %s hunter packs a knife only when its trip weapon cannot cut the web', async combatStyle => {
    const { task } = await hunt([], false, combatStyle);
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Traversal, 'walkTo').mockResolvedValue(false);
    spyOn(Bank, 'openNearest').mockResolvedValue(true);
    spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined);
    spyOn(Bank, 'count').mockImplementation(name => name === 'Knife' ? 1 : 0);
    spyOn(Equipment, 'contains').mockReturnValue(true);
    let knife = false;
    spyOn(reader, 'inventory').mockImplementation(() => knife ? [{ id: 946, name: 'Knife', slot: 0, count: 1, comId: 3214, ops: [] }] : []);
    const withdraw = spyOn(Bank, 'withdraw').mockImplementation(name => {
        if (name === 'Knife') knife = true;
        return knife;
    });
    await task('BankRun')!.execute();
    expect(withdraw.mock.calls.some(([name]) => name === 'Knife')).toBe(combatStyle === 'mage');
});

test('an otherwise supplied red hunter banks for a missing chest before travelling or attacking', async () => {
    const { task } = await hunt([red(1, 1, 0)]);
    spyOn(reader, 'equipment').mockReturnValue(armour.filter(piece => piece.slot !== 4));
    expect(await task('Fight')!.validate()).toBe(false);
    spyOn(Game, 'tile').mockReturnValue({ x: 3094, z: 3493, level: 0 });
    expect(await task('BankRun')!.validate()).toBe(true);
    expect(await task('ReturnToField')!.validate()).toBe(false);
});

test('restock equips banked rune over worn adamant and keeps adamant in the other slots', async () => {
    const { task } = await hunt([]);
    const worn = [...armour];
    const helm = { ...armour[0], id: 1163, name: 'Rune full helm' };
    let held = false;
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    spyOn(reader, 'inventory').mockImplementation(() => held ? [helm] : []);
    spyOn(reader, 'bankItems').mockImplementation(() => held ? [] : [helm]);
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'openNearest').mockResolvedValue(true);
    spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined);
    spyOn(Bank, 'withdraw').mockReturnValue(false);
    spyOn(Bank, 'withdrawById').mockImplementation(id => held = id === helm.id);
    spyOn(Bank, 'close').mockResolvedValue(true);
    spyOn(Equipment, 'equipById').mockImplementation(async id => {
        if (!held || id !== helm.id) return false;
        worn[0] = helm;
        held = false;
        return true;
    });
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    const field = spyOn(Traversal, 'walkTo').mockResolvedValue(true);
    await task('BankRun')!.execute();
    expect(worn.map(item => item.id)).toEqual([1163, 1123, 1073]);
    expect(field).toHaveBeenCalled();
});

test('a red hunt leaves equipment alone while a clue owns it', async () => {
    const { bot, task } = await hunt([]);
    spyOn(bot['solveClue']!, 'ownsEquipment').mockReturnValue(true);
    spyOn(reader, 'inventory').mockReturnValue([{ ...armour[0], id: 1333, name: 'Rune scimitar' }]);
    expect(await task('GearEquip')!.validate()).toBe(false);
});

test('keeps a worn rune platebody while Dragon Slayer status is loading', async () => {
    const { bot } = await hunt([]);
    spyOn(Quests, 'status').mockReturnValue('unknown');
    spyOn(reader, 'equipment').mockReturnValue([armour[0], { ...armour[1], id: 1127, name: 'Rune platebody' }, armour[2]]);
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    const visit = spyOn(dragonArmourTrip, 'visit');
    expect(await bot.prepareRedArmour()).toBe(true);
    expect(visit).not.toHaveBeenCalled();
});

test('reports a missing slot for shopping only after the bank and pack are readable', async () => {
    await hunt([]);
    spyOn(reader, 'equipment').mockReturnValue([armour[0], armour[2]]);
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    const pack = spyOn(Bank, 'backpackReady').mockResolvedValue(false);
    expect(await prepareHuntArmour('Lobster', () => {})).toEqual({ status: 'failed' });
    pack.mockResolvedValue(true);
    const result = await prepareHuntArmour('Lobster', () => {});
    expect(result.status).toBe('missing');
    if (result.status === 'missing') {
        expect(result.groups.find(group => group.slot === 'torso')?.candidates).toContainEqual(expect.objectContaining({ id: 1123 }));
    }
});

test('a successful wear click with no equipment change cannot release the hunter from the bank', async () => {
    await hunt([]);
    spyOn(reader, 'equipment').mockReturnValue([armour[0], armour[2]]);
    spyOn(reader, 'inventory').mockReturnValue([armour[1]]);
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Equipment, 'equipById').mockResolvedValue(true);
    expect(await prepareHuntArmour('Lobster', () => {})).toEqual({ status: 'failed', reason: expect.stringContaining('Adamant platebody') });
});

test.each([true, false])('only shops on W1, then requests the original world after the purchase result %s', async success => {
    const { task } = await hunt([]);
    const pack = armour.filter(item => item.slot !== 4);
    spyOn(reader, 'equipment').mockReturnValue(pack);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    const field = spyOn(Traversal, 'walkTo').mockResolvedValue(true);
    spyOn(Bank, 'openNearest').mockResolvedValue(true);
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined);
    let phase: ArmourTripStatus = 'home';
    const status = spyOn(dragonArmourTrip, 'status').mockImplementation(() => phase);
    const world = spyOn(dragonArmourTrip, 'world').mockReturnValue(2);
    const visit = spyOn(dragonArmourTrip, 'visit').mockImplementation(() => { phase = 'switching'; return true; });
    const back = spyOn(dragonArmourTrip, 'returnHome').mockReturnValue(true);
    const buy = spyOn(armourShop, 'shopRedArmour').mockResolvedValue(success ? { status: 'ready' } : { status: 'failed', reason: 'No stock' });
    await task('BankRun')!.execute();
    expect(visit).toHaveBeenCalledTimes(1);
    expect(buy).not.toHaveBeenCalled();
    status.mockReturnValue('shopping');
    world.mockReturnValue(1);
    expect(await task('ArmourMarketTrip')!.validate()).toBe(true);
    await task('ArmourMarketTrip')!.execute();
    expect(buy).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledWith(success, success ? undefined : 'No stock');
    expect(field).not.toHaveBeenCalled();
});

test('restocks the hunting kit after the clue task finishes', async () => {
    const { bot, task } = await hunt([]);
    spyOn(bot['solveClue']!, 'execute').mockResolvedValue(undefined);
    await task('SolveClue')!.execute();
    expect(await task('BankRun')!.validate()).toBe(true);
    expect(await task('Fight')!.validate()).toBe(false);
});

test('pulls the isolated red when a nearer pair share a hunt radius across their footprints', async () => {
    const { task, attack } = await hunt([red(1, 8, 0), red(2, 15, 0), red(3, 0, 12)]);
    await task('Fight')!.execute();
    expect(attack.mock.calls.map(([index]) => index)).toEqual([3]);
});

test('waits for a safe pull when the only two reds overlap hunt ranges', async () => {
    const { task, attack } = await hunt([red(1, 8, 0), red(2, 15, 0)]);
    await task('Fight')!.execute();
    expect(attack).not.toHaveBeenCalled();
});

test('sticks to a lone aggressor while the player combat bar is still clear', async () => {
    const { task, attack } = await hunt([red(1, 6, 0), red(2, -8, 0, me)]);
    await task('Fight')!.execute();
    expect(attack.mock.calls.map(([index]) => index)).toEqual([2]);
});

test('a second red taking aggro mid-fight yields to a reachable retreat and rechecks before fighting', async () => {
    const clock = spyOn(Date, 'now').mockReturnValue(100_000);
    const dragons = [red(1, 3, 0, me), red(2, 3, 6, me)];
    const { task, attack, wait } = await hunt(dragons);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    const walk = spyOn(DirectNavigator, 'walk').mockReturnValue(true);
    spyOn(Reachability, 'canStep').mockImplementation((a, b) => b.z === a.z && b.x < a.x);
    await task('Fight')!.execute();
    expect(wait).not.toHaveBeenCalled();
    const retreat = task('SeparateRedDragons');
    expect(await retreat?.validate()).toBe(true);
    await retreat!.execute();
    expect(walk.mock.calls[0][0].x).toBeLessThan(here.x);
    expect(attack).not.toHaveBeenCalled();
    dragons[1].faceEntity = -1;
    expect(await retreat!.validate()).toBe(true);
    clock.mockReturnValue(110_000);
    expect(await retreat!.validate()).toBe(false);
});

test('leaves bones in place while collecting them would draw a second red', async () => {
    const dragons = [red(1, 2, 0, me), red(2, 9, 0)];
    const { task } = await hunt(dragons);
    spyOn(reader, 'groundItems').mockReturnValue([{ id: 536, name: 'Dragon bones', count: 1, ops: ['Take'],
        tile: { ...here, x: here.x + 6 }, distance: 6 }]);
    expect(await task('LootCorpse')!.validate()).toBe(false);
    dragons.pop();
    expect(await task('LootCorpse')!.validate()).toBe(true);
});

test('a dying red can no longer attack or draw a new pull', async () => {
    const dragons = [{ ...red(1, 4, 0, me), health: 0, totalHealth: 140 }, red(2, -14, 0)];
    const { task, attack } = await hunt(dragons);
    await task('Fight')!.execute();
    expect(attack.mock.calls.map(([index]) => index)).toEqual([2]);
});

test('a supplied cannon account holds its ground against two reds and still yields for a player attack', async () => {
    const previous = globalThis.location.href;
    const browser = Reflect.get(window, 'happyDOM') as { setURL(url: string): void };
    browser.setURL('http://localhost/bot.html?world=1');
    spyOn(Quests, 'status').mockReturnValue('complete');
    spyOn(Game, 'myName').mockReturnValue('group hunter');
    const key = 'rs2b0t:red-cannon:group hunter';
    localStorage.setItem(key, JSON.stringify({ x: here.x - 1, z: here.z - 1, stage: 4, decayed: false, world: 1 }));
    try {
        const dragons = [red(1, 3, 0, me), red(2, 3, 6, me)];
        const { task } = await hunt(dragons, true);
        spyOn(Equipment, 'contains').mockReturnValue(true);
        spyOn(reader, 'inventory').mockReturnValue([{ id: 379, slot: 0, comId: 1, name: 'Lobster', ops: ['Eat'], count: 5 }]);
        spyOn(Inventory, 'count').mockImplementation(n => n === 'Cannonball' ? 100 : 0);
        expect(await task('SeparateRedDragons')!.validate()).toBe(false);
        spyOn(Game, 'attackedByPlayer').mockReturnValue(true);
        expect(await task('Escape')!.validate()).toBe(true);
        expect(await task('ServiceCannon')!.validate()).toBe(false);
        expect(await task('Fight')!.validate()).toBe(false);
    } finally {
        localStorage.removeItem(key);
        browser.setURL(previous);
    }
});

test('attacks a red already fighting an unknown player when it is the only target', async () => {
    const dragon = { ...red(2, 8, 0, 32768 + 21), inCombat: true };
    const { task, attack } = await hunt([dragon]);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(reader, 'selfFaceEntity').mockReturnValue(-1);
    expect(await task('Fight')!.validate()).toBe(true);
    await task('Fight')!.execute();
    expect(attack.mock.calls.map(([index]) => index)).toEqual([2]);
});

test('a nearer engaged red is eligible even when a free red is available', async () => {
    const nearer = { ...red(1, 7, 0), inCombat: true };
    const { task, attack } = await hunt([red(2, -17, 0), nearer]);
    await task('Fight')!.execute();
    expect(attack.mock.calls.map(([index]) => index)).toEqual([1]);
});

test('the script picker exposes one dragon hunt and the green site uses its configured field', async () => {
    await import('#/bot/scripts/index.js');
    const { ScriptRegistry } = await import('#/bot/runtime/ScriptRegistry.js');
    const names = ScriptRegistry.list().map(meta => meta.name);
    expect(names).toContain('JiveDragons');
    expect(names).not.toContain('GreenDragon');
    expect(ScriptRegistry.get('GreenDragon')).toBeUndefined();
    const meta = ScriptRegistry.get('JiveDragons')!;
    const field = new Tile(3100, 3810);
    const settings = new SettingsBag({ site: 'wilderness-green', wild_anchorTile: field });
    const bot = meta.create(settings);
    bot.settings = settings;
    bot.bindLog(() => {});
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Game, 'tile').mockReturnValue(field);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    try {
        await bot.onStart?.();
        expect(bot.grindTargets()).toEqual(['green dragon']);
        expect(bot.settings.tile('anchorTile', Tile.from(here))).toEqual(field);
        expect(bot.recoveryAnchor?.()).toEqual(new Tile(3094, 3493));
    } finally {
        bot.onStop?.();
        bot.disposeSubscriptions();
    }
});

test.each([undefined, new Tile(2725, 3491)])('the JiveDragons Wilderness site banks at Ardougne or its configured stand %p', async override => {
    await import('#/bot/scripts/index.js');
    const { ScriptRegistry } = await import('#/bot/runtime/ScriptRegistry.js');
    const meta = ScriptRegistry.get('JiveDragons')!;
    expect(meta.settingsSchema?.site.options).toContain('wilderness-red');
    const settings = new SettingsBag({ site: 'wilderness-red', wild_combatStyle: 'mage', food: 'Shark', wild_bankTile: override });
    const bot = meta.create(settings);
    expect(bot).toBeInstanceOf(GreenDragon);
    bot.settings = settings;
    browser.setURL('http://localhost/bot.html?world=2');
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Game, 'tile').mockReturnValue(here);
    spyOn(Game, 'myName').mockReturnValue('Follower');
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    bot.bindLog(() => {});
    try {
        await bot.onStart?.();
        expect(bot.grindTargets()).toEqual(['red dragon']);
        expect(bot.settings.str('combatStyle')).toBe('mage');
        expect(bot.settings.str('food')).toBe('Shark');
        const bank = override ?? new Tile(2616, 3332);
        expect(bot.recoveryAnchor?.()).toEqual(bank);
        const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
        await (bot as GreenDragon)['solveClue']!['bankFirst']();
        expect(walk.mock.calls[0]?.[0]).toEqual(bank);
        expect(walk.mock.calls[0]?.[1].policy?.denyTransportNames).toContain('Spirit Tree');
        if (!override && hasCollisionPack) {
            const route = fullMapFinder().findPath(here, bank, {
                state: { ...emptyWorldStateData(), quests: richTransportQuestMap(), canSlashWeb: true },
                useTeleportCatalog: false
            });
            expect(route.ok).toBe(true);
            if (route.ok) {
                const hops = route.hops.map(h => h.locName);
                expect(hops).toContain('Lever');
                expect(hops).not.toContain('Spirit Tree');
            }
        }
    } finally {
        bot.onStop?.();
        bot.disposeSubscriptions();
    }
    expect(meta.create(new SettingsBag({ site: 'brimhaven-iron' }))).not.toBeInstanceOf(GreenDragon);
});

test.each(['arrived', 'interrupted', 'failed', 'closest', 'threw'])('guards red clue-return clicks until the baked walk %s', async result => {
    const { task } = await hunt([]);
    spyOn(Game, 'tile').mockReturnValue(result === 'arrived' ? here : { x: 3133, z: 3720, level: 0 });
    const clicked = mock(() => true);
    const locAction = mock(() => {});
    const baseX = 3100, baseZ = 3680;
    const player = { routeX: [33], routeZ: [40] };
    const collision = new CollisionMap();
    collision.blockGround(32, 40);
    attach({ ingame: true, minusedlevel: 0, mapBuildBaseX: baseX, mapBuildBaseZ: baseZ,
        world: { typeCode2: () => 128 }, collision: [collision], localPlayer: player, tryMove: clicked, doAction: locAction,
        menuAction: [], menuParamA: [], menuParamB: [], menuParamC: [] });
    spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    let pending = false;
    spyOn(EventSignal, 'pending').mockImplementation(() => pending);
    const walk = spyOn(Traversal, 'walkTo').mockImplementation(async (_dest, opts) => {
        expect(opts?.policy?.denyTransportNames).toContain('Spirit Tree');
        expect(opts?.avoidZones).toHaveLength(2);
        expect(Input.walk(34, 40)).toBe(false);
        expect(Input.walk(40, 38)).toBe(false);
        expect(Input.interactLoc(34, 40, 1, 1)).toBe(false);
        expect(Input.walk(32, 40)).toBe(false);
        expect(Input.interactLoc(32, 40, 1596 << 14, 1)).toBe(true);
        expect(Input.walk(33, 39)).toBe(true);
        if (result === 'threw') throw new Error('walk stopped');
        pending = result === 'interrupted';
        return result === 'arrived' || result === 'closest';
    });
    try {
        if (result === 'threw') await expect(task('ReturnToField')!.execute()).rejects.toThrow('walk stopped');
        else await task('ReturnToField')!.execute();
        expect(walk).toHaveBeenCalled();
        expect(walk).toHaveBeenCalledTimes(result === 'failed' || result === 'closest' ? 3 : 1);
        expect(clicked).toHaveBeenCalledTimes(walk.mock.calls.length);
        expect(locAction).toHaveBeenCalledTimes(walk.mock.calls.length);
        expect(Input.walk(34, 40)).toBe(true);
    } finally {
        detach();
    }
});
