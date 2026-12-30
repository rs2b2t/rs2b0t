import { beforeEach, describe, expect, test } from 'bun:test';

import type { WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { TG_ITEM, TG_TILE } from '#/bot/api/ai/quests/defs/treegnome/areas.js';
import { TG_STAGE } from '#/bot/api/ai/quests/defs/treegnome/journal.js';
import { decide, treegnome } from '#/bot/api/ai/quests/defs/treegnome/index.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { QuestLoadout } from '#/bot/api/ai/quests/gear.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

// Why: `QuestLoadout` is one module-level singleton, so a neighbouring suite's declared kit decides this one's gear step.
beforeEach(() => {
    QuestLoadout.current = null;
});

interface Options {
    journal?: QuestSnapshot['journal'];
    stage?: number;
    inv?: string[];
    invIds?: number[];
    bank?: string[];
    bankIds?: number[];
    bankKnown?: boolean;
    tile?: WorldTile;
    free?: number;
}

function tally<T>(values: T[]): Map<T, number> {
    const out = new Map<T, number>();
    for (const value of values) {
        out.set(value, (out.get(value) ?? 0) + 1);
    }
    return out;
}

function snap(options: Options = {}): QuestSnapshot {
    const stage = options.stage ?? TG_STAGE.STARTED;
    return {
        journal: options.journal ?? 'inProgress',
        inv: tally((options.inv ?? []).map(n => n.toLowerCase())),
        invIds: tally(options.invIds ?? []),
        worn: new Set(),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 2_000_000,
        stage,
        progress: { stage, flags: new Set() },
        bank: tally((options.bank ?? []).map(n => n.toLowerCase())),
        bankIds: tally(options.bankIds ?? []),
        bankKnown: options.bankKnown ?? true,
        tile: options.tile ?? { ...TG_TILE.BANK },
        freeSlots: options.free ?? 20
    };
}

const name = (step: QuestStep): string | null => (step.kind === 'custom' ? step.name : null);
const talker = (step: QuestStep): string | null => (step.kind === 'talk' ? step.stop.npc : null);

const logs = (count: number): number[] => Array.from({ length: count }, () => TG_ITEM.LOGS.id);

describe('Tree Gnome Village decide', () => {
    test('waits while the quest list is still loading', () => {
        expect(decide(snap({ journal: 'unknown' })).kind).toBe('wait');
    });

    test('is done once the quest list turns green', () => {
        expect(decide(snap({ journal: 'complete' })).kind).toBe('done');
    });

    test('waits rather than guessing when the journal stage is unavailable', () => {
        const blind = { ...snap(), progress: undefined, stage: undefined };
        expect(decide(blind).kind).toBe('wait');
    });

    test('opens with King Bolren', () => {
        expect(talker(decide(snap({ journal: 'notStarted', stage: TG_STAGE.NOT_STARTED, invIds: [1349] })))).toBe('King Bolren');
    });

    // Why: asked for by Montai only, the axe costs the walk from the battlefield back to Ardougne.
    test('fetches the axe before the first talk, unless it carries the logs already', () => {
        const start = { journal: 'notStarted', stage: TG_STAGE.NOT_STARTED } as const;

        expect(decide(snap({ ...start, bankIds: [1349] }))).toMatchObject({ kind: 'withdraw', items: [{ id: 1349 }] });
        expect(decide(snap(start))).toMatchObject({ kind: 'buy', item: 'Iron axe' });
        expect(talker(decide(snap({ ...start, invIds: logs(6) })))).toBe('King Bolren');
    });

    // Why: `inv_add` lays the orb on the ground when the pack is full.
    test('frees a slot before the chest and before the warlord', () => {
        for (const stage of [TG_STAGE.BALLISTA_FIRED, TG_STAGE.RETRIEVED_ORB, TG_STAGE.RETURNED_FIRST_ORB, TG_STAGE.DEFEATED_WARLORD]) {
            const step = decide(snap({ stage, free: 0, inv: ['Bones', 'Lobster', 'Mind rune', 'Iron axe', 'Gnome amulet'] }));

            expect(step).toMatchObject({ kind: 'deposit', bank: TG_TILE.BANK, exactKeep: true });
            expect(step.kind === 'deposit' && ['lobster', 'mind rune', 'gnome amulet'].every(item => step.keep.includes(item))).toBe(true);
            expect(step.kind === 'deposit' && step.keep.includes('bones')).toBe(false);
        }
        const fed = decide(snap({ stage: TG_STAGE.BALLISTA_FIRED, free: 0, inv: Array.from({ length: 28 }, () => 'Lobster') }));

        expect(fed.kind === 'deposit' && fed.keep.includes('lobster')).toBe(false);
    });

    test('reports to Montai once Bolren has sent us north', () => {
        expect(talker(decide(snap({ stage: TG_STAGE.STARTED })))).toBe('Commander Montai');
    });

    test('buys an axe when neither the pack nor the bank has one', () => {
        const step = decide(snap({ stage: TG_STAGE.SPOKEN_MONTAI }));

        expect(step.kind).toBe('buy');
        expect(step.kind === 'buy' && step.item).toBe('Iron axe');
        expect(step.kind === 'buy' && step.shop.npc).toBe('Aemad');
    });

    test('takes the banked axe rather than walking to Aemad', () => {
        const step = decide(snap({ stage: TG_STAGE.SPOKEN_MONTAI, bankIds: [1349] }));

        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0].id).toBe(1349);
    });

    test('reads the bank before believing it has no axe', () => {
        expect(decide(snap({ stage: TG_STAGE.SPOKEN_MONTAI, bankKnown: false })).kind).toBe('scanBank');
    });

    test('chops once an axe is carried', () => {
        expect(name(decide(snap({ stage: TG_STAGE.SPOKEN_MONTAI, invIds: [1349] })))).toBe('chop 6 logs on the battlefield');
    });

    test('hands the six logs over rather than chopping a seventh', () => {
        const step = decide(snap({ stage: TG_STAGE.SPOKEN_MONTAI, invIds: [1349, ...logs(6)] }));

        expect(talker(step)).toBe('Commander Montai');
    });

    test('fires the ballista once Montai has briefed us', () => {
        expect(name(decide(snap({ stage: TG_STAGE.FINDING_TRACKERS })))).toBe('fire the gnome ballista at the stronghold');
    });

    test('goes for the chest once the stronghold is breached', () => {
        expect(name(decide(snap({ stage: TG_STAGE.BALLISTA_FIRED })))).toBe("search the Khazard chest for the gnomes' orb");
    });

    test('carries the orb back to Bolren', () => {
        expect(talker(decide(snap({ stage: TG_STAGE.RETRIEVED_ORB, invIds: [TG_ITEM.ORB.id] })))).toBe('King Bolren');
    });

    // Why: the chest refuses while a copy sits in the bank, so a banked orb has to come back out rather than be re-earned.
    test('withdraws a banked orb rather than searching the chest again', () => {
        const step = decide(snap({ stage: TG_STAGE.RETRIEVED_ORB, bankIds: [TG_ITEM.ORB.id] }));

        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0].id).toBe(TG_ITEM.ORB.id);
    });

    test('goes back to the chest when the orb is nowhere', () => {
        expect(name(decide(snap({ stage: TG_STAGE.RETRIEVED_ORB })))).toBe("search the Khazard chest for the gnomes' orb");
    });

    test('hunts the warlord after the village is raided', () => {
        expect(name(decide(snap({ stage: TG_STAGE.RETURNED_FIRST_ORB })))).toBe('kill the Khazard warlord for the last two orbs');
    });

    test('requests food after a warlord retreat when the bank only has raw fish', () => {
        const original = QuestFood.name;
        try {
            QuestFood.name = 'Lobster';
            const atBank = snap({
                stage: TG_STAGE.RETURNED_FIRST_ORB, inv: ['Coins', 'Steel axe'], invIds: [995, 1353],
                bank: ['Raw bass', 'Raw shark', 'Raw salmon'], bankIds: [363, 383, 331]
            });
            const restock = { kind: 'wait', prepareFood: { item: 'Lobster', count: 8 } };
            expect(decide({ ...atBank, prayerLevel: 43, prayer: 0 })).toMatchObject(restock);
            expect(decide({ ...atBank, prayerLevel: 42, prayer: 42 })).toMatchObject(restock);
            const fight = 'kill the Khazard warlord for the last two orbs';
            expect(name(decide({ ...atBank, prayerLevel: 43, prayer: 1 }))).toBe(fight);
            const lastBite = snap({ stage: TG_STAGE.RETURNED_FIRST_ORB, inv: ['Slice of cake'], invIds: [1895] });
            expect(name(decide({ ...lastBite, prayerLevel: 43, prayer: 0 }))).toBe(fight);
        } finally {
            QuestFood.name = original;
        }
    });

    test.each([TG_STAGE.RETURNED_FIRST_ORB, TG_STAGE.DEFEATED_WARLORD])('restocks after retreating from the warlord at stage %i', stage => {
        const original = QuestFood.name;
        try {
            QuestFood.name = 'Cake';
            const bank = Array(8).fill('Cake');
            expect(decide(snap({ stage, bank }))).toEqual({
                kind: 'withdraw', items: [{ name: 'Cake', qty: 8 }], bank: TG_TILE.BANK
            });
            expect(name(decide(snap({ stage, bank, inv: bank })))).toBe('kill the Khazard warlord for the last two orbs');
        } finally {
            QuestFood.name = original;
        }
    });

    test('tells the two orbs from the one by id', () => {
        const wrongOrb = decide(snap({ stage: TG_STAGE.DEFEATED_WARLORD, invIds: [TG_ITEM.ORB.id] }));

        expect(name(wrongOrb)).toBe('kill the Khazard warlord for the last two orbs');
        expect(talker(decide(snap({ stage: TG_STAGE.DEFEATED_WARLORD, invIds: [TG_ITEM.ORBS.id] })))).toBe('King Bolren');
    });

    // Why: Bolren deletes the orbs a tick before the queue that finishes the quest, and a walk back to the warlord in that gap is 200 tiles wasted.
    test('waits out the ceremony rather than re-hunting from Bolren\'s feet', () => {
        const step = decide(snap({ stage: TG_STAGE.DEFEATED_WARLORD, tile: { ...TG_TILE.BOLREN } }));

        expect(step.kind).toBe('wait');
    });

    test('walks out of the stronghold before any errand that is not the chest', () => {
        const inside = { ...TG_TILE.LADDER_STAND };

        expect(name(decide(snap({ stage: TG_STAGE.RETURNED_FIRST_ORB, tile: inside })))).toBe('walk out of the Khazard stronghold');
        expect(name(decide(snap({ stage: TG_STAGE.RETRIEVED_ORB, invIds: [TG_ITEM.ORB.id], tile: inside }))))
            .toBe('walk out of the Khazard stronghold');
    });

    test('stays for the chest while the orb is still in it', () => {
        const step = decide(snap({ stage: TG_STAGE.BALLISTA_FIRED, tile: { ...TG_TILE.CHEST_STAND } }));

        expect(name(step)).toBe("search the Khazard chest for the gnomes' orb");
    });

    // Why: armed at the first fight instead, the bot walks the battlefield back to Ardougne for a kit the opening bank trip could have carried.
    test('arms itself on the opening bank trip', () => {
        const step = decide(snap({ stage: TG_STAGE.NOT_STARTED, journal: 'notStarted', bank: ['Rune scimitar'] }));

        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0].name).toBe('Rune scimitar');
    });

    test('wears the kit it is carrying before walking on', () => {
        const step = decide(snap({ stage: TG_STAGE.STARTED, inv: ['Rune scimitar'] }));

        expect(name(step)).toBe('wear Rune scimitar');
    });
});

describe('an account the warlord would kill in melee', () => {
    const CAKE = 1891;
    const LOBSTER = 379;
    const runes = { inv: ['Mind rune', 'Air rune', 'Air rune'] };
    const low = (options: Options = {}, levels: Partial<QuestSnapshot> = {}): QuestSnapshot =>
        ({ ...snap(options), attack: 20, defence: 20, hitpoints: 20, prayerLevel: 20, magic: 1, ...levels });
    const start = { journal: 'notStarted', stage: TG_STAGE.NOT_STARTED } as const;
    const load = [...Array<string>(150).fill('Mind rune'), ...Array<string>(150).fill('Air rune')];

    test('takes the runes, food and an axe along from the opening bank trip, and no melee kit', () => {
        const bank = ['Rune scimitar', ...load];
        const bankIds = [1349, ...Array<number>(8).fill(CAKE), ...Array<number>(8).fill(LOBSTER)];

        expect(decide(low({ ...start, bank, bankIds }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune', qty: 150 }, { name: 'Air rune', qty: 150 }] });
        expect(decide(low({ ...start, inv: load, bank, bankIds }))).toMatchObject({ kind: 'withdraw', items: [{ qty: 8 }] });
        expect(decide(low({ ...start, inv: load, invIds: Array<number>(8).fill(CAKE), bank, bankIds }))).toMatchObject({ kind: 'withdraw', items: [{ id: 1349 }] });
        expect(talker(decide(low({ ...start, inv: load, invIds: [1349, ...Array<number>(8).fill(CAKE)], bank, bankIds })))).toBe('King Bolren');
    });

    test('goes back for food only with none left, and only before the chest', () => {
        const bankIds = Array<number>(20).fill(CAKE);

        expect(decide(low({ stage: TG_STAGE.BALLISTA_FIRED, bankIds })).kind).toBe('withdraw');
        expect(name(decide(low({ stage: TG_STAGE.BALLISTA_FIRED, bankIds, invIds: [CAKE] })))).toBe("search the Khazard chest for the gnomes' orb");
        expect(name(decide(low({ stage: TG_STAGE.FINDING_TRACKERS, bankIds })))).toBe('fire the gnome ballista at the stronghold');
    });

    test('takes food it can eat before the next blow of a commander, and eats it', () => {
        const bankIds = [...Array<number>(8).fill(CAKE), ...Array<number>(8).fill(LOBSTER)];

        expect(decide(low({ ...start, inv: load, bankIds }))).toMatchObject({ items: [{ id: LOBSTER }] });
        expect(decide(low({ ...start, inv: load, bankIds }, { hitpoints: 16 }))).toMatchObject({ items: [{ id: CAKE }] });
        expect(treegnome.sustain?.foods).toContain('Cake');
    });

    test('casts at the warlord, and fetches runes when it has none for a spell', () => {
        for (const stage of [TG_STAGE.RETURNED_FIRST_ORB, TG_STAGE.DEFEATED_WARLORD]) {
            expect(name(decide(low({ stage, ...runes })))).toBe('cast at the Khazard warlord for the last two orbs');
            expect(decide(low({ stage }))).toMatchObject({ kind: 'buy', item: 'Mind rune', shop: { npc: 'Betty' } });
            expect(decide(low({ stage, free: 0, inv: [...runes.inv, 'Bones'] })).kind).toBe('deposit');
        }
    });

    test('is one under 40 in Attack or Hitpoints, or in Defence without Protect from Melee', () => {
        const casts = (levels: Partial<QuestSnapshot>): boolean =>
            name(decide(low({ stage: TG_STAGE.RETURNED_FIRST_ORB, ...runes }, { attack: 40, defence: 40, hitpoints: 40, ...levels })))?.startsWith('cast') ?? false;

        expect(casts({})).toBe(false);
        expect(casts({ attack: 39 })).toBe(true);
        expect(casts({ hitpoints: 39 })).toBe(true);
        expect(casts({ defence: 1 })).toBe(true);
        expect(casts({ defence: 1, prayerLevel: 43 })).toBe(false);
    });

    test('answers no blow, where a strong account does', () => {
        const retaliates = treegnome.autoRetaliate as (snap: QuestSnapshot) => boolean;

        expect(retaliates(low())).toBe(false);
        expect(retaliates(snap())).toBe(true);
    });
});

describe('Tree Gnome Village module', () => {
    test('leaves the logs off the record, so a resume past Montai chops nothing', () => {
        expect(treegnome.record.items).toEqual([]);
    });

    test('keeps the logs, the axe and both orbs off the deposit list', () => {
        for (const tool of ['logs', 'axe', 'orb of protection', 'mind rune']) {
            expect(treegnome.tools).toContain(tool);
        }
    });

    test('banks in East Ardougne, the nearest booth to the maze', () => {
        expect(treegnome.bank).toBe(TG_TILE.BANK);
    });
});
