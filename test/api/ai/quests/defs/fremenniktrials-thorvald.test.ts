import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { FT_TILE } from '#/bot/api/ai/quests/defs/fremenniktrials/index.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import Tile from '#/bot/geometry/Tile.js';
import { FT_ID } from '#/bot/api/ai/quests/defs/fremenniktrials/areas.js';
import { hunterStep } from '#/bot/api/ai/quests/defs/fremenniktrials/hunter.js';
import { DRAUGEN_NPC } from '#/bot/api/ai/quests/defs/fremenniktrials/supplies.js';
import { battlegroundStep, koscheiHpLeft, koscheiTurn, pickOwnKoschei } from '#/bot/api/ai/quests/defs/fremenniktrials/warrior.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import * as prayer from '#/bot/api/ai/quests/prayer.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';

const FACE_PLAYER = 32768;
const SELF = 7;
const NONE = new Set<number>();

describe("picking the account's own Koschei", () => {
    test('takes the one facing the account over a nearer one facing nobody', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: FACE_PLAYER + SELF }];

        expect(pickOwnKoschei(seen, SELF, -1, -1, NONE)).toBe(11);
    });

    test('takes the one the account is facing', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: -1 }];

        expect(pickOwnKoschei(seen, SELF, 11, -1, NONE)).toBe(11);
    });

    test('never takes one facing another player', () => {
        expect(pickOwnKoschei([{ index: 10, faceEntity: FACE_PLAYER + 3 }], SELF, -1, -1, NONE)).toBeNull();
    });

    test('takes the only one facing nobody', () => {
        const seen = [{ index: 10, faceEntity: FACE_PLAYER + 3 }, { index: 11, faceEntity: -1 }];

        expect(pickOwnKoschei(seen, SELF, -1, -1, NONE)).toBe(11);
    });

    test('waits when two face nobody', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: -1 }];

        expect(pickOwnKoschei(seen, SELF, -1, -1, NONE)).toBeNull();
    });

    test('never takes one an attack was refused on', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: -1 }];

        expect(pickOwnKoschei(seen, SELF, 10, -1, new Set([10]))).toBe(11);
    });

    test('keeps the one already known while it is in view', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: FACE_PLAYER + SELF }];

        expect(pickOwnKoschei(seen, SELF, -1, 10, NONE)).toBe(10);
        expect(pickOwnKoschei([{ index: 11, faceEntity: FACE_PLAYER + SELF }], SELF, -1, 10, NONE)).toBe(11);
    });
});

describe("Koschei's health bar across a form change", () => {
    test("reads a new form at full while the bar is still the old form's death bar", () => {
        expect(koscheiHpLeft(1291, 0, 30)).toBe(50);
        expect(koscheiHpLeft(1292, 0, 50)).toBe(70);
    });

    test('reads a form at full before any hit has landed on it', () => {
        expect(koscheiHpLeft(1290, 0, 0)).toBe(30);
    });

    test("reads the bar once it is the form's own", () => {
        expect(koscheiHpLeft(1291, 32, 50)).toBe(32);
        expect(koscheiHpLeft(1290, 0, 30)).toBe(0);
    });

    test('knows nothing of another npc', () => {
        expect(koscheiHpLeft(1, 5, 10)).toBeNull();
    });
});

const ARENA = { x: 2671, z: 10098, level: 2 };
const run = (step: QuestStep | null): Promise<unknown> => step?.kind === 'custom' ? step.run(() => {}) : Promise.reject(new Error('no custom step'));

describe('the prayer through the trial', () => {
    afterEach(() => { mock.restore(); });

    test('is flicked against the three forms to beat and put down for the one that has to win', async () => {
        const forms = [1290, 1290, 1291, 1292, 1293, 1293];
        let look = -1;
        const seen: [number, string | null][] = [];
        spyOn(Game, 'tile').mockImplementation(() => ++look < forms.length ? ARENA : FT_TILE.WARRIOR_LOFT);
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
        spyOn(Game, 'inCombat').mockReturnValue(true);
        spyOn(Game, 'tick').mockReturnValue(1);
        spyOn(reader, 'selfSlot').mockReturnValue(SELF);
        spyOn(reader, 'selfFaceEntity').mockReturnValue(-1);
        spyOn(Skills, 'effective').mockReturnValue(40);
        spyOn(Skills, 'level').mockReturnValue(43);
        spyOn(Inventory, 'items').mockReturnValue([]);
        spyOn(GameMessages, 'mark').mockReturnValue(0);
        spyOn(GameMessages, 'sawSince').mockReturnValue(false);
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        const attacks: number[] = [];
        const koschei = () => ({ index: 11, id: forms[look]!, health: 1, snap: { faceEntity: FACE_PLAYER + SELF, totalHealth: 1 }, interact: async () => { attacks.push(forms[look]!); return true; } });
        const query = { name: () => query, within: () => query, results: () => [koschei()] };
        spyOn(Npcs, 'query').mockReturnValue(query as never);
        spyOn(prayer, 'prayerUpkeep').mockImplementation(async () => {
            seen.push([forms[look]!, prayer.QuestPrayerState.held]);
            return false;
        });

        expect(await run(battlegroundStep({ tile: ARENA } as unknown as QuestSnapshot))).toBe(true);
        expect(seen).toEqual([[1290, 'melee'], [1290, 'melee'], [1291, 'melee'], [1292, 'melee'], [1293, 'none'], [1293, 'none']]);
        expect(attacks).toEqual([1290, 1291, 1292, 1293]);
        expect(prayer.QuestPrayerState.held).toBeNull();
    });
});

describe('the Draugen', () => {
    afterEach(() => { mock.restore(); });

    test('is fought where the talisman wakes it, for as long as it lives', async () => {
        let charged = 0;
        const fights: unknown[] = [];
        const talisman = { id: FT_ID.TALISMAN, name: 'Hunters talisman', interact: async () => true };
        spyOn(Game, 'tile').mockReturnValue({ x: 2650, z: 3600, level: 0 });
        spyOn(Inventory, 'items').mockReturnValue([talisman] as never);
        spyOn(reader, 'npcs').mockReturnValue([{
            id: DRAUGEN_NPC, index: 1, name: 'The Draugen', tile: new Tile(2650, 3600, 0), distance: 1, ops: ['Attack'],
            anim: -1, size: 1, level: 69, inCombat: false, health: 60, totalHealth: 60, faceEntity: -1
        }]);
        spyOn(Inventory, 'countById').mockImplementation(() => charged);
        spyOn(GameMessages, 'mark').mockReturnValue(0);
        spyOn(GameMessages, 'since').mockReturnValue([]);
        spyOn(GameMessages, 'sawSince').mockReturnValue(true);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(openFight, 'fightByHand').mockImplementation(async (plan, npc, { anchor, guard }) => {
            fights.push([npc, plan.flick, anchor.x, anchor.z, guard]);
            charged = 1;
            return true;
        });
        const snap = { journal: 'inProgress', inv: new Map(), invIds: new Map([[talisman.id, 1]]), worn: new Set(['rune scimitar']), noProgress: 0, bankCoins: 0, bankKnown: true, progress: { stage: 1, flags: new Set(['hunter-started']) } } as unknown as QuestSnapshot;

        expect(await run(hunterStep(snap))).toBe(true);
        expect(fights).toEqual([[DRAUGEN_NPC, true, 2650, 3600, 1000]]);
    });
});

describe('fight, eat or leave', () => {
    const base = { form: 3, maxHit: 7, hp: 60, maxHp: 70, food: 5, protectedNow: false };

    test('never eats or leaves against the fourth form', () => {
        expect(koscheiTurn({ ...base, form: 4, maxHit: 1, hp: 1 })).toBe('fight');
        expect(koscheiTurn({ ...base, form: 4, maxHit: 1, hp: 1, food: 0 })).toBe('fight');
    });

    test('eats at half hitpoints or within two hits of death', () => {
        expect(koscheiTurn({ ...base, hp: 35 })).toBe('eat');
        expect(koscheiTurn({ ...base, maxHp: 20, hp: 14 })).toBe('eat');
        expect(koscheiTurn(base)).toBe('fight');
    });

    test('leaves by the ladder with no food and no prayer near death', () => {
        expect(koscheiTurn({ ...base, hp: 14, food: 0 })).toBe('leave');
    });

    test('fights on under Protect from Melee with no food', () => {
        expect(koscheiTurn({ ...base, hp: 14, food: 0, protectedNow: true })).toBe('fight');
    });
});


