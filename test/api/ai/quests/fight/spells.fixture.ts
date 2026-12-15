import type { SpellChooser } from '#/bot/api/ai/quests/fight/model.js';
import { castsAvailable } from '#/bot/api/combat/CombatStyleLogic.js';
import { SPELL_DB } from '#/bot/data/spelldb.js';

/** The highest-level combat spell the stock pays for, for cases written against that rule. */
export const highestSpell: SpellChooser = (magic, count, wielded) => {
    let pick: string | null = null;
    for (const [name, row] of Object.entries(SPELL_DB)) {
        if (row.level <= magic && castsAvailable(name, wielded, count) > 0) pick = name;
    }
    return pick;
};
