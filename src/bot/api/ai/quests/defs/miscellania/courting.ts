import { AFFECTION_DONE, AFFECTION_RING, BOW_IDS, CAKE_IDS, COURT_BIT, EMOTE, MISC_ID, RINGS_ASTRID, RINGS_BRAND, courtingAnswer } from './areas.js';
import { courtFlag } from './journal.js';

export type Gift = 'posy' | 'bow' | 'cake' | 'ring';

export type CourtAct =
    | { kind: 'done' }
    | { kind: 'talk'; prefer: string[]; why: string }
    | { kind: 'give'; gift: Gift; why: string }
    | { kind: 'emote'; button: number; bit: number; why: string }
    | { kind: 'stuck'; why: string };

export function giftIds(gift: Gift, female: boolean): readonly number[] {
    switch (gift) {
        case 'posy':
            return [MISC_ID.POSY];
        case 'bow':
            return BOW_IDS;
        case 'cake':
            return CAKE_IDS;
        case 'ring':
            return female ? RINGS_BRAND : RINGS_ASTRID;
    }
}

// Why: affection counts in tens by courting stage: 3 talks then the stage's gift or emote raise it by one each, and a closing talk moves it to the next ten.
// Why: the ring is only taken at 34, after the 3 stage-3 talks and the blown kiss.

/** The next courting move for affection `affection` and the courting flags `court`; pure. */
export function nextCourtAct(female: boolean, affection: number, court: number): CourtAct {
    const tier = Math.floor(affection / 10);
    const flag = (bit: number): boolean => courtFlag(court, bit);
    if (affection >= AFFECTION_DONE) {
        return { kind: 'done' };
    }
    if (tier === 0) {
        return { kind: 'talk', prefer: [], why: 'the opening talk' };
    }
    if (tier >= 1 && tier <= 3) {
        const talks = COURT_BIT.TALKS[tier - 1]!;
        for (let talk = 1; talk <= 3; talk++) {
            if (!flag(talks[talk - 1]!)) {
                return { kind: 'talk', prefer: [courtingAnswer(female, tier, talk)], why: `courting stage ${tier}, talk ${talk} of 3` };
            }
        }
    }
    switch (tier) {
        case 1:
            if (!flag(COURT_BIT.S1_GIVE)) {
                return { kind: 'give', gift: 'posy', why: 'the flowers' };
            }
            if (!flag(COURT_BIT.S1_EMOTE)) {
                // Why: `prince_brand.rs2` sets the flag for a clap or a cheer, and to a dance only says "You dance well, Madam."
                return female
                    ? { kind: 'emote', button: EMOTE.CLAP, bit: COURT_BIT.S1_EMOTE, why: 'applause' }
                    : { kind: 'emote', button: EMOTE.DANCE, bit: COURT_BIT.S1_EMOTE, why: 'a dance' };
            }
            return { kind: 'talk', prefer: [], why: 'the talk that ends courting stage 1' };
        case 2:
            if (!flag(COURT_BIT.S2_GIVE)) {
                return { kind: 'give', gift: female ? 'cake' : 'bow', why: 'the second gift' };
            }
            return { kind: 'talk', prefer: [], why: 'the talk that ends courting stage 2' };
        case 3:
            if (!flag(COURT_BIT.S3_EMOTE)) {
                return { kind: 'emote', button: EMOTE.BLOW_KISS, bit: COURT_BIT.S3_EMOTE, why: 'a blown kiss' };
            }
            if (affection === AFFECTION_RING) {
                return { kind: 'give', gift: 'ring', why: 'the ring' };
            }
            return {
                kind: 'stuck',
                why: `every stage-3 talk and the kiss are done but affection reads ${affection}, not ${AFFECTION_RING}, so the ring will not be taken`
            };
    }
    return { kind: 'stuck', why: `affection ${affection} is not a courting state` };
}
