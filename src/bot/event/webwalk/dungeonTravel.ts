import type { TransportEdgeData } from './PathFinder.js';

const AXES = ['Bronze axe', 'Iron axe', 'Steel axe', 'Black axe', 'Mithril axe', 'Adamant axe', 'Rune axe'];

export function dungeonTravelEdges(): TransportEdgeData[] {
    const northBars = { x: 2599, z: 9494, level: 0 };
    const southBars = { x: 2598, z: 9489, level: 0 };
    return [
        { from: { x: 2464, z: 4818, level: 0 }, to: { x: 2858, z: 3378, level: 0 },
            kind: 'portal', locName: 'Portal', action: 'Use', locId: 2472, locX: 2464, locZ: 4817 },
        { from: northBars, to: southBars, kind: 'shortcut', locName: 'Monkeybars', action: 'Swing across',
            locId: 2321, locX: 2598, locZ: 9494, requires: { skills: [{ name: 'agility', level: 57 }] } },
        { from: southBars, to: northBars, kind: 'shortcut', locName: 'Monkeybars', action: 'Swing across',
            locId: 2321, locX: 2598, locZ: 9489 },
        { from: { x: 2601, z: 9481, level: 0 }, to: { x: 2601, z: 9482, level: 0 },
            kind: 'shortcut', locName: 'Door', action: 'Pick Lock', locId: 2559, locX: 2601, locZ: 9482,
            requires: { skills: [{ name: 'thieving', level: 82 }], items: [{ name: 'Lockpick', count: 1 }] } },
        { from: { x: 2601, z: 9482, level: 0 }, to: { x: 2601, z: 9481, level: 0 },
            kind: 'door', locName: 'Door', action: 'Open', locId: 2559, locX: 2601, locZ: 9482 },
        {
            from: { x: 2924, z: 9803, level: 0 }, to: { x: 2923, z: 9803, level: 0 },
            locName: 'Gate', action: 'Open', kind: 'dungeon', locId: 2623, locX: 2924, locZ: 9803,
            debugName: 'deepdungeondoor', requires: { members: true, items: [{ name: 'Dusty key', count: 1 }] }
        },
        {
            from: { x: 2923, z: 9803, level: 0 }, to: { x: 2924, z: 9803, level: 0 },
            locName: 'Gate', action: 'Open', kind: 'dungeon', locId: 2623, locX: 2924, locZ: 9803,
            debugName: 'deepdungeondoor'
        },
        {
            from: { x: 2747, z: 3152, level: 0 }, to: { x: 2713, z: 9564, level: 0 },
            locName: 'Dungeon entrance', action: 'Enter', kind: 'dungeon', locId: 5083, locX: 2743, locZ: 3153,
            debugName: 'dungeon_tree_closed', requires: { members: true, items: [{ name: 'Coins', count: 875, consumed: true }] }
        },
        {
            from: { x: 3226, z: 3108, level: 0 }, to: { x: 3483, z: 9510, level: 2 },
            locName: 'Tunnel entrance', action: 'Climb-down', kind: 'dungeon', locId: 3827, openLocId: 3828, locX: 3227, locZ: 3108,
            debugName: 'kalphite_burrow_entrance', requires: { members: true, items: [{ name: 'Rope', count: 1, consumed: true }] }
        },
        {
            from: { x: 3483, z: 9510, level: 2 }, to: { x: 3226, z: 3108, level: 0 },
            locName: 'Rope', action: 'Climb-up', kind: 'dungeon', locId: 3829, locX: 3483, locZ: 9509,
            debugName: 'kalphite_burrow_exit'
        }
    ];
}

export function withDungeonTools(edges: TransportEdgeData[]): TransportEdgeData[] {
    return edges.flatMap(edge => {
        if (!/^karam_dungeon_vineblocking[1-5]$/.test(edge.debugName ?? '') || !edge.requires?.skills?.length) return [edge];
        return AXES.flatMap(name => (['items', 'worn'] as const).map(location => ({
            ...edge, requires: { ...edge.requires, [location]: [{ name, count: 1 }] }
        })));
    });
}
