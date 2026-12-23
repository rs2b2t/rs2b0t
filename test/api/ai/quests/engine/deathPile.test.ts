import { describe, expect, test } from 'bun:test';
import { DeathWitness, PILE_MS, PILE_PATH_TILES, pileRefusal, pileWanted, type DeathPile, type PileItem, type PileRun } from '#/bot/api/ai/quests/engine/deathPile.js';

const COINS = 995;
const RUNE_SCIMITAR = 1333;
const LOBSTER = 379;
const BONES = 526;
const GHOSTSPEAK = 552;
const RED_VINE_WORM = 25;

const item = (id: number, name: string, count = 1): PileItem => ({ id, name, count });
const DRAYNOR_MANOR = { x: 3110, z: 3330, level: 0 };
const pile = (pack: PileItem[], worn: PileItem[] = [], tile = DRAYNOR_MANOR): DeathPile => ({ tile, at: 0, pack, worn });

describe('DeathWitness', () => {
    const read = (count: number) => () => ({ tile: DRAYNOR_MANOR, pack: [item(COINS, 'Coins', count)], worn: [] });

    test('keeps what lay in the pack when the hitpoints ran out, and hands it over once', () => {
        const witness = new DeathWitness();
        witness.watch(12, 0, read(99));
        witness.watch(0, 600, read(50));
        witness.watch(0, 1200, read(0));
        expect(witness.take(3000)).toMatchObject({ at: 1200, pack: [{ id: COINS, count: 50 }] });
        expect(witness.take(3000)).toBeNull();
    });

    test('an account that never lay dead has no pile, nor has one that died long ago', () => {
        const witness = new DeathWitness();
        witness.watch(12, 0, read(1));
        expect(witness.take(600)).toBeNull();
        witness.watch(0, 0, read(1));
        expect(witness.take(5 * 60_000)).toBeNull();
    });

    test('a later death replaces a pile nobody asked for', () => {
        const witness = new DeathWitness();
        witness.watch(0, 0, read(1));
        witness.watch(0, 5 * 60_000, read(2));
        expect(witness.take(5 * 60_000)?.pack).toEqual([item(COINS, 'Coins', 2)]);
    });
});

describe('pileWanted', () => {
    test('takes the quest items and one-of-a-kind items first, then the rest by value', () => {
        const lost = pile([item(LOBSTER, 'Lobster', 2), item(COINS, 'Coins', 5000), item(RED_VINE_WORM, 'Red vine worm')], [item(RUNE_SCIMITAR, 'Rune scimitar'), item(GHOSTSPEAK, 'Ghostspeak amulet')]);
        const names = pileWanted(lost, new Map(), [RED_VINE_WORM]).map(({ name }) => name);
        expect(new Set(names.slice(0, 2))).toEqual(new Set(['Red vine worm', 'Ghostspeak amulet']));
        expect(names.slice(2)).toEqual(['Rune scimitar', 'Coins', 'Lobster']);
    });

    test('leaves out what the account still has', () => {
        const lost = pile([item(COINS, 'Coins', 900)], [item(RUNE_SCIMITAR, 'Rune scimitar')]);
        expect(pileWanted(lost, new Map([[RUNE_SCIMITAR, 1]]))).toEqual([item(COINS, 'Coins', 900)]);
        expect(pileWanted(lost, new Map([[RUNE_SCIMITAR, 1], [COINS, 900]]))).toEqual([]);
    });

    test('a pile of odds and ends is not worth the run, a single quest item is', () => {
        expect(pileWanted(pile([item(LOBSTER, 'Lobster'), item(BONES, 'Bones', 5)]), new Map())).toEqual([]);
        expect(pileWanted(pile([item(RED_VINE_WORM, 'Red vine worm')]), new Map(), [RED_VINE_WORM])).toHaveLength(1);
    });
});

describe('pileRefusal', () => {
    const run: PileRun = { deaths: 1, pathTiles: 90, enclosed: false };
    const refusal = (over: Partial<PileRun> = {}, now = 10_000, tile = DRAYNOR_MANOR): string | null => pileRefusal(pile([], [], tile), now, { ...run, ...over });

    test('goes back for the first death in easy reach', () => {
        expect(refusal()).toBeNull();
        expect(refusal({ pathTiles: PILE_PATH_TILES })).toBeNull();
    });

    test('and never otherwise', () => {
        expect(refusal({ deaths: 2 })).toBe('it died there before');
        expect(refusal({ pathTiles: null })).toBe('no walk leads back there');
        expect(refusal({ pathTiles: PILE_PATH_TILES + 1 })).toContain('too far');
        expect(refusal({ enclosed: true })).toBe('no walk leaves that place');
        expect(refusal({}, PILE_MS / 2)).toContain('two minutes has gone');
        expect(refusal({}, 0, { x: 3100, z: 3600, level: 0 })).toBe('it lies in the Wilderness');
    });
});
