import type { NavPoint } from '#/bot/event/webwalk/PathFinder.js';
import { rawFinder, flood, nodeId } from './probe.js';
import { WT_CAVES, WT_NIGHTSHADE, WT_TILE } from '../../src/bot/api/ai/quests/defs/watchtower/areas.js';
import { ARDOUGNE_ADVENTURER, MAGIC_GUILD, OGRE_HERBLORE } from '../../src/bot/api/ai/quests/defs/watchtower/supplies.js';

const SHOPS = { adventurer: ARDOUGNE_ADVENTURER, magicGuild: MAGIC_GUILD, ogreHerblore: OGRE_HERBLORE };

const finder = rawFinder();

const REGIONS: [string, NavPoint][] = [
    ['MAIN', { x: 2612, z: 3092, level: 0 }],
    ['grewIsland', { x: 2513, z: 3084, level: 0 }],
    ['tobanCamp', { x: 2576, z: 3027, level: 0 }],
    ['lowerCity', { x: 2526, z: 3018, level: 0 }],
    ['cityGuard', { x: 2541, z: 3029, level: 0 }],
    ['enclave', { x: 2588, z: 9410, level: 0 }],
    ['cave6Approach', { x: 2526, z: 3011, level: 0 }],
    // Each skavid cave is its own sealed room; nothing walks between them.
    ...WT_CAVES.map(cave => [`cave${cave.index}`, cave.landing as NavPoint] as [string, NavPoint])
];
const comps = REGIONS.map(([name, seed]) => ({ name, seed, set: flood(finder, seed) }));
const regionOf = (p: NavPoint): string => comps.find(c => c.set.has(nodeId(p.x, p.z, p.level)))?.name ?? '???';

const stands: [string, NavPoint][] = [];
for (const [key, value] of Object.entries(WT_TILE)) {
    if (Array.isArray(value)) {
        value.forEach((tile, i) => stands.push([`${key}[${i}]`, tile as NavPoint]));
    } else {
        stands.push([key, value as NavPoint]);
    }
}
for (const cave of WT_CAVES) {
    stands.push([`cave${cave.index}.stand`, cave.stand]);
    stands.push([`cave${cave.index}.landing`, cave.landing]);
}
for (const [key, tile] of Object.entries(WT_NIGHTSHADE)) {
    stands.push([`nightshade.${key}`, tile as NavPoint]);
}
for (const [key, shop] of Object.entries(SHOPS)) {
    stands.push([`shop.${key}(${shop.npc})`, shop.anchor as NavPoint]);
}

// Why: loc targets need a reachable neighbour; Toban's cave mouth has only one, in a separate component.
let bad = 0;
for (const [label, tile] of stands) {
    const walkable = finder.walkable(tile.x, tile.z, tile.level);
    const reachableFrom = comps
        .filter(c => finder.findPath(c.seed, tile, undefined, 2_000_000).ok)
        .map(c => c.name);
    const flagged = reachableFrom.length === 0;
    if (flagged) {
        bad++;
    }
    console.log(`${flagged ? 'BAD ' : 'ok  '} ${label.padEnd(24)} (${tile.x},${tile.z},${tile.level}) walkable=${walkable ? 'y' : 'n'} pathable-from=[${reachableFrom.join(',') || 'nothing'}] region=${walkable ? regionOf(tile) : '-'}`);
}
console.log(`\n${bad} stand tiles cannot be pathed to from any known region`);
