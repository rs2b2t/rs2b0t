import { describe, expect, test } from 'bun:test';

import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { stubProps } from '../../../lib/stubSingletons.js';
import { UP_ITEM, UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { crossToEast, enterCave, getDampCloth, leavePass } from '#/bot/api/ai/quests/defs/upass/bridge.js';
import { decide, upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_FLAG, UP_STAGE } from '#/bot/api/ai/quests/defs/upass/journal.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

import { counts, KIT, type Stack } from './upass.fixture.js';

/** Item IDs used by the bow-family cases. */
const ITEM_ID = { OAK_SHORTBOW: 843, CROSSBOW: 837 } as const;

const ARDOUGNE = { x: 2655, z: 3283, level: 0 };
const WEST_ARDOUGNE = { x: 2500, z: 3300, level: 0 };
const AREA1 = { x: 2450, z: 9716, level: 0 };

// Why: melee gear matches by name and defaults to worn in these snapshots.
const WEAPON = 'rune scimitar';

function snapshot(over: Partial<QuestSnapshot> & {
    stage?: number;
    flags?: string[];
    carried?: Stack[];
    banked?: Stack[];
    wornIdList?: number[];
    carriedNames?: string[];
    wornNames?: string[];
} = {}): QuestSnapshot {
    const {
        stage = UP_STAGE.NOT_STARTED, flags = [], carried = [], banked = [], wornIdList = [],
        carriedNames = [], wornNames = [WEAPON], ...rest
    } = over;
    return {
        journal: 'inProgress',
        inv: new Map(carriedNames.map(name => [name, 1])),
        invIds: counts(carried),
        worn: new Set(wornNames),
        wornIds: new Set(wornIdList),
        noProgress: 0,
        bankCoins: 0,
        bank: new Map(),
        bankIds: counts(banked),
        bankKnown: true,
        stage,
        progress: { stage, flags: new Set(flags) },
        tile: ARDOUGNE,
        ...rest
    } as QuestSnapshot;
}

const nameOf = (step: unknown): string => (step as { name?: string }).name ?? '';
const kindOf = (step: unknown): string => (step as { kind: string }).kind;
const reasonOf = (step: unknown): string => (step as { reason?: string }).reason ?? '';
const packFree = (ids: Map<number, number>) => 28 - [...ids].reduce((used, [id, qty]) => used + (id === 882 || id === 995 ? 1 : qty), 0);

describe('Underground Pass decide()', () => {
    test('claims the cavern on a cold start, including the cage, platforms and dwarf camp', () => {
        for (const [x, z, level] of [[2382, 9598, 0], [2371, 9666, 0], [2173, 4725, 1], [2315, 9806, 0]]) {
            expect(upass.resumeAt?.({ x, z, level })).toBe(true);
        }
        expect(upass.resumeAt?.({ x: 3103, z: 9572, level: 0 })).toBe(false);
        expect(upass.resumeAt?.({ x: 2436, z: 3315, level: 0 })).toBe(false);
    });

    test.each([
        [2501, 3381, 0, 'cross the wall into West Ardougne'],
        [2655, 3283, 0, 'cross the wall into West Ardougne'],
        [2500, 3300, 0, 'enter the underground pass'],
        [2494, 9716, 0, 'take the damp cloth'],
        [2486, 9716, 0, 'take the damp cloth'],
        [2442, 9716, 0, 'cross the spiked grid'],
        [2396, 9560, 0, 'climb out of the pit'],
        [2416, 9674, 0, 'climb the well'],
        [2371, 9666, 0, 'temple doors'],
        [2173, 4725, 1, 'wall tunnel to the dwarves'],
        [2321, 9915, 0, 'ask Nilhoof']
    ] satisfies [number, number, number, string][])('stage five resumes at %i,%i,%i', (x, z, level, expected) => {
        const step = decide(snapshot({ stage: UP_STAGE.ENTERED_MAIN_AREA, carried: KIT, tile: { x, z, level } }));
        expect(nameOf(step)).toContain(expected);
    });

    test.each([
        { x: 2321, z: 9915, level: 0 },
        { x: 2341, z: 9916, level: 0 }
    ])('stage six resumes on the basement floor at $x,$z', tile => {
        const state = { stage: UP_STAGE.SPOKEN_NILHOOF, tile };
        expect(nameOf(decide(snapshot(state)))).toContain('tinderbox from Klank');
        const equipped = { ...state, carried: [UP_ITEM.TINDERBOX.id] };
        expect(nameOf(decide(snapshot(equipped)))).toContain('climb back up');
        expect(nameOf(decide(snapshot({ ...equipped, tile: UP_TILE.TUNNEL_TO_DWARVES })))).toContain('catch the witches cat');
    });

    test('an unloaded journal waits rather than guessing a stage', () => {
        expect(kindOf(decide(snapshot({ journal: 'unknown' })))).toBe('wait');
    });

    test('a complete journal is done', () => {
        expect(kindOf(decide(snapshot({ journal: 'complete' })))).toBe('done');
    });

    // Why: there is no bank past the cave mouth before the level 62 paladins.
    test('without a melee weapon the cave mouth is a stop, not a descent', () => {
        const step = decide(snapshot({ carried: KIT, wornNames: [], flags: [UP_FLAG.STARTED] }));
        expect(kindOf(step)).toBe('wait');
        expect(reasonOf(step)).toContain('melee weapon');
    });

    // Why: the journal cannot distinguish these stages; the horn marks the leg complete.
    test('the unicorn leg is keyed on the horn, not on the stage', () => {
        const inArea2 = { x: 2396, z: 9600, level: 0 };
        for (const stage of [UP_STAGE.ENTERED_SECOND_AREA, UP_STAGE.KILLED_UNICORN]) {
            const before = decide(snapshot({ stage, tile: inArea2, carried: [UP_ITEM.RAILING.id] }));
            expect(nameOf(before)).toContain('crush the unicorn');
            const after = decide(snapshot({ stage, tile: inArea2, carried: [UP_ITEM.UNICORN_HORN.id] }));
            expect(nameOf(after)).toContain('crests');
        }
    });

    test.each([[2373, 9595], [2382, 9598], [2376, 9610], [2387, 9605]])('resumes horn pickup with or without a railing at (%i,%i)', (x, z) => {
        const undo = stubProps(Reachability, { canReach: tile => tile.x === 2375 && tile.z === 9604 });
        try {
            for (const carried of [[], [UP_ITEM.RAILING.id]]) {
                const step = decide(snapshot({ stage: 3, tile: { x, z, level: 0 }, carried }));
                expect(nameOf(step)).toContain('search the crushed cage');
            }
        } finally {
            undo();
        }
    });

    test.each([[2412, 9605], [2401, 9610]])('still searches for a railing on the intact cage side at (%i,%i)', (x, z) => {
        const step = decide(snapshot({ stage: 3, tile: { x, z, level: 0 } }));
        expect(nameOf(step)).toContain('loose railing');
    });

    test('returns through the unicorn tunnel when interrupted before taking the horn', () => {
        const state = { stage: 3, tile: { x: 2371, z: 9666, level: 0 }, flags: [UP_FLAG.STARTED, UP_FLAG.ARROW_PARTS] };
        for (const carried of [[], [UP_ITEM.RAILING.id]]) {
            expect(nameOf(decide(snapshot({ ...state, carried })))).toContain('return through the unicorn tunnel');
        }
        for (const carried of [[UP_ITEM.BADGE_CARL.id], [UP_ITEM.RAILING.id, UP_ITEM.UNICORN_HORN.id]]) {
            expect(nameOf(decide(snapshot({ ...state, carried })))).toContain('crests');
        }
    });

    // Why: firing the arrow swaps the bow in and leaves the scimitar packed.
    test('the weapon goes back on before the paladins', () => {
        const step = decide(snapshot({
            stage: UP_STAGE.KILLED_UNICORN,
            tile: { x: 2424, z: 9719, level: 0 },
            wornNames: [],
            carriedNames: [WEAPON]
        }));
        expect(nameOf(step)).toBe(`wear ${WEAPON}`);
    });

    test('the kit is drawn before the quest is started', () => {
        const step = decide(snapshot({ banked: KIT }));
        expect(kindOf(step)).toBe('withdraw');
    });

    test('a stage zero resume buys the missing pass supplies before crossing the wall', () => {
        const invIds = counts([[995, 925], [954, 3], [882, 5], 952, [379, 8], 2883, 2875, 1942, 1965, 2128, 1573]);
        const snap = snapshot({
            flags: [UP_FLAG.STARTED], invIds, wornNames: ['dragon longsword'],
            banked: [[995, 3563410], [886, 232], [884, 2003], [379, 11]]
        });
        expect(decide(snap)).toMatchObject({ kind: 'buy', item: 'Bronze arrow', qty: 5, shop: { npc: 'Aemad' } });
        invIds.set(882, 10);
        expect(decide(snap)).toMatchObject({ kind: 'buy', item: 'Tinderbox', qty: 1, shop: { npc: 'Aemad' } });
        invIds.set(590, 1);
        expect(decide(snap)).toMatchObject({
            kind: 'buy', item: 'Bucket', qty: 1, shop: { npc: 'Shop keeper', anchor: { x: 2641, z: 3171 } }
        });
        invIds.set(1925, 1);
        expect(nameOf(decide(snap))).toContain('cross the wall');
    });

    test('a started pass with 24 bronze arrows buys only the missing bucket before crossing', () => {
        const snap = snapshot({
            flags: [UP_FLAG.STARTED], wornNames: ['rune longsword'],
            carried: [[1891, 4], 2347, 1275, [995, 930], [954, 3], [882, 24], 590, 952, [379, 8], 845],
            banked: [[995, 1765503], [886, 661], [884, 2782], [385, 949]]
        });
        expect(decide(snap)).toMatchObject({ kind: 'buy', item: 'Bucket', qty: 1 });
        expect(nameOf(decide({ ...snap, invIds: new Map(snap.invIds).set(1925, 1) }))).toContain('cross the wall');
    });

    test('checks bank stock before buying arrows and waits if the shortfall is unaffordable', () => {
        const carried: Stack[] = [[954, 3], [882, 5], 952, [379, 8], 2883];
        const state = { flags: [UP_FLAG.STARTED], carried };
        expect(decide(snapshot({ ...state, bankKnown: false }))).toMatchObject({ kind: 'scanBank' });
        expect(decide(snapshot({ ...state, banked: [[882, 20], [995, 1000]] }))).toMatchObject({
            kind: 'withdraw', items: [{ id: 882, qty: 5 }]
        });
        expect(reasonOf(decide(snapshot(state)))).toContain('Bronze arrow');
    });

    test('with the kit in the pack, an unstarted quest goes to King Lathas', () => {
        const step = decide(snapshot({ carried: KIT }));
        expect(nameOf(step)).toContain('King Lathas');
    });

    // Why: treating the started bit as a stage loops back to Lathas.
    test('started is a flag on stage zero and routes to Koftik, not back to Lathas', () => {
        const step = decide(snapshot({ carried: KIT, flags: [UP_FLAG.STARTED] }));
        expect(nameOf(step)).not.toContain('King Lathas');
    });

    // Why: West Ardougne needs an explicit wall crossing before Koftik is reachable.
    test('Koftik is behind the wall, so the crossing comes first', () => {
        const step = decide(snapshot({ carried: KIT, flags: [UP_FLAG.STARTED] }));
        expect(nameOf(step)).toContain('West Ardougne');
    });

    test('inside West Ardougne it goes to Koftik instead of crossing again', () => {
        const step = decide(snapshot({ carried: KIT, flags: [UP_FLAG.STARTED], tile: WEST_ARDOUGNE }));
        expect(nameOf(step)).toContain('Koftik');
    });

    // Why: the one-way pass has no bank after the entrance.
    test('a pack short of the kit refuses to descend and names what is missing', () => {
        const step = decide(snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK,
            tile: WEST_ARDOUGNE,
            carried: [UP_ITEM.TINDERBOX.id],
            banked: []
        }));
        expect(kindOf(step)).toBe('wait');
        expect(reasonOf(step)).toContain('a bow');
    });

    // Why: `upass_bridge.rs2` accepts the full `weapon_bow` category.
    test('any bow satisfies the bridge shot, not only the plain shortbow', () => {
        const noPlainBow = KIT.filter(s => s !== UP_ITEM.SHORTBOW.id);
        const step = decide(snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK,
            tile: WEST_ARDOUGNE,
            carried: [...noPlainBow, ITEM_ID.OAK_SHORTBOW]
        }));
        expect(kindOf(step)).not.toBe('wait');
    });

    // Why: crossbows use `weapon_crossbow`, not the required `weapon_bow` category.
    test('a crossbow is not a bow', () => {
        const noPlainBow = KIT.filter(s => s !== UP_ITEM.SHORTBOW.id);
        const step = decide(snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK,
            tile: WEST_ARDOUGNE,
            carried: [...noPlainBow, ITEM_ID.CROSSBOW],
            banked: []
        }));
        expect(kindOf(step)).toBe('wait');
        expect(reasonOf(step)).toContain('bow');
    });

    // Why: tier-name matching previously missed dragon and poisoned daggers.
    test('a dragon dagger counts as a melee weapon, poisoned or not', () => {
        for (const weapon of ['dragon dagger', 'dragon dagger(p)', 'poisoned dagger(p)']) {
            const step = decide(snapshot({ carried: KIT, wornNames: [weapon], flags: [UP_FLAG.STARTED] }));
            expect(reasonOf(step)).not.toContain('melee weapon');
        }
    });

    // Why: Aemad sells rope near the bank this quest already uses.
    test('rope the bank does not have is bought at Aemad', () => {
        const noRope = KIT.filter(s => !Array.isArray(s) || s[0] !== UP_ITEM.ROPE.id);
        const step = decide(snapshot({ carried: [...noRope, [UP_ITEM.COINS.id, 5000]] }));
        expect(kindOf(step)).toBe('buy');
        expect((step as { item: string }).item).toBe(UP_ITEM.ROPE.name);
        expect((step as { shop: { npc: string } }).shop.npc).toBe('Aemad');
    });

    describe('spare ropes, as each failed swing eats one', () => {
        const packs = (agility: number, over: Parameters<typeof snapshot>[0]) => {
            const restore = stubProps(Skills, { level: skill => skill === 'agility' ? agility : 60 });
            try {
                return decide(snapshot({ carried: KIT, flags: [UP_FLAG.STARTED], freeSlots: 9, ...over }));
            } finally {
                restore();
            }
        };
        const drawn = (qty: number) => ({ kind: 'withdraw', items: [{ name: 'Rope', id: UP_ITEM.ROPE.id, qty }] });
        const stock: Stack[] = [[UP_ITEM.ROPE.id, 20]];

        test.each([{ agility: 1, spare: 3 }, { agility: 10, spare: 2 }, { agility: 20, spare: 1 }])('Agility $agility takes $spare past the three', ({ agility, spare }) => {
            expect(packs(agility, { banked: stock })).toMatchObject(drawn(spare));
        });

        test('from Agility 30 the three of the kit do', () => {
            expect(nameOf(packs(30, { banked: stock }))).toContain('cross the wall');
        });

        test('they leave the bridge its two slots and one for the change', () => {
            expect(packs(1, { banked: stock, freeSlots: 4 })).toMatchObject(drawn(1));
            expect(nameOf(packs(1, { banked: stock, freeSlots: 3 }))).toContain('cross the wall');
        });

        test('a bank without them buys them, and a broke account goes with three', () => {
            expect(packs(1, { carried: [...KIT, [UP_ITEM.COINS.id, 500]] })).toMatchObject({ kind: 'buy', item: 'Rope', qty: 3, shop: { npc: 'Aemad' } });
            expect(nameOf(packs(1, {}))).toContain('cross the wall');
        });

        test('a return trip takes them too', () => {
            expect(packs(1, { stage: UP_STAGE.ENTERED_MAIN_AREA, banked: stock })).toMatchObject(drawn(3));
        });
    });

    // Why: Lowe is the supported fallback when the bank has no bow.
    test('a bow the bank does not have is bought at Lowe', () => {
        const noBow = KIT.filter(s => s !== UP_ITEM.SHORTBOW.id);
        const step = decide(snapshot({ carried: [...noBow, [UP_ITEM.COINS.id, 5000]] }));
        expect(kindOf(step)).toBe('buy');
        expect((step as { shop: { npc: string } }).shop.npc).toBe('Lowe');
    });

    // Why: sending a broke account to Aemad would retry the failed purchase forever.
    test('with no coins anywhere it never walks to a counter it cannot pay', () => {
        const noRope = KIT.filter(s => !Array.isArray(s) || s[0] !== UP_ITEM.ROPE.id);
        expect(kindOf(decide(snapshot({ carried: noRope, banked: [] })))).not.toBe('buy');
        const atTheMouth = decide(snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK,
            tile: WEST_ARDOUGNE,
            carried: noRope,
            banked: []
        }));
        expect(kindOf(atTheMouth)).toBe('wait');
        expect(reasonOf(atTheMouth)).toContain('Rope');
    });

    // Why: without coins, report the shortfall before walking to a shop.
    test('short of kit and coins alike, it stops and names the shortfall', () => {
        const step = decide(snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK,
            tile: WEST_ARDOUGNE,
            carried: [UP_ITEM.TINDERBOX.id],
            banked: []
        }));
        expect(kindOf(step)).toBe('wait');
        expect(reasonOf(step)).toContain('Rope');
    });

    test('in the first cavern with no cloth, it asks Koftik for one', () => {
        const step = decide(snapshot({ stage: UP_STAGE.SPOKEN_KOFTIK, tile: AREA1, carried: KIT }));
        expect(nameOf(step)).toContain('damp cloth');
    });

    test('a full pack at the cave entrance returns to Ardougne for bridge room and keeps the pass kit', () => {
        const entrance = { x: 2494, z: 9716, level: 0 };
        const invIds = counts([677, 670, 676, 691, 692, 693, 669, 1478, 590, [995, 915], [954, 3],
            [882, 10], 952, 1925, [379, 8], 841, 1393, 426, 428]);
        const snap = snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK, flags: [UP_FLAG.STARTED], tile: entrance, invIds, freeSlots: packFree(invIds),
            carriedNames: ['amulet of accuracy', 'shortbow', 'fire battlestaff', 'priest gown'],
            wornIdList: [1161, 616, 1323, 1121, 1073],
            wornNames: ['adamant full helm', 'beads of the dead', 'iron scimitar', 'mithril platebody', 'adamant platelegs']
        });
        expect(snap.freeSlots).toBe(0);
        expect(decide(snap)).toMatchObject({ kind: 'custom', run: leavePass });
        snap.tile = WEST_ARDOUGNE;
        expect(decide(snap)).toMatchObject({ kind: 'custom', run: crossToEast });
        snap.tile = ARDOUGNE;
        const deposit = decide(snap);
        expect(deposit).toMatchObject({ kind: 'deposit', room: 2, bank: UP_TILE.ARDOUGNE_BANK });
        if (deposit.kind !== 'deposit') throw new Error(deposit.kind);
        for (const id of invIds.keys()) {
            if (!deposit.keepIds?.includes(id)) invIds.delete(id);
        }
        expect(invIds).toEqual(counts([590, [995, 915], [954, 3], [882, 10], 952, 1925, [379, 8], 841]));
        snap.freeSlots = packFree(invIds);
        snap.inv = new Map([['shortbow', 1]]);
        expect(nameOf(decide(snap))).toContain('cross the wall into West Ardougne');
        snap.tile = WEST_ARDOUGNE;
        expect(decide(snap)).toMatchObject({ kind: 'custom', run: enterCave });
        snap.tile = entrance;
        expect(decide(snap)).toMatchObject({ kind: 'custom', run: getDampCloth });
    });

    test('stage seven re-entry frees room for both the damp cloth and the wrapped arrow', async () => {
        const invIds = counts([229, 1275, 2376, 233, 2396, [385, 8], [882, 10], 1971, 33, [995, 6953],
            1917, [954, 3], 590, 952, 1925, 857, 1305, 1127, 1079]);
        const freeSlots = () => packFree(invIds);
        expect(freeSlots()).toBe(0);
        const wornIds = new Set([1731, 1393]);
        const snap = snapshot({
            stage: UP_STAGE.FOUND_DOLL, flags: [UP_FLAG.ARROW_PARTS, UP_FLAG.DOLL_COMPLETE],
            tile: { x: 2448, z: 9716, level: 0 }, invIds, freeSlots: freeSlots(),
            wornNames: ['amulet of power', 'fire battlestaff'], wornIds,
            carriedNames: ['yew shortbow', 'dragon longsword', 'rune platebody', 'rune platelegs']
        });
        const armour = new Map([['rune platebody', 1127], ['rune platelegs', 1079]]);
        const undo = stubProps(Equipment, {
            contains: name => snap.worn.has(name),
            equip: async name => {
                const id = armour.get(name);
                if (!id || !invIds.delete(id)) throw new Error(`Unexpected equip: ${name}`);
                snap.inv.delete(name);
                snap.worn.add(name);
                wornIds.add(id);
                snap.freeSlots = freeSlots();
                return true;
            }
        });
        try {
            for (const free of [1, 2]) {
                const step = decide(snap);
                if (step.kind !== 'custom' || !step.name.startsWith('wear ')) throw new Error(JSON.stringify(step));
                expect(await step.run(() => {})).toBe(true);
                expect(snap.freeSlots).toBe(free);
            }
        } finally {
            undo();
        }
        expect(nameOf(decide(snap))).toContain('take the damp cloth');
        invIds.set(UP_ITEM.DAMP_CLOTH.id, 1);
        snap.freeSlots = freeSlots();
        expect(nameOf(decide(snap))).toContain('wrap and light');
    });

    test('a full pack needs room to wrap a stack of arrows but can wrap the last arrow', () => {
        const snap = snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK, tile: AREA1, freeSlots: 0,
            carried: [UP_ITEM.DAMP_CLOTH.id, [882, 2]], carriedNames: ['rune platelegs']
        });
        expect(nameOf(decide(snap))).toBe('wear rune platelegs');
        expect(nameOf(decide({ ...snap, invIds: counts([UP_ITEM.DAMP_CLOTH.id, 882]) }))).toContain('wrap and light');
    });

    test('a full pack without spare armour stops before asking Koftik for cloth', () => {
        const step = decide(snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK, tile: AREA1, freeSlots: 0, carried: [882],
            wornNames: ['shortbow'], carriedNames: [WEAPON, 'rune kiteshield']
        }));
        expect(step.kind).toBe('wait');
        expect(reasonOf(step)).toContain('free slot');
    });

    test('the bridge skips a bank trip when only the pass kit and an unbankable lamp fill the pack', () => {
        const invIds = counts([[954, 3], [882, 10], 590, 952, 1925, [379, 19], 1323, 2528]);
        const snap = snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK, tile: AREA1, invIds, freeSlots: packFree(invIds),
            wornNames: ['shortbow'], wornIdList: [841], carriedNames: ['iron scimitar'],
            bank: new Map([['rune scimitar', 1]])
        });
        expect(snap.freeSlots).toBe(0);
        expect(decide(snap).kind).toBe('wait');
        snap.tile = ARDOUGNE;
        expect(decide(snap).kind).toBe('wait');
    });

    test('with the cloth it builds the fire arrow', () => {
        const step = decide(snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK,
            tile: AREA1,
            carried: [...KIT, UP_ITEM.DAMP_CLOTH.id]
        }));
        expect(nameOf(step)).toContain('fire arrow');
    });

    test('a lit arrow in the pack is wielded before the shot', () => {
        const step = decide(snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK,
            tile: AREA1,
            carried: [...KIT, UP_ITEM.LIT_ARROW.id]
        }));
        expect(nameOf(step)).toContain('wield');
    });

    test('a lit arrow already worn fires at the stay rope', () => {
        const step = decide(snapshot({
            stage: UP_STAGE.SPOKEN_KOFTIK,
            tile: AREA1,
            carried: KIT,
            wornIdList: [UP_ITEM.LIT_ARROW.id, UP_ITEM.SHORTBOW.id]
        }));
        expect(nameOf(step)).toContain('stay rope');
    });

    // Why: which orbs are already dark is not answerable from a snapshot, a burned orb has left the pack, and neither the trap nor the ground spawns hand over a second one. A per-site decide cycle therefore picks the same site forever, so the sweep is one step from end to end that keeps its own tally.
    test('past the grid, the orb phase is a single step whatever the pack holds', () => {
        const inside = { x: 2460, z: 9678, level: 0 };
        for (const carried of [[], [UP_ITEM.ORB1.id], [UP_ITEM.ORB1.id, UP_ITEM.ORB2.id, UP_ITEM.ORB3.id]]) {
            const step = decide(snapshot({ stage: UP_STAGE.PASSED_BRIDGE, tile: inside, carried }));
            expect(nameOf(step)).toContain('orbs');
        }
    });

    test('east of the grid it crosses before sweeping orbs', () => {
        const step = decide(snapshot({
            stage: UP_STAGE.PASSED_BRIDGE,
            tile: { x: 2479, z: 9679, level: 0 }
        }));
        expect(nameOf(step)).toContain('grid');
    });

    // Why: the bridge-and-rope shelf overlaps the orb corridor's bounding box on x 2431-2464 / z 9686-9731, and a plain box read the shelf as the corridor. One run drifted onto the rope shelf, declared the grid crossed and spent six minutes clicking at stepping stones on the far side of a seam.
    test('the bridge and rope shelf is not mistaken for the corridor past the grid', () => {
        for (const tile of [
            { x: 2442, z: 9716, level: 0 },
            { x: 2460, z: 9693, level: 0 },
            { x: 2446, z: 9697, level: 0 }
        ]) {
            const state = { stage: UP_STAGE.PASSED_BRIDGE, tile };
            expect(nameOf(decide(snapshot({ ...state, carried: [UP_ITEM.ROPE.id] })))).toContain('grid');
            expect(nameOf(decide(snapshot(state)))).toContain('bridge lever');
        }
    });

    test('the far west of the corridor still reads as past the grid', () => {
        for (const tile of [
            { x: 2416, z: 9698, level: 0 },
            { x: 2382, z: 9668, level: 0 },
            { x: 2464, z: 9677, level: 0 }
        ]) {
            expect(nameOf(decide(snapshot({ stage: UP_STAGE.PASSED_BRIDGE, tile })))).toContain('orbs');
        }
    });

    test('reclaims a lost doll before using elements or approaching Iban', () => {
        for (const stage of [UP_STAGE.FOUND_DOLL, UP_STAGE.CONFRONTED_IBAN]) {
            const flags = stage === UP_STAGE.FOUND_DOLL ? [UP_FLAG.ASHES_ON_DOLL] : [UP_FLAG.DOLL_COMPLETE];
            const state = { stage, flags, carried: [UP_ITEM.SHADOW.id] };
            expect(nameOf(decide(snapshot({ ...state, tile: UP_TILE.WITCH_CAT })))).toContain('down the wall tunnel');
            for (const tile of [UP_TILE.NILHOOF, { x: 2353, z: 9890, level: 0 }]) {
                expect(nameOf(decide(snapshot({ ...state, tile })))).toContain('reclaim the doll from Nilhoof');
            }
            const recovered = decide(snapshot({ ...state, tile: UP_TILE.NILHOOF,
                carried: [UP_ITEM.DOLL.id, UP_ITEM.SHADOW.id] }));
            expect(nameOf(recovered)).toContain(stage === UP_STAGE.FOUND_DOLL ? 'shadow over the doll' : 'climb back up');
        }
    });

    test.each([
        { x: 2328, z: 9853, level: 0 },
        { x: 2353, z: 9842, level: 0 },
        { x: 2333, z: 9866, level: 0 }
    ])('climbs out before resuming the amulet hunt or opening the chest from $x,$z', tile => {
        const flags = [UP_FLAG.ASHES_ON_DOLL, UP_FLAG.BLOOD_ON_DOLL, UP_FLAG.DOVE_ON_DOLL];
        const amulets = [UP_ITEM.AMULET_DOOMION.id, UP_ITEM.AMULET_HOLTHION.id, UP_ITEM.AMULET_OTHAINIAN.id];
        for (const count of [0, 1, 2, 3]) {
            const state = { stage: UP_STAGE.FOUND_DOLL, flags, carried: [UP_ITEM.DOLL.id, ...amulets.slice(0, count)] };
            expect(nameOf(decide(snapshot({ ...state, tile })))).toContain('climb back up');
            expect(nameOf(decide(snapshot({ ...state, tile: UP_TILE.TUNNEL_TO_DWARVES }))))
                .toContain(count === 3 ? 'sealed chest' : 'kill a demon');
        }
    });

    test('stage three re-entry checks the bank before declaring a melee weapon missing', () => {
        const state = {
            stage: UP_STAGE.ENTERED_SECOND_AREA, flags: [UP_FLAG.STARTED, UP_FLAG.ARROW_PARTS],
            tile: { x: 3211, z: 3508, level: 0 },
            carried: [1359, [995, 877], [954, 3], [882, 10], 590, 952, 1925, [1901, 8], 841] satisfies Stack[],
            carriedNames: ['rune axe', 'shortbow'], wornNames: ['adamant platebody', 'adamant platelegs'], wornIdList: [1123, 1073]
        };
        expect(decide(snapshot({ ...state, bankKnown: false }))).toMatchObject({ kind: 'scanBank', bank: UP_TILE.ARDOUGNE_BANK });
        expect(decide(snapshot({ ...state, banked: [1333], bank: new Map([[WEAPON, 1]]) }))).toMatchObject({
            kind: 'withdraw', items: [{ name: 'Rune scimitar', qty: 1 }]
        });
        expect(reasonOf(decide(snapshot(state)))).toContain('melee weapon');
        const armed = snapshot({
            ...state, bankKnown: false, wornNames: [...state.wornNames, WEAPON], wornIdList: [1123, 1073, 1333]
        });
        expect(nameOf(decide(armed))).toBe('cross the wall into West Ardougne');
    });

    test('stage three switches rope shops only after stalling near Aemad and still prefers banked rope', () => {
        const snap = snapshot({
            stage: 3, flags: ['started', 'arrowParts'], tile: { x: 2613, z: 3294, level: 0 },
            carried: [[995, 1000]], wornNames: [], banked: [[995, 1252111], [882, 1000], 590], noProgress: 3
        });
        expect(decide({ ...snap, noProgress: 2 })).toMatchObject({ kind: 'buy', shop: { npc: 'Aemad' } });
        expect(decide({ ...snap, tile: ARDOUGNE })).toMatchObject({ kind: 'buy', shop: { npc: 'Aemad' } });
        expect(decide(snap)).toMatchObject({ kind: 'buy', item: 'Rope', qty: 3, shop: { npc: 'Shop keeper' } });
        expect(decide({ ...snap, bankIds: counts([954]) })).toMatchObject({ kind: 'withdraw', items: [{ id: 954, qty: 1 }] });
    });

    test('stage three re-entry draws food without topping up two ropes and nine arrows', () => {
        const invIds = counts([1359, [995, 796], 841, 1623, [560, 66], [882, 9], 590, 952, 1925, [954, 2], [454, 26], [884, 396]]);
        const snap = snapshot({
            stage: UP_STAGE.ENTERED_SECOND_AREA, flags: [UP_FLAG.STARTED, UP_FLAG.ARROW_PARTS],
            tile: { x: 2614, z: 3297, level: 0 }, invIds, wornNames: ['black sword'], wornIdList: [1159, 1283, 1123, 1073],
            banked: [[995, 2249313], [882, 681], [1891, 575]]
        });
        expect(decide(snap)).toMatchObject({ kind: 'withdraw', items: [{ id: 1891, qty: 8 }], bank: UP_TILE.ARDOUGNE_BANK });
        invIds.set(1891, 8);
        expect(nameOf(decide({ ...snap, tile: ARDOUGNE }))).toBe('cross the wall into West Ardougne');
    });

    test('stage seven replaces a lost spade before re-entering the pass', () => {
        const progress = { stage: UP_STAGE.FOUND_DOLL, flags: [UP_FLAG.STARTED, UP_FLAG.DOLL_COMPLETE] };
        expect(decide(snapshot({
            ...progress, tile: { x: 3221, z: 3216, level: 0 }, carried: [1127, 1079, 1275], wornNames: [], bankKnown: false
        })).kind).toBe('scanBank');

        const restocked = { ...progress, carried: KIT.filter(item => item !== UP_ITEM.SPADE.id) };
        expect(decide(snapshot({ ...restocked, banked: [952] }))).toMatchObject({
            kind: 'withdraw', items: [{ id: 952, qty: 1 }]
        });
        const spawn = { x: 2574, z: 3331, level: 0 };
        expect(decide(snapshot(restocked))).toMatchObject({ kind: 'grabGround', item: 'Spade', anchor: spawn, waitIfMissing: true });
        expect(nameOf(decide(snapshot({ ...progress, tile: spawn, carried: KIT })))).toContain('cross the wall');
    });

    test('draws a banked doll on the mainland and otherwise re-enters the pass', () => {
        const state = { stage: UP_STAGE.FOUND_DOLL, tile: ARDOUGNE, carried: KIT };
        expect(decide(snapshot({ ...state, banked: [UP_ITEM.DOLL.id] }))).toMatchObject({
            kind: 'withdraw', items: [{ id: UP_ITEM.DOLL.id, qty: 1 }]
        });
        expect(nameOf(decide(snapshot(state)))).toContain('cross the wall');
    });

    test('switches the empty bridge bow to melee for the disciples and leaves armour packed', () => {
        const state = snapshot({
            stage: UP_STAGE.FOUND_DOLL, flags: [UP_FLAG.DOLL_COMPLETE], bankKnown: false,
            tile: { x: 2153, z: 4649, level: 1 }, noProgress: 2,
            carried: [1492, 1305, 1127, 1079, [882, 9]],
            carriedNames: ['dragon longsword', 'rune platebody', 'rune platelegs', 'bronze arrow'],
            wornIdList: [ITEM_ID.OAK_SHORTBOW], wornNames: ['oak shortbow']
        });
        expect(nameOf(decide(state))).toBe('wear dragon longsword');
        const door = "open Iban's temple doors";
        expect(nameOf(decide({ ...state, wornIds: new Set([843, 882]) }))).toBe(door);
        const robes = new Map(state.invIds).set(UP_ITEM.ZAM_TOP.id, 1).set(UP_ITEM.ZAM_BOTTOM.id, 1);
        expect(nameOf(decide({ ...state, invIds: robes }))).toBe(door);
        expect(nameOf(decide({ ...state, tile: { x: 2140, z: 4647, level: 1 } }))).toContain('pit of the damned');
        const armed = {
            ...state, wornIds: new Set([1305]), worn: new Set(['dragon longsword']),
            invIds: counts([1492, 843, 1127, 1079, [882, 9]]),
            inv: new Map(state.inv).set('oak shortbow', 1)
        };
        armed.inv.delete('dragon longsword');
        expect(nameOf(decide(armed))).toBe(door);
    });

    test('a finished doll at the confronted stage is thrown into the pit', () => {
        const step = decide(snapshot({
            stage: UP_STAGE.CONFRONTED_IBAN,
            tile: { x: 2140, z: 4647, level: 1 },
            carried: [UP_ITEM.DOLL.id],
            flags: [UP_FLAG.DOLL_COMPLETE]
        }));
        expect(nameOf(step)).toContain('pit of the damned');
    });

    // Why: the temple throws the player into the second cavern, which has no walkable way back up, Koftik's
    // dialogue is the transport. Each step of the walk out is keyed on where the last one landed.
    test('the walk out is keyed on where the last step landed', () => {
        const legs: [{ x: number; z: number; level: number }, string][] = [
            [{ x: 2482, z: 9607, level: 0 }, 'Koftik'],
            [AREA1, 'leave the underground pass'],
            [WEST_ARDOUGNE, 'East Ardougne'],
            [ARDOUGNE, 'King Lathas']
        ];
        for (const [tile, expected] of legs) {
            expect(nameOf(decide(snapshot({ stage: UP_STAGE.DEFEATED_IBAN, tile })))).toContain(expected);
        }
    });

    // Why: the doll comes out of a chest in a fifteen-tile pocket whose only exit is a door the collision pack calls blocked, so a leg that lifts it ends shut in and every later step answers "unreachable". A live run spent fifty-five minutes there. The way out has to come before anything else, at any stage.
    test('being shut in Kardia\'s house outranks every other step', () => {
        const inside = [
            { x: 2156, z: 4566, level: 1 },
            { x: 2151, z: 4566, level: 1 },
            { x: 2157, z: 4565, level: 1 }
        ];
        for (const tile of inside) {
            const step = decide(snapshot({ stage: UP_STAGE.FOUND_DOLL, carried: [UP_ITEM.DOLL.id], tile }));
            expect(nameOf(step)).toContain("out of Kardia's house");
        }
    });

    // Why: the door tile and the platform outside it are one tile apart from the pocket and must not be
    // read as inside it, or the module lets itself out of a house it is already standing outside, forever.
    test('the door tile and the platform outside it are not the house', () => {
        for (const tile of [{ x: 2158, z: 4566, level: 1 }, { x: 2158, z: 4567, level: 1 }]) {
            const step = decide(snapshot({ stage: UP_STAGE.FOUND_DOLL, carried: [UP_ITEM.DOLL.id], tile }));
            expect(nameOf(step)).not.toContain("out of Kardia's house");
        }
    });

    // Why: taking the blood leaves the character on Kalrag's own tile, one pocket with the dwarf camp but a different area name. A live run read that as "on the platforms" and spent seven attempts walking at a level-1 cage from level 0. Every step below has to accept both names.
    test("Kalrag's side of the cave is below, not on the platforms", () => {
        const KALRAG = { x: 2356, z: 9911, level: 0 };
        const doll = [UP_ITEM.DOLL.id, UP_ITEM.GAUNTLETS.id];
        const withBlood = decide(snapshot({
            stage: UP_STAGE.FOUND_DOLL, carried: doll, tile: KALRAG,
            flags: [UP_FLAG.ASHES_ON_DOLL, UP_FLAG.BLOOD_ON_DOLL]
        }));
        expect(nameOf(withBlood)).toContain('climb back up');

        const noAshes = decide(snapshot({ stage: UP_STAGE.FOUND_DOLL, carried: doll, tile: KALRAG }));
        expect(nameOf(noAshes)).not.toContain('climb down');
    });

    // Why: every value the journal can report is now routed, so this guards the shape of the fallback,
    // a stage the module does not know has to name itself and stop, not retry the last step it did know.
    test('a stage the module does not know waits with the stage named', () => {
        const step = decide(snapshot({ stage: -1, tile: AREA1 }));
        expect(kindOf(step)).toBe('wait');
        expect(reasonOf(step)).toContain('-1');
    });
});
