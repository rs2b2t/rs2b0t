import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import {
    canStrike,
    coverFoes,
    DAD_COVER,
    fightFromCover,
    GENERAL_COVER,
    GUARD_COVER,
    lureStand,
    pickTroll,
    type CoverPlan,
    type TrollCover
} from '#/bot/api/ai/quests/defs/trollstronghold/cover.js';
import { decide, ITEM, stealCellKey, TROLL_FLAG, TROLL_STAGE } from '#/bot/api/ai/quests/defs/trollstronghold/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName, nameCounts } from '../../../../lib/questSteps.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const ME = 1;
/** An npc by the south-west tile of its body, the way the measured tiles name it. */
const npc = (id: number, origin: Tile, size: number, over: Partial<Npc['snap']> = {}): Npc => {
    const tile = origin.translate(size >> 1, size >> 1);
    return new Npc({ index: id, id, name: 'troll', anim: -1, level: 113, size, tile, networkTile: tile, distance: 5,
        ops: ['Attack'], inCombat: false, health: 100, totalHealth: 100, faceEntity: -1, ...over });
};

const DAD_START = new Tile(2911, 3612, 0);
const DAD_STUCK = new Tile(2899, 3616, 0);

let restore: (() => void)[];
beforeEach(() => { restore = [stubProps(reader, { selfSlot: () => ME }), stubProps(Reachability, { lineOfSight: () => true })]; });
afterEach(() => { for (const undo of restore.reverse()) undo(); });

describe('trolls still to fight', () => {
    const at = (stage: number, inv: string[] = [], flags: string[] = []): number[] => coverFoes({
        journal: 'inProgress', inv: new Map(inv.map(name => [name, 1])), worn: new Set(), noProgress: 0, bankCoins: 0,
        stage, progress: { stage, flags: new Set(flags) }
    } satisfies QuestSnapshot).map(foe => foe.hitpoints);

    test('Dad gives up with 19 hitpoints left, so the runes are for the other 101', () => {
        expect(DAD_COVER.foe).toEqual({ hitpoints: 101, magic: 0, magicDefence: 200 });
    });
    test('the stage, the key and the freed prisoner each strike one off', () => {
        expect(at(TROLL_STAGE.NOT_STARTED)).toEqual([101, 140, 90, 90]);
        expect(at(TROLL_STAGE.STARTED)).toEqual([101, 140, 90, 90]);
        expect(at(TROLL_STAGE.DEFEATED_DAD)).toEqual([140, 90, 90]);
        expect(at(TROLL_STAGE.DEFEATED_DAD, ['prison key'])).toEqual([90, 90]);
        expect(at(TROLL_STAGE.ENTERED_PRISON)).toEqual([90, 90]);
        expect(at(TROLL_STAGE.ENTERED_PRISON, [], [TROLL_FLAG.FREED_EADGAR])).toEqual([90]);
        expect(at(TROLL_STAGE.FREED_GODRIC)).toEqual([]);
    });
});

describe('choosing a troll from the cover', () => {
    test('casts at the one General this cover holds, whoever else is in view', () => {
        const near = npc(1115, new Tile(2831, 10086, 2), 2);
        const far = npc(1117, new Tile(2829, 10100, 2), 2);
        expect(pickTroll(GENERAL_COVER, [far, near, npc(1116, new Tile(2822, 10073, 2), 2)])?.id).toBe(1116);
        expect(pickTroll(GENERAL_COVER, [far, near])).toBeNull();
    });
    test('a guard is the same troll asleep and awake', () => {
        expect(pickTroll(GUARD_COVER.Twig!, [npc(1128, new Tile(2832, 10079, 0), 2)])?.id).toBe(1128);
        expect(pickTroll(GUARD_COVER.Twig!, [npc(1126, new Tile(2832, 10074, 0), 2)])?.id).toBe(1126);
    });
    test('passes over a corpse and another player\'s fight', () => {
        expect(pickTroll(GENERAL_COVER, [npc(1116, new Tile(2823, 10076, 2), 2, { health: 0 })])).toBeNull();
        expect(pickTroll(GENERAL_COVER, [npc(1116, new Tile(2823, 10076, 2), 2, { faceEntity: 32768 + ME + 1 })])).toBeNull();
        expect(pickTroll(GENERAL_COVER, [npc(1116, new Tile(2823, 10076, 2), 2, { faceEntity: 32768 + ME })])?.id).toBe(1116);
    });
    test('of two Dads the one after the player comes first, and one who refused spells only when he is set on the player', () => {
        const old = npc(1125, DAD_START, 3, { index: 7 });
        const oldAfterMe = npc(1125, DAD_START, 3, { index: 7, faceEntity: 32768 + ME });
        const ours = npc(1125, DAD_STUCK, 3, { index: 8, faceEntity: 32768 + ME });
        const refused = new Set([7]);
        expect(pickTroll(DAD_COVER, [old, ours])?.index).toBe(8);
        expect(pickTroll(DAD_COVER, [oldAfterMe, ours], refused)?.index).toBe(8);
        expect(pickTroll(DAD_COVER, [oldAfterMe], refused)?.index).toBe(7);
        expect(pickTroll(DAD_COVER, [old], refused)).toBeNull();
        expect(pickTroll(DAD_COVER, [old])?.index).toBe(7);
    });
});

describe('luring', () => {
    test('Dad is drawn from 2903,3617 at both of his starts', () => {
        expect(lureStand(DAD_COVER, npc(1125, DAD_START, 3))).toMatchObject({ x: 2903, z: 3617 });
        expect(lureStand(DAD_COVER, npc(1125, new Tile(2912, 3613, 0), 3))).toMatchObject({ x: 2903, z: 3617 });
    });
    test('nobody steps out towards a Dad who is already close', () => {
        expect(lureStand(DAD_COVER, npc(1125, new Tile(2904, 3614, 0), 3))).toBeNull();
    });
    test('the guards are drawn from the hall outside the empty cells', () => {
        expect(lureStand(GUARD_COVER.Twig!, npc(1128, new Tile(2832, 10079, 0), 2))).toMatchObject({ x: 2833, z: 10074 });
        expect(lureStand(GUARD_COVER.Berry!, npc(1129, new Tile(2832, 10083, 0), 2))).toMatchObject({ x: 2832, z: 10090 });
    });
    test('the General is drawn from beside his cover, which holds him however near he has wandered', () => {
        expect(lureStand(GENERAL_COVER, npc(1116, new Tile(2822, 10073, 2), 2))).toMatchObject({ x: 2825, z: 10079 });
        expect(lureStand(GENERAL_COVER, npc(1116, new Tile(2822, 10075, 2), 2))).toMatchObject({ x: 2825, z: 10079 });
        expect(lureStand(GENERAL_COVER, npc(1116, new Tile(2824, 10078, 2), 2))).toBeNull();
    });
    test('the second lure serves where the wall hides him from the first', () => {
        restore.push(stubProps(Reachability, { lineOfSight: from => from.x === 2824 }));
        expect(lureStand(GENERAL_COVER, npc(1116, new Tile(2822, 10071, 2), 2))).toMatchObject({ x: 2824, z: 10079 });
    });
});

describe('the fight from cover', () => {
    const ARMOUR = ['Rune scimitar', 'Rune platebody', 'Climbing boots'];
    let tick: number;
    let here: Tile;
    let dad: Npc | null;
    let hitpoints: number;
    let owned: boolean;
    let health: number;
    let runes: number;
    let worn: string[];
    let pack: string[];
    let dialogue: 'none' | 'line' | 'choice';
    let prayer: string[];
    let event: boolean;
    /** Dads listed before ours, none of whom takes a spell. */
    let refusers: Npc[];
    let queued: number | null;
    let castIn: Set<string>;
    let styles: Set<number>;
    let mode: number;
    let sustained: (typeof QuestPrayerState.current)[];
    let onTick: () => void;
    let logs: string[];
    const log = (m: string): void => { logs.push(m); };

    const wearing = (name: string, slot: number): InvItem => new InvItem({ id: slot, name, count: 1, slot, comId: 1688, ops: [] });
    const stand = (tile: { x: number; z: number; level: number }): boolean => { here = new Tile(tile.x, tile.z, tile.level); return true; };

    /** One server tick: a cast lands, and a Dad who is after the player closes on the cover. */
    function pass(): void {
        tick++;
        if (queued !== null) {
            const refuses = !owned || refusers.some(old => old.index === queued);
            queued = null;
            if (refuses) {
                GameMessages.record('Someone else is fighting that.');
            } else if (dad) {
                runes--;
                hitpoints -= 4;
                if (!dad.targetsMe()) dad = npc(1125, new Tile(2904, 3614, 0), 3, { faceEntity: 32768 + ME });
                if (hitpoints < 20 && dialogue === 'none') dialogue = 'line';
            }
        } else if (dad?.targetsMe()) {
            dad = npc(1125, DAD_STUCK, 3, { faceEntity: 32768 + ME });
        }
        onTick();
    }

    beforeEach(() => {
        tick = 100;
        here = new Tile(2890, 3618, 0);
        dad = npc(1125, DAD_START, 3);
        hitpoints = 120;
        owned = true;
        health = 60;
        runes = 200;
        worn = [...ARMOUR];
        pack = ['Staff of fire', 'Mind rune', 'Air rune'];
        dialogue = 'none';
        prayer = [];
        event = false;
        refusers = [];
        queued = null;
        castIn = new Set();
        styles = new Set();
        mode = 0;
        sustained = [];
        logs = [];
        onTick = () => {};
        QuestPrayerState.current = { protect: 'melee', potions: 2 };
        restore.push(
            () => { QuestPrayerState.current = null; },
            stubProps(reader, { serverTile: () => here }),
            stubProps(Reachability, { lineOfSight: (from, to) => from.x > DAD_COVER.cover.x || to.x <= DAD_STUCK.x }),
            stubProps(Npcs, { all: () => dad ? [...refusers, dad] : refusers }),
            stubProps(EventSignal, { pending: () => event }),
            stubProps(Autocast, { armed: () => false }),
            stubProps(Game, { tick: () => tick, tile: () => here, autoRetaliateOn: () => false, setAutoRetaliate: () => true,
                combatMode: () => mode, setCombatMode: wanted => { mode = wanted; return true; },
                castOnNpc: async (_spell, target) => { queued = target.index; castIn.add(worn.join()); styles.add(mode); return true; } }),
            stubProps(Execution, {
                delayTicks: async n => { for (let i = 0; i < n; i++) pass(); },
                delayUntilTicks: async (condition, ticks) => { for (let i = 0; i < ticks; i++) { if (condition()) return true; pass(); } return condition(); },
                delayUntil: async condition => condition()
            }),
            stubProps(Skills, { effective: skill => skill === 'hitpoints' ? health : 60, level: () => 60 }),
            stubProps(Sustain, { run: async () => { sustained.push(QuestPrayerState.current); } }),
            stubProps(Prayer, { active: () => false, points: () => 40, set: async (name, on) => { prayer.push(`${name} ${on}`); return true; } }),
            stubProps(Inventory, {
                items: () => pack.map(wearing),
                free: () => 28 - pack.length,
                count: rune => rune === 'Mind rune' ? runes : rune === 'Air rune' ? 2 * runes : 0
            }),
            stubProps(Equipment, {
                items: () => worn.map(wearing),
                contains: name => worn.includes(name),
                unequip: async name => { worn = worn.filter(item => item !== name); pack.push(String(name)); return true; },
                equip: async name => {
                    if (!pack.includes(String(name))) return worn.includes(name);
                    const weapon = /staff|scimitar|longsword/i;
                    const swapped = weapon.test(name) ? worn.filter(item => weapon.test(item)) : [];
                    pack = [...pack.filter(item => item !== name), ...swapped];
                    worn = [...worn.filter(item => !swapped.includes(item)), name];
                    return true;
                }
            }),
            stubProps(Traversal, { walkResilient: async tile => stand(tile) }),
            stubProps(DirectNavigator, { walk: tile => stand({ ...tile, level: here.level }) }),
            stubProps(ChatDialog, {
                isOpen: () => dialogue !== 'none',
                canContinue: () => dialogue === 'line',
                continue: async () => { dialogue = 'choice'; return true; },
                options: () => dialogue === 'choice' ? ["I'll be going now.", "I'm not done yet! Prepare to die!"] : [],
                chooseOption: async () => { dialogue = 'none'; return true; }
            })
        );
    });

    function plan(over: Partial<CoverPlan> = {}): CoverPlan & { chosen: string[] } {
        const chosen: string[] = [];
        return { at: DAD_COVER, won: () => chosen.length > 0, guard: 1500, dialogue: ["I'll be going now."],
            onDialogue: option => { chosen.push(option); }, chosen, ...over };
    }

    test('runes that finish him and room for the armour are what it takes', () => {
        expect(canStrike(DAD_COVER)).toBe(true);
        runes = 20;
        expect(canStrike(DAD_COVER)).toBe(false);
        runes = 200;
        pack.push(...Array(24).fill('Lobster') as string[]);
        expect(canStrike(DAD_COVER)).toBe(false);
    });
    test('Dad is lured, Struck from the cover alone and let go when he gives up', async () => {
        const seen = new Set<string>();
        onTick = () => { if (dad?.targetsMe()) seen.add(`${here.x},${here.z}`); };
        const fight = plan();
        expect(await fightFromCover(fight, log)).toBe('won');
        expect(fight.chosen).toEqual(["I'll be going now."]);
        expect(hitpoints).toBeLessThan(20);
        expect([...seen]).toEqual(['2903,3617', '2897,3617']);
        expect(worn.sort()).toEqual([...ARMOUR].sort());
        expect(pack).toContain('Staff of fire');
    });
    test('the armour is off and the staff wielded while the Strikes are cast', async () => {
        await fightFromCover(plan(), log);
        expect([...castIn]).toEqual(['Staff of fire']);
    });
    test('the weapon has its own style back, and none of the Strikes was cast in it', async () => {
        mode = 2;
        await fightFromCover(plan(), log);
        expect([...styles]).toEqual([0]);
        expect(mode).toBe(2);
    });
    test('the cover needs no prayer, and the module has its own back afterwards', async () => {
        await fightFromCover(plan(), log);
        expect(sustained.slice(1).every(pray => pray === null)).toBe(true);
        expect(QuestPrayerState.current).toEqual({ protect: 'melee', potions: 2 });
        expect(prayer).toEqual([]);
    });
    test('running out of runes puts the armour back on under Protect from Melee', async () => {
        onTick = () => { runes = Math.min(runes, 5); if (hitpoints < 112) runes = 0; };
        expect(await fightFromCover(plan(), log)).toBe('melee');
        expect(logs.some(line => line.includes('out of Strike runes'))).toBe(true);
        expect(prayer).toEqual(['protect from melee true']);
        expect(worn.sort()).toEqual([...ARMOUR].sort());
    });
    test('blows on the cover end the fight from there', async () => {
        onTick = () => { if (dad && dad.networkTile().x === DAD_STUCK.x + 1) health -= 5; };
        expect(await fightFromCover(plan(), log)).toBe('melee');
        expect(logs.some(line => line.includes('struck on the cover'))).toBe(true);
    });
    test('a Dad who takes no spell is set on the player again', async () => {
        owned = false;
        let revived = 0;
        const revive = async (): Promise<boolean> => { revived++; owned = true; dad = npc(1125, DAD_STUCK, 3, { faceEntity: 32768 + ME }); return true; };
        expect(await fightFromCover(plan({ revive }), log)).toBe('won');
        expect(revived).toBe(1);
    });
    test.each([
        ['in the arena', new Tile(2908, 3614, 0)],
        ['before the cover', DAD_STUCK]
    ])('an old Dad %s who takes no spell is left for the one the Exit brings, listed after him', async (_where, origin) => {
        refusers = [npc(1125, origin, 3, { index: 7 })];
        dad = null;
        let revived = 0;
        const outside = new Set<string>();
        onTick = () => { if (dad && !DAD_COVER.cover.equals(here)) outside.add(`${here.x},${here.z}`); };
        const revive = async (): Promise<boolean> => {
            revived++;
            stand({ x: 2916, z: 3628, level: 0 });
            dad = npc(1125, new Tile(2912, 3613, 0), 3, { faceEntity: 32768 + ME });
            return true;
        };
        expect(await fightFromCover(plan({ revive }), log)).toBe('won');
        expect(revived).toBe(1);
        expect([...outside]).toEqual([]);
    });
    test('a Dad who is gone is brought back, and one who stays gone leaves it to melee', async () => {
        dad = null;
        expect(await fightFromCover(plan({ revive: async () => { dad = npc(1125, DAD_START, 3); return true; } }), log)).toBe('won');
        dad = null;
        dialogue = 'none';
        expect(await fightFromCover(plan({ revive: async () => false }), log)).toBe('melee');
    });
    test('a troll nobody can bring back is left to melee once his respawn is overdue', async () => {
        dad = null;
        const began = tick;
        expect(await fightFromCover(plan(), log)).toBe('melee');
        expect(tick - began).toBeGreaterThan(100);
        expect(tick - began).toBeLessThan(300);
        expect(logs.some(line => line.includes('stays away'))).toBe(true);
    });
    test('a random event gets the bot at once', async () => {
        onTick = () => { if (hitpoints < 100) event = true; };
        expect(await fightFromCover(plan(), log)).toBe('yield');
        expect(worn).toEqual(['Staff of fire']);
        event = false;
        onTick = () => {};
        expect(await fightFromCover(plan(), log)).toBe('won');
        expect(worn.sort()).toEqual([...ARMOUR].sort());
    });
    test('what a random event left off goes back on before the melee, the bank or anything else', async () => {
        const arena = (): QuestSnapshot => ({
            journal: 'inProgress', inv: nameCounts(pack), worn: new Set(worn.map(name => name.toLowerCase())), noProgress: 0, bankCoins: 0,
            stage: TROLL_STAGE.STARTED, progress: { stage: TROLL_STAGE.STARTED, flags: new Set() },
            bank: nameCounts(['Rune longsword', 'Lobster']), bankKnown: true, tile: here, freeSlots: 10
        });
        const dressed = ['Dragon longsword', 'Rune platebody', 'Rune platelegs', 'Climbing boots'];
        worn = [...dressed];
        pack.push('Lobster');
        onTick = () => { if (hitpoints < 100) event = true; };
        expect(await fightFromCover(plan(), log)).toBe('yield');
        expect(worn).toEqual(['Staff of fire']);
        event = false;
        runes = 5;
        expect(canStrike(DAD_COVER)).toBe(false);

        const wear = decide(arena());
        expect(customName(wear)).toBe(`put ${dressed.join(', ')} back on`);
        if (wear.kind !== 'custom') return;
        event = true;
        await wear.run(log);
        expect(worn).toEqual(['Staff of fire']);
        event = false;
        await wear.run(log);
        expect(worn.sort()).toEqual([...dressed].sort());

        pack.push(...Array(4).fill('Lobster') as string[]);
        expect(customName(decide(arena()))).toBe('defeat Dad in the troll arena');
    });
    test('a guard met in melee is met dressed, though a random event came up as the last cover fight was won', async () => {
        const key = ITEM.CELL_KEY_1;
        const chain = (found: (action: string) => unknown) => {
            let op = '';
            const query = { name: () => query, within: () => query, where: () => query, action: (name: string) => { op = name; return query; }, nearest: () => found(op) };
            return query;
        };
        let dropped = false;
        const armedWith: string[][] = [];
        const twig = { index: 1126, interact: () => { armedWith.push([...worn]); dropped = true; return true; } };
        const drop = { interact: async () => { pack.push(key); return true; } };
        restore.push(
            stubProps(Npcs, { query: () => chain(op => op === 'Attack' ? twig : null) as unknown as ReturnType<typeof Npcs.query> }),
            stubProps(GroundItems, { query: () => chain(() => dropped ? drop : null) as unknown as ReturnType<typeof GroundItems.query> }),
            stubProps(Inventory, { contains: name => pack.includes(String(name)) }),
            stubProps(Prayer, { active: () => true })
        );
        const fight = plan();
        onTick = () => { if (hitpoints < 20) event = true; };
        expect(await fightFromCover({ ...fight, won: () => hitpoints < 20 }, log)).toBe('won');
        expect(worn).toEqual(['Staff of fire']);
        event = false;
        onTick = () => {};
        runes = 5;
        expect(await stealCellKey('Twig', key, new Tile(2833, 10078, 0), log)).toBe(true);
        expect(armedWith.map(gear => gear.sort())).toEqual([[...ARMOUR].sort()]);
    });
    test('a cover that never sees its troll is given up', async () => {
        const blind: TrollCover = { ...DAD_COVER, lures: [] };
        expect(await fightFromCover(plan({ at: blind }), log)).toBe('melee');
        expect(logs.some(line => line.includes('stays out of sight'))).toBe(true);
    });
});
