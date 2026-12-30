import { customStep as custom, waitStep } from '../../engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { heldId } from '../../exec/prompts.js';
import { RG_ITEM, RG_TILE, banked, carried, type RegicideArea } from './areas.js';
import { askIorwerth } from './isafdar.js';

/** Lord Iorwerth has refused a copy this session: the letter is somewhere he counts it. */
export const LetterState = {
    refused: false
};

/** He hands a copy over, with no choices, at stages 13 and 14 whenever the pack, the bank and the worn items hold none. */
async function askForLetter(stage: number, log: (m: string) => void): Promise<boolean> {
    if (heldId(RG_ITEM.MESSAGE.id) > 0) {
        return true;
    }
    const talked = await askIorwerth(stage, log);
    if (heldId(RG_ITEM.MESSAGE.id) > 0) {
        log('Lord Iorwerth handed over another copy of the letter');
        return true;
    }
    if (!talked) {
        return false;
    }
    LetterState.refused = true;
    log('Lord Iorwerth gave no copy of the letter — he gives one only while the pack, the bank and the worn items hold none');
    return false;
}

// Why: the letter is fetched at stages 13 and 14 because Arianwyn's zone calls her out only while it is held and King Lathas pays out only on it, and any bank visit can take it, so both last steps stalled on "no letter".
// Why: from the mainland the walk to Iorwerth is the Arandar palisade, open southbound from stage 13, not the Underground Pass.
export function letterStep(snap: QuestSnapshot, area: RegicideArea, stage: number): QuestStep | null {
    if (carried(snap, RG_ITEM.MESSAGE) > 0) {
        return null;
    }
    const isBanked = banked(snap, RG_ITEM.MESSAGE) > 0;
    if (area === 'tirannwn') {
        // Why: banked, the walk out reaches the bank anyway; asked and refused, the copy is out there somewhere he counts.
        return isBanked || LetterState.refused
            ? null
            : custom('ask Lord Iorwerth for another copy of his letter', log => askForLetter(stage, log));
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank', bank: RG_TILE.ARDOUGNE_BANK };
    }
    if (isBanked) {
        return { kind: 'withdraw', items: [{ name: RG_ITEM.MESSAGE.name, id: RG_ITEM.MESSAGE.id, qty: 1 }], bank: RG_TILE.ARDOUGNE_BANK };
    }
    if (LetterState.refused) {
        return waitStep("Iorwerth's letter is in neither the pack nor the bank, and Lord Iorwerth gave no copy");
    }
    return custom('ask Lord Iorwerth for another copy of his letter, through the Arandar palisade', log => askForLetter(stage, log));
}
