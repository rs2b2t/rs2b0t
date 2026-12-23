import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { UP_ITEM, UP_NPC } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

afterEach(() => mock.restore());

test.each([
    { outcome: 'regen', base: 50, expected: [40] },
    { outcome: 'regen', base: 10, expected: [10] },
    { outcome: 'timeout', base: 50, expected: [] },
    { outcome: 'interrupt', base: 50, expected: [] }
])('stage 3 recovers before each foodless crest fight at 9/$base HP ($outcome)', async ({ outcome, base, expected }) => {
    const tile = new Tile(2424, 9715);
    const pack: InvItemSnapshot[] = [{ ...UP_ITEM.UNICORN_HORN, slot: 0, count: 1, ops: [], comId: 3214 }];
    const step = decide({
        stage: 3, tile, journal: 'inProgress', progress: { stage: 3, flags: new Set(['started', 'arrowParts']) },
        inv: new Map(), invIds: new Map([[1487, 1]]), worn: new Set(['black sword']), noProgress: 0, bankCoins: 0
    });
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(step.name).toContain('crests');

    let hp = 9;
    let tick = 0;
    let interrupted = false;
    const attacks: number[] = [];
    const hits = new Map([[10, 2], [35, 3], [55, 4]]);
    spyOn(Game, 'tile').mockImplementation(() => hp > 0 ? tile : new Tile(3221, 3217));
    spyOn(Skills, 'level').mockReturnValue(base);
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    spyOn(EventSignal, 'pending').mockImplementation(() => interrupted);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(ChatDialog, 'options').mockReturnValue([]);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'toLocal').mockReturnValue({ lx: 25, lz: 24 });
    spyOn(reader, 'npcs').mockImplementation(() => hp <= 0 || tick >= 56 ? [] : [{
        index: 1, id: UP_NPC.PALADIN_JERRO, name: 'Sir Jerro', tile: tile.translate(1, 0), distance: 1,
        ops: ['Attack'], health: 0, totalHealth: 57, size: 1, level: 62, anim: -1, faceEntity: -1, inCombat: !!attacks.length
    }]);
    spyOn(reader, 'groundItems').mockImplementation(() => hp > 0 && tick >= 56 ? [{
        ...UP_ITEM.BADGE_JERRO, count: 1, ops: ['Take'], tile: tile.translate(1, 0), distance: 1
    }] : []);
    spyOn(Input, 'interactNpc').mockImplementation(() => {
        attacks.push(hp);
        return true;
    });
    spyOn(Input, 'takeObj').mockImplementation((_x, _z, id) => {
        pack.push({ ...UP_ITEM.BADGE_JERRO, id, slot: 1, count: 1, ops: [], comId: 3214 });
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        if (outcome === 'interrupt' || attacks.length) interrupted = true;
        else if (outcome === 'regen' && hp < base) hp++;
        return ready();
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async n => {
        tick += n;
        if (attacks.length) hp -= hits.get(tick) ?? 0;
    });
    const walk = spyOn(Traversal, 'walkResilient').mockRejectedValue(new Error('left the shelf'));

    expect(await step.run(() => {})).toBe(false);
    expect(hp).toBeGreaterThan(0);
    expect(attacks).toEqual(expected);
    expect(pack.some(item => item.id === UP_ITEM.BADGE_JERRO.id)).toBe(outcome === 'regen');
    expect(step.interruptedHealHp).toBe(outcome === 'timeout' ? undefined : hp);
    expect(walk).not.toHaveBeenCalled();
});

test('stage 3 retreats from a losing foodless crest fight and rests before returning', async () => {
    let tile = new Tile(2427, 9719);
    const fight = new Tile(2423, 9715);
    const retreat = new Tile(2401, 9721);
    const pack = [UP_ITEM.BADGE_JERRO, UP_ITEM.UNICORN_HORN].map((item, slot) => ({
        ...item, slot, count: 1, ops: [], comId: 3214
    }));
    const step = decide({
        stage: 3, tile, journal: 'inProgress', progress: { stage: 3, flags: new Set(['started', 'arrowParts']) },
        inv: new Map(), invIds: new Map(pack.map(item => [item.id, 1])), worn: new Set(['iron scimitar']), noProgress: 0, bankCoins: 0
    });
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(step.name).toContain('crests');

    const hits = new Map([[43379, 38], [43384, 33], [43394, 25], [43404, 24], [43414, 17],
        [43419, 14], [43424, 12], [43444, 4], [43449, 0]]);
    let tick = 43373;
    let hp = 40;
    let retaliate = true;
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Game, 'inCombat').mockImplementation(() => tile === fight);
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => retaliate);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => {
        retaliate = on;
        return true;
    });
    spyOn(Skills, 'level').mockReturnValue(50);
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    spyOn(EventSignal, 'pending').mockImplementation(() => hp === 0);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(ChatDialog, 'options').mockReturnValue([]);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'groundItems').mockReturnValue([]);
    const paladins = [
        { index: 1, id: UP_NPC.PALADIN_JERRO, name: 'Sir Jerro', tile: tile.translate(-1, 0) },
        { index: 2, id: UP_NPC.PALADIN_CARL, name: 'Sir Carl', tile: fight.translate(1, 0) }
    ];
    spyOn(reader, 'npcs').mockImplementation(() => hp === 0 || tile === retreat ? [] : paladins.map(npc => ({
        ...npc, distance: tile.distanceTo(npc.tile), ops: ['Attack'], health: 30, totalHealth: 57,
        size: 1, level: 62, anim: -1, faceEntity: -1, inCombat: tile === fight && npc.index === 2
    })));
    const attack = spyOn(Input, 'interactNpc').mockImplementation(() => {
        tile = fight;
        return true;
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async n => {
        tick += n;
        if (tile === fight) hp = hits.get(tick) ?? hp;
        if (hp === 0) tile = new Tile(3221, 3216);
    });
    const rest = spyOn(Execution, 'delayUntil').mockResolvedValue(false);
    const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        expect(retaliate).toBe(false);
        expect(dest).toEqual(retreat);
        tile = retreat;
        return true;
    });

    expect(await step.run(() => {})).toBe(false);
    expect(hp).toBe(14);
    expect(attack).toHaveBeenCalledWith(2, 1);
    expect(tile).toEqual(retreat);
    expect(retaliate).toBe(true);
    expect(await step.run(() => {})).toBe(false);
    expect(rest).toHaveBeenCalledTimes(1);
    expect(attack).toHaveBeenCalledTimes(1);
    expect(walk).toHaveBeenCalledTimes(1);
});
