import { questPickaxe } from '../../pickaxe.js';
import { customStep as custom, decideJournalStage, prepareItem, talkTo, waitStep } from '../../engine/questSteps.js';
import { bankedId } from '../../engine/snapshotItems.js';
import { Execution } from '../../../../execution/Execution.js';
import { Reach } from '../../../../walking/Reach.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import type Tile from '../../../../../geometry/Tile.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { driveChoice, settleScene } from '../../exec/prompts.js';
import type { NpcStop } from '../../exec/primitives.js';
import { UP_ITEM } from '../upass/areas.js';
import {
    ANTIPOISON_IDS,
    FC_ID,
    FC_ITEM,
    FC_NPC,
    FC_STAGE,
    inChronozonLair
} from './areas.js';
import { combineCrest, fightChronozon } from './chronozon.js';
import { readFamilyCrestProgress } from './journal.js';
import { CALEB_KEEP, sourceCalebFish } from './fish.js';
import {
    craftPerfectJewellery,
    enterGoldMine,
    leaveGoldMine,
    mineRegion,
    minePerfectGold,
    PERFECT_ORE_NEEDED,
    smeltPerfectBars
} from './mine.js';
import {
    ANTIPOISON_GP,
    banked,
    bankedAntipoison,
    BLAST_RUNES,
    CALEB_FISH,
    coinTopUp,
    CREST_PART_IDS,
    deposit,
    FC_FOODS,
    foodTopUp,
    fromBank,
    goldMineRoom,
    hasPickaxe,
    hasWeapon,
    held,
    heldAntipoison,
    heldFood,
    heldName,
    LEG_BANK,
    MOULD_GP,
    RUBY_GP,
    RUNE_GP,
    SHOP,
    teleportKitTopUp,
    warnFamilyCrestReadiness,
    wieldWeapon,
    withdraw,
    type FcItem
} from './supplies.js';

const DIMINTHEIS_START: NpcStop = {
    npc: 'Dimintheis',
    anchor: FC_NPC.DIMINTHEIS,
    leash: 8,
    prefer: ['Why would a nobleman live in a dump like this?', 'So where is this crest?', 'Ok, I will help you.']
};

const DIMINTHEIS_FINISH: NpcStop = {
    npc: 'Dimintheis',
    anchor: FC_NPC.DIMINTHEIS,
    leash: 8,
    prefer: []
};

const CALEB_START: NpcStop = {
    npc: 'Caleb',
    anchor: FC_NPC.CALEB,
    leash: 8,
    prefer: ['Are you Caleb Fitzharmon?', 'So can I have your bit?', 'Ok, I will get those.']
};

// Why: handing the fish over promotes to stage 3 and then offers the question that promotes to stage 4, so one conversation covers both.
const CALEB_FISH_STOP: NpcStop = {
    npc: 'Caleb',
    anchor: FC_NPC.CALEB,
    leash: 8,
    prefer: ['Uh... what happened to the rest of it?', 'Thank you very much!']
};

const GEM_TRADER: NpcStop = {
    npc: 'Gem trader',
    anchor: FC_NPC.GEM_TRADER,
    leash: 8,
    prefer: ["I'm in search of a man named Avan Fitzharmon."]
};

const BOOT: NpcStop = {
    npc: 'Boot',
    anchor: FC_NPC.BOOT,
    leash: 8,
    prefer: ["Hello. I'm in search of very high quality gold."]
};

const CALEB_LOST: NpcStop = {
    npc: 'Caleb',
    anchor: FC_NPC.CALEB,
    leash: 8,
    prefer: ['I have lost the piece you gave me.']
};

const JOHNATHON: NpcStop = {
    npc: 'Johnathon',
    anchor: FC_NPC.JOHNATHON,
    leash: 8,
    prefer: []
};

/** Avan's NPC is called "Man" and Al Kharid is full of them, so he's addressed by id. */
async function talkToAvan(prefer: string[], log: (m: string) => void): Promise<boolean> {
    const find = () => Npcs.query().where(n => n.id === FC_NPC.AVAN_NPC_ID).nearest();
    if (!find() && !(await Traversal.walkResilient(FC_NPC.AVAN, { radius: 3, attempts: 4, timeoutMs: 180_000, log }))) {
        return false;
    }
    await settleScene();
    if (!find()) {
        log('Avan (npc 663) is not in the scene by the gold rocks');
        return false;
    }
    const status = await Reach.entityOp({
        find,
        op: 'Talk-to',
        expect: () => ChatDialog.isOpen() || ChatDialog.canContinue(),
        openWhenUnreachable: true,
        expectMs: 15_000,
        what: 'Avan',
        log
    });
    if (status !== 'done') {
        log('Avan never opened a dialogue');
        return false;
    }
    return driveChoice(prefer, log);
}

/** Any dose cures Johnathon; `opnpcu` accepts all 4. */
async function cureJohnathon(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(FC_NPC.JOHNATHON, { radius: 2, attempts: 4, timeoutMs: 180_000, log }))) {
        return false;
    }
    await settleScene();
    const potion = Inventory.items().find(i => (ANTIPOISON_IDS as readonly number[]).includes(i.id));
    const npc = Npcs.query().name('Johnathon').within(8).nearest();
    if (!potion || !npc) {
        log('no antipoison in the pack, or Johnathon is not upstairs');
        return false;
    }
    if (!(await potion.useOn(npc))) {
        return false;
    }
    await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 6000);
    // Why: Curing him opens a required three-choice Chronozon dialogue with no initial exit.
    return driveChoice(['Where can I find Chronozon?', 'I will be on my way now.'], log);
}

function collectCrest(snap: QuestSnapshot, ids: readonly number[], name: string): QuestStep {
    if ((snap.freeSlots ?? 28) < ids.length) return deposit([]);
    return { kind: 'withdraw', items: ids.map(id => ({ id, name, qty: 1 })) };
}

function missingFish(snap: QuestSnapshot): FcItem[] {
    return CALEB_FISH.filter(fish => held(snap, fish.id) === 0);
}

/** Source from bank, then shop, or return a wait step with the exact shortfall. */
function source(
    snap: QuestSnapshot,
    item: FcItem,
    qty: number,
    bank: Tile,
    shop?: { npc: string; anchor: Tile },
    estGp?: number
): QuestStep | null {
    const short = qty - held(snap, item.id);
    if (short <= 0) {
        return null;
    }
    const fromTheBank = fromBank(snap, item, qty, bank);
    if (fromTheBank) {
        return fromTheBank;
    }
    if (shop) {
        return { kind: 'buy', item: item.name, qty: short, shop, estGp: estGp ?? 5000 };
    }
    return waitStep(`need ${short}x ${item.name} — none in the bank and nothing sells it`);
}

// Why: the top-up is a third of the buy quantity; against `BLAST_MINIMUM` (one cast each) the teleport kit's 30 fire runes pass and the kill phase runs dry after 6 Fire Blasts.

/** Withdraw the blast runes when the pack is short, or null. */
function sourceRunes(snap: QuestSnapshot): QuestStep | null {
    for (const want of BLAST_RUNES) {
        if (held(snap, want.item.id) >= Math.ceil(want.qty / 3)) {
            continue;
        }
        const banked = fromBank(snap, want.item, want.qty, LEG_BANK.chronozon);
        if (banked) {
            return banked;
        }
        const useBetty = want.item.id === FC_ID.DEATH_RUNE && snap.tile && (
            SHOP.BETTY.anchor.distanceTo(snap.tile) <= 3 ||
            (snap.noProgress >= 2 && SHOP.AUBURY.anchor.distanceTo(snap.tile) <= 3)
        );
        const shop = useBetty ? SHOP.BETTY : SHOP.AUBURY;
        return { kind: 'buy', item: want.item.name, qty: want.qty, shop, estGp: RUNE_GP };
    }
    return null;
}

/** One to cure Johnathon, one for the spiders on the gate tiles. */
const ANTIPOISON_CARRY = 2;

// Why: 5 rune stacks, law, coins, the ring, 2 doses and the fragments leave about 19 slots after the pre-wilderness deposit, so more is a withdraw that can't complete.
const ENDGAME_FOOD = 16;

function sourceAntipoison(snap: QuestSnapshot, want: number): QuestStep | null {
    if (heldAntipoison(snap) >= want) {
        return null;
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank', bank: LEG_BANK.chronozon };
    }
    const inBank = bankedAntipoison(snap);
    if (inBank) {
        const step = fromBank(snap, inBank, want, LEG_BANK.chronozon);
        if (step) {
            return step;
        }
    }
    // Jiminua is a Karamja round trip, only worth it for the dose the quest can't proceed without.
    if (heldAntipoison(snap) === 0) {
        return { kind: 'buy', item: 'Antipoison(3)', qty: ANTIPOISON_CARRY, shop: SHOP.JIMINUA, estGp: ANTIPOISON_GP };
    }
    return null;
}

// Why: fetched at stage 8 since Varrock East and Aubury sit on the walk to the Jolly Boar Inn; sourcing each piece where first needed was 3 trips back to Varrock.

/** Everything the Johnathon-to-Chronozon run needs, in one visit. */
function endgameLoadout(snap: QuestSnapshot): QuestStep | null {
    const runes = sourceRunes(snap);
    if (runes) {
        // Coins only while there's still something to buy, or this and the pre-wilderness deposit undo each other.
        return coinTopUp(snap, 150_000, LEG_BANK.chronozon) ?? runes;
    }
    const potions = sourceAntipoison(snap, ANTIPOISON_CARRY);
    if (potions) {
        return potions;
    }
    const food = foodTopUp(snap, ENDGAME_FOOD, LEG_BANK.chronozon);
    if (food) {
        return food;
    }
    return wieldWeapon(snap, LEG_BANK.chronozon);
}

// Why: coins and the ring of dueling are what this deposit banks; law stays since the lair is wilderness level 3, under the level-20 spell cutoff, so the walk home past the black demons and giant skeletons becomes a Varrock teleport.
const WILDERNESS_KEEP = [
    ...FC_FOODS.map(f => f.toLowerCase()),
    ...BLAST_RUNES.map(r => r.item.name.toLowerCase()),
    FC_ITEM.LAW_RUNE.toLowerCase(),
    'antipoison',
    'scimitar'
];

const GOLD_KEEP = [
    'coins', "'perfect' gold ore", "'perfect' gold bar", "'perfect' ring", "'perfect' necklace",
    'ring mould', 'necklace mould', 'ruby', 'chisel', 'law rune', 'air rune', 'fire rune', 'earth rune', 'water rune'
];

// Why: any bank visit between the mine and the furnace puts the perfect gold away, and a leg that reads the pack alone goes back past the hellhounds for ore the account owns.

/** Draw the perfect gold already banked: the products, then the bars, then the ore; null when the bank adds nothing. */
function bankedPerfectGold(snap: QuestSnapshot, missing: FcItem[]): QuestStep | null {
    const bars = { id: FC_ID.PERFECT_GOLD_BAR, name: FC_ITEM.PERFECT_GOLD_BAR };
    const ore = { id: FC_ID.PERFECT_GOLD_ORE, name: FC_ITEM.PERFECT_GOLD_ORE };
    const draw = missing.filter(product => banked(snap, product.id) > 0).map(product => ({ ...product, qty: 1 }));
    let need = missing.length - draw.length - held(snap, bars.id) - held(snap, ore.id);
    if (!snap.bankKnown) {
        return need > 0 ? { kind: 'scanBank', bank: LEG_BANK.mine } : null;
    }
    for (const gold of [bars, ore]) {
        const qty = Math.min(need, banked(snap, gold.id));
        if (qty > 0) {
            draw.push({ ...gold, qty });
            need -= qty;
        }
    }
    if (draw.length === 0) {
        return null;
    }
    const bank = need > 0 ? LEG_BANK.mine : LEG_BANK.gold;
    const slots = draw.reduce((sum, item) => sum + item.qty, 0);
    return (snap.freeSlots ?? 28) < slots ? deposit(GOLD_KEEP, bank) : withdraw(draw, bank);
}

// Why: `%crestquest` isn't transmitted, so the journal is the only state read.

/** Pure decide over journal stage plus held items. */
export function decide(snap: QuestSnapshot): QuestStep {
    return decideJournalStage(snap, decideStage, 'Family Crest stage unavailable');
}

function decideStage(snap: QuestSnapshot, stage: number): QuestStep {
    if (stage >= FC_STAGE.COMPLETE) {
        return { kind: 'done' };
    }

    // The endgame outranks the stage: Chronozon's drop is the only evidence stage 10 finished, and the restored crest the only evidence of the combine.
    if (held(snap, FC_ID.FAMILY_CREST) > 0) {
        return talkTo(DIMINTHEIS_FINISH);
    }
    const missing = CREST_PART_IDS.filter(id => held(snap, id) === 0);
    if (missing.length === 0) {
        return custom('combine the three crest parts', combineCrest);
    }
    if (bankedId(snap, FC_ID.FAMILY_CREST) > 0) {
        return collectCrest(snap, [FC_ID.FAMILY_CREST], FC_ITEM.FAMILY_CREST);
    }
    const unaccounted = missing.filter(id => bankedId(snap, id) === 0);
    if (unaccounted.length === 0) {
        return collectCrest(snap, missing, FC_ITEM.CREST_PART);
    }

    const needCaleb = stage >= FC_STAGE.CALEB_WHERE && unaccounted.includes(FC_ID.CREST_FROM_CALEB);
    const needAvan = stage >= FC_STAGE.SPOKEN_JOHNATHON && unaccounted.includes(FC_ID.CREST_FROM_AVAN);
    const fightPending = stage === FC_STAGE.CURED_JOHNATHON && unaccounted.includes(FC_ID.CREST_FROM_CHRONOZON);
    if (fightPending && inChronozonLair(snap.tile)) {
        return custom('kill Chronozon with the four blasts', fightChronozon);
    }
    if (!snap.bankKnown && (needCaleb || needAvan || fightPending)) {
        return { kind: 'scanBank' };
    }
    if (needCaleb) {
        return talkTo(CALEB_LOST);
    }
    // Why: at stage 8 `switch_int(%crestquest)` sends `crest_avan_piece` to `avan_where`, which has no "I have lost the fragment" branch; that lives in `avan_pieces` from stage 9 on.
    if (needAvan) {
        return custom('ask Avan to replace the fragment', log =>
            talkToAvan(['I have lost the fragment you gave me.'], log));
    }

    if (stage === FC_STAGE.NOT_STARTED) {
        return talkTo(DIMINTHEIS_START);
    }

    // Why: one bank trip before the first long leg when nav teleports are on, since A* won't plan a hop the live inventory can't pay for and nothing else here carries law.
    // Why: skipped while Chronozon stands, since the wilderness deposit banks the kit on purpose and re-fetching walks 30 law and a ring of dueling back into the fight.
    if (!fightPending) {
        const teleKit = teleportKitTopUp(snap, LEG_BANK.start);
        if (teleKit) {
            return teleKit;
        }
    }

    // Caleb: the 5 cooked fish
    if (stage <= FC_STAGE.CALEB_PIECE) {
        if (stage === FC_STAGE.SPOKEN_DIMINTHEIS) {
            return talkTo(CALEB_START);
        }
        if (stage === FC_STAGE.SPOKEN_CALEB) {
            const short = missingFish(snap);
            if (short.length > 0) {
                if ((snap.freeSlots ?? 28) < short.length + 2) {
                    return deposit(CALEB_KEEP, LEG_BANK.caleb);
                }
                for (const fish of short) {
                    const step = fromBank(snap, fish, 1, LEG_BANK.caleb);
                    if (step) {
                        return step;
                    }
                }
                if (!snap.bankKnown) {
                    return { kind: 'scanBank', bank: LEG_BANK.caleb };
                }
                return sourceCalebFish(snap, short);
            }
        }
        return talkTo(CALEB_FISH_STOP);
    }

    // The desert: an Al Kharid trader, then Avan, then Boot
    if (stage === FC_STAGE.CALEB_WHERE) {
        return talkTo(GEM_TRADER);
    }
    if (stage === FC_STAGE.SPOKEN_GEM_TRADER) {
        return custom('ask Avan about the crest', log =>
            talkToAvan(["I'm looking for a man named Avan Fitzharmon."], log));
    }
    if (stage === FC_STAGE.SPOKEN_AVAN) {
        return talkTo(BOOT);
    }

    // Perfect gold: mine, smelt, craft, hand over
    if (stage === FC_STAGE.SPOKEN_BOOT) {
        const haveRing = held(snap, FC_ID.PERFECT_RUBY_RING) > 0;
        const haveNecklace = held(snap, FC_ID.PERFECT_RUBY_NECKLACE) > 0;
        if (haveRing && haveNecklace) {
            return custom('hand Avan the perfect jewellery', log => talkToAvan([], log));
        }

        const inMine = mineRegion(snap.tile) !== 'outside';
        const made = (haveRing ? 1 : 0) + (haveNecklace ? 1 : 0);
        const outstanding = 2 - made;
        const supply = held(snap, FC_ID.PERFECT_GOLD_BAR) + held(snap, FC_ID.PERFECT_GOLD_ORE);
        const oreShort = PERFECT_ORE_NEEDED - held(snap, FC_ID.PERFECT_GOLD_ORE);

        if (inMine) {
            // Why: with no slot and nothing to eat for one the rocks give nothing, and only a bank can change that.
            const roomForOre = snap.freeSlots !== 0 || heldFood(snap) > 0;
            if (supply < outstanding && oreShort > 0 && roomForOre) {
                return custom('mine perfect gold', minePerfectGold);
            }
            return custom('climb out of the gold mine', leaveGoldMine);
        }

        const fromTheBank = bankedPerfectGold(snap, [
            ...(haveRing ? [] : [{ id: FC_ID.PERFECT_RUBY_RING, name: FC_ITEM.PERFECT_RUBY_RING }]),
            ...(haveNecklace ? [] : [{ id: FC_ID.PERFECT_RUBY_NECKLACE, name: FC_ITEM.PERFECT_RUBY_NECKLACE }])
        ]);
        if (fromTheBank) {
            return fromTheBank;
        }

        if (supply < outstanding) {
            // Why: the walk back out costs the lever chain, so everything is sourced before entering.
            // Why: the bank is pinned to Ardougne because the next stop is Witchaven; from Boot, Falador is closer but the Falador-then-Witchaven walk is about 90 tiles longer.
            // Why: scan before deciding "buy from Nurmof", or the bot crosses the map for a pickaxe that was in the bank.
            if (!snap.bankKnown && (!hasPickaxe(snap) || !hasWeapon(snap) || heldFood(snap) === 0)) {
                return { kind: 'scanBank', bank: LEG_BANK.mine };
            }
            const room = goldMineRoom(snap, oreShort);
            if (room) {
                return room;
            }
            const pick = questPickaxe(snap);
            const pickaxe = pick?.carried ? null : pick ? fromBank(snap, pick, 1, LEG_BANK.mine)
                : { kind: 'buy' as const, item: 'Steel pickaxe', qty: 1, shop: SHOP.NURMOF, estGp: 2000 };
            if (pickaxe) {
                return pickaxe;
            }
            const food = foodTopUp(snap, 10, LEG_BANK.mine);
            if (food) {
                return food;
            }
            const arm = wieldWeapon(snap, LEG_BANK.mine);
            if (arm) {
                return arm;
            }
            return custom('climb down into the perfect-gold mine', enterGoldMine);
        }

        // Why: moulds, rubies, furnace and Avan are all in Al Kharid, so moulds and rubies are sourced before the smelt to keep it one trip.
        // Why: coins first, since a `buy` step withdraws its own `estGp` and buying the ring mould leaves the pack under it for the next purchase.
        if ((snap.freeSlots ?? 28) < 5) {
            return deposit(GOLD_KEEP, LEG_BANK.gold);
        }
        const legCoins = coinTopUp(snap, 50_000, LEG_BANK.gold);
        if (legCoins) {
            return legCoins;
        }
        const moulds: [FcItem, number][] = [
            [{ id: FC_ID.RING_MOULD, name: FC_ITEM.RING_MOULD }, haveRing ? 0 : 1],
            [{ id: FC_ID.NECKLACE_MOULD, name: FC_ITEM.NECKLACE_MOULD }, haveNecklace ? 0 : 1]
        ];
        for (const [mould, qty] of moulds) {
            if (qty === 0) {
                continue;
            }
            const step = source(snap, mould, qty, LEG_BANK.gold, SHOP.DOMMIK, MOULD_GP);
            if (step) {
                return step;
            }
        }
        const rubyShort = outstanding - held(snap, FC_ID.RUBY);
        if (rubyShort > 0) {
            const banked = fromBank(snap, { id: FC_ID.RUBY, name: FC_ITEM.RUBY }, outstanding, LEG_BANK.gold);
            if (banked) {
                return banked;
            }
            const uncut = { id: FC_ID.UNCUT_RUBY, name: 'Uncut ruby' };
            const rough = fromBank(snap, uncut, rubyShort, LEG_BANK.gold);
            if (rough) return rough;
            if (held(snap, uncut.id) > 0) {
                const chisel = source(snap, { id: FC_ID.CHISEL, name: 'Chisel' }, 1, LEG_BANK.gold, SHOP.DOMMIK, MOULD_GP);
                if (chisel) return chisel;
                return { kind: 'useOn', item: 'Chisel', targetKind: 'item', target: uncut.name, anchor: LEG_BANK.gold, product: FC_ITEM.RUBY };
            }
            if (snap.noProgress >= 2) return prepareItem(FC_ITEM.RUBY, outstanding);
            return { kind: 'buy', item: FC_ITEM.RUBY, qty: 1, shop: SHOP.GEM_MERCHANT, estGp: RUBY_GP };
        }
        if (held(snap, FC_ID.PERFECT_GOLD_ORE) > 0) {
            return custom('smelt the perfect gold', smeltPerfectBars);
        }
        return custom('craft the perfect gold jewellery', craftPerfectJewellery);
    }

    // Johnathon
    if (stage === FC_STAGE.AVAN_PIECE) {
        const load = endgameLoadout(snap);
        if (load) {
            return load;
        }
        return talkTo(JOHNATHON);
    }
    if (stage === FC_STAGE.SPOKEN_JOHNATHON) {
        // Normally already carried from stage 8; this only fires after a death.
        if (heldAntipoison(snap) === 0) {
            const potions = sourceAntipoison(snap, ANTIPOISON_CARRY);
            if (potions) {
                return potions;
            }
        }
        return custom('cure Johnathon with antipoison', cureJohnathon);
    }

    // Chronozon
    if (fightPending) {
        // Normally all fetched at stage 8; re-running the list re-provisions after a death.
        const load = endgameLoadout(snap);
        if (load) {
            return load;
        }
        // Bank the float before the wilderness, where dying drops it. Nothing past here costs coin.
        if (heldName(snap, FC_ITEM.COINS) > 0) {
            return deposit(WILDERNESS_KEEP, LEG_BANK.chronozon);
        }
        return custom('kill Chronozon with the four blasts', fightChronozon);
    }

    return waitStep(`no plan for Family Crest stage ${stage}`);
}

export const familycrest: QuestModule = {
    travelArea: tile => {
        if (LEG_BANK.mine.distanceTo(tile) <= 2) return 'ardougneBank';
        if (SHOP.BETTY.anchor.distanceTo(tile) <= 3) return 'betty';
        return SHOP.GEM_MERCHANT.anchor.distanceTo(tile) <= 3 ? 'gemMerchant' : 'unknown';
    },
    autoRetaliate: snap => !inChronozonLair(snap.tile),
    record: questRecord('crest'),
    bank: 'nearest',
    fullBankKeep: [UP_ITEM.HISTORY.id, UP_ITEM.ZAM_BOTTOM.id, UP_ITEM.ZAM_TOP.id],
    fullBankTools: [311, 309, FC_ID.RING_MOULD, FC_ID.UNCUT_RUBY],
    ownsInventory: true,
    tools: ['coins', 'ruby', 'ring mould', 'necklace mould', 'antipoison'],
    readProgress: readFamilyCrestProgress,
    sustain: { foods: [...FC_FOODS], eatBelowHp: 0.55 },
    warnReadiness: warnFamilyCrestReadiness,
    exit: leaveGoldMine,
    decide
};

// Test seams.
export { parseFamilyCrestJournal, readFamilyCrestProgress, describeJournal } from './journal.js';
export { FC_STAGE, FC_ID, FC_ITEM, FC_NPC, FC_QUEST, inPerfectGoldZone } from './areas.js';
export { mineRegion } from './mine.js';
export { BLASTS, SAFESPOT } from './chronozon.js';
export { CREST_KEEP_IDS, warnFamilyCrestReadiness, FC_OFFICIAL_SKILLS, teleportKitTopUp, teleportKitPlan, TELEPORT_KIT } from './supplies.js';
