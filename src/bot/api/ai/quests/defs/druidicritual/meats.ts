// docs/reference/quest-fight-model.md
import Tile from '../../../../../geometry/Tile.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { findSceneTarget } from '../../../../walking/Reach.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { customStep } from '../../engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { dropOf, fightByHand, shootHerd, takeDrop, type FightGround } from '../../exec/openFight.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import { armedSupplies, styleNow, type OpenFight } from '../../fight/style.js';
import { QUEST_RATIONS, roadRations } from '../../food.js';
import { STRIKE_RUNES } from '../../strike.js';

export const FALADOR_WEST_BANK = new Tile(2946, 3369, 0);

/** Animals and the ground they are hunted on by hand. */
interface Prey {
    npc: number;
    ground: FightGround;
    /** Ticks an empty camp is waited at for one of them to come back. */
    respawn?: number;
}

/** One of the four meats, and the animals that drop it every time. */
export interface RitualMeat {
    raw: string;
    enchanted: string;
    id: number;
    prey: readonly Prey[];
}

/** Ticks a hunt may take, shot or by hand. */
const GUARD = 1200;
/** Tiles round a camp that count as there, and how far off an animal is seen from it. */
const HUNT_RADIUS = 7;
const SEEN = 15;
const DARK_BEAR = 106;
const BROWN_BEAR = 105;

const prey = (npc: number, x: number, z: number, respawn?: number): Prey => ({ npc, respawn, ground: { anchor: new Tile(x, z, 0), guard: GUARD } });

const BEAR: RitualMeat = { raw: 'Raw bear meat', enchanted: 'Enchanted bear', id: 2136, prey: [prey(DARK_BEAR, 2966, 3472, 100)] };
const CHICKEN: RitualMeat = { raw: 'Raw chicken', enchanted: 'Enchanted chicken', id: 2138, prey: [prey(41, 3017, 3289)] };
const BEEF: RitualMeat = { raw: 'Raw beef', enchanted: 'Enchanted beef', id: 2132, prey: [prey(81, 3030, 3305)] };
const RAT: RitualMeat = { raw: 'Raw rat meat', enchanted: 'Enchanted rat', id: 2134, prey: [prey(87, 2997, 3193), prey(86, 3194, 3205)] };

/** In the order one round from Sanfew meets them: the bears by Goblin Village, the farm south of Falador, the rats south of Rimmington. */
export const RITUAL_MEATS: readonly RitualMeat[] = [BEAR, CHICKEN, BEEF, RAT];
/** The same for an account that shoots its bear, which it does west of Lumbridge. */
const SHOT_ROUND: readonly RitualMeat[] = [CHICKEN, BEEF, BEAR, RAT];

const BEAR_FIGHT: OpenFight = {
    melee: { foe: foeByNpc(DARK_BEAR)!, flick: true },
    cast: [{ npc: BROWN_BEAR, castTicks: 7 }],
    cover: COVERS.brownBear
};

export const MEAT_NAMES: string[] = RITUAL_MEATS.flatMap(({ raw, enchanted }) => [raw.toLowerCase(), enchanted.toLowerCase()]);
/** What a round carries, for a deposit on the way. */
export const ROUND_KIT: readonly string[] = [...MEAT_NAMES, ...QUEST_RATIONS.map(name => name.toLowerCase()), ...STRIKE_RUNES, 'coins'];

/** The animal a tile is the hunting ground of, or null. */
export const huntedAt = (tile: Parameters<Tile['distanceTo']>[0]): string | null => {
    const near = RITUAL_MEATS.flatMap(meat => meat.prey).find(({ ground }) => ground.anchor.distanceTo(tile) <= HUNT_RADIUS);
    return near ? foeByNpc(near.npc)!.name : null;
};

const lying = async (id: number, log: (m: string) => void): Promise<boolean> => dropOf(id) !== null && takeDrop(id, log);

async function hunt({ id }: RitualMeat, { npc, ground, respawn }: Prey, shot: boolean, log: (m: string) => void): Promise<boolean> {
    if (await lying(id, log)) return true;
    if (shot) return await shootHerd(COVERS.brownBear, id, { what: 'the bear', guard: GUARD }, log) && takeDrop(id, log);
    if (respawn) {
        if (!(await Traversal.walkResilient(ground.anchor, { radius: HUNT_RADIUS, attempts: 3, timeoutMs: 180_000, log }))) return false;
        await findSceneTarget(() => dropOf(id) ?? Npcs.query().where(n => n.id === npc).action('Attack').within(SEEN).nearest(), respawn);
        if (await lying(id, log)) return true;
    }
    return await fightByHand({ foe: foeByNpc(npc)!, flick: true }, npc, ground, log) && takeDrop(id, log);
}

/** The step that packs for the next of the missing meats, or hunts it. */
export function huntStep(snap: QuestSnapshot, missing: readonly RitualMeat[]): QuestStep {
    const packed = roadRations(snap, FALADOR_WEST_BANK)
        ?? (missing.includes(BEAR) ? armedSupplies(snap, BEAR_FIGHT, FALADOR_WEST_BANK, ROUND_KIT) : null);
    if (packed) return packed;
    const shoots = missing.includes(BEAR) && styleNow(snap, BEAR_FIGHT) === 'cast';
    const meat = (shoots ? SHOT_ROUND : RITUAL_MEATS).find(each => missing.includes(each))!;
    const far = ({ ground }: Prey): number => snap.tile ? ground.anchor.distanceTo(snap.tile) : 0;
    const [nearest] = [...meat.prey].sort((a, b) => far(a) - far(b));
    return customStep(`hunt ${foeByNpc(nearest!.npc)!.name} for ${meat.raw}`, log => hunt(meat, nearest!, shoots && meat === BEAR, log));
}
