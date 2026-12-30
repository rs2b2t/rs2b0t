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

afterEach(() => mock.restore());

const samples = new Map([[33095, 12], [33120, 13], [33158, 10], [33174, 9], [33202, 5], [33216, 1], [33220, 2], [33228, 0]]);

function encounter(base: number, hits = samples, killTick = Infinity) {
    const fight = new Tile(2355, 9912);
    const pack: InvItemSnapshot[] = [{ ...UP_ITEM.DOLL, count: 1, slot: 0, ops: [], comId: 3214 }];
    const step = decide({
        stage: 7, tile: fight, journal: 'inProgress', progress: { stage: 7, flags: new Set(['started', 'ashesOnDoll']) },
        inv: new Map(), invIds: new Map([[UP_ITEM.DOLL.id, 1]]), worn: new Set(['rune battleaxe']), noProgress: 0, bankCoins: 0
    });
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(step.name).toContain('Kalrag');

    const player = { hp: 13, tile: fight, retaliate: true, fighting: false };
    let tick = 33092;
    spyOn(Game, 'tile').mockImplementation(() => player.tile);
    spyOn(Game, 'inCombat').mockImplementation(() => player.fighting);
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => player.retaliate);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => {
        player.retaliate = on;
        return true;
    });
    spyOn(Skills, 'level').mockReturnValue(base);
    spyOn(Skills, 'effective').mockImplementation(() => player.hp);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(ChatDialog, 'options').mockReturnValue([]);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'npcs').mockImplementation(() => player.tile !== fight || tick >= killTick ? [] : [{
        index: 1, id: UP_NPC.KALRAG, name: 'Kalrag', tile: UP_TILE.KALRAG, distance: 1,
        ops: ['Attack'], health: 40, totalHealth: 78, size: 1, level: 89, anim: -1, faceEntity: -1, inCombat: player.fighting
    }]);
    const attack = spyOn(Input, 'interactNpc').mockImplementation(() => {
        player.fighting = true;
        return true;
    });
    spyOn(Execution, 'delayUntil').mockResolvedValue(false);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async ready => ready());
    spyOn(Execution, 'delayTicks').mockImplementation(async n => {
        tick += n;
        if (!player.fighting) return;
        player.hp = hits.get(tick) ?? player.hp;
        if (!player.hp) player.tile = new Tile(3219, 3219);
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        expect(player.retaliate).toBe(false);
        player.tile = Tile.from(dest);
        player.fighting = false;
        return true;
    });
    return { player, pack, attack, run: () => step.run(() => {}) };
}

test('stage 7 waits for recovery before attacking Kalrag at 13/50 HP without food', async () => {
    const { run, player, attack } = encounter(50);
    const ok = await run();
    expect(attack).not.toHaveBeenCalled();
    expect(player.hp).toBe(13);
    expect(ok).toBe(false);
});

test('stage 7 leaves a losing foodless Kalrag fight even when starting at full HP', async () => {
    const { run, player, attack } = encounter(13);
    const ok = await run();
    expect(attack).toHaveBeenCalledTimes(1);
    expect(player.hp).toBe(9);
    expect(player.tile).toEqual(new Tile(2349, 9851));
    expect(player.retaliate).toBe(true);
    expect(ok).toBe(false);
});

test('a retry under attack retreats before trying to rest with no food', async () => {
    const { run, player, attack } = encounter(50);
    player.fighting = true;
    expect(await run()).toBe(false);
    expect(player.tile).toEqual(new Tile(2349, 9851));
    expect(attack).not.toHaveBeenCalled();
});

test('losing sight of Kalrag on respawn is not a kill', async () => {
    const { run, player } = encounter(13, new Map([[33095, 0]]));
    const ok = await run();
    expect(player.hp).toBe(0);
    expect(ok).toBe(false);
});

test('stage 7 eats during the fight and accepts a kill in the cave', async () => {
    const { run, player, pack } = encounter(13, new Map([[33095, 8]]), 33100);
    pack.push({ ...UP_ITEM.LOBSTER, count: 1, slot: 1, ops: ['Eat'], comId: 3214 });
    spyOn(Sustain, 'run').mockImplementation(async () => {
        if (player.hp === 8 && pack.length === 2) {
            pack.pop();
            player.hp = 13;
        }
    });
    expect(await run()).toBe(true);
    expect(player.hp).toBe(13);
    expect(pack.map(item => item.id)).toEqual([UP_ITEM.DOLL.id]);
});
