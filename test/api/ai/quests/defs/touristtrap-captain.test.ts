import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide, TOURIST_TRAP_STAGE } from '#/bot/api/ai/quests/defs/touristtrap.js';
import { captainStyle } from '#/bot/api/ai/quests/defs/touristtrapCaptain.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName } from '../../../../lib/questSteps.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const CAPTAIN = { x: 3270, z: 3029, level: 0 };
const STAND = { x: 3266, z: 3036, level: 0 };
const VARROCK = { x: 3253, z: 3420, level: 0 };
const IDS: Record<string, number> = { 'bronze pickaxe': 1265, 'rune pickaxe': 1275 };
const DESERT = ['desert shirt', 'desert robe', 'desert boots'];
const FIGHT = 'provoke and defeat the Mercenary Captain';

function account(level: number, change: Partial<QuestSnapshot> & { pick?: string; pack?: [string, number][] } = {}): QuestSnapshot {
    const { pick = 'bronze pickaxe', pack = [], ...rest } = change;
    return {
        journal: 'inProgress', stage: TOURIST_TRAP_STAGE.STARTED, noProgress: 0, bankKnown: true, bank: new Map(), bankCoins: 0,
        inv: new Map([['trout', 8], ['coins', 1000], ...pack]), invIds: new Map(),
        worn: new Set([...DESERT, pick]), wornIds: new Set([IDS[pick]!]),
        attack: level, strength: level, defence: level, hitpoints: level + 3, mining: level, magic: 1, prayer: 1, prayerLevel: 1,
        tile: CAPTAIN, freeSlots: 12, ...rest
    };
}

const praying = { prayer: 43, prayerLevel: 43 };
const RUNES: [string, number][] = [['mind rune', 171], ['air rune', 171]];

let undo: (() => void)[] = [];
const configuredFood = QuestFood.name;
beforeEach(() => { QuestFood.name = 'Trout'; });
afterEach(() => { QuestFood.name = configuredFood; });
afterEach(() => {
    for (const restore of undo) restore();
    undo = [];
});
const stub = <T extends object>(target: T, props: Partial<T>) => { undo.push(stubProps(target, props)); };

describe('how the Mercenary Captain is beaten', () => {
    test.each([
        { what: 'a strong account by hand with its pickaxe', snap: account(70, { pick: 'rune pickaxe' }), style: 'melee' },
        { what: 'one with Protect from Melee by hand at level 25', snap: account(25, praying), style: 'melee' },
        { what: 'the same one with its prayer bar empty', snap: account(25, { ...praying, prayer: 0 }), style: 'melee' },
        { what: 'level 30 without prayer from past his leash', snap: account(30), style: 'cast' },
        { what: 'a new account from past his leash', snap: account(1), style: 'cast' }
    ])('$what', ({ snap, style }) => {
        expect(captainStyle(snap)).toBe(style as 'melee' | 'cast');
    });

    test('a sword it wears on the way in does not count, as the camp takes it off', () => {
        expect(captainStyle({ ...account(30), wornIds: new Set([1333]) })).toBe('cast');
    });
});

describe('packing for him', () => {
    test('the desert is left for runes, and the pass is not crossed without them', () => {
        expect(customName(decide(account(20)))).toBe('cross the Shantay Pass north for supplies');
        const north = decide(account(20, { tile: VARROCK, magic: 1 }));
        expect(north).toMatchObject({ kind: 'buy', shop: { npc: 'Aubury' } });
        expect(customName(decide(account(20, { tile: VARROCK, pack: [...RUNES, ['shantay pass', 1]] })))).toBe('cross the Shantay Pass');
    });

    test('a higher Magic level takes a quarter of the casts', () => {
        const step = decide(account(20, { tile: VARROCK, magic: 13, bank: new Map([['mind rune', 500], ['fire rune', 500], ['air rune', 500]]) }));
        if (step.kind !== 'withdraw') throw new Error(step.kind);
        const minds = step.items.find(item => item.name.toLowerCase() === 'mind rune')!.qty;
        expect(minds).toBeGreaterThan(35);
        expect(minds).toBeLessThan(60);
    });

    test('with the runes in the pack, or the rest of them at the stand, he is fought', () => {
        expect(customName(decide(account(20, { pack: RUNES })))).toBe(FIGHT);
        expect(customName(decide(account(20, { tile: STAND, pack: [['mind rune', 9], ['air rune', 9]] })))).toBe(FIGHT);
        expect(customName(decide(account(20, { pack: RUNES, stage: TOURIST_TRAP_STAGE.KILLED_CAPTAIN })))).toBe('provoke and defeat the respawned Mercenary Captain');
    });

    test('a flicked fight waits for the altar', () => {
        const dry = { ...praying, prayer: 3 };
        expect(customName(decide(account(25, dry)))).toBe('cross the Shantay Pass north for supplies');
        expect(customName(decide(account(25, { ...dry, tile: VARROCK })))).toBe('restore prayer at an altar');
        expect(customName(decide(account(25, praying)))).toBe(FIGHT);
    });

    test('a fight by hand that takes more than is left tops the food up first', () => {
        const half = account(60, { inv: new Map([['trout', 4], ['coins', 1000]]), pick: 'bronze pickaxe' });
        expect(customName(decide(half))).toBe('cross the Shantay Pass north for supplies');
        expect(decide({ ...half, tile: VARROCK, bank: new Map([['trout', 50]]) })).toMatchObject({ kind: 'withdraw', items: [{ name: 'Trout', qty: 4 }] });
    });

    test('the runes stay in the pack until his key is in it', () => {
        const full = { tile: VARROCK, stage: TOURIST_TRAP_STAGE.NOT_STARTED, bankKnown: true, freeSlots: 0 };
        const keep = (snap: QuestSnapshot): readonly string[] => {
            const step = decide(snap);
            if (step.kind !== 'deposit') throw new Error(step.kind);
            return step.keep;
        };
        const junk: [string, number] = ['bones', 1];
        expect(keep(account(20, { ...full, pack: [...RUNES, junk] }))).toContain('mind rune');
        expect(keep(account(20, { ...full, pack: [...RUNES, ['metal key', 1], junk] }))).not.toContain('mind rune');
        expect(keep(account(70, { ...full, pick: 'rune pickaxe', pack: [...RUNES, junk] }))).not.toContain('mind rune');
    });
});

describe('water for an account the heat could kill', () => {
    const setOut = { tile: VARROCK, stage: TOURIST_TRAP_STAGE.NOT_STARTED, pack: [...RUNES, ['shantay pass', 1]] as [string, number][] };

    test('three waterskins at twenty hitpoints or fewer, none above', () => {
        expect(decide(account(12, setOut))).toMatchObject({ kind: 'buy', item: 'Waterskin(4)', qty: 3 });
        expect(decide(account(20, setOut))).not.toMatchObject({ item: 'Waterskin(4)' });
    });

    test('a sip on the way does not send it back for more', () => {
        const south = { ...setOut, tile: { x: 3303, z: 3113, level: 0 }, pack: [...RUNES, ['waterskin(3)', 1], ['waterskin(4)', 2]] as [string, number][] };
        expect(customName(decide(account(12, south)))).toBe('start Tourist Trap with Irena');
    });
});

describe('the leg at the camp gate', () => {
    const scene = { duel: false, key: false };
    const fights: string[] = [];
    let taunts = 0;

    beforeEach(() => {
        scene.duel = false;
        scene.key = false;
        fights.length = 0;
        taunts = 0;
        stub(Game, { inCombat: () => scene.duel, tile: () => Tile.from(CAPTAIN) });
        stub(Execution, { delayUntil: async check => check(), delayTicks: async () => {} });
        stub(Inventory, { contains: name => name === 'Metal key' && scene.key });
        stub(reader, { serverTile: () => CAPTAIN });
        let open = false;
        const captain = {
            id: 830, actions: () => ['Talk-to', 'Attack'], targetsMe: () => scene.duel,
            interact: async () => { taunts++; open = true; return true; }
        };
        const query = { where: () => query, within: () => query, nearest: () => captain };
        stub(Npcs, { all: () => [captain], query: () => query } as never);
        stub(ChatDialog, {
            isOpen: () => open, canContinue: () => open, options: () => [], texts: () => [],
            continue: async () => { open = false; scene.duel = true; return true; }
        });
        const fight = spyOn(openFight, 'runOpenFight').mockImplementation(async (_fight, style) => {
            fights.push(style);
            scene.key = true;
            return true;
        });
        undo.push(() => fight.mockRestore());
    });

    const run = async (snap: QuestSnapshot): Promise<boolean> => {
        const step = decide(snap);
        if (step.kind !== 'custom') throw new Error(step.kind);
        return step.run(() => {});
    };

    test('he is taunted into the duel first, then shot or fought as the account can', async () => {
        expect(await run(account(20, { pack: RUNES }))).toBe(true);
        scene.duel = false;
        expect(await run(account(25, praying))).toBe(true);
        expect(taunts).toBe(2);
        expect(fights).toEqual(['cast', 'melee']);
    });

    test('a duel under way is taken up without another taunt', async () => {
        scene.duel = true;
        expect(await run(account(25, praying))).toBe(true);
        expect(taunts).toBe(0);
    });
});
