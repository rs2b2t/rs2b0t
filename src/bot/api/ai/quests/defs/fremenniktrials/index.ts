import { journalStep, talkTo, waitStep } from '../../engine/questSteps.js';
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import { hasFlag, type QuestModule, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { ASKELADDEN, BRUNDT, FT_ID, FT_TILE, THORVALD } from './areas.js';
import { bardStep } from './bard.js';
import { draugenArea, hunterStep } from './hunter.js';
import { merchantStep } from './merchant.js';
import { navigatorStep } from './navigator.js';
import { revellerStep } from './reveller.js';
import { seerStep } from './seer.js';
import { bankedId, fromBank, heldId } from './supplies.js';
import { FT_STAGE, readFremennikProgress } from './journal.js';
import { PROTECT_MELEE_LEVEL, battlegroundStep, leaveLoftStep, warriorStep } from './warrior.js';

export { parseFremennikJournal, readFremennikProgress, FT_STAGE } from './journal.js';
export { riddleAnswer } from './seer.js';
export { FT_ID, FT_LOC, FT_TILE, MAZE_ROUTE } from './areas.js';

const VOTES_NEEDED = 7;

/** What Olaf's trial makes from the fleece on; the first of them is spun at Seers' Village. */
const SPUN_PARTS = [FT_ID.GOLDEN_FLEECE, FT_ID.GOLDEN_WOOL, FT_ID.LYRE, FT_ID.ENCHANTED_LYRE] as const;
/** The kinds of a bard step that is an errand away from Rellekka, or none at all. */
const AWAY: readonly QuestStep['kind'][] = ['withdraw', 'deposit', 'scanBank', 'buy', 'wait'];

// Why: the salesman with Manni's keg and the wheel for Olaf's fleece both stand in Seers' Village, and one trial after the other walks there twice.

/** Olaf's lyre as far as the fleece before the walk for Manni's keg, and the wheel and a banked shark on that same walk. Null when neither is due. */
function sharedSeersTrip(snap: QuestSnapshot): QuestStep | null {
    if (!hasFlag(snap.progress, 'reveller-started') || hasFlag(snap.progress, 'reveller-done') || hasFlag(snap.progress, 'bard-done')) {
        return null;
    }
    if (heldId(snap, FT_ID.LOW_ALCOHOL_KEG) > 0) {
        if (heldId(snap, FT_ID.GOLDEN_FLEECE) > 0) {
            return bardStep(snap);
        }
        const sharkBanked = heldId(snap, FT_ID.RAW_SHARK) === 0 && bankedId(snap, FT_ID.RAW_SHARK) > 0;
        return heldId(snap, FT_ID.GOLDEN_WOOL) > 0 && sharkBanked
            ? fromBank(snap, [{ name: 'Raw shark', qty: 1, id: FT_ID.RAW_SHARK }])
            : null;
    }
    if (heldId(snap, FT_ID.BEER_KEG) > 0 || SPUN_PARTS.some(id => heldId(snap, id) > 0)) {
        return null;
    }
    const step = bardStep(snap);
    return step && !AWAY.includes(step.kind) ? step : null;
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    // Why: every Koschei hit runs `if_close` (`playerhit_n_melee_viking`), so the journal is not read down there, and the fight needs neither the stage nor the bank.
    const arena = battlegroundStep(snap);
    if (arena) {
        return arena;
    }
    const stage = snap.progress?.stage;
    if (stage === undefined) {
        return waitStep('quest stage not readable');
    }
    // Why: `ownsInventory` skips the engine's provisioning, so nothing else ever opens a booth and a banked shark stays invisible until this read happens.
    if (!snap.bankKnown) {
        return { kind: 'scanBank', bank: FT_TILE.SEERS_BANK };
    }
    if (stage === FT_STAGE.NOT_STARTED) {
        return talkTo(BRUNDT(['Do you have any quests?', 'Yes, I am interested.', 'I want to become a Fremennik!']));
    }
    // Why: the 7th vote comes from the honourable death, which leaves you on a loft the walker has no edge off, so Brundt is unreachable until that ladder is climbed.
    const loft = leaveLoftStep(snap);
    if (loft) {
        return loft;
    }
    if (stage >= VOTES_NEEDED) {
        return talkTo(BRUNDT(['Ask about becoming a Fremennik']));
    }

    // Why: this is the order the map wants: the longhall trials, then the 2 east of town, then the maze, then the trade chain.
    // Why: the seer and the warrior come last because both are walked with an empty pack, and Peer's spell empties it.
    const trial = sharedSeersTrip(snap)
        ?? revellerStep(snap)
        ?? bardStep(snap)
        ?? hunterStep(snap)
        ?? navigatorStep(snap)
        ?? merchantStep(snap);
    if (trial) {
        return trial;
    }
    // Why: Peer only offers to bank your equipment while Thorvald's trial is open, and the last 2 trials are walked with nothing.
    if (!hasFlag(snap.progress, 'warrior-started') && !hasFlag(snap.progress, 'warrior-done')) {
        return talkTo(THORVALD(['Yes']));
    }
    return seerStep(snap) ?? warriorStep(snap) ?? waitStep('seven votes are in but Brundt has not been told');
}

function readiness(): string | null {
    const gaps: string[] = [];
    for (const [skill, level] of [['woodcutting', 40], ['crafting', 40], ['fletching', 25]] as const) {
        if (Skills.level(skill) < level) {
            gaps.push(`${skill} ${Skills.level(skill)}/${level}`);
        }
    }
    if (gaps.length > 0) {
        return `The Fremennik Trials needs ${gaps.join(', ')}`;
    }
    if (Skills.level('prayer') < PROTECT_MELEE_LEVEL) {
        return `The Fremennik Trials wants Prayer ${PROTECT_MELEE_LEVEL} — Koschei's first three forms kill an unarmed character without Protect from Melee`;
    }
    return 'The Fremennik Trials fights a level 69 Draugen and needs a raw shark — bank one, or the bot buys it from Rufus in Canifis';
}

export const fremenniktrials: QuestModule = {
    record: questRecord('viking'),
    travelArea: tile => {
        if (FT_TILE.SEERS_BANK.distanceTo(tile) <= 4) return 'seersBank';
        if (FT_TILE.RUFUS.distanceTo(tile) <= 3) return 'rufus';
        if (ASKELADDEN([]).anchor.distanceTo(tile) <= 2) return 'askeladden';
        return draugenArea(tile);
    },
    pray: { protect: 'melee', potions: 2 },
    bank: FT_TILE.SEERS_BANK,
    // Why: 2 trials are walked with an empty pack and one with a full combat kit, so the module owns every banking decision.
    ownsInventory: true,
    grind: ['The Draugen', 'Koschei the deathless'],
    tools: ['coins', 'knife', 'axe', 'tinderbox', 'raw shark'],
    fullBankTools: [590, FT_ID.KNIFE, 1351, FT_ID.CABBAGE, FT_ID.POTATO, FT_ID.ONION, FT_ID.RAW_SHARK],
    sustain: { foods: ['Lobster', 'Swordfish', 'Tuna'], eatBelowHp: 0.5 },
    readProgress: readFremennikProgress,
    warnReadiness: readiness,
    decide
};
