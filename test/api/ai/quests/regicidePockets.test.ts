import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { RG_ITEM, RG_TILE, type RegicideItem, regicideArea, type RegicideArea } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { ARDOUGNE, FOREST_STAGE, GATE_STAGE, planRoute, pocketAt, travelTirannwn } from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { eastOfChasm, enterTirannwn } from '#/bot/api/ai/quests/defs/regicide/pass.js';
import { REGICIDE_POCKETS, REGICIDE_SEAMS } from '#/bot/api/ai/quests/defs/regicide/seams.js';
import { RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import * as pass from '#/bot/api/ai/quests/defs/upass/pass.js';
import { onShelf } from '#/bot/api/ai/quests/defs/regicide/pass.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { item } from './startup-bank.fixture.js';

// Why: generated seam omissions compile cleanly but strand a live route.

const at = (t: { x: number; z: number }) => ({ x: t.x, z: t.z, level: 0 });

describe('the Tirannwn seam table', () => {
    test('every pocket a seam names has spans baked for it', () => {
        const named = new Set(REGICIDE_SEAMS.flatMap(seam => seam.sides.map(side => side.pocket)));
        named.delete(ARDOUGNE);
        const baked = new Set(REGICIDE_POCKETS.map(pocket => pocket.name));
        expect([...named].filter(name => !baked.has(name))).toEqual([]);
    });

    test('every seam joins two different pockets', () => {
        const degenerate = REGICIDE_SEAMS.filter(seam => seam.sides[0].pocket === seam.sides[1]?.pocket);
        expect(degenerate).toEqual([]);
    });

    // Why: pitfalls and log balances are directional; using the far loc can stage the player inside the trap.
    test('every pitfall and log balance is marked one-way', () => {
        const loose = REGICIDE_SEAMS.filter(seam => (seam.kind === 'pit' || seam.kind === 'log') && !seam.directed);
        expect(loose).toEqual([]);
    });

    test('nothing else is one-way', () => {
        const odd = REGICIDE_SEAMS.filter(seam => seam.directed && seam.kind !== 'pit' && seam.kind !== 'log');
        expect(odd).toEqual([]);
    });

    test('a one-way seam is never planned against its grain', () => {
        const wrong = planRoute('isafdar-entry', 'elf-camp', RG_STAGE.SPOKEN_SCOUTS)!
            .filter(leg => leg.seam.directed && leg.from.stand !== leg.seam.sides[0].stand);
        expect(wrong).toEqual([]);
    });

    test('every seam stand is inside the pocket it claims', () => {
        const wrong = REGICIDE_SEAMS.flatMap(seam =>
            seam.sides
                .filter(side => side.pocket !== ARDOUGNE && pocketAt(at(side.stand)) !== side.pocket)
                .map(side => `${seam.loc}@(${seam.x},${seam.z}) -> ${side.pocket}`)
        );
        expect(wrong).toEqual([]);
    });
});

describe('pocketAt', () => {
    test.each([
        ['the Isafdar entry', RG_TILE.ISAFDAR_ENTRY, 'isafdar-entry'],
        ['the elf camp', RG_TILE.IORWERTH, 'elf-camp'],
        ['the loom', RG_TILE.LOOM, 'elf-camp'],
        ['the barrel spawn', RG_TILE.BARREL_SPAWN, 'elf-camp'],
        ['the pot spawn', RG_TILE.POT_SPAWN, 'elf-camp'],
        ['the old camp', RG_TILE.TRACKER, 'old-camp'],
        ['the tracks', RG_TILE.FOOTPRINTS, 'old-camp'],
        ['the coal-tar seep', RG_TILE.TAR, 'old-camp'],
        ['a sulphur formation', RG_TILE.SULPHUR, 'old-camp'],
        ['the guard ambush', RG_TILE.OLD_CAMP_WEST, 'old-camp-west'],
        ['the catapult', RG_TILE.CATAPULT, 'catapult'],
        ['the lazy guard', RG_TILE.LAZY_GUARD, 'catapult'],
        ['the camp entrance', RG_TILE.CAMP_ENTRANCE, 'catapult'],
        ["Tyras's camp", RG_TILE.TYRAS_CAMP, 'tyras-camp'],
        ['the camp furnace', RG_TILE.FURNACE, 'tyras-camp'],
        ['the limestone quarry', RG_TILE.QUARRY, 'quarry']
    ])('%s is where the route table says it is', (_what, tile, pocket) => {
        expect(pocketAt(tile)).toBe(pocket);
    });

    test('the mainland is nobody\'s pocket — the navigator owns it', () => {
        expect(pocketAt(RG_TILE.ARDOUGNE_BANK)).toBeUndefined();
        expect(pocketAt(RG_TILE.ARANDAR_NORTH)).toBeUndefined();
    });
});

describe('regicideArea', () => {
    test.each<[string, { x: number; z: number; level: number }, RegicideArea]>([
        ['the Isafdar entry', RG_TILE.ISAFDAR_ENTRY, 'tirannwn'],
        ["Tyras's camp", RG_TILE.TYRAS_CAMP, 'tirannwn'],
        ['the limestone quarry', RG_TILE.QUARRY, 'tirannwn'],
        ['the south side of Arandar', RG_TILE.ARANDAR_SOUTH, 'tirannwn'],
        ['the north side of Arandar', RG_TILE.ARANDAR_NORTH, 'mainland'],
        ['the Castle Wars arena', { x: 2377, z: 3133, level: 0 }, 'mainland'],
        ['the west edge of the arena', { x: 2368, z: 3135, level: 0 }, 'mainland'],
        ['the Underground Pass', { x: 2440, z: 9716, level: 0 }, 'pass'],
        ['the voyage temple', { x: 2337, z: 9626, level: 0 }, 'voyage'],
        ['a spike pit', { x: 2337, z: 9650, level: 0 }, 'pit'],
        ['the Edgeville Dungeon', { x: 3095, z: 9898, level: 0 }, 'mainland']
    ])('%s', (_what, tile, area) => {
        expect(regicideArea(tile)).toBe(area);
    });
});

describe('the return to Arandar with the letter', () => {
    afterEach(() => mock.restore());

    const letter = RG_ITEM.MESSAGE;
    const snap = {
        journal: 'inProgress', stage: RG_STAGE.REPORTED_IORWERTH, noProgress: 7, bankCoins: 0,
        inv: new Map([[letter.name, 1]]), invIds: new Map([[letter.id, 1]]), worn: new Set(['rune scimitar'])
    } as const;

    test('requests the Pass route when the server also places the player on the shelf', async () => {
        const tile = new Tile(2379, 9683);
        spyOn(Game, 'tile').mockReturnValue(tile);
        spyOn(reader, 'serverTile').mockReturnValue(tile);
        const travel = spyOn(pass, 'travelTo').mockResolvedValue(false);
        const step = decide({ ...snap, tile });
        if (step.kind !== 'custom') throw new Error(step.kind);
        expect(await step.run(() => {})).toBe(false);
        expect(travel, step.name).toHaveBeenCalledWith(UP_TILE.TEMPLE_DOOR, 3, expect.any(Function));
    });

    const landing = new Tile(2354, 9656);
    test.each([landing, new Tile(2379, 9683)])('stage 13 climbs before walking to Arianwyn with the sprite at %o', async sprite => {
        let tile = sprite;
        spyOn(Game, 'tile').mockImplementation(() => tile);
        spyOn(reader, 'serverTile').mockReturnValue(landing);
        spyOn(reader, 'inventory').mockReturnValue([item(letter.id, letter.name, 0)]);
        spyOn(reader, 'locs').mockReturnValue([{
            id: 3927, typecode: 0, name: 'Protruding rocks', ops: ['Climb'], tile: landing, distance: landing.distanceTo(tile)
        }]);
        const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
        spyOn(Loc.prototype, 'interact').mockImplementation(function(this: Loc, op) {
            if (op === 'Climb' && this.tile().equals(landing)) tile = new Tile(2267, 3201);
            return true;
        });
        const step = decide({ ...snap, tile });
        if (step.kind !== 'custom') throw new Error(step.kind);
        const ok = await step.run(() => {});
        expect(walk, step.name).not.toHaveBeenCalled();
        expect(ok).toBe(true);
        expect(tile).toEqual(new Tile(2267, 3201));
        expect(decide({ ...snap, tile })).toMatchObject({ kind: 'custom', name: expect.stringContaining('Arandar') });
    });
});

describe('the pitfall on the return to Iorwerth', () => {
    const bank = new Tile(2209, 3201);
    const across = new Tile(2209, 3205);
    const pitfall = { id: 3925, name: 'Pitfall', typecode: 0, ops: ['Jump'], tile: new Tile(2209, 3202), distance: 1 };

    afterEach(() => mock.restore());

    test('climbs the server landing tile when the jump animation ends between two pits', async () => {
        let sprite = new Tile(2347, 9651);
        const landing = new Tile(2354, 9656);
        spyOn(Game, 'tile').mockImplementation(() => sprite);
        spyOn(reader, 'serverTile').mockReturnValue(landing);
        spyOn(reader, 'locs').mockReturnValue([new Tile(2354, 9644), landing].map(tile => ({
            id: 3927, typecode: 0, name: 'Protruding rocks', ops: ['Climb'], tile, distance: tile.distanceTo(sprite)
        })));
        const climb = spyOn(Loc.prototype, 'interact').mockImplementation(function(this: Loc, op) {
            if (op === 'Climb' && this.tile().equals(landing)) sprite = new Tile(2267, 3201);
            return true;
        });
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
        expect(await enterTirannwn(() => {})).toBe(true);
        expect(climb).toHaveBeenCalledTimes(1);
    });

    test('checks HP after waiting for the jump target to load', async () => {
        let tile = bank;
        let hp = 16;
        spyOn(Game, 'tile').mockImplementation(() => tile);
        spyOn(Skills, 'level').mockReturnValue(80);
        spyOn(Skills, 'effective').mockImplementation(() => hp);
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        spyOn(reader, 'locs').mockReturnValueOnce([]).mockReturnValue([pitfall]);
        spyOn(Execution, 'delayTicks').mockImplementation(async () => { hp--; });
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
        spyOn(Loc.prototype, 'interact').mockImplementation(() => {
            tile = across;
            return true;
        });
        expect(await travelTirannwn(across, 0, RG_STAGE.ENTERED_CAMP, () => {})).toBe(false);
        expect(tile).toBe(bank);
    });

    test.each(['heal', 'interrupt', 'timeout'])('never retries at lethal HP after a fall (%s)', async outcome => {
        const pit = new Tile(2313, 9656);
        let tile = bank;
        let hp = 30;
        let interrupted = false;
        const jumps: number[] = [];
        spyOn(Game, 'tile').mockImplementation(() => tile);
        spyOn(Skills, 'level').mockReturnValue(80);
        spyOn(Skills, 'effective').mockImplementation(() => hp);
        spyOn(EventSignal, 'pending').mockImplementation(() => interrupted);
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        spyOn(reader, 'locs').mockImplementation(() => tile === pit
            ? [{ id: 3927, name: 'Protruding rocks', typecode: 0, ops: ['Climb'], tile: pit, distance: 1 }]
            : [pitfall]);
        spyOn(Loc.prototype, 'interact').mockImplementation(op => {
            if (op === 'Climb') {
                tile = bank;
                return true;
            }
            jumps.push(hp);
            if (jumps.length === 1) {
                hp -= 15;
                tile = pit;
            } else tile = across;
            return true;
        });
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
            if (!ready() && tile === bank) {
                if (outcome === 'heal') hp++;
                if (outcome === 'interrupt') interrupted = true;
            }
            return ready();
        });

        const ok = await travelTirannwn(across, 0, RG_STAGE.ENTERED_CAMP, () => {});
        expect(jumps).toEqual(outcome === 'heal' ? [30, 16] : [30]);
        expect(ok).toBe(outcome === 'heal');
    });
});

describe('the stage 11 limestone run', () => {
    afterEach(() => mock.restore());

    const bank = new Tile(2275, 3262);
    const across = new Tile(2279, 3262);
    const stage = RG_STAGE.SPOKEN_IORWERTH2;
    const supplies: RegicideItem[] = [RG_ITEM.CLOTH, RG_ITEM.POT, RG_ITEM.BARREL_TAR, RG_ITEM.RAW_RABBIT, RG_ITEM.SULPHUR_DUST, RG_ITEM.PICKAXE];
    const travelStep = (tile: Tile, pack: RegicideItem[]) => {
        spyOn(reader, 'inventory').mockReturnValue(pack.map((i, slot) => item(i.id, i.name, slot)));
        const step = decide({
            journal: 'inProgress', stage, tile, noProgress: 0, bankCoins: 0, worn: new Set(['dragon longsword']),
            inv: new Map(pack.map(i => [i.name.toLowerCase(), 1])), invIds: new Map(pack.map(i => [i.id, 1]))
        });
        if (step.kind !== 'custom') throw new Error(step.kind);
        return step;
    };

    const route = (maxHp: number, interrupt = false) => {
        let tile = bank;
        let hp = 16;
        let interrupted = false;
        const jumps: number[] = [];
        spyOn(Game, 'tile').mockImplementation(() => tile);
        spyOn(EventSignal, 'pending').mockImplementation(() => interrupted || hp === 0);
        spyOn(Skills, 'level').mockReturnValue(maxHp);
        spyOn(Skills, 'effective').mockImplementation(() => hp);
        spyOn(reader, 'locs').mockImplementation(() => REGICIDE_SEAMS.map(s => ({
            id: s.locId, name: s.loc, typecode: 0, ops: [s.op], tile: new Tile(s.x, s.z),
            distance: tile.distanceTo(new Tile(s.x, s.z))
        })));
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc, op) {
            const seam = REGICIDE_SEAMS.find(s => s.locId === this.id && s.x === this.tile().x && s.z === this.tile().z)!;
            const to = seam.sides.find(s => s.pocket !== pocketAt(tile))!;
            if (op === 'Jump' && (tile.equals(bank) || tile.equals(across))) jumps.push(hp);
            tile = new Tile(to.stand.x, to.stand.z);
            return true;
        });
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
            if (!ready() && tile.equals(bank)) {
                if (interrupt) interrupted = true;
                else hp++;
            }
            return ready();
        });
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            if (hp === 0) return false;
            if (RG_TILE.QUARRY.equals(dest)) hp -= 1 + 7;
            if (tile.equals(RG_TILE.QUARRY)) hp -= 8;
            if (hp === 0) return false;
            tile = Tile.from(dest);
            return true;
        });

        return jumps;
    };

    test('survives the quarry hits without food and can jump back immediately', async () => {
        const jumps = route(80);
        const step = travelStep(bank, supplies);
        expect(await step.run(() => {})).toBe(true);
        expect(Game.tile()).toEqual(RG_TILE.QUARRY);
        const exit = travelStep(RG_TILE.QUARRY, [...supplies, RG_ITEM.LIMESTONE]);
        const escaped = await exit.run(() => {});
        expect(Skills.effective('hitpoints')).toBeGreaterThan(15);
        expect(escaped).toBe(true);
        expect(Game.tile()).toEqual(RG_TILE.ARDOUGNE_BANK);
        expect(jumps).toEqual([32, 16]);
        expect(step.progressAt).toBeDefined();
    });

    test('an interrupted rest leaves the player outside the quarry', async () => {
        const jumps = route(80, true);
        const step = travelStep(bank, supplies);
        expect(await step.run(() => {})).toBe(false);
        expect(jumps).toEqual([]);
        expect(step.interruptedHealHp).toBe(16);
    });

    test('a player carrying food can cross below the reserve', async () => {
        const jumps = route(20);
        const step = travelStep(bank, [...supplies, RG_ITEM.SHARK]);
        expect(await step.run(() => {})).toBe(true);
        expect(jumps).toEqual([16]);
    });
});

describe('planRoute', () => {
    const early = RG_STAGE.SPOKEN_SCOUTS;
    const late = RG_STAGE.SPOKEN_IORWERTH2;

    test('the early quest reaches the elf camp without a dense forest', () => {
        const route = planRoute('isafdar-entry', 'elf-camp', early);
        expect(route).not.toBeNull();
        expect(route!.every(leg => leg.seam.kind !== 'forest')).toBe(true);
    });

    test('the early quest reaches the old camp and its tracker', () => {
        expect(planRoute('isafdar-entry', 'old-camp', early)).not.toBeNull();
        expect(planRoute('elf-camp', 'old-camp', early)).not.toBeNull();
    });

    // Why: `_regicide_cross_over` answers "You can see no way to get past this" below stage 8, and the camp is behind four of them, a route that used one early would park the run at a crossing that refuses.
    test("Tyras's camp is unreachable until the tracker has explained the woodland", () => {
        expect(planRoute('elf-camp', 'tyras-camp', FOREST_STAGE - 1)).toBeNull();
        expect(planRoute('elf-camp', 'tyras-camp', FOREST_STAGE)).not.toBeNull();
    });

    test('the catapult is reachable once the forests open', () => {
        expect(planRoute('elf-camp', 'catapult', late)).not.toBeNull();
        expect(planRoute('catapult', 'elf-camp', late)).not.toBeNull();
    });

    test('the quarry is reachable from the elf camp', () => {
        expect(planRoute('elf-camp', 'quarry', late)).not.toBeNull();
    });

    // Why: `arandar_gate` opens northbound at any stage and southbound only past `killed_tyras`, so the way out is free from the moment the bomb ingredients are gathered and the way back in is not.
    test('the palisade lets the quest out at any stage', () => {
        const out = planRoute('elf-camp', ARDOUGNE, late);
        expect(out).not.toBeNull();
        expect(out!.some(leg => leg.seam.kind === 'gate')).toBe(true);
    });

    test('the palisade refuses to let the quest back in until the deed is reported', () => {
        expect(planRoute(ARDOUGNE, 'elf-camp', GATE_STAGE - 1)).toBeNull();
        expect(planRoute(ARDOUGNE, 'elf-camp', GATE_STAGE)).not.toBeNull();
    });

    test('a route that starts where it ends is no legs at all', () => {
        expect(planRoute('elf-camp', 'elf-camp', late)).toEqual([]);
    });
});

// Why: the chasm is derived, not eyeballed, flooding the collision pack from the cave landing (2494,9716) and from the bridge's west foot (2442,9716) gives two tile sets sharing no tile, and these cases pin the line between them. Tiles from both floods' extremes, plus the grid approach a bare x test misreads.
describe('the Underground Pass chasm', () => {
    const CASES: [string, { x: number; z: number }, boolean][] = [
        ['the cave landing', { x: 2494, z: 9716 }, true],
        ["Koftik's lip by the bridge", { x: 2449, z: 9716 }, true],
        ['the guide-rope shooting stand', { x: 2448, z: 9721 }, true],
        ['the east side at its westmost', { x: 2446, z: 9720 }, true],
        ['the east side at its southmost', { x: 2466, z: 9710 }, true],
        ["the bridge's west foot", { x: 2442, z: 9716 }, false],
        ['the west bank lever', { x: 2436, z: 9716 }, false],
        ['the west side at its eastmost in the bridge band', { x: 2442, z: 9717 }, false],
        ['the rock swing, south of the bridge band', { x: 2462, z: 9699 }, false],
        ['the grid approach, which a bare x test reads as east', { x: 2479, z: 9679 }, false]
    ];

    test.each(CASES)('%s', (_name, tile, east) => {
        expect(eastOfChasm(tile)).toBe(east);
    });

    test('an unknown tile is not assumed to be east of it', () => {
        expect(eastOfChasm(null)).toBe(false);
    });
});

// Why: the shelf and the orb corridor are the two halves of the first cavern and they share no tile, but their bounding boxes overlap, so the split is the two bands the corridor cannot reach, and these cases pin both edges of it. A regenerated collision pack that moved either boundary would otherwise send the leg back down the well from the shelf, forever.
describe('the paladins shelf against the orb corridor', () => {
    const CASES: [string, { x: number; z: number }, boolean][] = [
        ['the unicorn tunnel landing', { x: 2371, z: 9666 }, true],
        ['the blood well', { x: 2373, z: 9718 }, true],
        ['the paladins', { x: 2424, z: 9719 }, true],
        ['the shelf west edge', { x: 2369, z: 9670 }, true],
        ['the corridor well', { x: 2416, z: 9674 }, false],
        ['the corridor west edge', { x: 2380, z: 9680 }, false],
        ['the corridor north edge', { x: 2440, z: 9698 }, false]
    ];

    test.each(CASES)('%s', (_what, tile, expected) => {
        expect(onShelf(tile)).toBe(expected);
    });

    test('a missing tile is not the shelf', () => {
        expect(onShelf(null)).toBe(false);
    });
});
