import { afterEach, expect, spyOn, test } from 'bun:test';
import { MEMBERS, MY_STAGE, MY_WEAPONS, VELIAF } from '#/bot/api/ai/quests/defs/myreque/areas.js';
import { decideMyreque } from '#/bot/api/ai/quests/defs/myreque/index.js';
import type { MyEnv } from '#/bot/api/ai/quests/defs/myreque/hound.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

const spies: { mockRestore(): void }[] = [];
afterEach(() => { for (const spy of spies.splice(0)) spy.mockRestore(); });

const RUNE_SCIMITAR = 1333;
/** Veliaf's room as the first visit has it. */
const ROOM = VELIAF.anchor;
const env: MyEnv = { agility: () => 99, strength: () => 99, hp: () => 99, houndNear: () => false, fremennikDone: () => true, foodName: () => 'Shark' };

const snap = (stage: number): QuestSnapshot => ({
    journal: 'inProgress', stage, progress: { stage, flags: new Set() }, noProgress: 0, bank: new Map(), bankIds: new Map(), bankKnown: true, bankCoins: 0,
    inv: new Map([['shark', 12]]), invIds: new Map(MY_WEAPONS.map(weapon => [weapon.id, 2])), worn: new Set(['rune scimitar']), wornIds: new Set([RUNE_SCIMITAR]), freeSlots: 8,
    tile: { x: ROOM.x, z: ROOM.z, level: 3 }, attack: 99, defence: 99, hitpoints: 99, magic: 1, prayerLevel: 1, prayer: 1
});

/** The tile the step walks to first, in a room where nobody stands near. */
async function firstWalk(stage: number): Promise<Tile | undefined> {
    const walks: Tile[] = [];
    const shark = { id: 385, name: 'Shark', count: 1 };
    spies.push(
        spyOn(Game, 'tile').mockReturnValue(new Tile(ROOM.x + 60, ROOM.z, 3)),
        spyOn(Npcs, 'query').mockReturnValue({ name: () => ({ nearest: () => null }) } as never),
        spyOn(Skills, 'level').mockImplementation(skill => skill === 'prayer' ? 1 : 99),
        spyOn(Skills, 'effective').mockReturnValue(99),
        spyOn(Prayer, 'points').mockReturnValue(1),
        spyOn(Equipment, 'items').mockReturnValue([{ id: RUNE_SCIMITAR, name: 'Rune scimitar', count: 1 }] as never),
        spyOn(Inventory, 'items').mockReturnValue(Array.from({ length: 12 }, () => shark) as never),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(Traversal, 'walkResilient').mockImplementation(async to => { walks.push(Tile.from(to)); return false; })
    );
    const step = decideMyreque(snap(stage), env);
    if (step.kind !== 'custom') throw new Error(`expected a custom step, got ${JSON.stringify(step)}`);
    expect(await step.run(() => {})).toBe(false);
    return walks[0];
}

test('the five members are met before the weapons are given', async () => {
    expect(await firstWalk(MY_STAGE.MET_VELIAF)).toEqual(MEMBERS[0]!.anchor);
});

test('after a cutscene that was cut short only Veliaf is talked to, as the others no longer answer', async () => {
    expect(await firstWalk(MY_STAGE.CUTSCENE)).toEqual(VELIAF.anchor);
});
