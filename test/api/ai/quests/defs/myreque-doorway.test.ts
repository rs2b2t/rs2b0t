import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { MY_NPC_ID, MY_STAGE, MY_TILE, MY_WEAPONS } from '#/bot/api/ai/quests/defs/myreque/areas.js';
import { CASTS_LEAST, castPrep, castsAtHound, houndFromDoor, LEAVE_AT, pickBite, type Doorway } from '#/bot/api/ai/quests/defs/myreque/doorway.js';
import type { MyEnv } from '#/bot/api/ai/quests/defs/myreque/hound.js';
import { decideMyreque } from '#/bot/api/ai/quests/defs/myreque/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const env: MyEnv = { agility: () => 40, strength: () => 40, hp: () => 43, houndNear: () => false, fremennikDone: () => true, foodName: () => 'Lobster' };
const RUNES: [string, number][] = [['mind rune', 150], ['air rune', 300], ['fire rune', 450]];

function snap(over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    const stage = over.stage ?? MY_STAGE.AMBUSH;
    return {
        journal: 'inProgress', stage, progress: { stage, flags: new Set() }, noProgress: 0, bank: new Map(), bankIds: new Map(), bankKnown: true, bankCoins: 0,
        inv: new Map([...RUNES, ['lobster', 10]]), invIds: new Map(MY_WEAPONS.map(w => [w.id, w.qty])), worn: new Set(), wornIds: new Set(), freeSlots: 8,
        tile: MY_TILE.CAVE_LANDING, attack: 40, defence: 40, hitpoints: 43, magic: 20, prayerLevel: 1, prayer: 1, ...over
    };
}

const named = (s: QuestSnapshot): string => {
    const step = decideMyreque(s, env);
    return step.kind === 'custom' ? step.name : step.kind;
};

describe('who casts', () => {
    test('an account the hound would beat by hand casts from Magic 13 and Hitpoints 35', () => {
        expect(castsAtHound(snap(), env)).toBe(true);
        expect(castsAtHound(snap({ magic: 12 }), env)).toBe(false);
        expect(castsAtHound(snap({ hitpoints: 34 }), env)).toBe(false);
    });

    test('an account whose weapon wins goes on as before', () => {
        const strong = { ...env, strength: () => 99, hp: () => 99 };
        const s = snap({ attack: 99, defence: 99, hitpoints: 99, prayerLevel: 99, prayer: 99, worn: new Set(['rune scimitar']), wornIds: new Set([1333]), inv: new Map([['shark', 12]]) });
        expect(castsAtHound(s, strong)).toBe(false);
    });

    test('the quest starts for a caster and still waits below the level', () => {
        expect(decideMyreque(snap({ journal: 'notStarted', stage: MY_STAGE.NOT_STARTED, tile: MY_TILE.VANSTROM }), env).kind).toBe('talk');
        expect(decideMyreque(snap({ journal: 'notStarted', stage: MY_STAGE.NOT_STARTED, tile: MY_TILE.VANSTROM, magic: 12 }), env).kind).toBe('wait');
    });
});

describe('the kit', () => {
    test('metal comes off, then runes, then food', () => {
        expect(castPrep(snap({ worn: new Set(['rune platebody']) }))?.kind).toBe('custom');
        expect(castPrep(snap({ worn: new Set(['rune platebody', 'rune platelegs']), freeSlots: 1 }))?.kind).toBe('deposit');
        expect(castPrep(snap({ inv: new Map([['lobster', 10]]), bank: new Map(RUNES) }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune' }, { name: 'Fire rune' }, { name: 'Air rune' }] });
        expect(castPrep(snap({ inv: new Map(RUNES), bankIds: new Map([[379, 50]]), freeSlots: 20 }))).toEqual({ kind: 'withdraw', items: [{ name: 'Lobster', id: 379, qty: 10 }] });
        expect(castPrep(snap())).toBeNull();
    });

    test('food for too few hitpoints in the bank is a wait, not a fight', () => {
        expect(castPrep(snap({ inv: new Map(RUNES), bankIds: new Map([[379, 3]]) }))?.kind).toBe('wait');
    });

    test('with the kit the caster goes past the stalagmite and casts, and without it climbs out', () => {
        expect(named(snap())).toBe('Fire Strikes at the hound from beside the tunnel');
        expect(named(snap({ inv: new Map(RUNES) }))).toContain('runes and food');
    });

    test('hurt and out of food in the room, the fight itself leaves', () => {
        expect(named(snap({ tile: MY_TILE.ROOM_LANDING, inv: new Map(RUNES) }))).toBe('Fire Strikes at the hound from beside the tunnel');
    });
});

test('the biggest bite that is not wasted, else the smallest', () => {
    const items = [{ name: 'Lobster' }, { name: 'Shark' }, { name: 'Trout' }, { name: 'Mind rune' }];
    expect(pickBite(items, 15)?.name).toBe('Lobster');
    expect(pickBite(items, 30)?.name).toBe('Shark');
    expect(pickBite(items, 4)?.name).toBe('Trout');
    expect(pickBite([{ name: 'Mind rune' }], 30)).toBeNull();
});

describe('the fight', () => {
    let restores: (() => void)[] = [];
    let state: { tick: number; hp: number; xp: number; hound: number; other: boolean; runes: number; food: number; in: boolean; eatenInside: number; rounds: number; casts: number[]; lowest: number; said: string };

    beforeEach(() => {
        state = { tick: 0, hp: 43, xp: 0, hound: 55, other: false, runes: 60, food: 12, in: true, eatenInside: 0, rounds: 1, casts: [], lowest: 43, said: '' };
        const pass = (ticks: number): void => {
            for (let i = 0; i < ticks; i++) {
                state.tick++;
                if (state.in && state.hound > 0 && state.tick % 4 === 0) state.hp -= 6;
                state.lowest = Math.min(state.lowest, state.hp);
            }
        };
        const hounds = () => [
            ...(state.other ? [{ id: MY_NPC_ID.HELLHOUND, index: 1 }] : []),
            ...(state.hound > 0 ? [{ id: MY_NPC_ID.HELLHOUND, index: 2 }] : [])
        ];
        const lobster = {
            id: 379, name: 'Lobster', count: 1,
            interact: async () => {
                if (state.in) state.eatenInside++;
                state.food--;
                state.hp = Math.min(43, state.hp + 12);
                return true;
            }
        };
        restores = [
            stubProps(performance, { now: () => state.tick * 600 }),
            stubProps(EventSignal, { pending: () => false }),
            stubProps(Game, {
                tile: () => state.in ? MY_TILE.ROOM_LANDING : MY_TILE.STALAGMITE_STAND,
                tick: () => state.tick,
                setAutoRetaliate: () => true,
                castOnNpc: async (_spell, npc) => {
                    state.casts.push(npc.index);
                    if (npc.index === 1) state.said = "It's not after you...";
                    else {
                        state.xp += 10;
                        state.runes--;
                        state.hound -= 4;
                    }
                    return true;
                }
            }),
            stubProps(Skills, { level: () => 43, effective: () => state.hp, xp: () => state.xp }),
            stubProps(Equipment, { items: () => [] }),
            stubProps(Inventory, { count: () => state.runes * 3, items: () => Array.from({ length: state.food }, () => lobster) as never }),
            stubProps(Npcs, {
                query: () => {
                    let list = hounds();
                    const q = { where: (f: (n: never) => boolean) => { list = list.filter(n => f(n as never)); return q; }, within: () => q, nearest: () => list[0] ?? null };
                    return q as never;
                }
            }),
            stubProps(GameMessages, { mark: () => { state.said = ''; return 0; }, sawSince: (_mark, pattern) => pattern.test(state.said) }),
            stubProps(Execution, {
                delayTicks: async n => pass(n),
                delayUntil: async (check, ms = 6000) => {
                    for (let t = 0; t < ms / 600 && !check(); t++) pass(1);
                    return check();
                },
                delayUntilTicks: async (check, ticks) => {
                    for (let t = 0; t < ticks && !check(); t++) pass(1);
                    return check();
                }
            })
        ];
    });
    afterEach(() => { for (const restore of restores.splice(0)) restore(); });

    const door: Doorway = {
        leave: async () => { state.in = false; return true; },
        enter: async () => { state.in = true; state.rounds++; return true; }
    };

    test('goes out to eat, comes back to the same hound and kills it', async () => {
        const upkeep = async (): Promise<void> => { state.eatenInside++; };
        Sustain.set(upkeep);
        try {
            expect(await houndFromDoor(door, () => {})).toBe(true);
            expect(Sustain.hook).toBe(upkeep);
        } finally {
            Sustain.set(null);
        }
        expect(state.rounds).toBeGreaterThan(1);
        expect(state.eatenInside).toBe(0);
        expect(state.lowest).toBeGreaterThan(LEAVE_AT - 12);
    });

    test('leaves another player\'s hound alone', async () => {
        state.other = true;
        expect(await houndFromDoor(door, () => {})).toBe(true);
        expect(state.casts.filter(index => index === 1).length).toBeLessThanOrEqual(state.rounds);
    });

    test('stops outside without food to go back on, and leaves when the runes are gone', async () => {
        state.food = 0;
        expect(await houndFromDoor(door, () => {})).toBe(false);
        expect(state.in).toBe(false);
        Object.assign(state, { hp: 43, in: true, hound: 55, food: 12, runes: 3 });
        expect(await houndFromDoor(door, () => {})).toBe(false);
        expect(state.in).toBe(false);
        expect(state.casts.length).toBeLessThan(CASTS_LEAST);
    });

    test('a struck hound that does not rise again is dead', async () => {
        const last: Doorway = { leave: door.leave, enter: async log => { state.hound = 0; return door.enter(log); } };
        expect(await houndFromDoor(last, () => {})).toBe(true);
        expect(state.in).toBe(true);
    });

    test('casts from the tile beside the tunnel', () => {
        expect(MY_TILE.ROOM_LANDING.distanceTo(new Tile(MY_TILE.TUNNEL.x, MY_TILE.TUNNEL.z, 0))).toBe(1);
    });
});
