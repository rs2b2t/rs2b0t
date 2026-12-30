import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { AREA_GROUPS, AREA_QUESTS } from '#/bot/api/ai/quests/data/areaGroups.js';
import { cooksassistant } from '#/bot/api/ai/quests/defs/cooksassistant.js';
import { defById } from '#/bot/api/ai/quests/defs/index.js';
import { restlessghost } from '#/bot/api/ai/quests/defs/restlessghost.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { SameArea, areaKit, atNearestBank, namesItem, refill, stepPlace, withItemsOf } from '#/bot/api/ai/quests/engine/sameArea.js';
import { COIN_FLOAT } from '#/bot/api/ai/quests/engine/provisioning.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { PARTNER_QUESTS } from '#/bot/scripts/AIOQuester/partnerships.js';

afterEach(() => mock.restore());

const HERE = new Tile(3222, 3218, 0);
const east = (tiles: number): Tile => new Tile(HERE.x + tiles, HERE.z, 0);
const leg = (at?: Tile): QuestStep => ({ kind: 'custom', name: 'leg', at, run: async () => true });
const module = (id: string): QuestModule => defById(id)!;
const all = (): boolean => true;

/** Every walk costs its straight line, unless the target is named as out of reach. */
function straightWalks(unreachable?: Tile) {
    return spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => unreachable?.equals(Tile.from(to))
        ? { ok: false, reason: 'no path', expanded: 1 }
        : { ok: true, cost: Tile.from(from).distanceTo(to), waypoints: [], hops: [], expanded: 1 });
}

/** The area around Rune Mysteries with its group drawn for, and the turn its next steps give. */
function turn(steps: Record<string, Tile | undefined>, area = stocked()) {
    return (own: QuestStep, freeSlots = 28) => area.nearer({
        module: runemysteries, step: own, here: HERE, freeSlots,
        stepOf: async other => other.record.id in steps ? leg(steps[other.record.id]) : null
    });
}

function stocked(group = 'lumbridge', id = 'runemysteries', isOpen: (id: string) => boolean = all): SameArea {
    const area = new SameArea([group]);
    area.enter(id, isOpen);
    area.noteStocked(AREA_GROUPS.find(row => row.id === group)!.quests.filter(quest => quest === id || isOpen(quest)).map(module));
    return area;
}

describe('the combinations', () => {
    test.each(AREA_GROUPS.map(group => [group.id, group.quests] as const))('%s names quests the bot runs without a partner', (id, quests) => {
        expect(id).not.toContain(',');
        expect(quests.length).toBeGreaterThan(1);
        expect(new Set(quests).size).toBe(quests.length);
        for (const quest of quests) {
            expect(defById(quest)).toBeDefined();
            expect(AREA_QUESTS[quest]).toBeDefined();
            expect(PARTNER_QUESTS as readonly string[]).not.toContain(quest);
        }
    });

    test('have an id of their own, and no quest is described that none of them uses', () => {
        expect(new Set(AREA_GROUPS.map(group => group.id)).size).toBe(AREA_GROUPS.length);
        expect(Object.keys(AREA_QUESTS).sort()).toEqual([...new Set(AREA_GROUPS.flatMap(group => group.quests))].sort());
    });

    test.each(AREA_GROUPS.map(group => [group.id, group.quests] as const))('%s starts with at least two quests in one pack', (id, quests) => {
        const area = new SameArea([id]);
        area.enter(quests[0]!, all);
        expect(area.toStock(quests[0]!, 28).length).toBeGreaterThan(1);
    });
});

describe('where a step is done', () => {
    test('comes from its anchor, its shop, its stop or the place its leg names', () => {
        const at = east(40);
        expect(stepPlace({ kind: 'talk', stop: { npc: 'Cook', anchor: at, leash: 5, prefer: [] } }, HERE)).toBe(at);
        expect(stepPlace({ kind: 'buy', item: 'Pot', qty: 1, shop: { npc: 'Shop keeper', anchor: at }, estGp: 1 }, HERE)).toBe(at);
        expect(stepPlace({ kind: 'grabGround', item: 'Egg', anchor: at }, HERE)).toBe(at);
        expect(stepPlace(leg(at), HERE)).toBe(at);
        expect(stepPlace(leg(), HERE)).toBeNull();
        expect(stepPlace({ kind: 'wait', reason: 'no' }, HERE)).toBeNull();
    });

    test('a bank step gives up the bank of its own quest for the nearest one, and other steps stay as they are', () => {
        const scan: QuestStep = { kind: 'scanBank', bank: east(500) };
        expect(stepPlace(atNearestBank(scan), HERE)).not.toEqual(east(500));
        const walk = leg(east(40));
        expect(atNearestBank(walk)).toBe(walk);
    });
});

describe('the leg of', () => {
    const place = (id: string, extra: Partial<QuestSnapshot>) => {
        const step = module(id).decide({
            journal: 'inProgress', inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set(), noProgress: 0, bankCoins: 0,
            bank: new Map(), bankIds: new Map(), bankKnown: true, tile: HERE, freeSlots: 28, ...extra
        });
        const at = step && stepPlace(step, HERE);
        return at && [at.x, at.z, at.level];
    };
    const [traiborn, rovin, drain, bones] = [2399, 2400, 2401, 526];

    test.each([
        ['Sir Prysin first', [], [], [3205, 3473, 0]],
        ['Rovin once another key is held', [[traiborn, 1]], [], [3204, 3496, 0]],
        ['the goblins while bones are short', [[rovin, 1], [bones, 3]], [], [3144, 3231, 0]],
        ['Traiborn with 25 bones', [[rovin, 1], [bones, 25]], [], [3105, 3160, 0]],
        ['a bucket from the store', [[rovin, 1], [traiborn, 1]], [], [3218, 3414, 0]],
        ['the sink with a bucket', [[rovin, 1], [traiborn, 1]], ['bucket'], [3224, 3494, 0]],
        ['the drain with water', [[rovin, 1], [traiborn, 1]], ['bucket of water'], [3225, 3495, 0]],
        ['Sir Prysin with all three keys', [[rovin, 1], [traiborn, 1], [drain, 1]], [], [3205, 3473, 0]]
    ] as [string, [number, number][], string[], number[]][])('Demon Slayer goes to %s', (_name, ids, names, expected) => {
        expect(place('demon', { invIds: new Map(ids), inv: new Map(names.map(name => [name, 1])) })).toEqual(expected);
    });

    test('Demon Slayer names no place in the sewer, which only its own leg climbs out of', () => {
        expect(place('demon', { tile: new Tile(3237, 9858, 0), invIds: new Map([[rovin, 1], [traiborn, 1]]) })).toBeNull();
    });

    test('The Restless Ghost starts at the coffin, with the skull or without it', () => {
        expect(place('priest', { worn: new Set(['ghostspeak amulet']) })).toEqual(place('priest', { inv: new Map([['skull', 1]]) }));
        expect(place('priest', { inv: new Map([['skull', 1]]) })).not.toBeNull();
    });

    const [rum, chestKey, apron, spade, coins] = [431, 432, 1005, 952, 995];
    const smuggle = (flag: string, extra: Partial<QuestSnapshot>) =>
        place('hunt', { progress: { stage: 1, flags: new Set([flag]) }, invIds: new Map([[coins, 1000], [apron, 1]]), ...extra });

    test('Pirate\'s Treasure starts at the crate in the back room, the chest and the spot to dig', () => {
        expect(smuggle('store-job', { wornIds: new Set([apron]) })).toEqual([3009, 3207, 0]);
        expect(place('hunt', { stage: 2, invIds: new Map([[coins, 1000], [chestKey, 1]]) })).toEqual([3218, 3396, 1]);
        expect(place('hunt', { stage: 3, invIds: new Map([[coins, 1000], [spade, 1]]) })).toEqual([2999, 3383, 0]);
    });

    test('Pirate\'s Treasure is not left with the rum on Karamja, where the customs officer takes it', () => {
        const plantation = new Tile(2939, 3154, 0);
        expect(smuggle('rum-held-employed', { tile: plantation, invIds: new Map([[coins, 1000], [apron, 1], [rum, 1]]) })).toBeNull();
        expect(smuggle('store-job', { tile: plantation })).toBeNull();
    });

    const [garden, sewer, west] = [new Tile(2566, 3330, 0), new Tile(2562, 9737, 0), new Tile(2529, 3304, 0)];
    const crossing = new Map([[952, 1], [1506, 1], [1510, 1]]);
    test.each([
        ['the garden before the dig, from anywhere outside', HERE, 10, [garden.x, garden.z, 0]],
        ['no place in the sewer', sewer, 10, null],
        ['no place in West Ardougne', west, 10, null],
        ['Edmond at the start', HERE, 0, [2568, 3334, 0]]
    ] as [string, Tile, number, number[] | null][])('Plague City names %s', (_name, tile, stage, expected) => {
        expect(place('elena', { tile, stage, invIds: new Map([...crossing, [coins, 1000]]) })).toEqual(expected);
    });

    test('Fight Arena names the chest, and no place once the disguise is on', () => {
        const runes = new Map([['mind rune', 900], ['air rune', 2000], ['coins', 1000]]);
        const disguise = { worn: new Set(['khazard helmet', 'khazard armour']), wornIds: new Set([74, 75]) };
        expect(place('arena', { stage: 1, inv: runes })).toEqual([2613, 3190, 0]);
        expect(place('arena', { stage: 2, inv: runes, ...disguise })).toBeNull();
        expect(place('arena', { stage: 3, inv: runes, ...disguise })).toBeNull();
    });

    test('Waterfall Quest names no place while something is worn, so it never strips an open quest between two of its steps', () => {
        expect(place('waterfall', { stage: 0, worn: new Set(['bronze sword']), wornIds: new Set([1277]) })).toBeNull();
        expect(place('waterfall', { stage: 0, inv: new Map([['iron axe', 1]]), invIds: new Map([[1349, 1]]) })).toBeNull();
    });

    // Bar, two jugs, onions, three balls of wool, skirt, clay, berries, flour and beers: the tour of Prince Ali Rescue up to Draynor.
    const tour = new Map([[coins, 1000], [2349, 1], [1937, 2], [1957, 2], [1759, 3], [1013, 1], [434, 1], [1951, 1], [1933, 1], [1917, 3], [590, 1], [1511, 1]]);
    const carrying = (extra: [number, number][], gone: number[] = []) => new Map([...tour, ...extra].filter(([id]) => !gone.includes(id)));
    test.each([
        ['the logs of Draynor for the fire', carrying([]), [3089, 3265, 0]],
        ['Aggie for the dye', carrying([[592, 1]]), [3086, 3259, 0]],
        ['Ned for the wig', carrying([[592, 1], [1765, 1]], [1957]), [3100, 3258, 0]],
        ['Ned for the rope', carrying([[2419, 1], [2424, 1]]), [3100, 3258, 0]],
        ['Osman for the key', carrying([[2419, 1], [2424, 1], [954, 2], [2423, 1]]), [3286, 3180, 0]],
        ['Leela with the whole disguise', carrying([[2419, 1], [2424, 1], [954, 2], [2418, 1]]), [3113, 3263, 0]]
    ] as [string, Map<number, number>, number[]][])('Prince Ali Rescue goes to %s', (_name, invIds, expected) => {
        expect(place('prince', { stage: 20, invIds })).toEqual(expected);
    });

    test('Prince Ali Rescue is not left once the guard is drunk', () => {
        expect(place('prince', { stage: 40, invIds: carrying([[2419, 1], [2424, 1], [954, 2], [2418, 1]]) })).toBeNull();
    });

    const errand = (item: string, held: Record<string, number>, tile = HERE) => {
        const step = module('gobdip').gather![item]!({
            journal: 'notStarted', inv: new Map(Object.entries({ coins: 1000, ...held })), worn: new Set(), noProgress: 0, bankCoins: 0,
            bank: new Map(), bankKnown: true, tile, freeSlots: 20
        }, 1);
        const at = stepPlace(step, HERE);
        return at && [at.x, at.z, at.level];
    };
    test.each([
        ['the goblins for mail', 'goblin mail', {}, [2958, 3507, 0]],
        ['Wydin for redberries', 'orange dye', { redberries: 2 }, [3014, 3204, 0]],
        ['Aggie with three redberries', 'orange dye', { redberries: 3 }, [3086, 3259, 0]],
        ['the onions with the red dye', 'orange dye', { 'red dye': 1, onion: 1 }, [3188, 3267, 0]],
        ['Aggie with two onions', 'orange dye', { 'red dye': 1, onion: 2 }, [3086, 3259, 0]],
        ['Wyson for woad', 'blue dye', { 'woad leaf': 1 }, [3027, 3379, 0]],
        ['Aggie with the woad', 'blue dye', { 'woad leaf': 2 }, [3086, 3259, 0]]
    ] as [string, string, Record<string, number>, number[]][])('Goblin Diplomacy goes to %s', (_name, item, held, expected) => {
        expect(errand(item, held)).toEqual(expected);
    });

    test('Goblin Diplomacy picks redberries off the bushes when it stands near them', () => {
        expect(errand('orange dye', {}, new Tile(3260, 3380, 0))).toEqual([3267, 3371, 0]);
    });

    const meats = (form: string, ...names: string[]) => names.map(name => [`${form} ${name}`, 1] as [string, number]);
    const raw = [...meats('raw', 'bear meat', 'rat meat', 'chicken', 'beef')];
    const cauldron = new Tile(2888, 9831, 0);
    test.each([
        ['the bears first', [], HERE, [3159, 3233, 0]],
        ['the cows with the other three meats', raw.slice(0, 3), HERE, [3243, 3295, 0]],
        ['the ladder of the cauldron with all four', raw, HERE, [2885, 3397, 0]],
        ['no place while meat is left to dip in the dungeon', raw, cauldron, null],
        ['Sanfew with all four enchanted', meats('enchanted', 'bear', 'rat', 'chicken', 'beef'), cauldron, [2897, 3426, 1]]
    ] as [string, [string, number][], Tile, number[] | null][])('Druidic Ritual names %s', (_name, held, tile, expected) => {
        expect(place('druid', { stage: 2, inv: new Map(held), tile })).toEqual(expected);
    });

    const disguise = { worn: new Set(['iron chainbody', 'bronze med helm']) };
    test.each([
        ['Wayne for the chainbody', { stage: 1 }, [2973, 3312, 0]],
        ['the farm for a cabbage', { stage: 1, ...disguise }, [3053, 3295, 0]],
        ['the grill with the cabbage', { stage: 1, ...disguise, invIds: new Map([[1965, 1]]) }, [3025, 3507, 0]],
        ['the hole after it has listened', { stage: 2, ...disguise, invIds: new Map([[1965, 1]]) }, [3031, 3508, 1]],
        ['Sir Amik at the end', { stage: 3 }, [2962, 3338, 2]]
    ] as [string, Partial<QuestSnapshot>, number[]][])("Black Knight's Fortress goes to %s", (_name, extra, expected) => {
        expect(place('blackknight', extra)).toEqual(expected);
    });

    const [ball, doorKey, magnet, cheese, gloves, shedKey] = [2407, 2409, 2410, 1985, 1059, 2411];
    const errandAtWitch = (stage: number, held: number[], tile = HERE) => place('ball', {
        progress: { stage, flags: new Set() }, tile, inv: new Map([['mind rune', 900], ['air rune', 2000]]),
        invIds: new Map(held.map(id => [id, 1])), wornIds: new Set([gloves])
    });
    const pot = [2899, 3474, 0];
    test.each([
        ['the magnet', 1, [doorKey]], ['the mouse', 2, [doorKey, magnet, cheese]], ['the diary', 3, [doorKey]],
        ['the experiment', 5, [doorKey, shedKey]], ['the ball', 6, [doorKey]]
    ] as [string, number, number[]][])("Witch's House starts at the front door for %s, and is not left behind it", (_name, stage, held) => {
        expect(errandAtWitch(stage, held)).toEqual(pot);
        for (const inside of [new Tile(2902, 3473, 0), new Tile(2901, 3473, 1), new Tile(2899, 9873, 0), new Tile(2911, 3470, 0), new Tile(2935, 3461, 0)]) {
            expect(errandAtWitch(stage, held, inside)).toBeNull();
        }
    });

    test("Witch's House is not left with the ball before it is out of the garden", () => {
        expect(errandAtWitch(6, [doorKey, ball], new Tile(2935, 3461, 0))).toBeNull();
        expect(errandAtWitch(6, [doorKey, ball])).toEqual([2928, 3456, 0]);
    });
});
describe('the company of a quest', () => {
    test('is its chosen combination, and only the quests of it that are open', () => {
        const area = new SameArea(['lumbridge']);
        expect(area.enter('runemysteries', id => id === 'cook')).toBe(true);
        area.noteStocked([runemysteries, cooksassistant]);
        expect(area.others('runemysteries').map(quest => quest.record.id)).toEqual(['cook']);
    });

    test('is nobody for a quest outside the chosen combinations or with no open quest beside it', () => {
        expect(new SameArea(['lumbridge']).enter('hetty', all)).toBe(false);
        expect(new SameArea(['ardougne']).enter('runemysteries', all)).toBe(false);
        expect(new SameArea(['lumbridge']).enter('runemysteries', () => false)).toBe(false);
        expect(new SameArea(['no such combination']).enter('runemysteries', all)).toBe(false);
    });

    test('of two chosen combinations with this quest is the larger, and a combination under way is finished first', () => {
        const open = (id: string): boolean => ['cook', 'priest', 'romeojuliet'].includes(id);
        const area = new SameArea(['varrock', 'lumbridge']);
        area.enter('runemysteries', open);
        expect(area.resume(open)).toBe('priest');
        area.enter('runemysteries', all);
        expect(area.resume(id => id === 'romeojuliet')).toBeNull();
    });

    test('goes on with a quest under way before one that is not', () => {
        const area = new SameArea(['lumbridge']);
        area.enter('runemysteries', all);
        expect(area.resume(id => id !== 'runemysteries')).toBe('priest');
        area.noteStocked([cooksassistant]);
        expect(area.resume(id => id !== 'runemysteries')).toBe('cook');
        expect(area.resume(() => false)).toBeNull();
    });
});

describe('the shorter walk', () => {
    test('takes the turn, the nearest quest first', async () => {
        straightWalks();
        expect(await turn({ priest: east(60), cook: east(30) })(leg(east(200)))).toBe('cook');
    });

    test('leaves a step close by alone, and a saving of a few tiles too', async () => {
        const paths = straightWalks();
        expect(await turn({ cook: HERE })(leg(east(16)))).toBeNull();
        expect(paths).not.toHaveBeenCalledWith(HERE, HERE, expect.anything());
        expect(await turn({ cook: east(31) })(leg(east(40)))).toBeNull();
        expect(await turn({ cook: east(29) })(leg(east(40)))).toBe('cook');
    });

    test('is never asked for once the straight line is already too long', async () => {
        const paths = straightWalks();
        expect(await turn({ priest: east(20), cook: east(90) })(leg(east(100)))).toBe('priest');
        expect(paths.mock.calls.map(([, to]) => Tile.from(to).x - HERE.x)).toEqual([100, 20]);
    });

    test('does not leave a leg that names no place, nor choose one', async () => {
        straightWalks();
        expect(await turn({ cook: east(5) })(leg())).toBeNull();
        expect(await turn({ cook: undefined })(leg(east(200)))).toBeNull();
    });

    test('passes over a quest no walk reaches', async () => {
        straightWalks(east(20));
        expect(await turn({ priest: east(20), cook: east(60) })(leg(east(200)))).toBe('cook');
    });

    test('takes over from a quest that can only wait', async () => {
        straightWalks();
        expect(await turn({ cook: east(300) })({ kind: 'wait', reason: 'nothing to do yet' })).toBe('cook');
    });

    test('lets the quest that took the turn do a step before the next comparison', async () => {
        straightWalks();
        const next = turn({ cook: east(20) });
        expect(await next(leg(east(200)))).toBe('cook');
        expect(await next(leg(east(200)))).toBeNull();
        expect(await next(leg(east(200)))).toBe('cook');
    });

    test('stops changing hands after sixty turns of one combination', async () => {
        straightWalks();
        const next = turn({ cook: east(20) });
        const given: (string | null)[] = [];
        for (let i = 0; i < 140; i++) given.push(await next(leg(east(200))));
        expect(given.filter(id => id !== null)).toHaveLength(60);
    });

    test('goes only to a quest whose things still fit the pack', async () => {
        straightWalks();
        const drawn = new SameArea(['lumbridge']);
        drawn.enter('runemysteries', all);
        drawn.noteStocked([runemysteries]);
        expect(await turn({ sheep: east(20) }, drawn)(leg(east(200)), 20)).toBeNull();
        expect(await turn({ sheep: east(20) }, drawn)(leg(east(200)), 28)).toBe('sheep');
    });

    test('is taken out of a cellar only by a quest that knows the same ladders', async () => {
        straightWalks();
        const cellar = new Tile(3117, 9560, 0);
        const from = (group: string, id: string, to: string) => stocked(group, id).nearer({
            module: module(id), step: leg(new Tile(cellar.x + 60, cellar.z, 0)), here: cellar, freeSlots: 28,
            stepOf: async other => other.record.id === to ? leg(new Tile(cellar.x + 20, cellar.z, 0)) : null
        });
        expect(await from('lumbridge', 'runemysteries', 'priest')).toBe('priest');
        expect(await from('ardougne', 'hazeelcult', 'drunkmonk')).toBeNull();
    });

    test('out of a cellar goes by the ladder of the quest, and is not the distance on the map', async () => {
        straightWalks();
        const cellar = new Tile(3103, 9572, 0);
        const next = (away: number) => stocked().nearer({
            module: runemysteries, step: leg(HERE), here: cellar, freeSlots: 28,
            stepOf: async other => other.record.id === 'priest' ? leg(new Tile(cellar.x + away, cellar.z, 0)) : null
        });
        expect(await next(200)).toBeNull();
        expect(await next(20)).toBe('priest');
    });

    test('is not looked for from a hideout that the finished quest leaves by its own way out', () => {
        const hazeel = module('hazeelcult');
        const area = stocked('ardougne', 'hazeelcult');
        expect(area.onward(hazeel, new Tile(2566, 9682, 0))).toEqual([]);
        expect(area.onward(hazeel, new Tile(2574, 3268, 1)).map(quest => quest.record.id)).toEqual(['sheepherder', 'drunkmonk']);
    });
});
describe('one bank visit', () => {
    const kit = (quests: string[], bank: Record<string, number>, inv: Record<string, number> = {}, started: string[] = []) => Object.fromEntries(
        areaKit(quests.map(module), quest => started.includes(quest.record.id), new Map(Object.entries(inv)), new Map(Object.entries(bank)), new Map(), 'Trout', { bankIds: new Map([[1933, bank['pot of flour'] ?? 0]]) })
            .map(item => [item.name, item.qty])
    );

    test('draws what the quests of the area need, added up, with one purse and the food of the hungriest', () => {
        const drawn = kit(['haunted', 'vampire', 'cook', 'hetty'], {
            egg: 1, 'pot of flour': 1, onion: 3, hammer: 1, spade: 2, beer: 4, coins: 50_000, trout: 40
        });
        expect(drawn).toMatchObject({ Egg: 1, 'Pot of flour': 1, Onion: 1, Hammer: 1, Spade: 1, Beer: 1, Trout: 8 });
        expect(drawn.Coins).toBe(COIN_FLOAT);
        expect(kit(['cook'], { coins: 50_000 }).Coins).toBeUndefined();
    });

    test('draws one purse when a record names coins as well', () => {
        const drawn = areaKit([module('prince'), module('fluffs')], () => false, new Map(), new Map([['coins', 50_000], ['rope', 5]]), new Map(), null);
        expect(drawn.filter(item => item.name === 'Coins')).toEqual([{ name: 'Coins', qty: COIN_FLOAT }]);
        expect(drawn).toContainEqual({ name: 'Rope', qty: 2 });
    });

    test('is followed by a second ration for a quest that finds less than half of it left', () => {
        const again = (id: string, inv: Record<string, number>, bank: Record<string, number>, free = 20) =>
            refill(module(id), new Map(Object.entries(inv)), new Map(Object.entries(bank)), 'Trout', free);
        expect(again('vampire', { trout: 3 }, { trout: 40 })).toEqual({ name: 'Trout', qty: 5 });
        expect(again('vampire', { trout: 3 }, { trout: 40 }, 2)).toEqual({ name: 'Trout', qty: 2 });
        expect(again('vampire', { trout: 4 }, { trout: 40 })).toBeNull();
        expect(again('vampire', { pike: 4 }, { trout: 40 })).toBeNull();
        expect(again('vampire', {}, {})).toBeNull();
        expect(again('runemysteries', {}, { trout: 40 })).toBeNull();
    });

    test('draws only what is short, and only what the bank has', () => {
        expect(kit(['cook', 'hetty'], { egg: 5 }, { onion: 1 })).toEqual({ Egg: 1 });
    });

    test('draws no quest items for a quest that is under way, as its own steps know what is left', () => {
        expect(kit(['cook', 'hetty'], { egg: 5, onion: 5 }, {}, ['cook'])).toEqual({ Onion: 1 });
    });

    test('is for the quests that fit the pack, in the order of the combination', () => {
        const area = new SameArea(['lumbridge-draynor']);
        area.enter('cook', all);
        expect(area.toStock('cook', 28).map(quest => quest.record.id)).toEqual(['cook', 'haunted', 'vampire', 'runemysteries', 'priest']);
        expect(area.toStock('cook', 5).map(quest => quest.record.id)).toEqual(['cook', 'runemysteries']);
    });

    test('is not made again for a quest it has served', () => {
        const area = new SameArea(['lumbridge']);
        area.enter('runemysteries', all);
        area.noteStocked([runemysteries, restlessghost]);
        expect(area.isStocked('priest')).toBe(true);
        expect(area.toStock('cook', 28).map(quest => quest.record.id)).toEqual(['cook', 'sheep']);
    });

    test('is made again after a death, which takes the pack', () => {
        const area = stocked();
        expect(area.packLost().sort()).toEqual(['cook', 'priest', 'runemysteries', 'sheep']);
        expect(area.isStocked('cook')).toBe(false);
        expect(area.others('runemysteries')).toEqual([]);
    });
});

describe('whose item it is', () => {
    test('is told by whole words, so the pot of the cook claims no prayer potion', () => {
        expect(namesItem(cooksassistant, 'Pot of flour')).toBe(true);
        expect(namesItem(cooksassistant, 'Pot')).toBe(true);
        expect(namesItem(cooksassistant, 'Prayer potion(3)')).toBe(false);
    });

    test('covers the items a module leaves unnamed', () => {
        expect(namesItem(module('romeojuliet'), 'Message')).toBe(true);
        expect(namesItem(module('romeojuliet'), 'Cadava potion')).toBe(true);
        for (const name of ['Gas mask', 'Rope', 'Hangover cure', 'A small key']) expect(namesItem(module('elena'), name)).toBe(true);
        expect(namesItem(module('arena'), 'Prayer potion(4)')).toBe(true);
        for (const name of ['Wig', 'Paste', 'Key print', 'Bronze key', 'Yellow dye', 'Rune pickaxe']) expect(namesItem(module('prince'), name)).toBe(true);
    });

    test('another quest\'s things are hidden from this one, coins and its own are not', () => {
        const area = stocked();
        expect(area.isOthers(runemysteries, 'Ghostspeak amulet')).toBe(true);
        expect(area.isOthers(runemysteries, 'Air talisman')).toBe(false);
        expect(area.isOthers(runemysteries, 'Coins')).toBe(false);
        expect(area.isOthers(runemysteries, 'Rune scimitar')).toBe(false);
    });

    test('the shared ration is seen by a quest that eats, though Goblin Diplomacy lists every food as its own', () => {
        const area = stocked('falador', 'druid');
        for (const quest of ['druid', 'blackknight', 'ball']) expect(area.isOthers(module(quest), 'Trout')).toBe(false);
        expect(area.isOthers(module('blackknight'), 'Goblin mail')).toBe(true);
    });

    test('a quest that empties the pack sees what the others left in it', () => {
        const area = stocked('ardougne-waterfall', 'waterfall');
        for (const name of ['Orb of protection', 'Iron axe', 'Prayer potion(4)']) expect(area.isOthers(module('waterfall'), name)).toBe(false);
        expect(area.isOthers(module('arena'), 'Orb of protection')).toBe(true);
    });

    test('a finished quest\'s leftovers stay hidden, but a deposit no longer spares them', () => {
        const area = stocked();
        area.enter('runemysteries', id => id !== 'sheep');
        expect(area.isOthers(runemysteries, 'Shears')).toBe(true);
        expect(area.keeps(runemysteries, 'Shears')).toBe(false);
        expect(area.keeps(runemysteries, 'Egg')).toBe(true);
        expect(area.keeps(runemysteries, 'Coins')).toBe(true);
    });

    test('a deposit leaves any food to the quest that has to eat, unless this one has its own count of it', () => {
        const area = stocked('lumbridge-draynor', 'runemysteries');
        expect(area.keeps(runemysteries, 'Trout')).toBe(true);
        expect(area.keeps(runemysteries, 'Shark')).toBe(true);
        expect(stocked().keeps(runemysteries, 'Shark')).toBe(false);
        expect(area.keeps(module('haunted'), 'Trout')).toBe(false);
    });

    test('nothing is hidden or kept for a quest without company', () => {
        const area = new SameArea(['lumbridge']);
        area.enter('hetty', all);
        expect(area.isOthers(module('hetty'), 'Shears')).toBe(false);
        expect(area.keeps(module('hetty'), 'Coins')).toBe(false);
    });

    test('a clean-up learns the names of the others, and is the module itself without them', () => {
        expect(withItemsOf(runemysteries, [])).toBe(runemysteries);
        const names = withItemsOf(runemysteries, [cooksassistant, module('romeojuliet')]).tools;
        expect(names).toEqual(expect.arrayContaining(['air talisman', 'Egg', 'Message']));
    });
});
