import { describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { ARROWS_WANTED, IKOV_NAME, IKOV_NPC, IKOV_OBJ, ROOTS_WANTED } from '#/bot/api/ai/quests/defs/ikov/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/ikov/index.js';
import { IKOV_STAGE } from '#/bot/api/ai/quests/defs/ikov/journal.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Game, PLAYER_FACE_BASE } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npc } from '#/bot/api/npcs/Npcs.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';

const ARROWS = IKOV_NAME.ICE_ARROWS.toLowerCase();

interface Held {
    inv?: [number, number][];
    bank?: [number, number][];
    invNames?: [string, number][];
    bankNames?: [string, number][];
    worn?: string[];
    tile?: { x: number; z: number; level: number };
    bankKnown?: boolean;
    bankCoins?: number;
}

function snap(stage: number, held: Held = {}): QuestSnapshot {
    const invIds = new Map(held.inv ?? []);
    const bankIds = new Map(held.bank ?? []);
    return {
        journal: stage === IKOV_STAGE.COMPLETE ? 'complete' : stage === IKOV_STAGE.NOT_STARTED ? 'notStarted' : 'inProgress',
        inv: new Map(held.invNames ?? []),
        invIds,
        worn: new Set(held.worn ?? []),
        wornIds: new Set<number>(),
        noProgress: 0,
        bankCoins: held.bankCoins ?? 5000,
        stage,
        bank: new Map(held.bankNames ?? []),
        bankIds,
        bankKnown: held.bankKnown ?? true,
        tile: held.tile ?? { x: 2677, z: 3406, level: 0 },
        freeSlots: 20
    };
}

/** Everything the surface legs produce, so a snapshot can start past them. */
const KIT: [number, number][] = [
    [IKOV_OBJ.LIT_CANDLE, 1],
    [IKOV_OBJ.TINDERBOX, 1],
    [IKOV_OBJ.KNIFE, 1],
    [IKOV_OBJ.YEW_SHORTBOW, 1],
    [IKOV_OBJ.PENDANT_LUCIEN, 1]
];

function label(step: QuestStep): string {
    return step.kind === 'custom' ? `custom:${step.name}` : step.kind;
}

describe('Temple of Ikov decide', () => {
    test('a resumed gate unlock removes worn armour before attempting the lava bridge', () => {
        const step = decide(snap(IKOV_STAGE.PULLED_LEVER, {
            bank: KIT,
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            worn: ['dragonhide body', 'boots of lightness']
        }));
        expect(label(step)).toBe('custom:remove equipment for the lava bridge');
    });

    test('an unloaded journal waits rather than restarting the quest', () => {
        const s = snap(IKOV_STAGE.NOT_STARTED);
        s.journal = 'unknown';
        expect(decide(s).kind).toBe('wait');
    });

    test('a complete journal is done', () => {
        expect(decide(snap(IKOV_STAGE.COMPLETE)).kind).toBe('done');
    });

    test('not started walks to Lucien at the inn', () => {
        const step = decide(snap(IKOV_STAGE.NOT_STARTED));
        expect(step.kind).toBe('talk');
        expect(step.kind === 'talk' && step.stop.npc).toBe('Lucien');
    });

    test('an unread bank is scanned before anything is judged missing', () => {
        expect(decide(snap(IKOV_STAGE.STARTED, { bankKnown: false })).kind).toBe('scanBank');
    });

    test('a lost pendant sends the bot back to Lucien for another', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, { bank: KIT.filter(([id]) => id !== IKOV_OBJ.PENDANT_LUCIEN) }));
        expect(step.kind).toBe('talk');
    });

    // Why: `obj_gettotal` counts the bank, so Lucien refuses to replace a pendant sitting in a booth. It has to be withdrawn instead.
    test('a banked pendant is withdrawn rather than begged for', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, { bank: KIT }));
        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items.some(i => i.id === IKOV_OBJ.PENDANT_LUCIEN)).toBe(true);
    });

    // Why: the Armoury sits on Ardougne's doorstep and the rest of the kit is a Catherby-Seers loop, so the axe is bought before the bot leaves.
    test('the axe is the first purchase', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, { inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]] }));
        expect(step.kind).toBe('buy');
        expect(step.kind === 'buy' && step.item).toBe(IKOV_NAME.IRON_AXE);
    });

    test('with an axe banked the tinderbox is next', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            bank: [[IKOV_OBJ.IRON_AXE, 1]]
        }));
        expect(step.kind === 'buy' && step.item).toBe(IKOV_NAME.TINDERBOX);
    });

    test('with a tinderbox banked the candle is next', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            bank: [[IKOV_OBJ.IRON_AXE, 1], [IKOV_OBJ.TINDERBOX, 1]]
        }));
        expect(step.kind === 'buy' && step.item).toBe(IKOV_NAME.CANDLE);
    });

    test('the bow chain starts at the yew once the candle is covered', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.IRON_AXE, 1]],
            bank: [[IKOV_OBJ.TINDERBOX, 1], [IKOV_OBJ.UNLIT_CANDLE, 1]]
        }));
        expect(label(step)).toBe('custom:chop a yew log');
    });

    test('with logs cut the chain moves on to the knife', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.IRON_AXE, 1], [IKOV_OBJ.YEW_LOGS, 1]],
            bank: [[IKOV_OBJ.TINDERBOX, 1], [IKOV_OBJ.UNLIT_CANDLE, 1]]
        }));
        expect(step.kind).toBe('grabGround');
        expect(step.kind === 'grabGround' && step.item).toBe(IKOV_NAME.KNIFE);
    });

    test('with logs and a knife the flax is next', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.YEW_LOGS, 1], [IKOV_OBJ.KNIFE, 1]],
            bank: [[IKOV_OBJ.TINDERBOX, 1], [IKOV_OBJ.UNLIT_CANDLE, 1]]
        }));
        expect(label(step)).toBe('custom:pick flax');
    });

    test('with a bow string spun the logs are fletched', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.YEW_LOGS, 1], [IKOV_OBJ.KNIFE, 1], [IKOV_OBJ.BOW_STRING, 1]],
            bank: [[IKOV_OBJ.TINDERBOX, 1], [IKOV_OBJ.UNLIT_CANDLE, 1]]
        }));
        expect(label(step)).toBe('custom:fletch a yew shortbow');
    });

    test('a stave and a string are strung together', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.UNSTRUNG_YEW_SHORTBOW, 1], [IKOV_OBJ.BOW_STRING, 1]],
            bank: [[IKOV_OBJ.TINDERBOX, 1], [IKOV_OBJ.UNLIT_CANDLE, 1]]
        }));
        expect(label(step)).toBe('custom:string the yew shortbow');
    });

    test('stage 10 at Edgeville withdraws the banked lit candle before fetching the boots', () => {
        const state = snap(IKOV_STAGE.STARTED, {
            tile: { x: 3094, z: 3491, level: 0 },
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.KNIFE, 1], [IKOV_OBJ.TINDERBOX, 1]],
            invNames: [['coins', 1000], ['tinderbox', 1], ['knife', 1], ['pendant of lucien', 1]],
            bank: [[IKOV_OBJ.LIT_CANDLE, 1], [IKOV_OBJ.YEW_SHORTBOW, 1]]
        });
        expect(decide(state)).toEqual({ kind: 'withdraw', items: [{ name: IKOV_NAME.LIT_CANDLE, id: IKOV_OBJ.LIT_CANDLE, qty: 1 }] });
        state.invIds = new Map([...state.invIds!, [IKOV_OBJ.LIT_CANDLE, 1]]);
        expect(label(decide(state))).toBe('custom:fetch the boots of lightness');
    });

    test('a banked unlit candle needs a tinderbox in the dungeon pack', () => {
        const state = snap(IKOV_STAGE.STARTED, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.KNIFE, 1]],
            bank: [[IKOV_OBJ.UNLIT_CANDLE, 1], [IKOV_OBJ.TINDERBOX, 1], [IKOV_OBJ.YEW_SHORTBOW, 1]]
        });
        const step = decide(state);
        expect(step.kind === 'withdraw' && step.items.map(item => item.id)).toEqual([IKOV_OBJ.UNLIT_CANDLE, IKOV_OBJ.TINDERBOX]);
    });

    test('a character who already owns a bow still sources a missing knife for the boots web', () => {
        const state = snap(IKOV_STAGE.STARTED, { inv: KIT.filter(([id]) => id !== IKOV_OBJ.KNIFE) });
        expect(decide(state)).toMatchObject({ kind: 'grabGround', item: IKOV_NAME.KNIFE });
    });

    test('the whole kit banked sends the bot down for the boots', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, { inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]], bank: KIT }));
        // Why: the pack is empty, so the candle and the knife are withdrawn before the descent.
        expect(step.kind).toBe('withdraw');
    });

    // Why: `fetchBoots` returns true for arriving in the boots room, a leg before it holds anything, so a step that
    // Why: chains straight on from it walks the gate check while standing in a pocket the ice-cavern half-plane covers.
    test('kit in the pack, boots unfound: the boots leg runs on its own', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, { inv: KIT, invNames: [['lit candle', 1], ['tinderbox', 1], ['knife', 1], ['pendant of lucien', 1]] }));
        expect(label(step)).toBe('custom:fetch the boots of lightness');
    });

    // Why: the bridge weighs the pack in grams and gives way at anything but negative, so the bow and the axe are banked before the bot goes underground.
    test('the axe and the bow are banked before the dungeon', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: KIT,
            invNames: [['lit candle', 1], ['knife', 1], ['iron axe', 1], ['yew shortbow', 1], ['lobster', 8]]
        }));
        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.keep).toContain('lobster');
        expect(step.kind === 'deposit' && step.keep).toContain('boots of lightness');
    });

    test('the bridge trim banks the axe once and leaves the unbankable toad alone', () => {
        const kit = KIT.filter(([id]) => id !== IKOV_OBJ.YEW_SHORTBOW);
        const state = snap(IKOV_STAGE.STARTED, {
            inv: [...kit, [2875, 1], [IKOV_OBJ.IRON_AXE, 1]],
            invNames: [['bloated toad', 1], ['iron axe', 1], ['pendant of lucien', 1], ['lit candle', 1], ['knife', 1], ['tinderbox', 1]],
            bank: [[IKOV_OBJ.YEW_SHORTBOW, 1]]
        });
        const step = decide(state);
        expect(step.kind === 'deposit' && step.keepIds).toContain(2875);
        state.inv.delete('iron axe');
        state.invIds = new Map([...kit, [2875, 1]]);
        expect(label(decide(state))).toBe('custom:fetch the boots of lightness');
    });

    test('a pack of nothing but the crossing kit is not trimmed', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: KIT,
            invNames: [['lit candle', 1], ['tinderbox', 1], ['knife', 1], ['pendant of lucien', 1], ['lobster', 8], ['coins', 1000]]
        }));
        expect(step.kind).not.toBe('deposit');
    });

    // Why: the south gate is untransmitted, so a session that has never stood past it plans for the lava crossing rather than for the chests.
    test('boots in hand but no arrows: the gate is unlocked before the chests', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, { inv: [...KIT, [IKOV_OBJ.BOOTS, 1]] }));
        expect(label(step)).toBe('custom:unlock the south gate');
    });

    // Why: the crossing gives way at any non-negative weight, so the leg that takes the lever carries no armour however much the bank holds.
    test('banked armour does not ride along on the crossing leg', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: [...KIT, [IKOV_OBJ.BOOTS, 1]],
            bankNames: [['studded body', 1], ['studded chaps', 1]]
        }));
        expect(label(step)).toBe('custom:unlock the south gate');
    });

    // Why: a banked pair read as "done", so nothing withdrew them, the gate check descended for a
    // second pair without a candle, and failed in 2ms forever, a failing step feeds no watchdog.
    test('boots in the bank are withdrawn, not descended for a second time', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, { inv: KIT, bank: [[IKOV_OBJ.BOOTS, 1]] }));
        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items.map(i => i.id)).toContain(IKOV_OBJ.BOOTS);
    });

    // Why: the candle cannot be bought underground, so the kit is sourced before the descent is
    // chosen, and that ordering is what keeps `fetchBoots` from being reached without one.
    test('the candle kit is bought before the descent is chosen', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: KIT.filter(([id]) => id !== IKOV_OBJ.LIT_CANDLE && id !== IKOV_OBJ.TINDERBOX)
        }));
        expect(step.kind).toBe('buy');
        expect(step.kind === 'buy' && step.item).toBe(IKOV_NAME.TINDERBOX);
    });

    test('arrows in hand at stage 10: the trap lever is next', () => {
        const step = decide(snap(IKOV_STAGE.STARTED, {
            inv: [...KIT, [IKOV_OBJ.BOOTS, 1]],
            invNames: [[ARROWS, ARROWS_WANTED]]
        }));
        expect(label(step)).toBe('custom:disarm and pull the trap lever');
    });

    test('arrows in hand past the lever: the Fire Warrior is next', () => {
        const step = decide(snap(IKOV_STAGE.PULLED_LEVER, {
            inv: [...KIT, [IKOV_OBJ.BOOTS, 1]],
            invNames: [[ARROWS, ARROWS_WANTED]]
        }));
        expect(label(step)).toBe('custom:shoot the Fire Warrior of Lesarkus');
    });

    test('a banked bow is withdrawn before the Fire Warrior', () => {
        const step = decide(snap(IKOV_STAGE.PULLED_LEVER, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.BOOTS, 1]],
            bank: [[IKOV_OBJ.YEW_SHORTBOW, 1]],
            invNames: [[ARROWS, ARROWS_WANTED]]
        }));
        expect(step.kind).toBe('withdraw');
    });

    test('takes the strung magic shortbow to the warrior with low Fletching', () => {
        const state = snap(IKOV_STAGE.PULLED_LEVER, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.BOOTS, 1], [72, 1]],
            bank: [[861, 1]],
            invNames: [[ARROWS, ARROWS_WANTED]]
        });
        state.ranged = 50;
        expect(decide(state, 1)).toEqual({ kind: 'withdraw', items: [{ name: 'Magic shortbow', id: 861, qty: 1 }] });
        expect(decide({ ...state, ranged: 40 }, 1)).toEqual({ kind: 'wait', reason: 'need Ranged 50 to wield Magic shortbow' });
        state.wornIds = new Set([861]);
        expect(label(decide(state, 1))).toBe('custom:shoot the Fire Warrior of Lesarkus');
    });

    const atTheDoor = (levels: Partial<QuestSnapshot>): QuestStep => decide({
        ...snap(IKOV_STAGE.PULLED_LEVER, {
            inv: [...KIT, [IKOV_OBJ.BOOTS, 1]],
            invNames: [[ARROWS, ARROWS_WANTED]],
            bankNames: [[IKOV_NAME.LOBSTER.toLowerCase(), 40]]
        }),
        attack: 40, strength: 40, defence: 40, magic: 1, ranged: 40, hitpoints: 45, freeSlots: 25, ...levels
    });

    // Why: at Ranged 40 he takes 64 shots to bring down, which is 48 blasts of up to 8.
    test('the food the Fire Warrior takes is worked out from the Ranged level', () => {
        const need = (levels: Partial<QuestSnapshot>): number => {
            const step = atTheDoor(levels);
            return step.kind === 'withdraw' && step.items[0]!.name === IKOV_NAME.LOBSTER ? step.items[0]!.qty : 0;
        };
        expect(need({})).toBeGreaterThan(12);
        expect(need({ ranged: 60 })).toBeLessThan(need({}));
        expect(need({ ranged: 60 })).toBeGreaterThan(4);
    });

    test('Protect from Magic takes an account to the Fire Warrior with no food', () => {
        expect(label(atTheDoor({ prayerLevel: 37, prayer: 37 }))).toBe('custom:shoot the Fire Warrior of Lesarkus');
        expect(atTheDoor({ prayerLevel: 37, prayer: 0 }).kind).toBe('withdraw');
        expect(atTheDoor({ prayerLevel: 36, prayer: 36 }).kind).toBe('withdraw');
    });

    test('an account no pack of food carries is told what does', () => {
        const step = atTheDoor({ defence: 1, hitpoints: 25 });
        expect(step.kind === 'wait' && step.reason).toContain('Prayer 37');
    });

    test('food in the pack goes straight to the Fire Warrior', () => {
        const step = decide(snap(IKOV_STAGE.PULLED_LEVER, {
            inv: [...KIT, [IKOV_OBJ.BOOTS, 1]],
            invNames: [[ARROWS, ARROWS_WANTED], [IKOV_NAME.LOBSTER.toLowerCase(), 4]],
            bankNames: [[IKOV_NAME.LOBSTER.toLowerCase(), 20]]
        }));
        expect(label(step)).toBe('custom:shoot the Fire Warrior of Lesarkus');
    });

    // Why: the candle only lights the stairs to the boots, so demanding one after they are found sends the bot shopping mid-dungeon.
    test('boots in hand stop the candle being part of the kit', () => {
        const step = decide(snap(IKOV_STAGE.PULLED_LEVER, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.BOOTS, 1], [IKOV_OBJ.YEW_SHORTBOW, 1]],
            invNames: [[ARROWS, ARROWS_WANTED]]
        }));
        expect(label(step)).toBe('custom:shoot the Fire Warrior of Lesarkus');
    });

    test('the warrior down sends the bot to Winelda', () => {
        const step = decide(snap(IKOV_STAGE.KILLED_WARRIOR, { inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]] }));
        expect(label(step)).toBe('custom:ask Winelda for the ferry across the lava');
    });

    // Why: with money in the bank an axeless bot buys one first, so the farm itself is only reachable once it is both unarmed and broke.
    test('Winelda asked and no roots: the hobgoblin farm runs', () => {
        const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            invNames: [[IKOV_NAME.LOBSTER.toLowerCase(), 6]],
            bankCoins: 0
        }));
        expect(label(step)).toBe(`custom:farm limpwurt roots (0/${ROOTS_WANTED})`);
    });

    test.each([
        { who: 'an unarmed one, though the armed one is nearer', onTheAccount: false, hit: IKOV_NPC.HOBGOBLIN_UNARMED },
        { who: 'the armed one once it comes for the account', onTheAccount: true, hit: IKOV_NPC.HOBGOBLIN_ARMED }
    ])('the farm hits $who', async ({ onTheAccount, hit }) => {
        const camp = [
            { id: IKOV_NPC.HOBGOBLIN_ARMED, distance: 2, faceEntity: onTheAccount ? PLAYER_FACE_BASE + 1 : -1 },
            { id: IKOV_NPC.HOBGOBLIN_UNARMED, distance: 6, faceEntity: -1 }
        ].map((hob, index) => ({ ...hob, index, name: 'Hobgoblin', tile: { x: 2909, z: 3294, level: 0 }, level: 28, size: 1, ops: ['Attack'], anim: -1, inCombat: false, health: 0, totalHealth: 0 }));
        const struck: number[] = [];
        spyOn(reader, 'npcs').mockReturnValue(camp as never);
        spyOn(reader, 'groundItems').mockReturnValue([]);
        spyOn(reader, 'selfSlot').mockReturnValue(1);
        spyOn(Reachability, 'canReach').mockReturnValue(true);
        spyOn(Inventory, 'free').mockReturnValue(20);
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true as never);
        spyOn(Npc.prototype, 'interact').mockImplementation(async function (this: Npc) { struck.push(this.id); return false; });
        try {
            const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
                inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]], invNames: [[IKOV_NAME.LOBSTER.toLowerCase(), 6]], bankCoins: 0
            }));
            expect(step.kind === 'custom' && await step.run(() => {})).toBe(false);
            expect(struck).toEqual([hit]);
        } finally {
            mock.restore();
        }
    });

    // Why: the crossing kit leaves the bot bare-handed, and the farm is a hundred-odd hobgoblins.
    test('a banked axe is withdrawn and wielded before the farm', () => {
        const banked = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            bank: [[IKOV_OBJ.IRON_AXE, 1]]
        }));
        expect(banked.kind).toBe('withdraw');
        const held = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.IRON_AXE, 1]]
        }));
        expect(held.kind).toBe('equip');
        expect(held.kind === 'equip' && held.item).toBe(IKOV_NAME.IRON_AXE);
    });

    test('the best armour and weapon the account may wear are put on for the farm', () => {
        const MITHRIL_SCIMITAR = 1329;
        const RUNE_SCIMITAR = 1333;
        const state = {
            ...snap(IKOV_STAGE.SPOKEN_WINELDA, { inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]], bank: [[MITHRIL_SCIMITAR, 1], [RUNE_SCIMITAR, 1]] }),
            attack: 30
        };
        expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ id: MITHRIL_SCIMITAR }] });
        expect(decide({ ...state, attack: 40 })).toMatchObject({ kind: 'withdraw', items: [{ id: RUNE_SCIMITAR }] });
    });

    // Why: a run resumed past the sourcing leg never bought the axe it would have banked, and Aemad sells one for pocket change.
    test('a bot resumed at the ferry with no axe buys one from Aemad', () => {
        const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, { inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]] }));
        expect(step.kind).toBe('buy');
        expect(step.kind === 'buy' && step.item).toBe(IKOV_NAME.IRON_AXE);
        expect(step.kind === 'buy' && step.shop.npc).toBe('Aemad');
    });

    // Why: the engine's food float is provisioned once, and this grind outlasts it, the last live run starved at the camp and dropped the kit on the floor.
    test('an empty larder is restocked before the farm', () => {
        const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            bankNames: [[IKOV_NAME.LOBSTER.toLowerCase(), 10]],
            bankCoins: 0
        }));
        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0].name).toBe(IKOV_NAME.LOBSTER);
    });

    test('a stocked pack keeps the farm running', () => {
        const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            invNames: [[IKOV_NAME.LOBSTER.toLowerCase(), 6]],
            bankNames: [[IKOV_NAME.LOBSTER.toLowerCase(), 10]],
            bankCoins: 0
        }));
        expect(label(step)).toBe(`custom:farm limpwurt roots (0/${ROOTS_WANTED})`);
    });

    // Why: hobgoblins are aggressive, so a bot that stops fighting with nothing to eat dies where it stands.
    test('no food anywhere leaves the camp rather than fighting on', () => {
        const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            tile: { x: 2911, z: 3284, level: 0 },
            bankCoins: 0
        }));
        expect(label(step)).toBe('custom:leave the hobgoblin camp');
    });

    test('at the retreat Kansas draws banked sharks and resumes farming with its four roots', () => {
        const state = snap(IKOV_STAGE.SPOKEN_WINELDA, {
            tile: { x: 2933, z: 3320, level: 0 },
            inv: [[IKOV_OBJ.LIMPWURT_ROOT, 4]], bank: [[IKOV_OBJ.LIMPWURT_ROOT, 1]],
            worn: ['pendant of lucien', 'rune longsword', 'boots of lightness', 'dragon vambraces'],
            bankNames: [['shark', 949], ['swordfish', 707]], bankCoins: 1765506
        });
        state.wornIds = new Set([86, 1303, 1065, 89]);
        const worn = spyOn(reader, 'equipment').mockReturnValue([
            { id: 1303, slot: 3, name: 'Rune longsword', count: 1, comId: 0, ops: ['Remove'] }
        ]);
        try {
            expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Shark', qty: 10 }] });
            expect(label(decide({ ...state, inv: new Map([['shark', 3], ['swordfish', 2]]) }))).toBe('custom:farm limpwurt roots (5/20)');
            expect(decide({ ...state, bank: new Map() })).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Lobster', count: 10 }] });
        } finally {
            worn.mockRestore();
        }
    });

    // Why: twenty unstackable roots plus coins and food fill the pack, so the withdraw cannot land on a pack still holding the dungeon kit.
    test('the dungeon kit is banked before the roots are withdrawn', () => {
        const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.IRON_AXE, 1]],
            invNames: [['pendant of lucien', 1], ['knife', 1], ['lit candle', 1], ['iron axe', 1]],
            bank: [[IKOV_OBJ.LIMPWURT_ROOT, ROOTS_WANTED]]
        }));
        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.keep).toContain('limpwurt root');
    });

    test('banking a batch of roots keeps the unbankable toad', () => {
        const state = snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [2875, 1], [379, 8], [IKOV_OBJ.LIMPWURT_ROOT, 16]],
            invNames: [['bloated toad', 1], ['lobster', 8], ['limpwurt root', 16], ['pendant of lucien', 1]],
            bankCoins: 0
        });
        state.freeSlots = 2;
        const step = decide(state);
        expect(step.kind === 'deposit' && step.keepIds).toContain(2875);
    });

    test('roots banked are withdrawn before the hand-over', () => {
        const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            bank: [[IKOV_OBJ.LIMPWURT_ROOT, ROOTS_WANTED]]
        }));
        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0].qty).toBe(ROOTS_WANTED);
    });

    test('roots in the pack pay Winelda', () => {
        const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1], [IKOV_OBJ.LIMPWURT_ROOT, ROOTS_WANTED]]
        }));
        expect(label(step)).toBe('custom:pay Winelda her twenty limpwurt roots');
    });

    // Why: the farm's own lobsters are what fill the pack, and a twenty-root withdraw into nineteen free slots retries until the watchdog gives up.
    test('the farm food is banked before the twenty roots are drawn', () => {
        const step = decide(snap(IKOV_STAGE.SPOKEN_WINELDA, {
            inv: [[IKOV_OBJ.PENDANT_LUCIEN, 1]],
            invNames: [['pendant of lucien', 1], [IKOV_NAME.LOBSTER.toLowerCase(), 15]],
            bank: [[IKOV_OBJ.LIMPWURT_ROOT, ROOTS_WANTED]],
            bankNames: [[IKOV_NAME.LOBSTER.toLowerCase(), 40]]
        }));
        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.keep).not.toContain(IKOV_NAME.LOBSTER.toLowerCase());
    });

    // Why: past the ferry the roots are gone, and re-reading them as missing would send the bot back to the hobgoblins forever.
    test('the spent roots never re-open the farm', () => {
        const step = decide(snap(IKOV_STAGE.PAID_WINELDA, { inv: [] }));
        expect(label(step)).toBe('custom:join the Guardians of Armadyl');
    });

    test('resuming past the ferry with an unread bank continues on the far side', () => {
        expect(label(decide(snap(IKOV_STAGE.PAID_WINELDA, { bankKnown: false })))).toBe('custom:join the Guardians of Armadyl');
        const inside = { x: 2643, z: 9897, level: 0 };
        expect(label(decide(snap(IKOV_STAGE.HELPING_ARMADYL, { bankKnown: false, tile: inside })))).toBe('custom:leave the temple');
    });

    test('the guardians joined ends in Lucien, by way of a bank only for an account that needs one', () => {
        const SWORD = 1277;
        const surface = (level: number, wornIds: number[] = []): QuestSnapshot => ({
            ...snap(IKOV_STAGE.HELPING_ARMADYL, {
                inv: [[IKOV_OBJ.PENDANT_ARMADYL, 1]],
                bank: [[SWORD, 1]],
                bankNames: [['bronze sword', 1], [IKOV_NAME.LOBSTER.toLowerCase(), 28]]
            }),
            attack: level, strength: level, defence: level, magic: 1, hitpoints: level + 9, wornIds: new Set(wornIds)
        });
        expect(label(decide(snap(IKOV_STAGE.HELPING_ARMADYL, { inv: [[IKOV_OBJ.PENDANT_ARMADYL, 1]] })))).toBe('custom:banish Lucien');
        expect(label(decide(surface(60)))).toBe('custom:banish Lucien');
        expect(decide(surface(5))).toMatchObject({ kind: 'withdraw', items: [{ id: SWORD }] });
        expect(decide(surface(5, [SWORD]))).toMatchObject({ kind: 'withdraw', items: [{ name: IKOV_NAME.LOBSTER }] });
    });

    // Why: past the ferry there is no walking back to Lucien, so a missing pendant must not become a talk step.
    test('a missing pendant on the far side of the lava does not walk back to Lucien', () => {
        const step = decide(snap(IKOV_STAGE.PAID_WINELDA, { tile: { x: 2664, z: 9876, level: 0 } }));
        expect(label(step)).toBe('custom:join the Guardians of Armadyl');
    });

    test('worn arrows count as secured', () => {
        const step = decide(snap(IKOV_STAGE.PULLED_LEVER, {
            inv: [...KIT, [IKOV_OBJ.BOOTS, 1]],
            worn: [ARROWS]
        }));
        expect(label(step)).toBe('custom:shoot the Fire Warrior of Lesarkus');
    });
});
