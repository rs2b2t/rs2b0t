import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { attach, detach, reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import ClientPlayer from '#/client/dash3d/ClientPlayer.js';
import { Client } from '#/client/shell/Client.js';

const originalCycle = Client.loopCycle;
afterEach(() => {
    Client.loopCycle = originalCycle;
    mock.restore();
    detach();
});

test('a queued short step keeps the current exact move', () => {
    const player = new ClientPlayer();
    player.teleport(true, 41, 73);
    player.exactMoveEnd = 30;
    player.exactMoveStart = 49;
    player.teleport(false, 41, 75);
    expect(player.routeLength).toBe(1);
    expect(player.exactMoveEnd).toBe(30);
    expect(player.exactMoveStart).toBe(49);
});

const west = {
    forestBase: new Tile(2168, 3128), bank: new Tile(2209, 3201),
    pitBase: new Tile(2264, 9608), pit: new Tile(2313, 9656)
};
const east = {
    forestBase: new Tile(2224, 3160), bank: new Tile(2267, 3205),
    pitBase: new Tile(2304, 9608), pit: new Tile(2354, 9656)
};

const jumps: [number, number, typeof west, number][] = [
    [RG_STAGE.SPOKEN_TRACKER, 25, west, 8],
    [RG_STAGE.SPOKEN_TRACKER, 45, west, 8],
    [RG_STAGE.SPOKEN_TRACKER2, 45, east, 3]
];

test.each(jumps)('Regicide stage %i climbs out when a teleport interrupts the jump at cycle %i', async (stage, cycle, scene, noProgress) => {
    const { forestBase, bank, pitBase, pit } = scene;
    const client: Client = Object.create(Client.prototype);
    const player = new ClientPlayer();
    client['localPlayer'] = player;
    client['minusedlevel'] = 0;
    attach(client);

    const land = (base: Tile, at: Tile) => {
        client['mapBuildBaseX'] = base.x;
        client['mapBuildBaseZ'] = base.z;
        player.teleport(true, at.x - base.x, at.z - base.z);
    };
    land(forestBase, bank);
    player.teleport(false, bank.x - forestBase.x, 3203 - forestBase.z);
    player.abortRoute();
    player.exactStartX = player.exactEndX = bank.x - forestBase.x;
    player.exactStartZ = bank.z - forestBase.z;
    player.exactEndZ = 3203 - forestBase.z;
    player.exactMoveEnd = 30;
    player.exactMoveStart = 49;

    Client.loopCycle = cycle;
    land(pitBase, pit);
    for (; Client.loopCycle <= 50; Client.loopCycle++) client['moveEntity'](player);
    expect(reader.serverTile()).toEqual({ ...pit });
    const tile = reader.worldTile()!;
    const step = decide({
        journal: 'inProgress', stage, tile, noProgress,
        inv: new Map(), worn: new Set(['dragon longsword', 'anti-dragon shield']), wornIds: new Set([1305, 1540]),
        invIds: new Map([[882, 9], [590, 1], [995, 7062], [861, 1], [952, 1], [379, 6], [1275, 1], [233, 1], [1759, 4], [3206, 1], [954, 2]]),
        bankKnown: true, bankCoins: 1011878, mining: 41
    });
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(step.name).toContain('Well of Voyage');
    const rocks = [west.pit, new Tile(2336, 9656), new Tile(2354, 9644), east.pit];
    spyOn(reader, 'locs').mockReturnValue(rocks.map(at => ({
        id: 3927, typecode: 3927 << 14, name: 'Protruding rocks', ops: ['Climb'], tile: at, distance: at.distanceTo(tile)
    })));
    const climb = spyOn(Input, 'interactLoc').mockImplementation((lx, lz) => {
        if (lx === pit.x - pitBase.x && lz === pit.z - pitBase.z) land(forestBase, bank);
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    const logs: string[] = [];
    const ok = await step.run(line => logs.push(line));
    expect({ tile, ok }, logs.join('\n')).toEqual({ tile: { ...pit }, ok: true });
    expect(climb).toHaveBeenCalledWith(pit.x - pitBase.x, pit.z - pitBase.z, 3927 << 14, 1);
});
