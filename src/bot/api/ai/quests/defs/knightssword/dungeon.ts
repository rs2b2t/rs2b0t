import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { QUEST_ROCK_TYPES } from '../../../../../data/miningRocks.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import type Tile from '../../../../../geometry/Tile.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs, type Loc } from '../../../../locs/Locs.js';
import { Navigator } from '../../../../../event/webwalk/Navigator.js';
import { packBites } from '../../exec/fight.js';
import { isUnderground } from '../../exec/primitives.js';
import { settleScene } from '../../exec/prompts.js';
import { BLURITE_ROCKS, KS_ID, KS_TILE } from './areas.js';

const BLURITE_IDS = new Set(QUEST_ROCK_TYPES.Blurite);
const MINE_ATTEMPTS = 40;
/** Ticks a click on the rock is left alone; the pick's own delay runs on through the next one, so clicking again costs no swing. */
const SWING_TICKS = 10;

const hasOre = (): boolean => Inventory.countById(KS_ID.BLURITE_ORE) > 0;

// Why: an ice warrior hits 6 every four ticks and the ore takes twenty at Mining 10, so the wait eats and prays; a bite or a prayer drops the pick, and the rock is clicked again.
/** One click on the rock, and the swings it gives. */
async function swingAt(rock: Loc): Promise<void> {
    const bites = packBites().length;
    await rock.interact('Mine');
    for (let tick = 0; tick < SWING_TICKS && !hasOre() && packBites().length === bites; tick++) {
        await Execution.delayTicks(1);
        await Sustain.run();
    }
}

/** The rocks sit past the ice warriors in a cave the crow distance doesn't describe, so the pick is a pathfind. */
async function nearestReachableRock(log: (m: string) => void): Promise<Tile | null> {
    const here = Game.tile();
    if (!here) {
        return null;
    }
    for (const rock of [...BLURITE_ROCKS].sort((a, b) => a.distanceTo(here) - b.distanceTo(here))) {
        if ((await Navigator.findPath(here, rock)).ok) {
            return rock;
        }
    }
    log('no blurite rock answered a path');
    return null;
}

async function run(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (!here || !isUnderground(here)) {
        if (!(await Traversal.walkResilient(KS_TILE.LADDER_BOTTOM, { radius: 4, attempts: 4, timeoutMs: 360_000, log }))) {
            log('could not get down into the Asgarnian Ice Dungeon');
            return false;
        }
        await settleScene();
    }
    const rock = await nearestReachableRock(log);
    if (!rock) {
        return false;
    }
    for (let i = 0; i < MINE_ATTEMPTS; i++) {
        // Sustain only runs where a step calls it, and this step takes hits.
        await Sustain.run();
        if (hasOre()) {
            return true;
        }
        const target = Locs.query().where(l => BLURITE_IDS.has(l.id)).action('Mine').within(12).nearest();
        if (!target) {
            if (!(await Traversal.walkResilient(rock, { radius: 2, attempts: 2, timeoutMs: 180_000, log }))) {
                return false;
            }
            await settleScene();
            continue;
        }
        await swingAt(target);
    }
    log('never landed a blurite ore');
    return false;
}

// Why: an ice warrior landing a hit makes the bot swing back with auto-retaliate on, and the swing cancels the mine.
// Why: the trip is one ore and out, so no reflex is wanted.

/** Mine one blurite ore and leave. */
export async function mineBlurite(log: (m: string) => void): Promise<boolean> {
    if (hasOre()) {
        return true;
    }
    Game.setAutoRetaliate(false);
    try {
        return await run(log);
    } finally {
        Game.setAutoRetaliate(true);
    }
}
