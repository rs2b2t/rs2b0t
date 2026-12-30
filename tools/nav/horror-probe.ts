/** Check Horror from the Deep stands and the ten barcrawl bars against a mainland flood.
 * Why: the broken lighthouse, basement and cavern are separate components joined by scripted teleports. */
import type { NavPoint } from '#/bot/event/webwalk/PathFinder.js';
import { rawFinder, flood, nodeId } from './probe.js';
import { BARS } from '../../src/bot/api/ai/quests/barcrawl/BarcrawlLogic.js';
import { HD_TILE } from '../../src/bot/api/ai/quests/defs/horror/areas.js';

const finder = rawFinder();

/** Start in Ardougne, away from the causeway being tested. */
const main = flood(finder, { x: 2612, z: 3092, level: 0 });
const inMain = (p: NavPoint): boolean => main.has(nodeId(p.x, p.z, p.level));

/** Pockets nothing walks into: the map links them by scripted teleport only. */
const SEALED = new Set([
    'QUEST_LIGHTHOUSE_L0', 'QUEST_STAIRS_BASE', 'QUEST_LADDER', 'QUEST_STAIRS_L1',
    'QUEST_BOOKCASE', 'QUEST_STAIRS_L2', 'QUEST_LIGHT', 'REAL_STAIRS_L2', 'REAL_LIGHTHOUSE_L0',
    'BASEMENT_LADDER', 'WALL_SOUTH', 'WALL_NORTH', 'BASEMENT_DOWN',
    'CAVERN_LANDING', 'JOSSIK', 'POSTQUEST_CAVERN', 'POSTQUEST_LADDER'
]);

const stands: [string, NavPoint][] = [];
for (const [key, value] of Object.entries(HD_TILE)) {
    if (Array.isArray(value)) {
        value.forEach((tile, i) => stands.push([`${key}[${i}]`, tile as NavPoint]));
    } else {
        stands.push([key, value as NavPoint]);
    }
}
for (const bar of BARS) {
    stands.push([`bar:${bar.line}`, bar.tile as NavPoint]);
}

let bad = 0;
for (const [name, p] of stands) {
    const walkable = finder.exitMask(p.x, p.z, p.level) !== 0;
    const reached = inMain(p);
    const sealed = SEALED.has(name.replace(/\[\d+\]$/, ''));
    const ok = walkable && (reached || sealed);
    if (!ok) {
        bad++;
    }
    console.log(
        `${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(22)} (${p.x},${p.z},L${p.level})`
        + ` walkable=${walkable ? 'Y' : 'n'} mainland=${reached ? 'Y' : 'n'}${sealed ? ' (sealed pocket)' : ''}`
    );
}
console.log(bad === 0 ? '\nall stands accounted for' : `\n${bad} stand(s) unaccounted for`);

// For each miss, name the nearest mainland tile; an anchor 1 tile inside a wall reads like a sealed room.
const NEAR: [string, NavPoint][] = stands.filter(([n, p]) =>
    !SEALED.has(n.replace(/\[\d+\]$/, '')) && !inMain(p));
if (NEAR.length > 0) {
    console.log('\nnearest mainland tile to each miss:');
    for (const [name, p] of NEAR) {
        let best: { x: number; z: number; d: number } | null = null;
        for (let dx = -12; dx <= 12; dx++) {
            for (let dz = -12; dz <= 12; dz++) {
                const q = { x: p.x + dx, z: p.z + dz, level: p.level };
                if (!inMain(q)) {
                    continue;
                }
                const d = Math.max(Math.abs(dx), Math.abs(dz));
                if (!best || d < best.d) {
                    best = { x: q.x, z: q.z, d };
                }
            }
        }
        console.log(`  ${name.padEnd(22)} -> ${best ? `(${best.x},${best.z},L${p.level}) at ${best.d} tiles` : 'nothing within 12'}`);
    }
}
