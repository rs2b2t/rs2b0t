import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { QUESTS } from '#/bot/api/ai/quests/data/quests.js';
import { QUEST_DEFS, defById } from '#/bot/api/ai/quests/defs/index.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Game } from '#/bot/api/game/Game.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { HERO_ID, HERO_NPC, HERO_TILE } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { HeroConfig, resetHeroGangCache } from '#/bot/api/ai/quests/defs/heroquest/config.js';
import { decide, heroquest, inSealedPocket } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/journal.js';
import { HeroHandoffState, MEETINGS_BEFORE_SECOND_KILL, resetHeroHandoffState } from '#/bot/api/ai/quests/defs/heroquest/partner.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { ArravConfig } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { heroSnapshot } from './heroquest-snapshot.fixture.js';

// Why: the quest keeps a coin float for the 30gp ferry, so every snapshot carries one, a test that
// leaves the pack empty gets the withdrawal rather than the branch it is asking about.
function snap(over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    const stage = over.stage ?? HERO_STAGE.STARTED;
    return heroSnapshot({
        stage,
        progress: { stage, flags: new Set() },
        // Why: twice the Guard dogs' level and over, so only a test that asks about their food owes any.
        combatLevel: 100,
        ...over,
        invIds: new Map([[HERO_ID.COINS, 5_000], ...(over.invIds ?? [])])
    });
}

function withGang(gang: 'phoenix' | 'blackarm'): void {
    ArravConfig.gang = gang;
    resetHeroGangCache();
}

/** Every piece the Black Arm disguise and the Phoenix snipe kit need, so a test can skip past them. */
function kitted(gang: 'phoenix' | 'blackarm'): Map<number, number> {
    return gang === 'blackarm'
        ? new Map([[HERO_ID.BLACK_PLATEBODY, 1], [HERO_ID.BLACK_PLATELEGS, 1], [HERO_ID.BLACK_FULL_HELM, 1]])
        : new Map([[HERO_ID.OAK_LONGBOW, 1], [HERO_ID.STEEL_ARROW, 150]]);
}

afterEach(() => {
    ArravConfig.gang = 'random';
    HeroConfig.partner = '';
    HeroConfig.partnerStage = undefined;
    HeroConfig.partnerHasKey = undefined;
    resetHeroGangCache();
    resetHeroHandoffState();
});

// Why: `no path to (2793,3180,0): unreachable without 30x Coins` is the failure in full, the Ardougne
// ferry is 30 coins and the pathfinder refuses the route without them in the pack.
describe("hero's quest coin float", () => {
    test('an empty pack withdraws before anything else', () => {
        withGang('blackarm');
        const step = decide(snap({ invIds: new Map([[HERO_ID.COINS, 0]]), stage: HERO_STAGE.BLACKARM_SPOKEN }));
        expect(step).toMatchObject({ kind: 'withdraw' });
    });

    test('a float already carried is left alone', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        expect(decide(snap({ stage: HERO_STAGE.BLACKARM_SPOKEN }))).not.toMatchObject({ kind: 'withdraw' });
    });

    // Why: a float restored on every pass costs a bank trip after every shop, so the mark is low.
    test('the change left after a purchase is enough', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.BLACKARM_SPOKEN,
            invIds: new Map([[HERO_ID.COINS, 660]])
        }));
        expect(step).not.toMatchObject({ kind: 'withdraw' });
    });

    test('an empty bank does not send the bot to a booth for nothing', () => {
        withGang('blackarm');
        const step = decide(snap({ invIds: new Map([[HERO_ID.COINS, 0]]), bankCoins: 0, stage: HERO_STAGE.BLACKARM_SPOKEN }));
        expect(step).not.toMatchObject({ kind: 'withdraw' });
    });
});

describe("hero's quest decide", () => {
    test('an unloaded journal waits rather than restarting a finished quest', () => {
        expect(decide(snap({ journal: 'unknown' }))).toMatchObject({ kind: 'wait' });
    });

    test('a green journal is done', () => {
        expect(decide(snap({ journal: 'complete' }))).toMatchObject({ kind: 'done' });
    });

    test('an unreadable stage waits', () => {
        expect(decide(snap({ stage: undefined, progress: undefined }))).toMatchObject({ kind: 'wait' });
    });

    // Why: ownsInventory skips the engine's provisioning, so nothing else opens a booth and a banked
    // armband, feather or eel stays invisible until the module asks for one read.
    test('an unread bank is scanned before anything else is decided', () => {
        expect(decide(snap({ bankKnown: false }))).toMatchObject({ kind: 'scanBank' });
    });

    test('a not-started quest applies to Achietties', () => {
        const step = decide(snap({ stage: HERO_STAGE.NOT_STARTED, progress: { stage: 0, flags: new Set() } }));
        expect(step).toMatchObject({ kind: 'custom' });
    });

    test('without a partner a kitted Phoenix waits for the spare key', () => {
        const step = decide(snap({
            stage: HERO_STAGE.PHOENIX_CHARLIE,
            wornIds: new Set([HERO_ID.OAK_LONGBOW, HERO_ID.STEEL_ARROW])
        }));
        expect(step).toMatchObject({ kind: 'wait' });
        expect((step as { reason: string }).reason).toContain('heroPartner');
    });
});

describe("hero's quest hand-in", () => {
    function ready(over: Partial<QuestSnapshot> = {}): QuestSnapshot {
        return snap({
            stage: HERO_STAGE.BLACKARM_ARMBAND,
            invIds: new Map([
                [HERO_ID.ARMBAND, 1],
                [HERO_ID.FEATHER, 1],
                [HERO_ID.LAVA_EEL, 1]
            ]),
            ...over
        });
    }

    test('all three carried hands them to Achietties', () => {
        withGang('blackarm');
        expect(decide(ready())).toMatchObject({ kind: 'custom' });
    });

    // Why: `~send_quest_complete` reads inv_total, so a banked feather is not a carried one.
    test('a banked feather is withdrawn rather than handed in', () => {
        withGang('blackarm');
        const step = decide(ready({
            invIds: new Map([[HERO_ID.ARMBAND, 1], [HERO_ID.LAVA_EEL, 1]]),
            bankIds: new Map([[HERO_ID.FEATHER, 1]])
        }));
        expect(step).toMatchObject({ kind: 'withdraw' });
    });

    test('with the armband but no eel the eel chain runs first', () => {
        withGang('blackarm');
        const step = decide(snap({
            stage: HERO_STAGE.BLACKARM_ARMBAND,
            invIds: new Map([[HERO_ID.ARMBAND, 1], [HERO_ID.FEATHER, 1]])
        }));
        expect(step).not.toMatchObject({ kind: 'done' });
        expect(JSON.stringify(step)).not.toContain('Achietties');
    });
});

describe("hero's quest gang branches", () => {
    test('the Black Arm bot buys its disguise before crossing to Brimhaven', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        const step = decide(snap({ stage: HERO_STAGE.BLACKARM_SPOKEN }));
        expect((step as { name: string }).name).toContain('Black platebody');
    });

    test('the Phoenix bot buys a bow before crossing to Brimhaven', () => {
        withGang('phoenix');
        HeroConfig.partner = 'rival';
        const step = decide(snap({ stage: HERO_STAGE.PHOENIX_SPOKEN }));
        expect((step as { name: string }).name).toContain('Oak longbow');
    });

    test('a kitted Black Arm bot goes for the hideout password', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        const step = decide(snap({ stage: HERO_STAGE.BLACKARM_SPOKEN, invIds: kitted('blackarm') }));
        expect(step).toMatchObject({ kind: 'custom' });
    });

    test('Black Arm resumes the lure after a restart when Phoenix already has the key', () => {
        HeroConfig.partner = 'Zarldaer';
        HeroConfig.partnerStage = HERO_STAGE.PHOENIX_CHARLIE;
        HeroConfig.partnerHasKey = true;
        expect(decide(snap({ stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN }))).toMatchObject({
            kind: 'custom', name: 'lure Grip to the arrow slit for the rival'
        });
    });

    test('Black Arm uses a banked spare before asking Grip for a duplicate', () => {
        HeroConfig.partner = 'Zarldaer';
        const state = { stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN, bankIds: new Map([[1586, 1]]) };
        expect(decide(snap(state))).toMatchObject({ kind: 'withdraw', items: [{ id: 1586, qty: 1 }] });
        HeroConfig.partnerHasKey = true;
        expect(decide(snap(state))).toMatchObject({ name: 'lure Grip to the arrow slit for the rival' });
    });

    test('the keyring takes priority over handing out a second spare', () => {
        HeroConfig.partner = 'Zarldaer';
        const state = { stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN, invIds: new Map([[1586, 1]]) };
        expect(decide(snap({ ...state, bankIds: new Map([[1588, 1]]) }))).toMatchObject({ kind: 'withdraw', items: [{ id: 1588 }] });
        state.invIds.set(1588, 1);
        expect(decide(snap(state))).toMatchObject({ name: 'open the treasure room and the chest' });
    });

    test('the Black Arm bot hands the spare key over the moment Grip gives it', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN,
            invIds: new Map([...kitted('blackarm'), [HERO_ID.MISC_KEY, 1]])
        }));
        expect((step as { name: string }).name).toContain('give-key');
        expect(step).toMatchObject({ cooperative: true });
    });

    // Why: the key is only useful with a bow worn, and fetching one afterwards starts in Brimhaven.
    test('a carried bow is worn before the key is asked for', () => {
        withGang('phoenix');
        HeroConfig.partner = 'rival';
        const step = decide(snap({ stage: HERO_STAGE.PHOENIX_CHARLIE, invIds: kitted('phoenix') }));
        expect(step).toMatchObject({ kind: 'equip' });
    });

    test('leaves the kitchen once and then withdraws arrows from the restaurant side', () => {
        withGang('phoenix');
        HeroConfig.partner = 'rival';
        const state = {
            stage: HERO_STAGE.PHOENIX_CHARLIE, wornIds: new Set([HERO_ID.OAK_LONGBOW]),
            bankIds: new Map([[HERO_ID.STEEL_ARROW, 200]])
        };
        expect(decide(snap({ ...state, tile: { x: 2788, z: 3190, level: 0 } }))).toMatchObject({
            kind: 'custom', name: 'leave the sealed Brimhaven pocket'
        });
        expect(decide(snap({ ...state, tile: { x: 2788, z: 3189, level: 0 } }))).toMatchObject({
            kind: 'withdraw', items: [{ id: HERO_ID.STEEL_ARROW }]
        });
    });

    test('Phoenix withdraws its banked key before asking the rival for another', () => {
        HeroConfig.partner = 'rival';
        const state = {
            stage: HERO_STAGE.PHOENIX_CHARLIE,
            wornIds: new Set([HERO_ID.OAK_LONGBOW, HERO_ID.STEEL_ARROW]),
            bankIds: new Map([[HERO_ID.MISC_KEY, 1], [HERO_ID.CANDLESTICK, 1]])
        };
        expect(decide(snap({ ...state, tile: { x: 2793, z: 3180, level: 0 } }))).toMatchObject({
            kind: 'withdraw', items: [{ id: HERO_ID.MISC_KEY, qty: 1 }]
        });
        expect(decide(snap({ ...state, tile: { x: 2788, z: 3190, level: 0 } }))).toMatchObject({
            kind: 'custom', name: 'leave the sealed Brimhaven pocket'
        });
    });

    test('a kitted Phoenix bot waits for that key before it walks to the slit', () => {
        withGang('phoenix');
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.PHOENIX_CHARLIE,
            wornIds: new Set([HERO_ID.OAK_LONGBOW, HERO_ID.STEEL_ARROW])
        }));
        expect((step as { name: string }).name).toContain('take-key');
    });

    test('holding the key, the Phoenix bot goes to the arrow slit', () => {
        withGang('phoenix');
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.PHOENIX_CHARLIE,
            invIds: new Map([...kitted('phoenix'), [HERO_ID.MISC_KEY, 1]]),
            wornIds: new Set([HERO_ID.OAK_LONGBOW, HERO_ID.STEEL_ARROW])
        }));
        expect((step as { name: string }).name).toContain('arrow slit');
    });

    // Why: the rival follows him to the mansion once the key has moved, so the food is fetched before the trade.
    test('food for the Guard dogs comes before the key and before the arrow slit', () => {
        withGang('phoenix');
        HeroConfig.partner = 'rival';
        const weak = {
            stage: HERO_STAGE.PHOENIX_CHARLIE,
            combatLevel: 60,
            bank: new Map([[(QuestFood.name ?? 'Lobster').toLowerCase(), 50]]),
            wornIds: new Set([HERO_ID.OAK_LONGBOW, HERO_ID.STEEL_ARROW])
        };
        const draw = { kind: 'withdraw', items: [{ name: QuestFood.name ?? 'Lobster', qty: 8 }] };
        expect(decide(snap(weak))).toMatchObject(draw);
        expect(decide(snap({ ...weak, invIds: new Map([[HERO_ID.MISC_KEY, 1]]) }))).toMatchObject(draw);
    });

    // Why: the chest hands over two, one of which is the rival's payment.
    test('two candlesticks means one is owed to the rival', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.BLACKARM_LOOTED,
            invIds: new Map([[HERO_ID.CANDLESTICK, 2]])
        }));
        expect((step as { name: string }).name).toContain('give-candlestick');
    });

    test('a Phoenix bot whose kill helped nobody shoots Grip again after empty meetings', () => {
        withGang('phoenix');
        HeroConfig.partner = 'rival';
        const killed = snap({
            stage: HERO_STAGE.PHOENIX_KILLED_GRIP,
            invIds: new Map([[HERO_ID.MISC_KEY, 1]]),
            wornIds: new Set([HERO_ID.OAK_LONGBOW, HERO_ID.STEEL_ARROW])
        });
        expect((decide(killed) as { name: string }).name).toContain('take-candlestick');
        HeroHandoffState.emptyMeetings = MEETINGS_BEFORE_SECOND_KILL;
        expect((decide(killed) as { name: string }).name).toContain('shoot Grip again');
        const bowless = snap({ stage: HERO_STAGE.PHOENIX_KILLED_GRIP, invIds: new Map([[HERO_ID.MISC_KEY, 1]]) });
        expect((decide(bowless) as { name: string }).name).toContain('Oak longbow');
    });

    test('lost candlesticks are looted again', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        const step = decide(snap({ stage: HERO_STAGE.BLACKARM_LOOTED, invIds: new Map([[HERO_ID.GRIP_KEYS, 1]]) }));
        expect((step as { name: string }).name).toContain('chest');
    });

    // Why: Grip and the chest both count the bank, so neither hands out another while one lies there.
    test('a banked key or candlestick is drawn before Grip or the chest is asked', () => {
        HeroConfig.partner = 'rival';
        const drawn = (gang: 'phoenix' | 'blackarm', stage: number, id: number, banked: number) => {
            withGang(gang);
            const step = decide(snap({ stage, bankIds: new Map([[id, banked]]) }));
            return step.kind === 'withdraw' ? step.items.map(item => [item.id, item.qty]) : step.kind;
        };
        expect(drawn('blackarm', HERO_STAGE.BLACKARM_PAPERS_GIVEN, HERO_ID.MISC_KEY, 1)).toEqual([[HERO_ID.MISC_KEY, 1]]);
        expect(drawn('phoenix', HERO_STAGE.PHOENIX_CHARLIE, HERO_ID.MISC_KEY, 1)).toEqual([[HERO_ID.MISC_KEY, 1]]);
        expect(drawn('blackarm', HERO_STAGE.BLACKARM_LOOTED, HERO_ID.CANDLESTICK, 2)).toEqual([[HERO_ID.CANDLESTICK, 2]]);
        expect(drawn('phoenix', HERO_STAGE.PHOENIX_KILLED_GRIP, HERO_ID.CANDLESTICK, 1)).toEqual([[HERO_ID.CANDLESTICK, 1]]);
    });

    test('one candlestick left goes to Katrine', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.BLACKARM_LOOTED,
            invIds: new Map([[HERO_ID.CANDLESTICK, 1]])
        }));
        expect((step as { name: string }).name).toContain('Katrine');
    });
});

describe("Hero's Quest after the candlestick trade", () => {
    test.each([
        { stage: HERO_STAGE.BLACKARM_ARMBAND, partner: 'New York', npc: 'Katrine' },
        { stage: HERO_STAGE.BLACKARM_ARMBAND, partner: '', npc: 'Katrine' },
        { stage: HERO_STAGE.PHOENIX_ARMBAND, partner: '', npc: 'Straven' }
    ])('reclaims a lost armband from $npc at stage $stage with partner "$partner"', async ({ stage, partner, npc }) => {
        HeroConfig.partner = partner;
        const tile = stage === HERO_STAGE.BLACKARM_ARMBAND ? { x: 3012, z: 3355, level: 0 } : { x: 3246, z: 9780, level: 0 };
        const invIds = new Map<number, number>([[HERO_ID.COINS, 10_000]]);
        const step = decide(snap({ stage, tile, invIds }));
        expect(step).toMatchObject({ kind: 'custom' });
        if (step.kind !== 'custom') throw new Error('expected armband recovery');
        expect(step.cooperative).toBeFalsy();
        try {
            spyOn(Game, 'tile').mockReturnValue(tile);
            spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
            spyOn(Inventory, 'countById').mockImplementation(id => invIds.get(id) ?? 0);
            spyOn(Reach, 'npcDialog').mockImplementation(async ({ name }) => {
                expect(name).toBe(npc);
                invIds.set(HERO_ID.ARMBAND, 1);
                return 'done';
            });
            expect(await step.run(() => {})).toBe(true);
            expect(invIds.get(HERO_ID.ARMBAND)).toBe(1);
        } finally {
            mock.restore();
        }
    });

    test.each([
        { setting: 'phoenix', stage: HERO_STAGE.BLACKARM_LOOTED, name: 'give Katrine the candlestick' },
        { setting: 'blackarm', stage: HERO_STAGE.PHOENIX_KILLED_GRIP, name: 'give Straven the candlestick' }
    ] as const)('overrides the $setting setting at stage $stage to $name', ({ setting, stage, name }) => {
        withGang(setting);
        HeroConfig.partner = 'rival';
        const step = decide(snap({ stage, invIds: new Map([[HERO_ID.CANDLESTICK, 1], [HERO_ID.MISC_KEY, 1]]) }));
        expect(step).toMatchObject({ kind: 'custom', name });
    });

    test.each([
        { stage: HERO_STAGE.PHOENIX_KILLED_GRIP, held: 0, banked: 1, qty: 1 },
        { stage: HERO_STAGE.BLACKARM_LOOTED, held: 0, banked: 2, qty: 2 },
        { stage: HERO_STAGE.BLACKARM_LOOTED, held: 1, banked: 1, qty: 1 }
    ])('withdraws the missing candlesticks at stage $stage with $held carried and $banked banked', ({ stage, held, banked, qty }) => {
        HeroConfig.partner = 'rival';
        const step = decide(snap({ stage, invIds: new Map([[HERO_ID.CANDLESTICK, held]]), bankIds: new Map([[HERO_ID.CANDLESTICK, banked]]) }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: HERO_ID.CANDLESTICK, qty }] });
    });

    test('a banked armband advances to final hand-in even when the journal still describes the trade', () => {
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.PHOENIX_KILLED_GRIP,
            bankIds: new Map([[HERO_ID.ARMBAND, 1]]),
            invIds: new Map([[HERO_ID.FEATHER, 1], [HERO_ID.LAVA_EEL, 1]])
        }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: HERO_ID.ARMBAND, qty: 1 }] });
    });

    test('Black Arm offers the second candlestick even with a spare key and no partner stage', () => {
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.BLACKARM_LOOTED, invIds: new Map([[HERO_ID.CANDLESTICK, 2], [HERO_ID.MISC_KEY, 1]])
        }));
        expect(step).toMatchObject({ kind: 'custom', name: 'give-candlestick with rival' });
    });
});

// Why: every Brimhaven pocket is sealed in the baked graph, so a shop or bank walk planned from inside
// one reads `unreachable` before it takes a step, the module owes the way out first.
describe("hero's quest sealed pockets", () => {
    const MANSION = { x: 2774, z: 3192, level: 0 } as QuestSnapshot['tile'];

    test('a bank scan from inside the mansion leaves it first', () => {
        withGang('blackarm');
        const step = decide(snap({ bankKnown: false, tile: MANSION }));
        expect((step as { name: string }).name).toContain('sealed');
    });

    // Why: a withdraw is a walk the navigator plans, where a buy leg crosses its own doors first.
    test('a bank withdrawal from inside the mansion leaves it first', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.BLACKARM_SPOKEN,
            tile: MANSION,
            bankIds: new Map([[HERO_ID.BLACK_PLATEBODY, 1]])
        }));
        expect((step as { name: string }).name).toContain('sealed');
    });

    test('a custom leg is left alone — it crosses its own doors', () => {
        withGang('blackarm');
        HeroConfig.partner = 'rival';
        const step = decide(snap({
            stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN,
            tile: MANSION,
            invIds: new Map([...kitted('blackarm'), [HERO_ID.GRIP_KEYS, 1]])
        }));
        expect((step as { name: string }).name).toContain('treasure room');
    });

    test('the pocket test knows the street from the rooms', () => {
        expect(inSealedPocket(snap({ tile: MANSION }))).toBe(true);
        expect(inSealedPocket(snap({ tile: { x: 2793, z: 3180, level: 0 } as QuestSnapshot['tile'] }))).toBe(false);
    });
});

describe("hero's quest module", () => {
    test('the rooms no walk leaves are declared, so any bank walk from inside can be taken out', () => {
        const pocketOf = (x: number, z: number) => heroquest.pockets?.find(pocket => pocket.contains({ x, z, level: 0 }))?.name;
        expect(pocketOf(HERO_TILE.CABINET_STAND.x, HERO_TILE.CABINET_STAND.z)).toContain('Brimhaven');
        expect(pocketOf(HERO_TILE.ARROW_SLIT.x, HERO_TILE.ARROW_SLIT.z)).toContain('Brimhaven');
        expect(pocketOf(HERO_TILE.LAVA_FISH.x, HERO_TILE.LAVA_FISH.z)).toContain('Taverley');
        expect(pocketOf(HERO_TILE.RENDEZVOUS.x, HERO_TILE.RENDEZVOUS.z)).toBeUndefined();
    });

    test('the record is the one in the quest data', () => {
        expect(heroquest.record).toBe(QUESTS.find(q => q.id === 'hero')!);
    });

    test('it is registered, and after Dragon Slayer', () => {
        expect(defById('hero')).toBe(heroquest);
        expect(QUEST_DEFS.indexOf(heroquest)).toBeGreaterThan(QUEST_DEFS.indexOf(defById('dragon')!));
    });

    test('it owns its inventory, because nothing it needs is provisioned up front', () => {
        expect(heroquest.ownsInventory).toBe(true);
    });

    test('readiness warns while no partner is set', () => {
        expect(heroquest.warnReadiness?.()).toContain('partner');
        HeroConfig.partner = 'rival';
        expect(heroquest.warnReadiness?.()).toBeNull();
    });
});

test('Black Arm keeps both candlesticks available when the partner goes offline', () => {
    expect(decide(snap({ stage: HERO_STAGE.BLACKARM_LOOTED, invIds: new Map([[1577, 2]]) })))
        .toMatchObject({ kind: 'wait', cooperative: true });
});

test('a spare key waits for an available Phoenix before luring Grip', () => {
    expect(decide(snap({ stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN, invIds: new Map([[1586, 1]]) })))
        .toMatchObject({ kind: 'wait', cooperative: true });
});

test('Black Arm can still loot with the keyring when the sniper has left', () => {
    expect(decide(snap({ stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN, invIds: new Map([[1588, 1]]) })))
        .toMatchObject({ name: 'open the treasure room and the chest' });
});

test('a replacement Phoenix receives a spare key, a lure and only then the extra candlestick', () => {
    HeroConfig.partner = 'New York';
    HeroConfig.partnerStage = HERO_STAGE.PHOENIX_CHARLIE;
    HeroConfig.partnerHasKey = false;
    const invIds = new Map<number, number>([[HERO_ID.CANDLESTICK, 2], [HERO_ID.GRIP_KEYS, 1]]);
    const stage = HERO_STAGE.BLACKARM_LOOTED;
    expect(decide(snap({ stage, invIds, bankIds: new Map([[HERO_ID.MISC_KEY, 1]]) }))).toMatchObject({
        kind: 'withdraw', items: [{ id: HERO_ID.MISC_KEY, qty: 1 }]
    });
    invIds.set(HERO_ID.MISC_KEY, 1);
    expect(decide(snap({ stage, invIds }))).toMatchObject({ name: 'give-key with New York' });
    invIds.delete(HERO_ID.MISC_KEY);
    HeroConfig.partnerHasKey = true;
    expect(decide(snap({ stage, invIds }))).toMatchObject({ cooperative: true, name: 'lure Grip for the replacement Phoenix' });
    HeroConfig.partnerStage = HERO_STAGE.PHOENIX_KILLED_GRIP;
    expect(decide(snap({ stage, invIds }))).toMatchObject({ name: 'give-candlestick with New York' });
    invIds.set(HERO_ID.CANDLESTICK, 1);
    expect(decide(snap({ stage, invIds }))).toMatchObject({ name: 'give Katrine the candlestick' });
});

test('a helper carrying an old keyring stays at the cabinet until the new shooter gets credit', async () => {
    HeroConfig.partner = 'New York';
    HeroConfig.partnerStage = HERO_STAGE.PHOENIX_CHARLIE;
    HeroConfig.partnerHasKey = true;
    const step = decide(snap({
        stage: HERO_STAGE.BLACKARM_LOOTED, tile: HERO_TILE.CABINET_STAND,
        invIds: new Map([[HERO_ID.CANDLESTICK, 2], [HERO_ID.GRIP_KEYS, 1]])
    }));
    if (step.kind !== 'custom') throw new Error('expected the lure');
    try {
        spyOn(Game, 'tile').mockReturnValue(HERO_TILE.CABINET_STAND);
        spyOn(EventSignal, 'pending').mockReturnValue(false);
        spyOn(Inventory, 'countById').mockImplementation(id => id === HERO_ID.GRIP_KEYS ? 1 : 0);
        spyOn(reader, 'npcs').mockReturnValue([{ id: HERO_NPC.GRIP, name: 'Grip', index: 7, size: 1, anim: -1, level: 26,
            tile: HERO_TILE.GRIP_LURE, distance: 2, faceEntity: -1, inCombat: false, health: 20, totalHealth: 20, ops: [] }]);
        const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        const wait = spyOn(Execution, 'delayUntil').mockImplementation(async check => {
            expect(check()).toBe(false);
            HeroConfig.partnerStage = HERO_STAGE.PHOENIX_KILLED_GRIP;
            return check();
        });
        expect(await step.run(() => {})).toBe(true);
        expect(walk).toHaveBeenCalledTimes(1);
        expect(wait).toHaveBeenCalledTimes(1);
    } finally {
        mock.restore();
    }
});
