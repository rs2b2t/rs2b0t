import { expect, test } from 'bun:test';
import { demonslayer } from '#/bot/api/ai/quests/defs/demonslayer.js';
import { FLUFFS_STAGE, gertrudescat } from '#/bot/api/ai/quests/defs/gertrudescat.js';
import { hetty } from '#/bot/api/ai/quests/defs/hetty.js';
import { OBS_ID, OBS_STAGE } from '#/bot/api/ai/quests/defs/observatory/areas.js';
import { observatory } from '#/bot/api/ai/quests/defs/observatory/index.js';
import { priestperil } from '#/bot/api/ai/quests/defs/priestperil.js';
import { restlessghost } from '#/bot/api/ai/quests/defs/restlessghost.js';
import { drawBankedQuestItems } from '#/bot/api/ai/quests/engine/bankedDraw.js';
import type { QuestModule, QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const NAMES = new Map([
    [553, 'Skull'], [300, "Rat's tail"], [1554, "Fluffs' kitten"], [2399, 'Silverlight key'], [2944, 'Golden key'], [OBS_ID.KEEP_KEY, 'Keep key']
]);

/** The ids a resumed run draws back with only these in the bank. */
function drawn(module: QuestModule, bank: number[], over: Partial<QuestSnapshot> = {}): number[] {
    const snap: QuestSnapshot = {
        journal: 'inProgress', inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set(), noProgress: 0, bankCoins: 0, freeSlots: 20,
        bankKnown: true, bank: new Map(bank.map(id => [NAMES.get(id)!.toLowerCase(), 1])), bankIds: new Map(bank.map(id => [id, 1])), ...over
    };
    const step = drawBankedQuestItems(module, snap, module.decide(snap), { names: id => NAMES.get(id) ?? '' });
    return step?.items.map(item => item.id!) ?? [];
}

test('an item the quest hands out once is drawn back out of the bank', () => {
    expect(drawn(restlessghost, [553], { worn: new Set(['ghostspeak amulet']) })).toEqual([553]);
    expect(drawn(hetty, [300])).toEqual([300]);
    expect(drawn(gertrudescat, [1554], { stage: FLUFFS_STAGE.GAVE_SARDINE, progress: { stage: FLUFFS_STAGE.GAVE_SARDINE, flags: new Set() } })).toEqual([1554]);
    expect(drawn(demonslayer, [2399])).toEqual([2399]);
    expect(drawn(priestperil, [2944])).toEqual([2944]);
    expect(drawn(observatory, [OBS_ID.KEEP_KEY], {
        stage: OBS_STAGE.GIVEN_GLASS
    })).toEqual([OBS_ID.KEEP_KEY]);
});
