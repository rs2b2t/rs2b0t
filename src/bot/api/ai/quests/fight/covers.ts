// docs/reference/quest-covers.md
import Tile from '../../../../geometry/Tile.js';

/** A foe and the tiles it cannot get beside, best first. */
export interface Cover {
    ids: readonly number[];
    stands: readonly Tile[];
    /** The stands lie past the foe's leash: hit there it runs, and it wanders back on its own. */
    beyond?: true;
    /** The ground before the stands belongs to more of its kind, so the account never steps out to draw it. */
    waits?: true;
    /** It never wanders, so it is shot from the ten tiles a spell reaches and not from one short of them. */
    stays?: true;
}

const at = (level: number, ...tiles: readonly [number, number][]): Tile[] => tiles.map(([x, z]) => new Tile(x, z, level));

// Why: every stand here is walked against the engine's own npc steps and sight ray in covers.test.ts; a tile that only looks safe does not belong in the table.
export const COVERS = {
    /** The dagannoth junior and his mother in her fighting forms, east of Jossik. Each is set down near the account or the cavern's middle, and from none of those tiles does either get beside the first stand. */
    dagannoth: { ids: [1347, 1351, 1352, 1353, 1354, 1355, 1356], stands: at(0, [2523, 4634], [2519, 4633]) },
    /** Dad, inside the Arena Entrance. */
    dad: { ids: [1125], stands: at(0, [2897, 3618], [2897, 3617], [2897, 3619]) },
    /** The southern Troll General, in a room too narrow for him to come out of. */
    trollGeneral: { ids: [1116], stands: at(2, [2826, 10078], [2826, 10077], [2825, 10078]) },
    /** Delrith, from the one side of the stone circle that neither bearded dark wizard sees. */
    delrith: { ids: [879], stands: at(0, [3234, 3375]), beyond: true },
    /** The paladins of the Underground Pass, each from past his own leash along the two passages off their shelf; none of the three hunts. */
    sirJerro: { ids: [988], stands: at(0, [2415, 9722], [2424, 9712]), beyond: true },
    sirCarl: { ids: [989], stands: at(0, [2413, 9722], [2423, 9709]), beyond: true },
    sirHarry: { ids: [990], stands: at(0, [2417, 9721], [2413, 9722]), beyond: true },
    othainian: { ids: [998], stands: at(1, [2122, 4569], [2122, 4570], [2122, 4571]) },
    doomion: { ids: [999], stands: at(1, [2135, 4560], [2135, 4561], [2135, 4559]) },
    holthion: { ids: [1000], stands: at(1, [2135, 4560], [2135, 4561], [2138, 4556]) },
    iceQueen: { ids: [795], stands: at(0, [2866, 9960], [2865, 9960]) },
    /** The Jailer outside Velrak's cell, over the table and stool at the end of his corridor. */
    jailer: { ids: [201], stands: at(0, [2934, 9691]) },
    /** The Entrana dungeon zombies, which come round the rock from the west and meet it from every other side. */
    entranaZombie: { ids: [76], stands: at(0, [2841, 9767], [2840, 9766]) },
    /** Gorad, whose body fills the pocket he stands in; the four ogres of the camp do not get to this end of it either. */
    gorad: { ids: [856], stands: at(0, [2573, 3024]) },
    /** The blue dragons behind Taverley's dusty-key gate, from a pocket that neither they nor the young ones get into. */
    blueDragon: { ids: [55], stands: at(0, [2900, 9809]), waits: true },
    /** The eastern pack of Feldip wolves, from a ledge that all six give up short of. */
    feldipWolf: { ids: [95], stands: at(0, [2612, 2948]), beyond: true },
    /** The Mercenary Captain outside the desert mining camp, from the sand north-west of him; none of his men joins a fight he was taunted into. */
    mercenaryCaptain: { ids: [830], stands: at(0, [3266, 3036], [3267, 3036]), beyond: true },
    /** The Earth elemental that the easternmost rocks of the Elemental Workshop's mine set down on the account, from the floor west of them. */
    rockElemental: { ids: [1023], stands: at(0, [2698, 9909]), beyond: true },
    /** The Jogres on Karamja's jungle edge, from the river bank west of them; it lies past the leash of all eight. */
    jogre: { ids: [113], stands: at(0, [2909, 3059]), beyond: true },
    /** The two sick mourners above their headquarters, over the beds that keep both off. */
    sickMourner: { ids: [370], stands: at(1, [2549, 3321]) },
    /** The brown bear west of Lumbridge, from the field north of its leash. */
    brownBear: { ids: [105], stands: at(0, [3161, 3241]), beyond: true },
    /** Alomone, from the west end of his room; he follows no further than three tiles. */
    alomone: { ids: [891], stands: at(0, [2605, 9669]), beyond: true },
    /** The Tyras guard who steps out at the crossing into the king's camp, from the clearing north of it; the wood behind him leaves him nowhere to run. */
    tyrasGuard: { ids: [1203], stands: at(0, [2188, 3181]), beyond: true, stays: true },
    /** The Khazard Warlord, from south and west of the yard he keeps to. */
    khazardWarlord: { ids: [477], stands: at(0, [2457, 3290], [2445, 3301], [2451, 3290]), beyond: true }
} as const satisfies Record<string, Cover>;

/** Tiles between a foe's body, by its south-west tile, and a tile: 0 while it stands on it. */
export function bodyGap(body: { x: number; z: number }, size: number, tile: { x: number; z: number }): number {
    return Math.max(body.x - tile.x, tile.x - (body.x + size - 1), body.z - tile.z, tile.z - (body.z + size - 1), 0);
}

/** Whether a foe stands side by side with a tile, where its melee lands; corner to corner does not. */
export function besideBody(body: { x: number; z: number }, size: number, tile: { x: number; z: number }): boolean {
    const spanX = tile.x >= body.x && tile.x < body.x + size;
    const spanZ = tile.z >= body.z && tile.z < body.z + size;
    return bodyGap(body, size, tile) === 1 && (spanX || spanZ);
}

const LURE_REACH = 12;
/** Tiles kept from the foe while drawing it out, so it does not swing before the walk back starts. */
const LURE_GAP = 4;

/** The tile nearest a stand from which the foe can be shot, away from its swing where one is; null when none is open. */
export function lureTile(stand: Tile, gapFrom: (tile: Tile) => number, open: (tile: Tile) => boolean, clear: (tile: Tile) => boolean): Tile | null {
    let best: Tile | null = null;
    let least = Infinity;
    for (let dx = -LURE_REACH; dx <= LURE_REACH; dx++) {
        for (let dz = -LURE_REACH; dz <= LURE_REACH; dz++) {
            const tile = stand.translate(dx, dz);
            const gap = gapFrom(tile);
            const cost = Math.max(Math.abs(dx), Math.abs(dz)) + (gap < LURE_GAP ? LURE_REACH : 0);
            if (gap < 1 || cost >= least || !clear(tile) || !open(tile)) continue;
            best = tile;
            least = cost;
        }
    }
    return best;
}

export interface CoverLook {
    tick: number;
    /** The account is on the stand in use. */
    placed: boolean;
    /** The foe is beside the account and a blow of it shows. */
    reached: boolean;
    /** The stand sees the foe in casting range. */
    clear: boolean;
    /** The foe is after the account and took a step since the last look. */
    coming: boolean;
}

/** Ticks a stand waits for the foe to come into sight before it goes to draw it. */
const BLIND_TICKS = 6;

/** Picks the next move of a fight from cover, and the stand it is fought from. */
export class CoverWatch {
    stand = 0;
    private clearAt: number | null = null;

    constructor(private readonly stands: number) {}

    next(look: CoverLook): 'place' | 'cast' | 'lure' | 'wait' {
        this.clearAt ??= look.tick;
        if (look.reached && look.placed && this.stands > 1) {
            this.stand = (this.stand + 1) % this.stands;
            return 'place';
        }
        if (!look.placed) return 'place';
        if (look.clear && !look.reached) {
            this.clearAt = look.tick;
            return 'cast';
        }
        if (look.coming) this.clearAt = look.tick;
        if (!look.reached && look.tick - this.clearAt < BLIND_TICKS) return 'wait';
        this.clearAt = look.tick;
        return 'lure';
    }
}
