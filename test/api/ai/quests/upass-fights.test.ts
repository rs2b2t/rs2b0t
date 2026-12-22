import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { UP_ITEM, UP_NPC, UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import * as bridge from '#/bot/api/ai/quests/defs/upass/bridge.js';
import { DEMONS, fightKalrag, PALADINS, passStyle, passSupplies, winDrop } from '#/bot/api/ai/quests/defs/upass/fights.js';
import { upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_FLAG, UP_STAGE } from '#/bot/api/ai/quests/defs/upass/journal.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import { wearing } from '#/bot/api/ai/quests/fight/plan.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';

const RUNE = ['Rune scimitar', 'Rune chainbody', 'Rune platelegs', 'Rune full helm', 'Rune kiteshield'];
const MITHRIL = RUNE.map(name => name.replace('Rune', 'Mithril'));
const LARDER: [string, number][] = [['lobster', 40], ['mind rune', 2000], ['air rune', 2000], ['fire rune', 2000]];

interface Account {
    level: number;
    kit: string[];
    magic?: number;
    prayer?: number;
    stage?: number;
    flags?: string[];
    runes?: number;
}

/** An account at the Ardougne bank with the pass's eight rations packed. */
function account({ level, kit, magic = 13, prayer = 1, stage = UP_STAGE.NOT_STARTED, flags = [], runes = 0 }: Account): QuestSnapshot {
    const strikes: [string, number][] = [['mind rune', runes], ['air rune', runes * 2], ['fire rune', runes * 3]];
    return wearing({
        journal: 'inProgress', stage, progress: { stage, flags: new Set(flags) },
        inv: new Map([['lobster', 8], ...runes ? strikes : []]), invIds: new Map([[UP_ITEM.LOBSTER.id, 8]]),
        worn: new Set(), bank: new Map(LARDER), bankKnown: true, bankCoins: 0, freeSlots: 12, noProgress: 0, tile: UP_TILE.ARDOUGNE_BANK,
        attack: level, strength: level, defence: level, hitpoints: level + 3, magic, prayer, prayerLevel: prayer
    } satisfies QuestSnapshot, kit);
}

const drawn = (snap: QuestSnapshot): string => {
    const step = passSupplies(snap);
    if (step?.kind === 'withdraw') return step.items.map(({ name, qty }) => `${qty} ${name}`).join(', ');
    return step?.kind === 'wait' ? step.reason : String(step);
};

describe('what the pass packs for its fights', () => {
    test('an account that wins them by hand packs only the food it takes', () => {
        expect(drawn(account({ level: 60, kit: RUNE }))).toBe('4 Lobster');
        expect(passSupplies(account({ level: 70, kit: RUNE }))).toBeNull();
    });

    test('Protect from Melee wins them all in the thirties with nothing more', () => {
        expect(passSupplies(account({ level: 30, kit: MITHRIL, prayer: 43 }))).toBeNull();
    });

    test('an account that would eat more than it can carry shoots all but Kalrag', () => {
        expect(drawn(account({ level: 45, kit: RUNE }))).toBe('165 Mind rune, 495 Fire rune, 330 Air rune');
        expect(drawn(account({ level: 45, kit: RUNE, magic: 1 }))).toBe('673 Mind rune, 673 Air rune');
    });

    test('a full pack makes room for the runes and keeps the kit of the pass', () => {
        const kit = ['rope', 'spade', 'tinderbox', 'bucket', 'damp cloth', 'orb of light', 'doll of iban', 'lobster'];
        const step = passSupplies({ ...account({ level: 45, kit: RUNE }), freeSlots: 0, inv: new Map([...kit, 'oak logs'].map(name => [name, 8])) });
        expect(step?.kind === 'deposit' && kit.filter(name => !step.keep.includes(name))).toEqual([]);
        expect(step?.kind === 'deposit' && step.keep.includes('oak logs')).toBe(false);
    });

    test('one that Kalrag beats waits at the bank and names the prayer', () => {
        expect(drawn(account({ level: 20, kit: MITHRIL }))).toMatch(/lose to Kalrag.*Prayer 43/);
    });

    test('a return trip packs for what is left', () => {
        const weak = { level: 40, kit: RUNE, stage: UP_STAGE.FOUND_DOLL };
        expect(drawn(account({ ...weak, flags: [UP_FLAG.BLOOD_ON_DOLL] }))).toMatch(/^\d+ Mind rune/);
        expect(drawn(account({ ...weak, level: 45, flags: [UP_FLAG.BLOOD_ON_DOLL] }))).toBe('3 Lobster');
        expect(passSupplies(account({ ...weak, flags: [UP_FLAG.BLOOD_ON_DOLL, UP_FLAG.SHADOW_ON_DOLL] }))).toBeNull();
        expect(passSupplies(account({ ...weak, level: 20, flags: [UP_FLAG.DOLL_COMPLETE] }))).toBeNull();
    });
});

test('the Strikes are cast by the account that packed them for want of a win by hand', () => {
    expect(passStyle(account({ level: 45, kit: RUNE, runes: 165 }))).toBe('cast');
    expect(passStyle(account({ level: 45, kit: RUNE }))).toBe('melee');
    expect(passStyle(account({ level: 70, kit: RUNE, runes: 165 }))).toBe('melee');
});

test('Prayer 43 is trained only by an account that Kalrag beats on food', () => {
    const levels = (level: number): void => { spyOn(Skills, 'level').mockReturnValue(level); };
    const trains = () => questPreparationRequest(upass, 'Lobster', 'notStarted')?.skills?.some(({ skill }) => skill === 'prayer');
    try {
        levels(49);
        expect(trains()).toBe(true);
        levels(50);
        expect(trains()).toBe(false);
    } finally {
        mock.restore();
    }
});

describe('the fights themselves', () => {
    const walks: string[] = [];
    const fights: unknown[] = [];
    let standing = true;

    beforeEach(() => {
        walks.length = 0;
        fights.length = 0;
        standing = true;
        const query = { where: () => query, within: () => query, nearest: () => standing ? {} : null };
        spyOn(Npcs, 'query').mockReturnValue(query as never);
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(bridge, 'walkTo').mockImplementation(async (to, radius) => { walks.push(`${to.x},${to.z} r${radius}`); return true; });
        spyOn(openFight, 'runOpenFight').mockImplementation(async ({ cover }, style, { retreat }) => {
            fights.push([cover?.ids[0], style, retreat?.x]);
            return true;
        });
        spyOn(openFight, 'fightByHand').mockImplementation(async (plan, npc) => { fights.push([npc, plan.flick]); return true; });
        spyOn(openFight, 'takeDrop').mockImplementation(async id => { fights.push(`took ${id}`); return true; });
    });
    afterEach(() => { mock.restore(); });

    test('a caster goes to the stand and not to the foe, and a fighter to the foe', async () => {
        const [doomion] = DEMONS;
        expect(await winDrop(doomion!, 'cast', () => {})).toBe(true);
        expect(await winDrop(doomion!, 'melee', () => {})).toBe(true);
        const stand = doomion!.cover.stands[0]!;
        expect(walks).toEqual([`${stand.x},${stand.z} r4`, `${UP_TILE.DOOMION.x},${UP_TILE.DOOMION.z} r4`]);
        const crest = `took ${UP_ITEM.AMULET_DOOMION.id}`;
        expect(fights).toEqual([[UP_NPC.DOOMION, 'cast', stand.x], crest, [UP_NPC.DOOMION, 'melee', stand.x], crest]);
    });

    test('a foe that is not back on its feet is waited for, and nothing is fought without it', async () => {
        standing = false;
        const lines: string[] = [];
        expect(await winDrop(PALADINS[0]!, 'melee', line => { lines.push(line); })).toBe(false);
        expect(fights).toEqual([]);
        expect(lines).toEqual(['no Sir Jerro within 20 tiles after 110 ticks']);
    });

    test('Kalrag is always fought by hand, with the prayer', async () => {
        expect(await fightKalrag(() => {})).toBe(true);
        expect(fights).toEqual([[UP_NPC.KALRAG, true]]);
    });
});
