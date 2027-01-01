import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { CoverCaster } from '#/bot/api/ai/quests/coverFight.js';
import { fightJunior, fightMother } from '#/bot/api/ai/quests/defs/horror/fight.js';
import * as dungeon from '#/bot/api/ai/quests/defs/horror/dungeon.js';
import { holdProtection, QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { item } from '../startup-bank.fixture.js';

const STAND = new Tile(2523, 4634, 0);
const JUNIOR = 1347;
const PAGES = ['Okay, now that the creature is dead', 'No... you do not understand...', 'That was one of its babies...'];

let ops: string[];
let state: { points: number; hp: number; up: boolean; npc: number; tick: number; here: Tile; pages: string[]; won: boolean; magic: number };
let pack: ReturnType<typeof item>[];

beforeEach(() => {
    ops = [];
    state = { points: 40, hp: 30, up: false, npc: 0, tick: 10, here: STAND, pages: [], won: false, magic: 13 };
    pack = [item(385, 'Shark', 1), ...['Mind', 'Fire', 'Earth', 'Water', 'Air'].map((rune, slot) => ({ ...item([558, 554, 557, 555, 556][slot]!, `${rune} rune`, slot + 2), count: 300 }))];
    const level = (skill: string) => skill === 'prayer' ? 40 : skill === 'magic' ? state.magic : 40;
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Game, 'tick').mockImplementation(() => state.tick++);
    spyOn(Game, 'tile').mockImplementation(() => state.won ? new Tile(2515, 10001, 1) : state.here);
    spyOn(Autocast, 'armed').mockReturnValue(false);
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { state.here = new Tile(tile.x, tile.z, tile.level); ops.push(`walk ${tile.x},${tile.z}`); return true; });
    spyOn(DirectNavigator, 'walk').mockImplementation(async tile => { state.here = new Tile(tile.x, tile.z, tile.level); state.pages = []; state.npc ||= 1351; ops.push(`step ${tile.x},${tile.z}`); return true; });
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Execution, 'delayUntil').mockImplementation(async done => done());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async done => done());
    spyOn(Skills, 'level').mockImplementation(level);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'prayer' ? state.points : skill === 'hitpoints' ? state.hp : level(skill));
    spyOn(Prayer, 'active').mockImplementation(() => state.up);
    spyOn(Prayer, 'set').mockImplementation(async (_name, on) => {
        if (on === state.up) return true;
        if (on && state.points <= 0) return false;
        ops.push(on ? 'missiles up' : 'missiles down');
        // Why: the button closes the page that is open, and Jossik's scene starts behind it.
        if (on && state.pages.length > 0) { state.pages = []; state.npc = 1351; }
        state.up = on;
        return true;
    });
    spyOn(ChatDialog, 'isOpen').mockImplementation(() => state.pages.length > 0);
    spyOn(ChatDialog, 'canContinue').mockImplementation(() => state.pages.length > 0);
    spyOn(ChatDialog, 'texts').mockImplementation(() => state.pages.slice(0, 1));
    spyOn(ChatDialog, 'continue').mockImplementation(async () => { state.pages = state.pages.slice(1); return true; });
    spyOn(reader, 'serverTile').mockImplementation(() => state.here);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'equipment').mockReturnValue([item(1381, 'Staff of air', 3)]);
    spyOn(InvItem.prototype, 'interact').mockImplementation(function(this: InvItem, op) {
        ops.push(`${op} ${this.name}`);
        state.hp = 40;
        return true;
    });
    spyOn(reader, 'npcs').mockImplementation(() => state.npc ? [{
        id: state.npc, index: 1, name: 'Dagannoth', anim: -1, level: 0, size: 2, tile: { x: 2523, z: 4636, level: 0 },
        distance: 1, ops: ['Attack'], inCombat: true, health: 1, totalHealth: 120, faceEntity: -1
    }] : []);
    spyOn(Reach, 'entityOp').mockImplementation(async () => { ops.push('talk'); state.pages = PAGES; return 'done'; });
    spyOn(dungeon, 'leaveForSupplies').mockImplementation(async () => { ops.push('leave'); state.npc = 0; return true; });
});

afterEach(() => {
    holdProtection(null);
    mock.restore();
});

/** Records the spell the caster would throw at each form, and lets the scene move on. */
function casting(next: (spell: string | null) => void): void {
    spyOn(CoverCaster.prototype, 'act').mockImplementation(async function(this: CoverCaster) {
        const spell = (this as unknown as { spellFor: (foe: { id: number }) => string | null }).spellFor({ id: state.npc });
        ops.push(spell ?? 'nothing');
        next(spell);
        return true;
    });
    spyOn(CoverCaster.prototype, 'hold').mockImplementation(async () => { ops.push(`wait out ${state.npc}`); next(null); });
}

describe('calling the Mother', () => {
    test('eats, raises Missiles, hears Jossik out and is on the stand when his last page closes', async () => {
        casting(() => { state.won = true; state.npc = 0; });
        expect(await fightMother(() => {})).toBe(true);
        expect(ops).toEqual(['walk 2519,4635', 'Eat Shark', 'missiles up', 'talk', 'step 2523,4634', 'Wind Strike', 'missiles down']);
        expect(QuestPrayerState.held).toBeNull();
    });

    test('she is not called without the prayer points, the food or the protection her fight takes', async () => {
        state.hp = 40;
        state.points = 10;
        expect(await fightMother(() => {})).toBe(false);
        state.points = 40;
        pack = pack.filter(({ name }) => name !== 'Shark');
        expect(await fightMother(() => {})).toBe(false);
        pack.push(item(385, 'Shark', 9));
        spyOn(Prayer, 'set').mockResolvedValue(false);
        expect(await fightMother(() => {})).toBe(false);
        expect(ops).not.toContain('talk');
    });
});

describe('the Mother', () => {
    test('each colour gets its own element, and the two no spell hurts are waited out', async () => {
        const forms = [1352, 1356, 1354, 1353, 1355];
        state.npc = 1351;
        state.hp = 40;
        casting(() => { state.npc = forms.shift() ?? 0; state.won = state.npc === 0; });
        expect(await fightMother(() => {})).toBe(true);
        expect(ops).toEqual(['missiles up', 'Wind Strike', 'Water Strike', 'wait out 1356', 'Earth Strike', 'Fire Strike', 'wait out 1355', 'missiles down']);
    });

    test('with no points left for Missiles the account leaves', async () => {
        state.npc = 1351;
        state.hp = 40;
        casting(() => { state.points = 0; state.up = false; });
        expect(await fightMother(() => {})).toBe(true);
        expect(ops).toEqual(['missiles up', 'Wind Strike', 'leave']);
    });
});

describe('the junior', () => {
    test('is shot without a prayer, with the strongest spell that leaves the Mother her runes', async () => {
        state.npc = JUNIOR;
        state.hp = 40;
        const fire = pack.find(({ name }) => name === 'Fire rune')!;
        casting(spell => {
            if (spell === 'Earth Strike') state.npc = 0;
            fire.count -= 105;
        });
        expect(await fightJunior(() => {})).toBe(true);
        expect(ops).toEqual(['Fire Strike', 'Fire Strike', 'Earth Strike']);
        expect(QuestPrayerState.held).toBeNull();
    });

    test('his death raises Missiles on the page his Mother comes behind, and it stays up for her', async () => {
        state.npc = JUNIOR;
        state.hp = 40;
        casting(() => { state.npc = 0; state.pages = PAGES; });
        expect(await fightJunior(() => {})).toBe(true);
        expect(ops).toEqual(['Fire Strike', 'missiles up']);
        expect(state.up).toBe(true);
        expect(QuestPrayerState.held).toBe('missiles');
    });
});
