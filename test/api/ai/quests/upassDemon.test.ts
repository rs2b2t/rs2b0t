import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { UP_ITEM, UP_NPC, UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { fullMapFinder, hasCollisionPack } from '../../../lib/navCollision.js';

afterEach(() => mock.restore());

const hits = new Map([[51903, 32], [51935, 30], [51971, 31], [52003, 23], [52007, 17],
    [52023, 11], [52027, 7], [52031, 1], [52071, 2], [52109, 0]]);

function encounter(afterDoomion = false) {
    const pack: InvItemSnapshot[] = [{ ...UP_ITEM.DOLL, slot: 0, count: 1, ops: [], comId: 3214 }];
    const acquire = () => pack.push({ ...UP_ITEM.AMULET_DOOMION, slot: 1, count: 1, ops: [], comId: 3214 });
    if (afterDoomion) acquire();
    const player = { tile: UP_TILE.DOOMION, hp: afterDoomion ? 2 : 33, fighting: false, retaliate: true };
    let tick = afterDoomion ? 52071 : 51871;
    let healed = 0;
    const attacks: number[] = [];
    spyOn(Game, 'tile').mockImplementation(() => player.tile);
    spyOn(Game, 'inCombat').mockImplementation(() => player.fighting);
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => player.retaliate);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => {
        player.retaliate = on;
        return true;
    });
    spyOn(Skills, 'level').mockReturnValue(40);
    spyOn(Skills, 'effective').mockImplementation(() => player.hp);
    spyOn(EventSignal, 'pending').mockImplementation(() => player.hp === 0);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(ChatDialog, 'options').mockReturnValue([]);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'npcs').mockImplementation(() => {
        const second = player.tile.equals(UP_TILE.HOLTHION);
        if (!player.hp || (!second && tick >= 52071)) return [];
        return [{
            index: second ? 2 : 1, id: second ? UP_NPC.HOLTHION : UP_NPC.DOOMION, name: second ? 'Holthion' : 'Doomion',
            tile: player.tile.translate(1, 0), distance: 1, ops: ['Attack'], health: 30, totalHealth: 87,
            size: 1, level: 91, anim: -1, faceEntity: -1, inCombat: player.fighting
        }];
    });
    spyOn(Input, 'interactNpc').mockImplementation(() => {
        attacks.push(player.hp);
        player.fighting = true;
        return true;
    });
    spyOn(reader, 'groundItems').mockImplementation(() => tick === 52071 ? [{
        ...UP_ITEM.AMULET_DOOMION, tile: UP_TILE.DOOMION, ops: ['Take'], distance: 0, count: 1
    }] : []);
    spyOn(reader, 'toLocal').mockReturnValue({ lx: 22, lz: 21 });
    spyOn(Input, 'takeObj').mockImplementation(() => {
        acquire();
        return true;
    });
    spyOn(Execution, 'delayUntil').mockResolvedValue(false);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async ready => ready());
    spyOn(Execution, 'delayTicks').mockImplementation(async n => {
        tick += n;
        if (tick > 52109) throw new Error('past the last combat sample');
        if (!player.fighting) return;
        const hp = hits.get(tick);
        if (hp !== undefined) player.hp = Math.min(40, hp + healed);
        if (tick === 52071 || !player.hp) player.fighting = false;
        if (!player.hp) player.tile = new Tile(3221, 3220);
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        if (player.fighting) expect(player.retaliate).toBe(false);
        player.tile = Tile.from(dest);
        player.fighting = false;
        return true;
    });
    const run = () => {
        const flags = new Set(['started', 'arrowParts', 'wellInscription', 'koftikInsane', 'ashesOnDoll', 'bloodOnDoll', 'doveOnDoll']);
        const step = decide({
            stage: 7, tile: player.tile, journal: 'inProgress', progress: { stage: 7, flags },
            inv: new Map(), invIds: new Map(pack.map(item => [item.id, 1])), worn: new Set(['dragon longsword']), noProgress: 0, bankCoins: 0
        });
        if (step.kind !== 'custom') throw new Error(step.kind);
        expect(step.name).toContain('kill a demon');
        return step.run(() => {});
    };
    spyOn(Sustain, 'run').mockImplementation(async () => {
        if (player.hp < 32 && pack.at(-1)?.id === UP_ITEM.LOBSTER.id) {
            pack.pop();
            const heal = Math.min(12, 40 - player.hp);
            player.hp += heal;
            healed += heal;
        }
    });
    return { run, player, attacks, pack };
}

test('stage 7 retreats from Doomion before the foodless amulet run turns lethal', async () => {
    const { run, player, attacks } = encounter();
    const killed = await run();
    if (killed) await run();
    expect(player.hp).toBe(17);
    expect(killed).toBe(false);
    expect(player.tile).toEqual(new Tile(2137, 4579, 1));
    expect(attacks).toEqual([33]);
});

test('stage 7 waits at 2 HP after taking the first amulet before approaching Holthion', async () => {
    const { run, player, attacks } = encounter(true);
    expect(await run()).toBe(false);
    expect(player.hp).toBe(2);
    expect(player.tile).toEqual(UP_TILE.DOOMION);
    expect(attacks).toEqual([]);
});

test.skipIf(!hasCollisionPack)('a foodless retry after taking the Holthion amulet retreats before crossing to Othainian', async () => {
    const { run, player, attacks, pack } = encounter(true);
    pack.push({ ...UP_ITEM.AMULET_HOLTHION, slot: 2, count: 1, ops: [], comId: 3214 });
    player.tile = new Tile(2133, 4556, 1);
    player.hp = 17;
    player.fighting = true;
    const retreat = new Tile(2142, 4561, 1);
    const finder = fullMapFinder();
    spyOn(Traversal, 'walkResilient').mockImplementation(async (dest, opts) => {
        expect(dest).toEqual(retreat);
        expect(player.retaliate).toBe(false);
        const path = finder.findPath(player.tile, dest, { policy: opts.policy });
        if (!path.ok) return false;
        player.tile = Tile.from(path.waypoints.at(-1) ?? player.tile);
        return player.tile.distanceTo(dest) <= opts.radius;
    });
    expect(await run()).toBe(false);
    expect(player.tile).toEqual(retreat);
    expect(attacks).toEqual([]);
});

test('stage 7 eats during the fight and takes the amulet when Doomion dies', async () => {
    const { run, pack } = encounter();
    for (let slot = 1; slot <= 2; slot++) pack.push({ ...UP_ITEM.LOBSTER, slot, count: 1, ops: ['Eat'], comId: 3214 });
    expect(await run()).toBe(true);
    expect(pack.map(item => item.id)).toEqual([UP_ITEM.DOLL.id, UP_ITEM.AMULET_DOOMION.id]);
});
