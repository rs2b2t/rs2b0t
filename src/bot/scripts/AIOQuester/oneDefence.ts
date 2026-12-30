import { tryParseCombatStyle } from '../../api/combat/CombatStyle.js';
import type { QuestRecord } from '../../api/ai/quests/types.js';
import type { ActivityPlan } from '../AccountLeveler/types.js';

/** `safe`: nothing in the quest pays Defence; `skipStep`: safe only while the noted step is skipped; `never`: the quest itself pays Defence. */
export type OneDefenceVerdict = 'safe' | 'skipStep' | 'never';

export interface OneDefenceNote {
    verdict: OneDefenceVerdict;
    note: string;
}

// Why: every verdict was read off the LostCity 289 content: only quest_dragon, quest_druidspirit, quest_grail, quest_hero, quest_viking and quest_itgronigen call stat_advance(defence), and no quest script checks the Defence level, so a Defence floor in a def is the bot's own advisory.
// Why: 101 combat is the most a 1 Defence account reaches (99 Attack, Strength and Hitpoints with Prayer 94, 7.2M Prayer xp), and only two quests pay Prayer without Defence: The Restless Ghost (1,125) and Priest in Peril (1,406). Holy Grail and Legends' Quest (via Heroes' Quest) pay Defence too, so the rest is bones: the giants' big bones while training, then burying at a bank.
// Why: in-quest fights stay at 1 Defence because DefenceLock keeps the combat tab off Defensive, Controlled and Longrange, the three modes the server pays Defence for, including spells cast with Defensive selected.

const safe = (note: string): OneDefenceNote => ({ verdict: 'safe', note });
const never = (note: string): OneDefenceNote => ({ verdict: 'never', note });

export const ONE_DEFENCE: Readonly<Record<string, OneDefenceNote>> = {
    runemysteries: safe('No xp reward; live at 10 Hitpoints with no food it was left twice at 7 hitpoints against hits of up to 3, which holds the quest out for a day: carry food.'),
    doric: safe('Mining reward only.'),
    squire: safe('Smithing reward only.'),
    sheep: safe('Crafting reward only.'),
    priest: safe('Prayer reward only; the level 13 skeleton by the skull is fought off Defensive. Live at 10 Hitpoints with no food it was left twice at 7-8 hitpoints (hits of up to 3), which holds the quest out for a day: carry food.'),
    cook: safe('Cooking reward only.'),
    imp: safe('Magic reward only; the bead drops are the slow part at low levels, and the imp strip south of Ardougne needs a ship fare each way.'),
    haunted: safe('No xp reward; the closet skeleton was the most-lost fight live: with no food at 12-15 Hitpoints, six of ten accounts left it, most at 12 hitpoints or more. Carry food.'),
    hetty: safe('Magic reward only; the rat for its tail is fought in Aggressive.'),
    romeojuliet: safe('No xp reward.'),
    prince: safe('No xp reward.'),
    hunt: safe('No xp reward; the gardener is fought in Aggressive, and was left live at 9 Hitpoints with no food.'),
    blackarmgang: safe('No xp reward; the partner and certificate paths are unchanged.'),
    fluffs: safe('Cooking reward only.'),
    waterfall: safe('Attack and Strength rewards only.'),
    gobdip: safe('Crafting reward only; killing goblins for the mail was left two or three times by five accounts at 8-14 Hitpoints with no food, which holds the quest out for a day.'),
    demon: safe("No xp reward; Delrith is fought with Silverlight, off Defensive. At 1 Defence combat climbs slowly (Attack 33, Strength 34, 20 Hitpoints and Prayer 15 is combat 28), which the stone circle's dark wizards hunt (they hunt 40 and under, and single combat refuses a melee attack on Delrith while one casts). Live, every 1 Defence account at combat 28 waited on the old combat 42 gate; the def now casts Strikes at Delrith from 3239,3368-3373, outside every wizard's hunt and past his leash, so bring Strike runes. A cast from there sends Delrith fleeing to the far corner of his leash, out of a cast, until the caster is 25 tiles away, so once he has fled the def walks out past the south-east gate and back."),
    ball: safe('Hitpoints reward only.'),
    mcannon: safe('Crafting reward only; the giant bats at the Black Guard camp and in the goblin cave are aggressive to combat 54 and under, and a 1 Defence account at 20 Hitpoints with four bites of food was simulated down to 2 hitpoints, so bring more food or more Hitpoints.'),
    cog: safe('No xp reward.'),
    itgronigen: never('Each telescope look rolls random(12); Virgo (telescope model 3050) pays 875 Defence, and the def does not read the sign before the reward.'),
    drunkmonk: safe('Woodcutting reward only.'),
    arthur: safe('No xp reward; Sir Mordred is fought in Aggressive.'),
    grail: never('Pays 15,300 Defence xp (and Prayer) on completion.'),
    priestperil: safe('Prayer reward only.'),
    druidspirit: never('Pays 2,000 Defence xp (with Crafting and Hitpoints) on completion.'),
    mortton: safe('Crafting and Herblore rewards only; the walker only starts Nature Spirit to open the Mort Myre gate, and only finishing it pays Defence.'),
    blackknight: safe('No xp reward.'),
    druid: safe('Herblore reward only.'),
    zanaris: safe('No xp reward; the tree spirit takes strike spells, cast with the tab kept off Defensive.'),
    desertrescue: safe("Irena's xp choice is Fletching, Agility, Smithing or Thieving; Defence is not offered."),
    itwatchtower: safe('Magic reward only; the climb up the wall wants Agility 18 before the wizard gives any work, so a fresh account trains Agility first. Four level 53 ogres wander around Og and can attack while he talks, when no food can be eaten: we estimate about 55 damage at 1 Defence, so go with 61 Hitpoints or with Protect from Melee (Prayer 43). Gorad (80 hitpoints, hits up to 7) is fought for his tooth with Protect from Melee from Prayer 43, after a stop at the Yanille bank for up to 8 food. Once that is gone and two of his hits could kill, the account goes back for more while the bank holds some, at most 15 times and only until a second trip leaves him no weaker than before; after that, or with none banked, he is fought to the end, so bank plenty.'),
    vampire: safe('Attack reward only; at 1 Defence the Count waits for the Prayer 43 Protect from Melee route that preparation trains, never Defence 20.'),
    fishingcompo: safe('Fishing reward only.'),
    junglepotion: safe('Herblore reward only.'),
    tbwt: safe('Fishing, Cooking, Firemaking and Magic rewards only.'),
    zombiequeen: safe('Crafting and Agility rewards only.'),
    elemental_workshop: safe('Crafting and Smithing rewards only; the advisory quotes a Defence 40 floor, untested at 1 Defence and never trained.'),
    death: safe('Attack reward only; Tenzing wants ten cooked trout, so a fresh account needs them banked or Fishing 20 and Cooking 15 to make its own. Net fishing trains 1 to 20, where fly fishing starts.'),
    troll: safe('Agility xp from the climb only; the advisory reads min(Attack, Strength, Defence) so it always warns here, and Prayer 43 is the route.'),
    eadgar: safe('Herblore reward only; its combat advisory always warns at 1 Defence and trains nothing.'),
    elena: safe('Mining reward only.'),
    biohazard: safe('Thieving reward only.'),
    hazeelcult: safe('Thieving reward only.'),
    totem: safe('Thieving reward only; it wants Thieving 21, which Fight Arena and the other Thieving rewards leave a fresh account just short of.'),
    sheepherder: safe('No xp reward.'),
    crest: safe('No xp reward; a blast cast at Chronozon with Defensive selected would pay Defence, which the lock prevents.'),
    horror: safe('Magic, Strength and Ranged rewards only.'),
    scorpcatcher: safe('Strength reward only; its advisory reads min(Attack, Strength, Defence) and always warns at 1 Defence.'),
    arena: safe('Attack and Thieving rewards only; every beast, Bouncer (level 137, 116 hitpoints, hits up to 13) included, is fought with Strike spells from the cover behind the rock at 2594,3167, which they cannot reach once lured round it, so a 1 Defence account needs Strike runes for about 216 hitpoints of beasts, not Hitpoints. Melee there is what killed low-hitpoint accounts live.'),
    chompybird: safe('Ranged, Fletching and Cooking rewards only; the lock keeps the ogre bow off Longrange.'),
    seaslug: safe('No xp reward.'),
    murder: safe('Crafting reward only.'),
    tree: safe('Attack reward only; the Khazard stronghold has two commanders in a row, and at 1 Defence with Attack 33, Strength 34 and 20 Hitpoints a fight simulation had the first one eat all 14 bites of food and the second one kill the account. Train Hitpoints first. The warlord (170 hitpoints, hits up to 9) is left for the Ardougne bank once the food is gone and two of his hits could kill, but only while that bank holds more of the chosen food and the pack has room for it, at most 15 times and only until a second trip leaves him no weaker than before; after that, or with none banked, he is fought to the end, so bank plenty. A full pack drops one food to make room for his orbs; with no food to drop, they stay on the ground.'),
    grandtree: safe('Attack, Agility and Magic rewards only; the 18,400 Attack xp makes its Agility 25 worth training early, on the Gnome Stronghold course.'),
    ikov: safe('Ranged and Fletching rewards only; the fight uses Rapid. Five aggressive level 45 skeletons (hits up to 5) stand behind the Door of Fear, and the quest passes them four times with no armour, because the lava bridge weighs it: we estimate about 74 damage at 1 Defence, all of it stopped by Protect from Melee (Prayer 43). The ice spiders around the arrow chests took a 1 Defence account from 58 hitpoints to 25 on a test server while it ate, so bring plenty of food for the chests.'),
    itexam: safe('Mining and Herblore rewards only.'),
    upass: safe('Agility and Attack rewards only; the lock keeps the bow off Longrange for the arrow shots. Three paladins, Kalrag and three demons (57 to 87 hitpoints, hits up to 9) are fought past the last bank on the 8 food the kit packs, with Protect from Melee from Prayer 43; the kit packs no prayer potions. There is no bank or way out in there, so once the food is gone every fight goes on to its end: train Hitpoints and Prayer first.'),
    regicide: safe('Agility reward only.'),
    viking: never('Pays 2,812 xp in each of ten skills, Defence among them, on completion.'),
    dragon: never('Pays 18,650 Defence xp (and Strength) on completion.'),
    hero: never('Pays 3,075 Defence xp among its rewards, and needs Dragon Slayer.'),
    legends: never("Needs Hero's Quest, which pays Defence; Radimus also offers Defence, which the reward setting never picks under 1 Defence.")
};

// Why: a fresh 1 Defence account starts at 10 Hitpoints and quests before it trains; live (18-19 Dec 2026, ten accounts) every early quest with a fight was left at the eat line with no food, and two such near-deaths hold a quest out for a day.

/** Hitpoints under which a 1 Defence account with no food should not start a quest with a fight. */
export const ONE_DEFENCE_LOW_HP = 20;

/** The quests whose early fights the live accounts lost with no food. */
export const ONE_DEFENCE_FOOD_QUESTS: readonly string[] = ['priest', 'haunted', 'gobdip', 'hunt', 'runemysteries'];

/** A one-shot warning for a 1 Defence account too frail to fight its early quests without food; null when it is fine. */
export function oneDefenceReadiness(hitpoints: number, food: number): string | null {
    if (hitpoints <= 0 || hitpoints >= ONE_DEFENCE_LOW_HP || food > 0) return null;
    return `Hitpoints ${hitpoints} and no food: the early fights (${ONE_DEFENCE_FOOD_QUESTS.join(', ')}) are left at the eat line, and two near-deaths hold a quest out for a day. Bank some food or train Hitpoints to ${ONE_DEFENCE_LOW_HP} first.`;
}

export function oneDefenceNote(id: string): OneDefenceNote | undefined {
    return ONE_DEFENCE[id];
}

/** Maps each quest a 1 Defence account must not start to why: its own never verdict, or a prerequisite that has one. */
export function oneDefenceExclusions(records: readonly QuestRecord[], completed: ReadonlySet<string>): Map<string, string> {
    const byId = new Map(records.map(record => [record.id, record]));
    const reasonFor = (id: string, seen: Set<string>): string | null => {
        if (completed.has(id) || seen.has(id)) return null;
        seen.add(id);
        if (ONE_DEFENCE[id]?.verdict === 'never') return ONE_DEFENCE[id]!.note;
        for (const prerequisite of byId.get(id)?.requirements.quests ?? []) {
            if (reasonFor(prerequisite, seen)) return `Needs ${byId.get(prerequisite)?.name ?? prerequisite}, which pays Defence xp.`;
        }
        return null;
    };
    const reasons = new Map<string, string>();
    for (const record of records) {
        const reason = reasonFor(record.id, new Set());
        if (reason) reasons.set(record.id, reason);
    }
    return reasons;
}

/** Why a preparation activity would pay Defence xp, or null when it would not. */
export function defencePayingPlan(plan: ActivityPlan): string | null {
    if (plan.objective === 'defence' || plan.prerequisiteLevels?.defence !== undefined) return 'would train Defence';
    for (const key of ['meleeStyle', 'combatStyle'] as const) {
        const raw = plan.settings[key];
        const style = typeof raw === 'string' ? tryParseCombatStyle(raw) : null;
        if (style === 'defence' || style === 'controlled') return `fights in the ${style} style, which pays Defence xp`;
    }
    const range = plan.settings.rangeStyle;
    if (typeof range === 'string' && /^long[\s-]?range$/i.test(range.trim())) return 'fires in Longrange, which pays Defence xp';
    return null;
}
