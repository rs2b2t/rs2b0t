import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import * as dungeon from '#/bot/api/ai/quests/defs/ikov/dungeon.js';
import { IKOV_NAME, IKOV_NPC, IKOV_OBJ } from '#/bot/api/ai/quests/defs/ikov/areas.js';
import { fightFireWarrior, killLucien, warriorPlan } from '#/bot/api/ai/quests/defs/ikov/fight.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import { foePeakHit } from '#/bot/api/ai/quests/fight/melee.js';
import { holdProtection, QuestPrayerState, setQuestPrayer } from '#/bot/api/ai/quests/prayer.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { PrayerFlick } from '#/bot/api/prayer/PrayerFlick.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

const WARRIOR_INDEX = 12;
/** Attacks sent, the last of which brings the warrior down. */
const LIFE = 3;

let tick = 0;
let events: string[] = [];
let facing = -1;
let attacks = 0;
let lines: string[] = [];
const log = (line: string): void => { lines.push(line); };

const warrior = {
    index: WARRIOR_INDEX, id: IKOV_NPC.FIRE_WARRIOR, name: 'Fire Warrior of Lesarkus',
    tile: () => ({ x: 2646, z: 9866 }), distance: () => 4, health: 0, snap: { totalHealth: 0 },
    interact: async () => {
        attacks++;
        events.push(`attack ${QuestPrayerState.held}`);
        facing = attacks < LIFE ? WARRIOR_INDEX : -1;
        return true;
    }
};

beforeEach(() => {
    tick = 0;
    events = [];
    facing = -1;
    attacks = 0;
    lines = [];
    const query = { where: () => query, action: () => query, within: () => query, nearest: () => (attacks < LIFE ? warrior : null), results: () => [] };
    spyOn(Npcs, 'query').mockReturnValue(query as never);
    spyOn(dungeon, 'escapePocket').mockResolvedValue(true);
    spyOn(dungeon, 'wearFearPendant').mockResolvedValue(true);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(DirectNavigator, 'walkTo').mockResolvedValue(true);
    spyOn(Equipment, 'equipById').mockResolvedValue(true);
    spyOn(Equipment, 'equip').mockResolvedValue(true);
    spyOn(Equipment, 'contains').mockImplementation(name => name === IKOV_NAME.PENDANT_ARMADYL);
    spyOn(Equipment, 'items').mockReturnValue([{ name: IKOV_NAME.ICE_ARROWS, id: IKOV_OBJ.ICE_ARROW, count: 20 }] as never);
    spyOn(reader, 'inventory').mockReturnValue([]);
    spyOn(reader, 'selfFaceEntity').mockImplementation(() => facing);
    spyOn(reader, 'groundItems').mockReturnValue([]);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Modals, 'closeIfOpen').mockResolvedValue(undefined);
    spyOn(Game, 'tick').mockImplementation(() => tick);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Game, 'setCombatMode').mockReturnValue(true);
    spyOn(Execution, 'delayTicks').mockImplementation(async () => { tick++; });
    // A bite every fourth tick, which clears the attack.
    spyOn(Sustain, 'run').mockImplementation(async () => { if (tick % 4 === 3) facing = -1; });
    spyOn(Prayer, 'max').mockReturnValue(37);
    spyOn(Prayer, 'points').mockReturnValue(37);
    spyOn(Prayer, 'available').mockReturnValue(true);
    spyOn(PrayerFlick, 'running').mockReturnValue(false);
    spyOn(PrayerFlick, 'start').mockImplementation(name => { events.push(`raise ${name}`); });
});

afterEach(() => {
    holdProtection(null);
    setQuestPrayer(null, null);
    mock.restore();
});

test('the Fire Warrior is only a caster, and Protect from Magic leaves nothing of him', () => {
    const peak = (prayer: number): number => foePeakHit(warriorPlan({ prayer, prayerLevel: 37 }).foe);
    expect(peak(0)).toBe(peak(37));
    expect(warriorPlan({ prayer: 37, prayerLevel: 37 }).foe.zap).toMatchObject({ share: 1, lands: 0 });
    expect(warriorPlan({ prayer: 36, prayerLevel: 36 }).foe.zap).toMatchObject({ share: 1, lands: 'magic' });
});

test('he is shot under Protect from Magic, and attacked again after each bite', async () => {
    expect(await fightFireWarrior(log, IKOV_OBJ.YEW_SHORTBOW)).toBe(true);
    expect(events).toEqual(['attack magic', 'attack magic', 'attack magic']);
    expect(QuestPrayerState.held).toBeNull();
    expect(lines.at(-1)).not.toContain('outlived');
});

test('the prayer is up before the door that brings him is opened', async () => {
    const query = { where: () => query, action: () => query, within: () => query, nearest: () => null, results: () => [] };
    spyOn(Npcs, 'query').mockReturnValue(query as never);
    spyOn(reader, 'locs').mockImplementation(() => { events.push('door'); return []; });
    expect(await fightFireWarrior(log, IKOV_OBJ.YEW_SHORTBOW)).toBe(false);
    expect(lines).toContain('ikov: no fire warrior door in reach');
    expect(QuestPrayerState.held).toBeNull();
});

test('Lucien is fought by hand under a flicked prayer, and only with the pendant on', async () => {
    const steps: unknown[] = [];
    spyOn(fightExec, 'runFightStep').mockImplementation(async step => { steps.push(step); return true; });
    expect(await killLucien(log)).toBe(true);
    expect(steps).toMatchObject([{ kind: 'fight', npcId: IKOV_NPC.LUCIEN_HOSTILE, pray: 'melee' }]);
    spyOn(Equipment, 'contains').mockReturnValue(false);
    spyOn(Equipment, 'equip').mockResolvedValue(false);
    expect(await killLucien(log)).toBe(false);
    expect(steps).toHaveLength(1);
});
