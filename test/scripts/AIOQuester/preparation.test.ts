import { expect, test } from 'bun:test';
import { emptyMemory, enabledSkills } from '#/bot/scripts/AccountLeveler/planner.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';
import { supplyOffer } from '#/bot/scripts/AccountLeveler/offers.js';
import { planPreparation } from '#/bot/scripts/AIOQuester/preparation.js';

const snapshot = (): LevelerSnapshot => ({ levels: Object.fromEntries(enabledSkills.map(skill => [skill, 40])), stock: { coins: 100000, lobster: 100 }, bankReady: true, quests: {}, target: 60, wilderness: false, now: 1000 });
const plan = (s: LevelerSnapshot, request: Parameters<typeof planPreparation>[1]) => planPreparation(s, request, emptyMemory(), () => 0);

test('unread bank is refreshed before deciding whether food must be gathered', () => {
    expect(plan({ ...snapshot(), bankReady: false }, { food: { item: 'Shark', count: 20 } }).kind).toBe('refresh');
});

test('banked food satisfies exact quantities without training fishing', () => {
    const s = snapshot(); s.stock.shark = 20;
    expect(plan(s, { food: { item: 'Shark', count: 20 } }).kind).toBe('complete');
});

test('Elemental Workshop can replace one missing leather above combat 60', () => {
    const s = snapshot();
    Object.assign(s.levels, { attack: 65, strength: 65, defence: 65, hitpoints: 65 });
    Object.assign(s.stock, { 'rune scimitar': 1, 'rune platebody': 1, 'rune platelegs': 1 });
    const request = { items: [{ item: 'Leather', count: 1 }] };
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: {
        settings: { target: 'Cow' }, output: { item: 'Cowhide', count: 1 }
    } });
    s.stock.cowhide = 1;
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: {
        script: 'TannerBot', settings: { hideType: 'Soft leather', hidesPerTrip: 1 }, output: { item: 'Leather', count: 1 }
    } });
    s.stock.leather = 1;
    expect(plan(s, request).kind).toBe('complete');
});

test('Death Plateau can source missing bread from the Ardougne baker', () => {
    const s = snapshot();
    s.stock.trout = 10;
    s.stock['iron bar'] = 1;
    const request = { items: [{ item: 'Bread', count: 10 }, { item: 'Trout', count: 10 }, { item: 'Iron bar', count: 1 }] };
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: { id: 'quest-supplies' } });
    expect(supplyOffer('Bread')).toMatchObject({ keeper: 'Baker', item: { name: 'Bread', baseline: 10 } });
    s.stock.bread = 10;
    expect(plan(s, request).kind).toBe('complete');
});

test('Death Plateau sources cooked trout when the account has none', () => {
    const s = snapshot();
    Object.assign(s.stock, { bread: 10, 'iron bar': 1, 'fly fishing rod': 1, feather: 100, logs: 10 });
    const request = { items: [{ item: 'Bread', count: 10 }, { item: 'Trout', count: 10 }, { item: 'Iron bar', count: 1 }] };
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: { script: 'Fisher' } });
    s.stock['raw trout'] = 15;
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: { script: 'CookBot', output: { item: 'Trout', count: 10 } } });
});

test('Demon Slayer trains melee until the reported combat level reaches 42', () => {
    const s = { ...snapshot(), combatLevel: 37 };
    Object.assign(s.levels, { attack: 30, strength: 30, defence: 30, hitpoints: 35, prayer: 12, ranged: 10, magic: 10 });
    const request = { minCombat: 42 };
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: {
        script: 'AutoFighter', settings: { combatStyle: 'melee' }, prerequisiteLevels: { strength: 35 }
    } });
    s.levels.strength = 35;
    s.combatLevel = 41;
    expect(plan(s, request).kind).toBe('activity');
    s.combatLevel = 42;
    expect(plan(s, request).kind).toBe('complete');
});

test('prayer 43 trains prayer without starting another quest', () => {
    const result = plan(snapshot(), { skills: [{ skill: 'prayer', level: 43 }] });
    expect(result.kind).toBe('activity');
    if (result.kind !== 'activity') return;
    expect(result.plan.script).toBe('AutoFighter');
    expect(result.plan.prerequisiteLevels).toEqual({ prayer: 43 });
    expect(result.queue.some(step => step.script === 'AIOQuester')).toBe(false);
});

test('missing sharks train gathering and cooking prerequisites above level 60', () => {
    const s = snapshot();
    const fishing = plan(s, { food: { item: 'Shark', count: 20 } });
    expect(fishing.kind).toBe('activity');
    if (fishing.kind !== 'activity') return;
    expect(fishing.plan.script).toBe('Fisher');
    expect(fishing.plan.prerequisiteLevels).toEqual({ fishing: 60 });
    s.levels.fishing = 60;
    s.stock.logs = 1;
    const advancedFishing = plan(s, { food: { item: 'Shark', count: 20 } });
    expect(advancedFishing.kind === 'activity' && advancedFishing.plan.prerequisiteLevels).toEqual({ fishing: 76 });
    s.levels.fishing = 76;
    s.stock['raw lobster'] = 100;
    const cooking = plan(s, { food: { item: 'Shark', count: 20 } });
    expect(cooking.kind === 'activity' && cooking.plan.script).toBe('CookBot');
    expect(cooking.kind === 'activity' && cooking.plan.prerequisiteLevels).toEqual({ cooking: 60 });
    s.levels.cooking = 60;
    s.stock['raw swordfish'] = 100;
    const advancedCooking = plan(s, { food: { item: 'Shark', count: 20 } });
    expect(advancedCooking.kind === 'activity' && advancedCooking.plan.prerequisiteLevels).toEqual({ cooking: 80 });
});

test('ready shark skills produce raw sharks then cook exact requested food', () => {
    const s = snapshot(); s.levels.fishing = 76; s.levels.cooking = 80;
    const result = plan(s, { food: { item: 'Shark', count: 35 } });
    expect(result.kind).toBe('activity');
    if (result.kind !== 'activity') return;
    expect(result.plan.script).toBe('Fisher');
    expect(result.plan.settings.fishMethod).toBe('Harpoon — sharks');
    expect(result.queue.map(step => step.script)).toEqual(['Fisher', 'CookBot', '']);
    expect(result.queue[1].output).toEqual({ item: 'Shark', count: 35 });
    s.stock['raw shark'] = 28;
    const banked = plan(s, { food: { item: 'Shark', count: 35 } });
    expect(banked.kind === 'activity' && banked.plan.script).toBe('CookBot');
});

test('all unmet skill targets remain independently actionable after each completes', () => {
    const s = snapshot();
    const request = { skills: [{ skill: 'prayer', level: 43 }, { skill: 'agility', level: 56 }] };
    s.levels.prayer = 43;
    const result = plan(s, request);
    expect(result.kind === 'activity' && result.plan.objective).toBe('agility');
    s.levels.agility = 56;
    expect(plan(s, request).kind).toBe('complete');
});

test('unsupported items and quest locked skills return actionable blockers', () => {
    const item = plan(snapshot(), { items: [{ item: 'Mystery quest token', count: 2 }] });
    expect(item.kind).toBe('blocked');
    expect(item.kind === 'blocked' && item.reason).toContain('Mystery quest token');
    const herb = plan(snapshot(), { skills: [{ skill: 'herblore', level: 45 }] });
    expect(herb.kind).toBe('blocked');
    expect(herb.kind === 'blocked' && herb.reason).toContain('Druidic Ritual');
});

test('a purchase the account cannot pay for waits for a coin run', () => {
    const s = snapshot();
    s.stock = { coins: 30 };
    const request = { items: [{ item: 'Hammer', count: 1 }] };
    const first = plan(s, request);
    expect(first).toMatchObject({ kind: 'activity', plan: { id: 'quest-coins', script: 'ArdyThiever', settings: { thieveTarget: 'Guard' } } });
    if (first.kind !== 'activity') return;
    expect(first.queue.map(step => step.id)).toEqual(['quest-coins', 'quest-supplies']);
    s.stock.coins = first.plan.output!.count;
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: { id: 'quest-supplies' } });
});

test('a coin run is cut into legs, so a better pocket is picked as Thieving rises', () => {
    const s = snapshot();
    s.stock = {};
    const legs = [1, 10, 40].map(thieving => {
        s.levels.thieving = thieving;
        const leg = plan(s, { items: [{ item: 'Coins', count: 20000 }] });
        return leg.kind === 'activity' ? [leg.plan.settings.thieveTarget, leg.plan.output?.count] : leg;
    });
    expect(legs).toEqual([['Man', 500], ['Farmer', 2000], ['Guard', 5000]]);
    s.stock.coins = 19900;
    expect(plan(s, { items: [{ item: 'Coins', count: 20000 }] })).toMatchObject({ plan: { output: { item: 'Coins', count: 20000 } } });
    s.stock.coins = 20000;
    expect(plan(s, { items: [{ item: 'Coins', count: 20000 }] }).kind).toBe('complete');
});

test('coins no pickpocketing brings in are refused with the amount', () => {
    const s = snapshot();
    s.stock = { coins: 1000 };
    expect(plan(s, { items: [{ item: 'Coins', count: 90000 }] })).toEqual({ kind: 'blocked', reason: 'Cannot source 90000 Coins for Quest supplies' });
});

test('a broke account earns its fare for the coastal fishing route', () => {
    const s = snapshot();
    s.stock = { shrimps: 12 };
    expect(plan(s, { food: { item: 'Lobster', count: 8 } })).toMatchObject({ kind: 'activity', plan: { id: 'quest-coins', output: { item: 'Coins', count: 200 } } });
});

test('a Rune axe is saved up for before the Seers Market is asked', () => {
    const s = { ...snapshot(), seersWorld: true };
    s.stock = { coins: 9000 };
    const request = { items: [{ item: 'Rune axe', count: 1 }] };
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: { id: 'quest-coins', output: { item: 'Coins', count: 13000 } } });
    s.stock.coins = 13000;
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: { id: 'quest-rune-axe' } });
    expect(plan({ ...s, seersWorld: false }, request)).toMatchObject({ kind: 'blocked' });
});

test('empty food stocks gather travel food before attempting coastal lobster fishing', () => {
    const s = snapshot(); s.stock = { coins: 100000 };
    const result = plan(s, { food: { item: 'Lobster', count: 24 } });
    expect(result.kind).toBe('activity');
    if (result.kind !== 'activity') return;
    expect(result.plan.script).toBe('Fisher');
    expect(result.plan.settings.fishMethod).toBe('Small net — shrimp/anchovy');
    expect(result.queue.some(step => step.output?.item === 'Shrimps')).toBe(true);
});

test('banked raw sharks bypass fishing prerequisites when cooking is already sufficient', () => {
    const s = snapshot(); s.levels.fishing = 1; s.levels.cooking = 80; s.stock['raw shark'] = 28;
    const result = plan(s, { food: { item: 'Shark', count: 20 } });
    expect(result.kind === 'activity' && result.plan.script).toBe('CookBot');
    expect(result.kind === 'activity' && result.plan.output).toEqual({ item: 'Shark', count: 20 });
});

test('a partial banked raw shark stack is cooked before training fishing for more', () => {
    const s = snapshot(); s.levels.fishing = 1; s.levels.cooking = 80; s.stock['raw shark'] = 10;
    for (const count of [8, 20]) {
        const result = plan(s, { food: { item: 'Shark', count } });
        expect(result.kind === 'activity' && result.plan.script).toBe('CookBot');
        expect(result.kind === 'activity' && result.plan.needs.find(need => need.item === 'Raw shark')?.count).toBe(Math.min(count, 10));
    }
});


test('configured Cake is stolen to the exact whole cake stock target', () => {
    const s = snapshot(); s.stock.cake = 3; s.stock.bread = 30;
    s.stock['2/3 cake'] = 10;
    const result = plan(s, { food: { item: 'Cake', count: 16 } });
    expect(result.kind).toBe('activity');
    if (result.kind !== 'activity') return;
    expect(result.plan.script).toBe('QuestCakeSupply');
    expect(result.plan.output).toEqual({ item: 'Cake', count: 16 });
    expect(result.plan.settings.count).toBe(16);
    expect(result.plan.needs).toEqual([]);
});

test('cake stealing first trains its required thieving level', () => {
    const s = snapshot(); s.levels.thieving = 1;
    const result = plan(s, { food: { item: 'Cake', count: 8 } });
    expect(result.kind === 'activity' && result.plan.prerequisiteLevels).toEqual({ thieving: 5 });
});

test('Giant bat supplies include food and a retreat threshold below combat 15', () => {
    const s = snapshot();
    s.levels = Object.fromEntries(enabledSkills.map(skill => [skill, 10]));
    s.stock = { coins: 1624269, trout: 297, 'iron scimitar': 93, 'iron platebody': 1 };
    const result = plan(s, { items: [{ item: 'Bat bones', count: 1 }] });
    expect(result.kind).toBe('activity');
    if (result.kind !== 'activity') return;
    expect(result.plan.deathWalk).toBe(false);
    expect(result.plan.settings).toMatchObject({ target: 'Giant bat', food: 'Trout', foodWithdraw: 12 });
    expect(result.plan.settings.panicHp).toBeGreaterThan(0);
    expect(result.plan.needs.find(need => need.item === 'Trout')?.carry).toBe(12);
});

test('Watchtower bat bones are looted from Giant bats without burying the output', () => {
    const s = snapshot();
    Object.assign(s.stock, { 'black full helm': 1, coins: 14846888 });
    const result = plan(s, { items: [{ item: 'Bat bones', count: 1 }] });
    expect(result.kind).toBe('activity');
    if (result.kind !== 'activity') return;
    expect(result.plan.script).toBe('AutoFighter');
    expect(result.plan.settings.target).toBe('Giant bat');
    expect(result.plan.needs.filter(n => n.item.endsWith('helm')).map(n => n.item)).toEqual(['Black full helm']);
    expect(result.plan.settings.loot).toEqual(['Bat bones']);
    expect(result.plan.settings.buryBones).toBe(false);
    expect(result.plan.settings.buryBigBones).toBe(false);
    expect(result.plan.output).toEqual({ item: 'Bat bones', count: 1 });
    expect(result.plan.travel).toMatchObject({ x: 2589, z: 3478, level: 0 });
});

test('sources a missing spade from the Ardougne spawn during quest preparation', () => {
    expect(plan(snapshot(), { items: [{ item: 'Spade', count: 1 }] })).toMatchObject({ kind: 'activity',
        plan: { script: 'QuestGroundSupply', travel: { x: 2574, z: 3331 }, output: { item: 'Spade', count: 1 } } });
});

test('Legends uses a banked lockpick or prepares for the Yanille ground spawn', () => {
    const s = snapshot();
    const request = { items: [{ item: 'Lockpick', count: 1 }] };
    s.stock.lockpick = 1;
    expect(plan(s, request).kind).toBe('complete');
    delete s.stock.lockpick;
    expect(plan(s, request)).toMatchObject({ plan: { prerequisiteLevels: { agility: 57 } } });
    s.levels.agility = 57;
    expect(plan(s, request)).toMatchObject({ plan: { script: 'QuestGroundSupply', settings: { item: 'Lockpick' },
        travel: { x: 2615, z: 9571, level: 0 }, needs: expect.arrayContaining([{ item: 'Knife', count: 1, carry: 1 }]) } });
});

test('Watch Tower mines gold and then smelts only the bars still needed', () => {
    const s = snapshot();
    const request = { items: [{ item: 'Gold bar', count: 1 }] };
    expect(plan(s, request)).toMatchObject({ plan: { script: 'Miner', settings: { location: 'North Brimhaven Mine' } } });
    s.stock['gold ore'] = 1;
    expect(plan(s, request)).toMatchObject({ plan: { script: 'SmelterBot', settings: { bar: 'Gold' } } });
    s.stock['gold bar'] = 1;
    expect(plan(s, request).kind).toBe('complete');
});

test('Tai Bwo Wannai Trio seaweed is picked from the known coast spawn', () => {
    const result = plan(snapshot(), { items: [{ item: 'Seaweed', count: 1 }] });
    expect(result.kind).toBe('activity');
    if (result.kind !== 'activity') return;
    expect(result.plan.script).toBe('QuestGroundSupply');
    expect(result.plan.output).toEqual({ item: 'Seaweed', count: 1 });
    expect(result.plan.travel).toMatchObject({ x: 2708, z: 3728, level: 0 });
});

test('agility potions earn six Brimhaven tickets, trade for toadflax, then brew', () => {
    const s = snapshot();
    const request = { items: [{ item: 'Agility potion(3)', count: 2 }] };
    const result = plan(s, request);
    expect(result.kind).toBe('activity');
    if (result.kind !== 'activity') return;
    expect(result.queue.map(step => step.script)).toEqual(['QuestArenaTickets', 'QuestToadflax', 'PotionMaker', '']);
    expect(result.plan.output).toEqual({ item: 'Agility arena ticket', count: 6 });
    expect(result.plan.settings).toMatchObject({ count: 6, food: 'Lobster', stealRestock: false });
    s.stock['agility arena ticket'] = 6;
    const trade = plan(s, request);
    expect(trade.kind === 'activity' && trade.plan.script).toBe('QuestToadflax');
    expect(trade.kind === 'activity' && trade.plan.needs).toContainEqual({ item: 'Agility arena ticket', count: 6, carry: 6 });
    s.stock.toadflax = 2;
    const legs = plan(s, request);
    expect(legs.kind === 'activity' && legs.plan.script).toBe('HerbloreSecondaries');
    s.stock["toad's legs"] = 2;
    const brew = plan(s, request);
    expect(brew.kind === 'activity' && brew.plan.script).toBe('PotionMaker');
    expect(brew.kind === 'activity' && brew.plan.settings).toMatchObject({ herb: 'Toadflax', secondary: "Toad's legs" });
});

test('agility potion preparation reuses unfinished potions by exact ID and gathers only the remaining herbs', () => {
    const s = snapshot();
    s.stock['#3002'] = 1;
    s.stock['unfinished potion'] = 20;
    s.stock['agility potion(3)'] = 1;
    const result = plan(s, { items: [{ item: 'Agility potion(3)', count: 3 }] });
    expect(result.kind === 'activity' && result.plan.output).toEqual({ item: 'Agility arena ticket', count: 3 });
    s.stock['#3002'] = 2;
    s.stock["toad's legs"] = 2;
    const brew = plan(s, { items: [{ item: 'Agility potion(3)', count: 3 }] });
    expect(brew.kind === 'activity' && brew.plan.script).toBe('PotionMaker');
    expect(brew.kind === 'activity' && brew.plan.needs.some(need => ['Toadflax', 'Vial of water'].includes(need.item))).toBe(false);
});

test('agility potion preparation trains Herblore to 34 only when brewing is needed', () => {
    const s = snapshot(); s.levels.herblore = 3; s.quests['Druidic Ritual'] = true;
    const request = { items: [{ item: 'Agility potion(3)', count: 2 }] };
    const result = plan(s, request);
    expect(result.kind === 'activity' && result.queue.some(step => step.prerequisiteLevels?.herblore === 5)).toBe(true);
    s.levels.herblore = 33;
    const final = plan(s, request);
    expect(final.kind === 'activity' && final.queue.some(step => step.prerequisiteLevels?.herblore === 34)).toBe(true);
    s.stock['agility potion(3)'] = 2;
    expect(plan(s, request).kind).toBe('complete');
});

test('Legends makes an unpowered orb from available supplies or gathers them from scratch', () => {
    const s = snapshot();
    s.levels.crafting = 46;
    const request = { items: [{ item: 'Unpowered orb', count: 1 }] };
    for (const [output, script] of [
        ['Glassblowing pipe', 'QuestGroundSupply'], ['Bucket of sand', 'QuestGroundSupply'],
        ['Seaweed', 'QuestGroundSupply'], ['Soda ash', 'QuestGlassSupply'],
        ['Molten glass', 'QuestGlassSupply'], ['Unpowered orb', 'QuestGlassSupply']
    ] as const) {
        expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: { script, output: { item: output, count: 1 } } });
        s.stock[output.toLowerCase()] = 1;
    }
    expect(plan(s, request).kind).toBe('complete');
});

test('a banked orb skips the glassblowing level requirement', () => {
    const s = snapshot();
    const request = { items: [{ item: 'Unpowered orb', count: 1 }] };
    s.stock['unpowered orb'] = 1;
    expect(plan(s, request).kind).toBe('complete');
    delete s.stock['unpowered orb'];
    s.stock.leather = 100;
    s.stock.needle = 1;
    s.stock.thread = 100;
    expect(plan(s, request)).toMatchObject({ kind: 'activity', plan: { prerequisiteLevels: { crafting: 43 } } });
    s.levels.crafting = 43;
    expect(plan(s, request)).toMatchObject({ kind: 'activity', queue: expect.arrayContaining([
        expect.objectContaining({ prerequisiteLevels: { crafting: 46 } })
    ]) });
});

test('Legends sources each missing ingredient for twelve prayer doses', () => {
    const s = snapshot();
    const request = { items: [{ item: 'Prayer potion(4)', count: 3 }] };
    s.stock['rune scimitar'] = 1;
    s.stock['#99'] = 1;
    expect(plan(s, request)).toMatchObject({ plan: { script: 'AutoFighter', output: { item: '#207', count: 3 } } });
    s.stock['#207'] = 3;
    expect(plan(s, request)).toMatchObject({ plan: { script: 'HerbCleaner', output: { item: 'Ranarr weed', count: 3 } } });
    s.stock['ranarr weed'] = 3;
    expect(plan(s, request)).toMatchObject({ plan: { script: 'HerbloreSecondaries', settings: { secondary: 'Snape grass' } } });
    s.stock['snape grass'] = 4;
    s.stock.coins = 0;
    expect(plan(s, request)).toMatchObject({ plan: { script: 'QuestGroundSupply', output: { item: 'Vial', count: 3 } } });
    s.stock.vial = 3;
    expect(plan(s, request)).toMatchObject({ plan: { script: 'PotionMaker', settings: { outputId: 139, outputCount: 4 },
        needs: expect.arrayContaining([{ item: 'Vial of water', count: 3, carry: 0 }]) } });
    s.stock['prayer potion(3)'] = 4;
    expect(plan(s, request)).toMatchObject({ plan: { script: 'QuestDecantPrayer', needs: [{ item: 'Prayer potion(3)', count: 2, carry: 2 }] } });
    s.stock['prayer potion(4)'] = 3;
    expect(plan(s, request).kind).toBe('complete');
});

test('partial prayer bottles can be combined without training Herblore', () => {
    const s = snapshot();
    s.levels.herblore = 1;
    s.stock['prayer potion(1)'] = 2;
    s.stock['prayer potion(2)'] = 1;
    expect(plan(s, { items: [{ item: 'Prayer potion(4)', count: 1 }] })).toMatchObject({
        plan: { script: 'QuestDecantPrayer', needs: [
            { item: 'Prayer potion(1)', count: 2, carry: 2 }, { item: 'Prayer potion(2)', count: 1, carry: 1 }
        ] }
    });
});

test('decanting preserves partial bottles requested for the original quest pack', () => {
    const s = snapshot();
    const request = { items: [{ item: 'Prayer potion(4)', count: 1 }, { item: 'Prayer potion(1)', id: 143, count: 1 }] };
    Object.assign(s.stock, { 'prayer potion(1)': 1, '#143': 1, 'prayer potion(3)': 1, '#99': 1, 'snape grass': 1 });
    expect(plan(s, request)).toMatchObject({ plan: { script: 'PotionMaker', settings: { outputId: 139, outputCount: 2 } } });
    s.stock['prayer potion(3)'] = 2;
    expect(plan(s, request)).toMatchObject({ plan: { script: 'QuestDecantPrayer', needs: [{ item: 'Prayer potion(3)', count: 2, carry: 2 }] } });
});

test('a missing prayer brew trains Herblore to 38', () => {
    const s = snapshot();
    s.levels.herblore = 37;
    s.quests['Druidic Ritual'] = true;
    Object.assign(s.stock, { 'guam leaf': 14, 'eye of newt': 14, 'vial of water': 14 });
    expect(plan(s, { items: [{ item: 'Prayer potion(4)', count: 1 }] })).toMatchObject({
        plan: { script: 'PotionMaker', prerequisiteLevels: { herblore: 38 } }
    });
});
