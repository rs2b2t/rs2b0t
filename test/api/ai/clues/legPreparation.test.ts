import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { ClueExecutor } from '#/bot/api/ai/clues/ClueExecutor.js';
import * as Tools from '#/bot/api/ai/clues/AcquireTools.js';
import * as primitives from '#/bot/api/ai/quests/exec/primitives.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npc } from '#/bot/api/npcs/Npcs.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Game } from '#/bot/api/game/Game.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

const item = (id: number, name: string, count = 1): InvItemSnapshot => ({ id, name, count, slot: 0, comId: 3214, ops: ['Dig'] });
let pack: InvItemSnapshot[];
let pending: boolean;
beforeEach(() => {
    ClueExecutor.resetSession();
    Sustain.set(null);
    pending = false;
    pack = [];
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'equipment').mockReturnValue([{ ...item(1305, 'Dragon longsword'), slot: 3 }]);
    spyOn(Skills, 'level').mockReturnValue(75);
    spyOn(Skills, 'effective').mockReturnValue(75);
    spyOn(Quests, 'status').mockReturnValue('complete');
    spyOn(Game, 'tile').mockReturnValue(new Tile(2987, 3963, 0));
    spyOn(EventSignal, 'pending').mockImplementation(() => pending);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(reader, 'countDialogOpen').mockReturnValue(false);
    spyOn(Execution, 'delayUntil').mockImplementation(async fn => fn());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async fn => fn());
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
});
afterEach(() => { mock.restore(); Sustain.set(null); ClueExecutor.resetSession(); GameMessages.reset(); });

test.each([3532, 3534, 3536])('Kharazi clue %s requests a bank stop for tools instead of abandoning', async id => {
    pack = [item(id, 'Clue scroll'), item(952, 'Spade'), item(2574, 'Sextant'), item(2575, 'Watch'), item(2576, 'Chart'), item(2448, 'Superantipoison(4)'), item(385, 'Shark', 15)];
    expect(await ClueExecutor.solveHeldClue(() => {})).toBe('supplies-needed');
    expect(pack.some(i => i.id === id)).toBe(true);
});

async function expectCoordinateDig(id: number, casket: number, travelMs: { professor: number; murphy: number; kojo: number }, ...supplies: InvItemSnapshot[]) {
    pack = [item(id, 'Clue scroll'), item(952, 'Spade'), ...supplies];
    let now = 0;
    spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(primitives, 'gotoNpc').mockResolvedValue(true);
    spyOn(primitives, 'talkThrough').mockImplementation(async npc => {
        if (npc === 'Murphy') {
            now += travelMs.murphy;
            pack.push(item(2574, 'Sextant'));
        } else if (npc === 'Brother Kojo') {
            now += travelMs.kojo;
            pack.push(item(2575, 'Watch'));
        } else if (npc === 'Observatory professor') {
            if (pack.some(i => i.name === 'Watch')) pack.push(item(2576, 'Chart'));
            else now += travelMs.professor;
        }
        return true;
    });
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, op: string) {
        if (this.id !== 952 || op !== 'Dig') return false;
        pack[0] = item(casket, 'Casket');
        pending = true;
        return true;
    });
    expect(await ClueExecutor.solveHeldClue(() => {}, undefined, undefined, undefined, false)).toBe('yield');
    expect(pack[0].id).toBe(casket);
}

test('clue 2807 continues to the dig after a long trip to the professor and Murphy', async () => {
    await expectCoordinateDig(2807, 2808, { professor: 445_000, murphy: 210_000, kojo: 0 });
});

test('clue 2805 retries a timed-out lesson before visiting Murphy and digging', async () => {
    pack = [item(2805, 'Clue scroll'), item(952, 'Spade')];
    const professor = 'Observatory professor';
    const stops = { [professor]: new Tile(2441, 3189), Murphy: new Tile(2668, 3162), 'Brother Kojo': new Tile(2569, 3249) };
    let here = new Tile(2438, 3185);
    const visits: string[] = [];
    let learned = false;
    let options: string[] = [];
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Traversal, 'walkResilient').mockImplementation(async (dest, opts) => {
        if (here.distanceTo(dest) > opts.radius) here = Tile.from(dest);
        return true;
    });
    spyOn(reader, 'npcs').mockImplementation(() => Object.entries(stops).map(([name, tile], index) => ({
        index, id: index, name, tile, distance: tile.distanceTo(here),
        ops: ['Talk-to'], anim: -1, level: 0, size: 1, inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
    })));
    spyOn(Npc.prototype, 'interact').mockImplementation(function (this: Npc) {
        visits.push(this.name!);
        if (this.name === professor) {
            if (visits.length === 1) here = new Tile(2441, 3190);
            else options = ['Treasure Trails'];
        }
        if (this.name === 'Murphy') options = learned ? ['Sextant'] : ['What fish do you catch?', "Your boat doesn't look too safe.", 'Could I help?'];
        if (this.name === 'Brother Kojo') options = ['Watch'];
        return true;
    });
    spyOn(ChatDialog, 'isOpen').mockImplementation(() => options.length > 0);
    spyOn(ChatDialog, 'options').mockImplementation(() => options);
    spyOn(ChatDialog, 'chooseOption').mockImplementation(async choice => {
        options = [];
        if (choice === 'Treasure Trails') {
            if (pack.some(i => i.name === 'Watch')) pack.push(item(2576, 'Chart'));
            learned = true;
        }
        if (choice === 'Sextant') pack.push(item(2574, 'Sextant'));
        if (choice === 'Watch') pack.push(item(2575, 'Watch'));
        return true;
    });
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, op: string) {
        if (this.id !== 952 || op !== 'Dig') return false;
        expect(here).toEqual(new Tile(2697, 3207));
        pack[0] = item(2806, 'Casket');
        pending = true;
        return true;
    });
    expect(await ClueExecutor.solveHeldClue(() => {}, undefined, undefined, undefined, false)).toBe('yield');
    expect(visits).toEqual([professor, professor, 'Murphy', 'Brother Kojo', professor]);
    expect(pack[0].id).toBe(2806);
});

test('clue 2819 continues to the dig when the watch pickup puts total travel over eight minutes', async () => {
    await expectCoordinateDig(2819, 2820, { professor: 184_307, murphy: 196_226, kojo: 107_999 });
});

function stockRope() {
    spyOn(Shop, 'open').mockResolvedValue(true);
    spyOn(Shop, 'buy').mockImplementation(async name => {
        if (name !== 'Rope') return 0;
        pack.push(item(954, 'Rope'));
        return 1;
    });
    spyOn(Shop, 'close').mockResolvedValue();
}

test('clue 2811 skips the Rope trip when Waterfall Quest has not started', async () => {
    pack = [item(2811, 'Clue scroll'), item(952, 'Spade'), item(2574, 'Sextant'), item(2575, 'Watch'), item(2576, 'Chart'), item(995, 'Coins', 100)];
    spyOn(Game, 'tile').mockReturnValue(new Tile(2809, 3164, 1));
    spyOn(Quests, 'status').mockImplementation(quest => quest === 'Waterfall Quest' ? 'notStarted' : 'complete');
    stockRope();
    const logs: string[] = [];
    expect(await ClueExecutor.solveHeldClue(line => logs.push(line))).toBe('abandon');
    expect(logs.some(line => line.includes('Waterfall Quest reads notStarted'))).toBe(true);
    expect(Shop.buy).not.toHaveBeenCalled();
    expect(Traversal.walkResilient).not.toHaveBeenCalled();
});

test('clue 2811 buys Rope and reaches the dig after collecting the Watch past eight minutes', async () => {
    stockRope();
    await expectCoordinateDig(2811, 2812, { professor: 185_024, murphy: 213_584, kojo: 105_619 }, item(995, 'Coins', 100));
    expect(pack.map(i => i.name)).toEqual(expect.arrayContaining(['Rope', 'Sextant', 'Watch', 'Chart']));
});

function chartVisit() {
    pack = [item(3594, 'Clue scroll'), item(952, 'Spade'), item(2574, 'Sextant'), item(2575, 'Watch')];
    let here = new Tile(2438, 3185);
    const professor = new Tile(2439, 3184);
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 2400, lz: z - 3136 }));
    spyOn(reader, 'collisionFlags').mockReturnValue(0);
    spyOn(reader, 'locs').mockReturnValue([]);
    spyOn(reader, 'npcs').mockImplementation(() => [{
        index: 1, id: 1, name: 'Observatory professor', tile: professor, distance: professor.distanceTo(here),
        ops: ['Talk-to'], anim: -1, level: 0, size: 1, inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
    }]);
    spyOn(Traversal, 'walkResilient').mockImplementation(async (dest, opts) => {
        if (here.distanceTo(dest) > opts.radius) here = Tile.from(dest);
        return true;
    });
    let dialogue = false;
    spyOn(ChatDialog, 'canContinue').mockImplementation(() => dialogue);
    spyOn(ChatDialog, 'continue').mockImplementation(async () => {
        dialogue = false;
        pack.push(item(2576, 'Chart'));
        return true;
    });
    return spyOn(Npc.prototype, 'interact').mockImplementation(() => {
        if (Math.abs(here.x - professor.x) + Math.abs(here.z - professor.z) === 1) dialogue = true;
        else GameMessages.record("I can't reach that!");
        return true;
    });
}

test('clue 3594 reaches the dig after the professor is unreachable on the first chart request', async () => {
    const talk = chartVisit();
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, op: string) {
        if (this.id !== 952 || op !== 'Dig') return false;
        pack[0] = item(3595, 'Casket');
        pending = true;
        return true;
    });
    expect(await ClueExecutor.solveHeldClue(() => {}, undefined, undefined, undefined, false)).toBe('yield');
    expect(talk).toHaveBeenCalledTimes(2);
    expect(pack[0].id).toBe(3595);
});

test('a persistently unreachable professor stops after one chart retry', async () => {
    const talk = chartVisit().mockImplementation(() => {
        GameMessages.record("I can't reach that!");
        return true;
    });
    expect(await Tools.ensureCoordTools(() => {})).toBe(false);
    expect(talk).toHaveBeenCalledTimes(2);
});

test('an earlier reach refusal does not retry a chart dialogue timeout', async () => {
    const talk = chartVisit().mockReturnValue(true);
    GameMessages.record("I can't reach that!");
    expect(await Tools.ensureCoordTools(() => {})).toBe(false);
    expect(talk).toHaveBeenCalledTimes(1);
});

test('trading one held tool for another does not extend a stalled chain', async () => {
    pack = [item(2807, 'Clue scroll'), item(2575, 'Watch'), item(2576, 'Chart')];
    let now = 0;
    spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(primitives, 'gotoNpc').mockResolvedValue(true);
    spyOn(primitives, 'talkThrough').mockImplementation(async npc => {
        if (npc === 'Murphy') {
            now += 655_000;
            pack[1] = item(2574, 'Sextant');
        }
        if (npc === 'Brother Kojo') pack.push(item(2575, 'Watch'));
        return true;
    });
    expect(await Tools.ensureCoordTools(() => {})).toBe(false);
});

test('a later leg gets its own tool-acquisition attempts', async () => {
    const ids = [2713, 2716, 2719];
    pack = [item(ids[0], 'Clue scroll')];
    let digs = 0;
    spyOn(Tools, 'ensureSpade').mockImplementation(async () => { pack.push(item(952, 'Spade')); return true; });
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, op: string) {
        if (this.id !== 952 || op !== 'Dig') return false;
        digs++;
        pack = digs < ids.length ? [item(ids[digs], 'Clue scroll')] : [];
        if (digs === ids.length) pending = true;
        return true;
    });
    expect(await ClueExecutor.solveHeldClue(() => {})).toBe('yield');
    expect(digs).toBe(3);
});
