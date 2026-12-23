import { afterEach, describe, expect, test } from 'bun:test';

import { HERO_ID } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { HeroConfig, resetHeroGangCache } from '#/bot/api/ai/quests/defs/heroquest/config.js';
import { decide } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/journal.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { heroSnapshot } from './heroquest-snapshot.fixture.js';

function snap(stage: number, items: [number, number][] = [], over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return heroSnapshot({
        stage,
        progress: { stage, flags: new Set() },
        invIds: new Map([[HERO_ID.COINS, 5_000], ...items]),
        ...over
    });
}

function nameOf(step: QuestStep): string {
    return step.kind === 'custom' ? step.name : step.kind;
}

function rival(stage?: number, hasKey?: boolean): void {
    HeroConfig.partner = 'rival';
    HeroConfig.partnerStage = stage;
    HeroConfig.partnerHasKey = hasKey;
}

afterEach(() => {
    HeroConfig.partner = '';
    HeroConfig.partnerStage = undefined;
    HeroConfig.partnerHasKey = undefined;
    resetHeroGangCache();
});

describe('a looted chest and a rival', () => {
    const looted = snap(HERO_STAGE.BLACKARM_LOOTED, [[HERO_ID.CANDLESTICK, 2]]);

    test('that has shot Grip, or may have, is offered the second candlestick', () => {
        for (const [stage, hasKey] of [
            [HERO_STAGE.PHOENIX_KILLED_GRIP, false], [HERO_STAGE.PHOENIX_CHARLIE, true], [undefined, undefined]
        ] as const) {
            rival(stage, hasKey);
            expect(nameOf(decide(looted))).toBe('give-candlestick with rival');
        }
    });

    // Why: that rival waits for a key, so both stood at the meeting point until the quest was given up.
    test('that has yet to shoot Grip does not keep the candlestick from Katrine', () => {
        for (const stage of [HERO_STAGE.STARTED, HERO_STAGE.PHOENIX_SPOKEN, HERO_STAGE.PHOENIX_ALFONSE, HERO_STAGE.PHOENIX_CHARLIE]) {
            rival(stage, false);
            expect(nameOf(decide(looted))).toBe('give Katrine the candlestick');
        }
    });
});
