import { expect, test } from 'bun:test';
import { alternateCombatCamp, COMBAT_CAMPS, combatPlan } from '#/bot/scripts/AccountLeveler/combat.js';
import { methodFor } from '#/bot/scripts/AccountLeveler/methods.js';
import { emptyMemory, enabledSkills } from '#/bot/scripts/AccountLeveler/planner.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';

const snapshot = (): LevelerSnapshot => ({
    levels: Object.fromEntries(enabledSkills.map(skill => [skill, 99])),
    stock: { coins: 1000000, lobster: 100, 'climbing boots': 1, 'dusty key': 1, 'dragonfire shield': 1 },
    bankReady: true, quests: Object.fromEntries(COMBAT_CAMPS.flatMap(camp => camp.quests ?? []).map(quest => [quest, true])),
    target: 99, wilderness: true, now: 1000
});
const isolate = (id: string) => ({ ...emptyMemory(), cooldowns: Object.fromEntries(COMBAT_CAMPS.filter(camp => camp.id !== id).map(camp => [camp.id, 2000])) });

test.each([
    'edgeville-dungeon-giants', 'wilderness-hobgoblins',
    'burthorpe-guards', 'crandor-moss-giants', 'canifis-south-ghouls', 'gu-tanoth-ogres',
    'karamja-lesser-demons', 'crandor-lesser-demons', 'troll-stronghold-trolls', 'gu-tanoth-city-guards',
    'brimhaven-dungeon-moss-giants', 'brimhaven-dungeon-fire-giants'
])('ranged excludes %s without enforced safespot behaviour, even at maximum stats', id => {
    const s = snapshot();
    const memory = isolate(id);
    expect(combatPlan(s, 'attack', memory, () => 0)?.id).toBe(id);
    expect(combatPlan(s, 'magic', memory, () => 0)?.id).toBe(id);
    expect(combatPlan(s, 'ranged', memory, () => 0)).toBeNull();
});

test('leaving a crowded ranged Guard camp keeps Burthorpe excluded', () => {
    const s = snapshot();
    s.levels.ranged = 55;
    s.stock['#861'] = 1;
    const plan = combatPlan(s, 'ranged', isolate('falador-west-guards'), () => 0)!;
    expect(plan.needs.some(need => need.item === 'Magic shortbow' && need.equip)).toBe(true);
    const move = (id: string) => alternateCombatCamp(s, plan, isolate(id), () => 0,
        item => item === 'Coins' ? 200 : 12, item => item === 'Bronze arrow' ? 300 : 1);
    expect(move('varrock-west-guards')?.id).toBe('varrock-west-guards');
    expect(move('burthorpe-guards')).toBeNull();
});

test('a combat 99 ranger upgrades from bears and falls back to the next eligible camp', () => {
    const s = snapshot();
    Object.assign(s.levels, { ranged: 61, attack: 80, strength: 80, defence: 80, hitpoints: 80, prayer: 60 });
    const memory = emptyMemory();
    memory.cooldowns['ranging-guild'] = s.now + 60000;
    for (const roll of [0, 0.5, 0.999]) {
        expect(methodFor(s, 'ranged', memory, () => roll)?.id).toBe('ardougne-moss-giants');
    }
    memory.cooldowns['ardougne-moss-giants'] = s.now + 60000;
    expect(combatPlan(s, 'ranged', memory, () => 0)?.id).toBe('rimmington-hobgoblins');
    s.levels.defence = 20;
    expect(combatPlan(s, 'ranged', isolate('rimmington-hobgoblins'), () => 0)).toBeNull();
    s.levels.defence = 80;
    s.levels.ranged = 15;
    expect(combatPlan(s, 'ranged', isolate('ardougne-moss-giants'), () => 0)).toBeNull();
});

test('cooldowns and resource selection cannot force ranged into an unsafe higher group', () => {
    const s = snapshot();
    const memory = isolate('taverley-surface-druids');
    expect(combatPlan(s, 'ranged', memory, () => 0)).toBeNull();
    expect(combatPlan(s, 'ranged', memory, () => 0, '#199')).toBeNull();
    expect(combatPlan(s, 'attack', memory, () => 0, '#199')?.id).toBe('taverley-surface-druids');
});
