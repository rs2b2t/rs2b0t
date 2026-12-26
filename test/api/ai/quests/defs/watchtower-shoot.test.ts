import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import * as coverFight from '#/bot/api/ai/quests/coverFight.js';
import { WT_ITEM, WT_TILE } from '#/bot/api/ai/quests/defs/watchtower/areas.js';
import { bonesClear } from '#/bot/api/ai/quests/defs/watchtower/bones.js';
import { decide } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { COVERS } from '#/bot/api/ai/quests/fight/covers.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import * as strikeCombat from '#/bot/api/ai/quests/strikeCombat.js';
import * as supply from '#/bot/api/combat/hunting/supply.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName, nameCounts } from '../../../../lib/questSteps.js';

const DUSTY_KEY = 1590;
const SHIELD = 1540;
const RUNE_SCIMITAR = 1333;
const [POCKET] = COVERS.blueDragon.stands;
const LOBSTERS = nameCounts(Array<string>(20).fill('Lobster'));
const quiet = () => {};

/** Strikes for this many casts at Magic 14. */
const strikes = (casts: number): [string, number][] => [['mind rune', casts], ['air rune', casts * 2], ['fire rune', casts * 3]];

/** An account at the Yanille bank whom Toban has asked for the bones. */
function account({ level = 20, inv = [], keys = [], bank = LOBSTERS, bankIds = [], tile = WT_TILE.YANILLE_BANK }: {
    level?: number;
    inv?: [string, number][];
    keys?: number[];
    bank?: Map<string, number>;
    bankIds?: number[];
    tile?: QuestSnapshot['tile'];
} = {}): QuestSnapshot {
    return {
        journal: 'inProgress', stage: 2, progress: { stage: 2, flags: new Set(['helped-og', 'spoken-toban']) },
        inv: new Map(inv), invIds: new Map(keys.map(id => [id, 1])), worn: new Set(), wornIds: new Set(), noProgress: 0,
        bank, bankIds: new Map(bankIds.map(id => [id, 1])), bankKnown: true, bankCoins: 100_000, freeSlots: 20, tile,
        attack: level, strength: level, defence: level, hitpoints: level + 3, magic: 14, prayerLevel: 1, prayer: 1
    };
}

let food: string | null;
beforeEach(() => {
    food = QuestFood.name;
    QuestFood.name = 'Lobster';
});
afterEach(() => {
    QuestFood.name = food;
    mock.restore();
});

describe('the bones of a dragon the account cannot stand up to', () => {
    test('one trip packs the Strikes for the Jailer, the dragon and Gorad, then a little food for the way', () => {
        const step = decide(account());
        expect(step).toMatchObject({ kind: 'buy', item: 'Mind rune', qty: 116 });
        expect(decide(account({ inv: strikes(116) }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 6 }] });
        expect(customName(decide(account({ inv: [...strikes(116), ['lobster', 6]] })))).toContain('dusty key');
    });

    test('a dusty key it owns spares the Jailer', () => {
        expect(decide(account({ bankIds: [DUSTY_KEY] }))).toMatchObject({ kind: 'withdraw', items: [{ id: DUSTY_KEY }] });
        expect(decide(account({ keys: [DUSTY_KEY] }))).toMatchObject({ kind: 'buy', item: 'Mind rune', qty: 101 });
        expect(customName(decide(account({ keys: [DUSTY_KEY], inv: [...strikes(101), ['lobster', 6]] })))).toBe('shoot a blue dragon for Dragon bones');
    });

    test('deep in the dungeon the key leads on to the dragons without a trip for more food', () => {
        const eaten = account({ keys: [DUSTY_KEY], inv: strikes(101), tile: new Tile(2932, 9693, 0) });
        expect(customName(decide(eaten))).toBe('shoot a blue dragon for Dragon bones');
    });

    test('broken off in the pocket it goes on while a Strike is left, and leaves with none or with the bones', () => {
        expect(customName(decide(account({ inv: strikes(3), tile: POCKET })))).toBe('shoot a blue dragon for Dragon bones');
        expect(customName(decide(account({ tile: POCKET })))).toBe('leave the dragon lair');
        expect(customName(decide(account({ inv: strikes(3), keys: [WT_ITEM.DRAGON_BONES.id], tile: POCKET })))).toBe('leave the dragon lair');
    });

    test('by hand it takes the shield, and the levels to win on the food of the hunt', () => {
        const kit = new Map([...LOBSTERS, ...nameCounts(['Rune scimitar', 'Rune chainbody', 'Rune platelegs', 'Rune full helm'])]);
        const byHand = (level: number, shield: number[], prayer = 1) =>
            decide({ ...account({ level, bank: kit, bankIds: [RUNE_SCIMITAR, ...shield] }), prayer, prayerLevel: prayer });
        expect(customName(byHand(60, [SHIELD]))).toBe('kill a blue dragon for Dragon bones');
        expect(customName(byHand(40, [SHIELD], 43))).toBe('kill a blue dragon for Dragon bones');
        expect(byHand(50, [SHIELD])).toMatchObject({ kind: 'buy', item: 'Mind rune' });
        expect(byHand(60, [])).toMatchObject({ kind: 'buy', item: 'Mind rune' });
    });
});

interface DragonLike {
    at: [number, number];
    hp?: number;
    other?: boolean;
    id?: number;
}

/** Blue dragons with their south-west tile at `at`, unhurt unless told. */
function dragons(...list: DragonLike[]): void {
    spyOn(Npcs, 'all').mockReturnValue(list.map(({ at: [x, z], hp, other = false, id = 55 }, index) => ({
        id, index, size: 4, health: hp ?? 0, snap: { totalHealth: hp === undefined ? 0 : 105 },
        networkTile: () => new Tile(x + 1, z + 1, 0), targetsAnotherPlayer: () => other
    })) as never);
}

describe('which dragon is shot', () => {
    const dragonToShoot = () => coverFight.pickFromHerd(COVERS.blueDragon);

    beforeEach(() => {
        spyOn(strikeCombat, 'castFromCover').mockImplementation((_stand, npc) => npc.networkTile().x < 2905);
    });

    test('the nearest in sight, and the one already hurt before a fresh one', () => {
        dragons({ at: [2899, 9798] }, { at: [2899, 9803] }, { at: [2908, 9806] });
        expect(dragonToShoot()?.index).toBe(1);
        dragons({ at: [2899, 9798], hp: 60 }, { at: [2899, 9803] });
        expect(dragonToShoot()?.index).toBe(0);
        dragons({ at: [2908, 9806], hp: 60 }, { at: [2899, 9798] });
        expect(dragonToShoot()?.index).toBe(1);
    });

    test('one that a step takes out of range counts as out of sight', () => {
        dragons({ at: [2899, 9796], hp: 60 }, { at: [2899, 9798] });
        expect(dragonToShoot()?.index).toBe(1);
    });

    test("not another player's, and none while one falls", () => {
        dragons({ at: [2899, 9803], other: true }, { at: [2899, 9798] });
        expect(dragonToShoot()?.index).toBe(1);
        dragons({ at: [2899, 9803], hp: 0 }, { at: [2899, 9798] });
        expect(dragonToShoot()).toBeNull();
    });
});

describe('the run for the bones', () => {
    let bones: Tile | null;
    let held: number;
    const way: string[] = [];

    beforeEach(() => {
        bones = null;
        held = 0;
        way.length = 0;
        spyOn(EventSignal, 'pending').mockReturnValue(false);
        spyOn(Skills, 'effective').mockReturnValue(20);
        spyOn(Skills, 'level').mockReturnValue(20);
        spyOn(Game, 'tile').mockReturnValue(new Tile(2923, 9803, 0));
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => { way.push('waited'); return check(); });
        spyOn(Inventory, 'items').mockImplementation(() => held ? [new InvItem({ id: 536, name: 'Dragon bones', slot: 0, count: held, ops: ['Bury'], comId: 3214 })] : []);
        spyOn(Inventory, 'countById').mockImplementation(id => id === WT_ITEM.DRAGON_BONES.id ? held : 0);
        spyOn(supply, 'inCell').mockReturnValue(false);
        spyOn(supply, 'enterLair').mockImplementation(async (_host, site) => { way.push(`in by ${site.approach[0]!.x},${site.approach[0]!.z}`); return true; });
        spyOn(supply, 'leaveLair').mockImplementation(async () => { way.push('out'); return true; });
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { way.push(`${tile.x},${tile.z}`); return true; });
        spyOn(reader, 'groundItems').mockImplementation(() => bones ? [{ id: 536, name: 'Dragon bones', count: 1, tile: bones, distance: 5, ops: ['Take'] }] : []);
        spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => { way.push('took'); held = 1; bones = null; return true; });
        dragons({ at: [2910, 9798] });
    });

    const shoot = async (): Promise<boolean> => {
        const step = decide(account({ keys: [DUSTY_KEY], inv: [...strikes(101), ['lobster', 6]] }));
        return step.kind === 'custom' && step.run(quiet);
    };

    test('goes round by the south wall both ways and takes the bones off the floor', async () => {
        spyOn(coverFight, 'fightFromCover').mockImplementation(async ({ stop }) => {
            way.push('shot');
            bones = new Tile(2899, 9804, 0);
            return !stop!();
        });
        expect(await shoot()).toBe(true);
        expect(way.filter(leg => leg !== 'waited')).toEqual(['in by 2911,9811', '2900,9809', 'shot', 'took', '2900,9809', '2911,9811', 'out']);
    });

    test('stays when no dragon fell', async () => {
        spyOn(coverFight, 'fightFromCover').mockResolvedValue(false);
        expect(await shoot()).toBe(false);
        expect(way).not.toContain('out');
    });

    test('holds back while another dragon stands by them', () => {
        bones = new Tile(2899, 9804, 0);
        dragons({ at: [2905, 9803] });
        expect(bonesClear()).toBe(true);
        dragons({ at: [2902, 9800] });
        expect(bonesClear()).toBe(false);
        dragons({ at: [2902, 9800], id: 52 });
        expect(bonesClear()).toBe(true);
    });
});
