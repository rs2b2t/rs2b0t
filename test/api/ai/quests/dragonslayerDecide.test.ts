import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import { DS_ID, DS_ITEM } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import { DRAGON_STAGE } from '#/bot/api/ai/quests/defs/dragonslayer/journal.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Skills } from '#/bot/api/skills/Skills.js';

let levels = spyOn(Skills, 'effective');
beforeEach(() => { levels = spyOn(Skills, 'effective').mockReturnValue(99); });
afterEach(() => levels.mockRestore());

// Why: decide() reads only a snapshot, so the routing table is testable without a client.
type Stack = number | [number, number];
const counts = (stacks: Stack[]): Map<number, number> =>
    new Map(stacks.map(s => (Array.isArray(s) ? s : [s, 1])));

function snapshot(over: Partial<QuestSnapshot> & { flags?: string[]; carried?: Stack[]; banked?: Stack[] } = {}): QuestSnapshot {
    const { flags = [], carried = [], banked = [], ...rest } = over;
    return {
        journal: 'inProgress',
        inv: new Map(),
        invIds: counts(carried),
        worn: new Set(),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 0,
        bankIds: counts(banked),
        bankKnown: true,
        progress: { stage: DRAGON_STAGE.SPOKEN_OZIACH, flags: new Set(flags) },
        tile: { x: 3013, z: 3355, level: 0 },
        ...rest
    } as QuestSnapshot;
}

const RUNE_SCIMITAR = 1333;
const RUNE_CHAINBODY = 1113;
const RUNE_KITESHIELD = 1201;
const FIFTY = { attack: 50, strength: 50, defence: 50, hitpoints: 53, magic: 1 };

/** Enough nails that the boat's smithing leg is satisfied. */
const NAILS: Stack = [DS_ID.NAILS, 12];

describe('Dragon Slayer production prerequisites', () => {
    const boat = { progress: { stage: DRAGON_STAGE.BOUGHT_SHIP, flags: new Set<string>() } };
    const hull: Stack[] = [DS_ID.HAMMER, [DS_ID.PLANK, 3]];
    const charms = [DS_ID.MAZE_KEY, DS_ID.MAP_MELZAR, DS_ID.LOBSTER_POT, DS_ID.MIND_BOMB, DS_ID.SILK];

    test.each([
        { label: 'Smithing 33 with steel', smithing: 33, mining: 99, items: [['steel bar', 6]], kind: 'wait' },
        { label: 'Smithing 34 with steel and Mining 1', smithing: 34, mining: 1, items: [['steel bar', 6]], kind: 'custom' },
        { label: 'one steel bar with Mining 1', smithing: 34, mining: 1, items: [['steel bar', 1]], kind: 'custom' },
        { label: 'Smithing 29 with all ore', smithing: 29, mining: 99, items: [['iron ore', 6], ['coal', 12]], kind: 'wait' },
        { label: 'Smithing 30 still cannot hammer nails', smithing: 30, mining: 99, items: [['iron ore', 6], ['coal', 12]], kind: 'wait' },
        { label: 'all ore with Mining 1', smithing: 34, mining: 1, items: [['iron ore', 6], ['coal', 12]], kind: 'custom' },
        { label: 'missing iron at Mining 14', smithing: 34, mining: 14, items: [['coal', 12]], kind: 'wait' },
        { label: 'missing iron at Mining 15', smithing: 34, mining: 15, items: [['coal', 12]], kind: 'custom' },
        { label: 'missing coal at Mining 29', smithing: 34, mining: 29, items: [['iron ore', 6]], kind: 'wait' },
        { label: 'missing coal at Mining 30', smithing: 34, mining: 30, items: [['iron ore', 6]], kind: 'custom' },
        { label: 'partial coal at Mining 29', smithing: 34, mining: 29, items: [['iron ore', 6], ['coal', 11]], kind: 'wait' }
    ] satisfies { label: string; smithing: number; mining: number; items: [string, number][]; kind: 'wait' | 'custom' }[])(
        'selects the feasible nail stage when $label', ({ smithing, mining, items, kind }) => {
            levels.mockImplementation(skill => skill === 'smithing' ? smithing : mining);
            const given = snapshot({ ...boat, carried: hull, inv: new Map(items) });

            const step = decide(given);

            expect(step.kind).toBe(kind);
            if (step.kind === 'wait') expect(step.reason).toMatch(/bank|obtain/i);
        }
    );

    test('withdraws partial banked nails before checking production skills', () => {
        levels.mockReturnValue(1);
        const given = snapshot({ ...boat, carried: [...hull, [DS_ID.NAILS, 4]], banked: [[DS_ID.NAILS, 3]] });

        const step = decide(given);

        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: DS_ID.NAILS, qty: 3 }] });
    });

    test('patches a partial hull with carried supplies despite low skills', () => {
        levels.mockReturnValue(1);
        const given = snapshot({ ...boat, carried: [DS_ID.HAMMER, [DS_ID.PLANK, 2], [DS_ID.NAILS, 8]] });

        const step = decide(given);

        expect(step).toMatchObject({ kind: 'custom', name: 'patch the Lady Lumbridge' });
    });

    test.each([
        { label: 'unknown bank', bankKnown: false, banked: [], carried: charms, kind: 'scanBank' },
        { label: 'banked bowl', bankKnown: true, banked: [DS_ID.UNFIRED_BOWL], carried: charms, kind: 'withdraw' },
        { label: 'carried bowl', bankKnown: true, banked: [], carried: [...charms, DS_ID.UNFIRED_BOWL], kind: 'talk' },
        { label: 'absent bowl', bankKnown: true, banked: [], carried: charms, kind: 'wait' }
    ] as const)('uses $label before bowl production at Crafting 7', ({ label: _label, kind, ...held }) => {
        levels.mockReturnValue(7);
        const given = snapshot({ ...held, carried: [...held.carried], banked: [...held.banked] });

        const step = decide(given);

        expect(step.kind).toBe(kind);
    });
});

describe('Dragon Slayer decide()', () => {
    test('a banked maze key is not a missing one', () => {
        // The nails leg banks the pack to make room for ore. Reading a banked key
        // as absent sent the bot back to Oziach mid-way through smithing.
        const step = decide(snapshot({
            banked: [DS_ID.MAZE_KEY, DS_ID.SHIELD, NAILS],
            flags: ['has-shield']
        }));
        expect((step as { name?: string }).name ?? '').not.toContain('Oziach');
    });

    test('#379 banked maze key withdraws instead of Oziach', () => {
        const step = decide(snapshot({
            banked: [DS_ID.MAZE_KEY],
            flags: []
        }));
        expect(step).toMatchObject({
            kind: 'withdraw',
            items: [{ id: DS_ID.MAZE_KEY, qty: 1, name: DS_ITEM.MAZE_KEY }]
        });
    });

    test('#379 unseen bank scans before Oziach when key is nowhere', () => {
        const step = decide(snapshot({
            bankKnown: false,
            banked: [],
            carried: [],
            flags: []
        }));
        expect(step).toMatchObject({ kind: 'scanBank' });
    });

    test('an unfinished briefing outranks everything else', () => {
        const step = decide(snapshot({ flags: ['needs-briefing'], carried: [DS_ID.MAZE_KEY] }));
        expect(step).toMatchObject({ kind: 'custom' });
        expect((step as { name: string }).name).toContain('Oziach');
    });

    test('no maze key anywhere sends the bot back to Oziach', () => {
        const step = decide(snapshot({ flags: ['has-shield'] }));
        expect((step as { name: string }).name).toContain('Oziach');
    });

    test('the step name says why it was chosen', () => {
        // These names are the only record of the decision in a live log.
        const step = decide(snapshot({ flags: ['needs-briefing'] }));
        const name = (step as { name: string }).name;
        expect(name).toContain('mazekey=nowhere');
        expect(name).toContain('stage=');
    });

    test('checks the bank before returning to the maze with just the key after death', () => {
        const dead = { carried: [DS_ID.MAZE_KEY], tile: { x: 3219, z: 3218, level: 0 } };
        expect(decide(snapshot({ ...dead, bankKnown: false }))).toMatchObject({ kind: 'scanBank' });
        expect(decide(snapshot(dead))).toMatchObject({ kind: 'wait', prepareFood: { count: 8 } });
    });

    test('tops up mixed food before entering and keeps a slot for the coloured key', () => {
        const pack = {
            carried: [DS_ID.MAZE_KEY], inv: new Map([['trout', 3]]),
            bank: new Map([['lobster', 2], ['tuna', 10]])
        };
        expect(decide(snapshot({ ...pack, freeSlots: 6 }))).toMatchObject({
            kind: 'withdraw', items: [{ name: 'Lobster', qty: 2 }, { name: 'Tuna', qty: 3 }]
        });
        expect(decide(snapshot({ ...pack, freeSlots: 5 })).kind).toBe('wait');
    });

    test('does not send a depleted run to a bank from the one-way basement', () => {
        const step = decide(snapshot({
            carried: [DS_ID.MAZE_KEY], bankKnown: false, tile: { x: 2936, z: 9655, level: 0 }
        }));
        expect(step).toMatchObject({ kind: 'custom', name: "Melzar's Maze" });
    });

    test('the map is finished before anything else is fetched', () => {
        // Why: the Duke's floor and the Dwarven Mine both read as "the maze", so a run resumed at either errand routed to the wrong dungeon.
        const cases = [
            { carried: [DS_ID.MAZE_KEY] },
            { carried: [DS_ID.MAZE_KEY], flags: ['has-shield'] },
            { carried: [DS_ID.MAZE_KEY, DS_ID.SHIELD] }
        ];
        for (const held of cases) {
            const step = decide(snapshot({ ...held, inv: new Map([['trout', 3], ['lobster', 5]]) }));
            expect((step as { name: string }).name).toContain("Melzar's Maze");
        }
    });

    test('the shield is asked of the Duke once the map is whole', () => {
        const missing = decide(snapshot({ carried: [DS_ID.MAZE_KEY, DS_ID.MAP] }));
        expect(missing).toMatchObject({ kind: 'talk', stop: { npc: 'Duke Horacio' } });

        for (const held of [{ carried: [DS_ID.MAZE_KEY, DS_ID.MAP, DS_ID.SHIELD] }, { carried: [DS_ID.MAZE_KEY, DS_ID.MAP], banked: [DS_ID.SHIELD] }]) {
            const step = decide(snapshot(held));
            expect((step as { stop?: { npc: string } }).stop?.npc ?? '').not.toBe('Duke Horacio');
        }
    });

    test('nails are smithed for the boat, not before the map', () => {
        const shopping = decide(snapshot({ carried: [DS_ID.MAZE_KEY, DS_ID.MAP, DS_ID.SHIELD] }));
        expect((shopping as { name?: string }).name ?? '').not.toContain('nails');

        const boat = decide(snapshot({
            carried: [DS_ID.MAP, DS_ID.HAMMER, [DS_ID.PLANK, 3]],
            progress: { stage: DRAGON_STAGE.BOUGHT_SHIP, flags: new Set<string>() }
        }));
        expect((boat as { name: string }).name).toContain('nails');
    });

    test('a patched hole is not a nail shortage', () => {
        // Why: `lady_lumbridge.rs2` inv_dels one plank and four nails per hole, so counting nails against the hull's twelve reads a patched hole as a shortage.
        const patching = [
            { carried: [DS_ID.MAP, DS_ID.HAMMER, [DS_ID.PLANK, 2], [DS_ID.NAILS, 8]] as Stack[] },
            { carried: [DS_ID.MAP, DS_ID.HAMMER, [DS_ID.PLANK, 1], [DS_ID.NAILS, 4]] as Stack[] }
        ];
        for (const held of patching) {
            const step = decide(snapshot({
                ...held,
                progress: { stage: DRAGON_STAGE.BOUGHT_SHIP, flags: new Set<string>() }
            }));
            expect((step as { name: string }).name).toContain('patch');
        }
    });

    test('a real shortage still sends the bot to the anvil', () => {
        const step = decide(snapshot({
            carried: [DS_ID.MAP, DS_ID.HAMMER, [DS_ID.PLANK, 2], [DS_ID.NAILS, 4]],
            progress: { stage: DRAGON_STAGE.BOUGHT_SHIP, flags: new Set<string>() }
        }));
        expect((step as { name: string }).name).toContain('smith 4 nails');
    });

    test('nails already banked are not smithed again', () => {
        const step = decide(snapshot({
            carried: [DS_ID.MAP, DS_ID.HAMMER, [DS_ID.PLANK, 3]],
            banked: [NAILS],
            progress: { stage: DRAGON_STAGE.BOUGHT_SHIP, flags: new Set<string>() }
        }));
        expect(step.kind).toBe('withdraw');
    });

    test('banks spare maze food when the ore for twelve nails would not fit', () => {
        const step = decide(snapshot({
            progress: { stage: DRAGON_STAGE.BOUGHT_SHIP, flags: new Set<string>() },
            carried: [DS_ID.MAP, DS_ID.MAZE_KEY, DS_ID.HAMMER, DS_ID.SHIELD, 995, 1275, [379, 8]],
            inv: new Map([['lobster', 8]]), freeSlots: 14
        }));
        expect(step).toMatchObject({ kind: 'deposit', room: 18, roomKeep: { foodFloor: 3 } });
        if (step.kind === 'deposit') expect(step.roomKeep?.foods).toContain(379);
    });

    test('banked planks stay in the bank until nail production is finished', () => {
        const given = snapshot({
            carried: [DS_ID.MAP, DS_ID.HAMMER],
            banked: [[DS_ID.PLANK, 3]],
            progress: { stage: DRAGON_STAGE.BOUGHT_SHIP, flags: new Set<string>() }
        });
        const step = decide(given);
        expect(step.kind).toBe('custom');
        expect(step.kind === 'custom' && step.name).toContain('smith 12 nails');
    });

    test('finished nails allow banked planks to be withdrawn for the hull', () => {
        const step = decide(snapshot({
            carried: [DS_ID.MAP, DS_ID.HAMMER, NAILS],
            banked: [[DS_ID.PLANK, 3]],
            progress: { stage: DRAGON_STAGE.BOUGHT_SHIP, flags: new Set<string>() }
        }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: DS_ID.PLANK, qty: 3 }] });
    });

    test('map pieces left in the bank are withdrawn, not re-earned', () => {
        const step = decide(snapshot({
            carried: [DS_ID.MAZE_KEY, DS_ID.SHIELD],
            banked: [DS_ID.MAP_MELZAR],
            flags: ['has-shield']
        }));
        expect(step.kind).toBe('withdraw');
    });

    test('the shield is aboard before the ship sails', () => {
        // Crandor is one-way. A shield left in Falador is a dead run: killElvarg
        // can only report it missing, on an island with no way back.
        const sailing = { progress: { stage: DRAGON_STAGE.NED_GIVEN_MAP, flags: new Set<string>() } };

        expect(decide(snapshot({ banked: [DS_ID.SHIELD], ...sailing })).kind).toBe('withdraw');
        expect(decide(snapshot({ carried: [DS_ID.SHIELD], ...sailing }))).toMatchObject({ kind: 'equip' });
        expect(decide(snapshot({ ...sailing, wornIds: new Set([DS_ID.SHIELD]) }))).toMatchObject({ kind: 'custom' });
        // Nowhere at all: back to the Duke rather than sailing without it.
        expect(decide(snapshot(sailing))).toMatchObject({ kind: 'talk', stop: { npc: 'Duke Horacio' } });
    });

    test('boarding is not re-gated once the bot is already aboard', () => {
        const step = decide(snapshot({
            progress: { stage: DRAGON_STAGE.NED_GIVEN_MAP, flags: new Set<string>() },
            tile: { x: 3047, z: 3208, level: 1 }
        }));
        expect(step).toMatchObject({ kind: 'custom' });
    });

    test('the food Elvarg takes is drawn before the ship sails, less of it by a stronger account', () => {
        // Why: the float that carries the shopping is three fish, and the bank is an ocean away once Ned casts off.
        const larder = (levels: Partial<QuestSnapshot>) => decide(snapshot({
            ...FIFTY, ...levels,
            progress: { stage: DRAGON_STAGE.NED_GIVEN_MAP, flags: new Set<string>() },
            wornIds: new Set([DS_ID.SHIELD, RUNE_SCIMITAR, RUNE_CHAINBODY]),
            inv: new Map([['lobster', 2]]),
            bank: new Map([['lobster', 100]])
        }));
        const drawn = (levels: Partial<QuestSnapshot>) => (larder(levels) as { items: { name: string; qty: number }[] }).items[0];

        expect(drawn({})).toMatchObject({ name: 'Lobster' });
        expect(drawn({}).qty).toBeGreaterThan(10);
        expect(drawn({ prayerLevel: 43, prayer: 43 }).qty).toBeLessThan(drawn({}).qty);
        expect(drawn({ attack: 80, strength: 80, defence: 80, hitpoints: 80 }).qty).toBeLessThan(drawn({}).qty);
        const weak = larder({ attack: 20, strength: 20, defence: 20, hitpoints: 23 });
        expect(weak.kind === 'wait' && weak.reason).toContain('Elvarg');
    });

    test('the best kit goes on before the maze and before the ship, the shield last', () => {
        const banked: Stack[] = [RUNE_SCIMITAR, RUNE_CHAINBODY, RUNE_KITESHIELD, DS_ID.SHIELD];
        const worn = new Set<number>();
        const dressed: (string | undefined)[] = [];
        const outfit = (stage: number, carried: Stack[]) => {
            for (let step = decide(snapshot({ ...FIFTY, progress: { stage, flags: new Set<string>() }, wornIds: worn, carried, banked })); step.kind === 'withdraw'; step = decide(snapshot({ ...FIFTY, progress: { stage, flags: new Set<string>() }, wornIds: worn, carried, banked }))) {
                const { id, name } = step.items[0];
                dressed.push(name);
                worn.add(id!);
            }
        };
        outfit(DRAGON_STAGE.SPOKEN_OZIACH, [DS_ID.MAZE_KEY]);
        expect(dressed).toEqual(['Rune chainbody', 'Rune kiteshield', 'Rune scimitar']);
        worn.delete(RUNE_KITESHIELD);
        outfit(DRAGON_STAGE.NED_GIVEN_MAP, []);
        expect(dressed.slice(3)).toEqual([DS_ITEM.SHIELD]);
    });

    test('nothing is fetched once the maze has shut behind the account', () => {
        const inside = { x: 2929, z: 9649, level: 0 };
        const step = decide(snapshot({ ...FIFTY, tile: inside, carried: [DS_ID.MAZE_KEY], banked: [RUNE_SCIMITAR] }));
        expect(step).toMatchObject({ kind: 'custom', name: "Melzar's Maze" });
    });

    test('the shield is fetched before the larder', () => {
        const step = decide(snapshot({
            progress: { stage: DRAGON_STAGE.NED_GIVEN_MAP, flags: new Set<string>() },
            banked: [DS_ID.SHIELD],
            bank: new Map([['trout', 100]])
        }));
        const items = (step as { items: { name: string }[] }).items;
        expect(items.map(i => i.name)).toEqual([DS_ITEM.SHIELD]);
    });

    test('the secret passage is opened before Elvarg is fought', () => {
        // Ned's ship crash-lands on Crandor. With the wall still shut, dying to
        // her ends the quest where it stands. There is no second crossing.
        const landed = { x: 2851, z: 3235, level: 0 };
        const shut = decide(snapshot({
            progress: { stage: DRAGON_STAGE.SAILED_TO_CRANDOR, flags: new Set<string>() },
            wornIds: new Set([DS_ID.SHIELD]),
            tile: landed
        }));
        expect((shut as { name: string }).name).toContain('secret passage');

        const open = decide(snapshot({
            progress: { stage: DRAGON_STAGE.SAILED_TO_CRANDOR, flags: new Set(['secret-passage']) },
            wornIds: new Set([DS_ID.SHIELD]),
            inv: new Map([['trout', 18]]),
            tile: landed
        }));
        expect((open as { name: string }).name).toContain('Elvarg');
    });

    test('a death on Crandor re-kits at the bank before walking back', () => {
        // Why: the navigator prunes Pay-fare crossings it cannot afford, so a re-kit without coins calls Karamja unreachable.
        const dead = {
            progress: { stage: DRAGON_STAGE.SAILED_TO_CRANDOR, flags: new Set(['secret-passage']) },
            tile: { x: 3222, z: 3218, level: 0 }
        };
        expect(decide(snapshot(dead))).toMatchObject({ kind: 'talk', stop: { npc: 'Duke Horacio' } });

        const shielded = decide(snapshot({ ...dead, wornIds: new Set([DS_ID.SHIELD]) }));
        expect(shielded).toMatchObject({ kind: 'withdraw' });
        expect((shielded as { items: { name: string }[] }).items[0].name).toBe('Coins');

        // Kitted and funded, it walks back in rather than shopping again.
        const ready = decide(snapshot({
            ...dead,
            wornIds: new Set([DS_ID.SHIELD]),
            inv: new Map([['coins', 5000], ['trout', 18]])
        }));
        expect((ready as { name: string }).name).toContain('Elvarg');
    });

    test('a complete journal ends the quest whatever the snapshot says', () => {
        expect(decide(snapshot({ journal: 'complete' })).kind).toBe('done');
    });

    test('an unreadable journal waits rather than guessing', () => {
        expect(decide(snapshot({ progress: undefined }))).toMatchObject({ kind: 'wait' });
    });
});

// Why: the record used to list the Oracle's charms and the hull's planks, and the engine re-walks the record on every session start and death, so a run resumed with the map in Ned's hands shopped for a map piece it already had.
describe('Dragon Slayer sources its own shopping at the point of use', () => {
    const CHARMS = [DS_ID.LOBSTER_POT, DS_ID.MIND_BOMB, DS_ID.UNFIRED_BOWL, DS_ID.SILK];
    const afterMaze = [DS_ID.MAZE_KEY, DS_ID.MAP_MELZAR];
    const boat = { progress: { stage: DRAGON_STAGE.BOUGHT_SHIP, flags: new Set<string>() } };

    test("the Oracle's charms are bought only once her piece is next", () => {
        const step = decide(snapshot({ carried: afterMaze }));
        expect(step).toMatchObject({ kind: 'buy', item: DS_ITEM.LOBSTER_POT });
    });

    test('charms in the bank are withdrawn before any counter', () => {
        const step = decide(snapshot({ carried: afterMaze, banked: CHARMS }));
        expect(step.kind).toBe('withdraw');
        const ids = (step as { items: { id?: number }[] }).items.map(i => i.id);
        expect(ids).toEqual(CHARMS);
    });

    test('an unread bank is scanned before a charm is bought', () => {
        expect(decide(snapshot({ carried: afterMaze, bankKnown: false }))).toMatchObject({ kind: 'scanBank' });
    });

    test('holding every charm asks the Oracle, then opens her door', () => {
        const held = { carried: [...afterMaze, ...CHARMS] };
        expect(decide(snapshot(held))).toMatchObject({ kind: 'talk', stop: { npc: 'Oracle' } });
        const asked = decide(snapshot({ ...held, flags: ['asked-oracle'] }));
        expect((asked as { name: string }).name).toContain('chest under Ice Mountain');
    });

    test('past the magic door the chest comes before any shopping', () => {
        // Why: the door ate the charms on the way in, and the journal cannot say so.
        const step = decide(snapshot({ carried: afterMaze, tile: { x: 3057, z: 9842, level: 0 } }));
        expect((step as { name: string }).name).toContain('chest under Ice Mountain');
    });

    test.each([
        { label: 'coins for Wormbrain', carried: [...afterMaze, DS_ID.MAP_ORACLE] },
        { label: 'a banked maze key', carried: [DS_ID.MAP_MELZAR, DS_ID.MAP_ORACLE], banked: [DS_ID.MAZE_KEY] },
        { label: 'an unread bank', carried: [DS_ID.MAP_ORACLE], bankKnown: false },
        { label: 'the Oziach briefing', carried: [DS_ID.MAP_ORACLE], flags: ['needs-briefing'] },
        { label: 'joining the map', carried: [...afterMaze, DS_ID.MAP_ORACLE, DS_ID.MAP_WORMBRAIN] }
    ])('leaves the chest room before $label after looting', ({ label: _label, ...held }) => {
        const step = decide(snapshot({ ...held, tile: { x: 3056, z: 9841, level: 0 } }));

        expect(step).toMatchObject({ kind: 'custom', name: 'leave the oracle chest room' });
    });

    test('withdraws coins once the map piece is west of the magic door', () => {
        const step = decide(snapshot({
            carried: [...afterMaze, DS_ID.MAP_ORACLE],
            tile: { x: 3050, z: 9840, level: 0 }
        }));

        expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Coins' }] });
    });

    test('the hammer is bought before the anvil is visited', () => {
        expect(decide(snapshot({ carried: [DS_ID.MAP], ...boat }))).toMatchObject({ kind: 'buy', item: DS_ITEM.HAMMER });
    });

    test('planks are fetched after the nails and before the patch', () => {
        const step = decide(snapshot({ carried: [DS_ID.MAP, DS_ID.HAMMER, NAILS], ...boat }));
        expect((step as { name: string }).name).toContain('fetch 3 planks');
    });

    test('a plank trip is finished before the hull is patched', () => {
        // Why: one plank in the pack reads as one hole's worth everywhere else, and read that way at the spawns it sent the bot back to Port Sarim three times.
        const graveyard = { x: 3171, z: 3680, level: 0 };
        const step = decide(snapshot({ carried: [DS_ID.MAP, DS_ID.HAMMER, NAILS, DS_ID.PLANK], tile: graveyard, ...boat }));
        expect((step as { name: string }).name).toContain('fetch 2 planks');
        const last = decide(snapshot({ carried: [DS_ID.MAP, DS_ID.HAMMER, NAILS, [DS_ID.PLANK, 2]], tile: graveyard, ...boat }));
        expect((last as { name: string }).name).toBe('fetch 1 plank');
    });

    test('an unread bank is scanned before a hull supply is bought', () => {
        expect(decide(snapshot({ carried: [DS_ID.MAP], bankKnown: false, ...boat }))).toMatchObject({ kind: 'scanBank' });
    });

    test('aboard with a hull supply still to fetch, the bot goes ashore first', () => {
        const step = decide(snapshot({ carried: [DS_ID.MAP, NAILS], tile: { x: 3047, z: 3208, level: 1 }, ...boat }));
        expect((step as { name: string }).name).toBe('go ashore');
    });
});

test.each([DRAGON_STAGE.BOUGHT_SHIP, DRAGON_STAGE.REPAIRED_SHIP])(
    'recovers the banked Crandor map before hiring Ned at stage %i', stage => {
        const step = decide(snapshot({
            progress: { stage, flags: new Set(['ship-repaired']) },
            banked: [DS_ID.MAP]
        }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Crandor map', qty: 1, id: 1538 }] });
    }
);

test('scans an unknown bank before returning to Ned without a map', () => {
    expect(decide(snapshot({
        progress: { stage: DRAGON_STAGE.REPAIRED_SHIP, flags: new Set(['ship-repaired']) },
        bankKnown: false
    }))).toMatchObject({ kind: 'scanBank' });
});

test('leaves the repaired ship before recovering a banked map', () => {
    expect(decide(snapshot({
        progress: { stage: DRAGON_STAGE.REPAIRED_SHIP, flags: new Set(['ship-repaired']) },
        tile: { x: 3047, z: 3208, level: 1 }, banked: [DS_ID.MAP]
    }))).toMatchObject({ kind: 'custom', name: 'go ashore' });
});
