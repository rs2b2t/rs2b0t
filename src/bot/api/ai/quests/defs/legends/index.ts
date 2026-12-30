import { customStep as step, prepareItem, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Game } from '../../../../game/Game.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Execution } from '../../../../execution/Execution.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { questRecord } from '../../data/quests.js';
import type { CustomStepProgress, QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { GEM_ROCKS, LQ_ID, LQ_ITEM, LQ_NPC, LQ_STAGE, inOctagram, legendsArea, type LegendsArea } from './areas.js';
import {
    askGujuoForWater,
    askForSeeds,
    blessBowl,
    cutReed,
    enterOctagram,
    enterShamanCave,
    fillBowlFromPool,
    findPoolDried,
    finishBraveryPotion,
    germinateSeeds,
    makeGoldenBowl,
    speakToUngadulu,
    summonDemon
} from './shaman.js';
import { enterGuild, handInTotem, replaceMap, startQuest, takeMachete, takeTraining } from './guild.js';
import { fight } from './fight.js';
import { foodRoom } from './foodRoom.js';
import { enterJungle, getBullroarer, leaveJungle, mapJungle, talkGujuo } from './jungle.js';
import { legendsPocket, type LegendsPocket } from './pockets.js';
import { swapWeapon } from './swapWeapon.js';
import { climbDownWinch, descendToGemRoom, descendToWinch, dropTrialRocks, takeBookOfBinding } from './trials.js';
import { growTotemPole, replaceEvilTotem, takeGildedTotem } from './totem.js';
import {
    banishSourceDemon,
    chargeHeartCrystal,
    climbLedges,
    collectSacredWater,
    crossBarrier,
    fillRecess,
    forgeHeartCrystal,
    leaveCaves,
    takeBlackDagger,
    tradeDaggerForSpell
} from './viyeldi.js';
import {
    BANK_ONLY_KIT,
    DESCENT_KIT,
    LEG_BANK,
    LQ_FOODS,
    ORB_RUNE_KIT,
    RUNE_KIT,
    SHOP_GP,
    bankOnly,
    banked,
    coinTopUp,
    deposit,
    dressForCombat,
    FOOD_FOR_SLOT,
    foodTopUp,
    fromBank,
    held,
    heldFood,
    ditchIds,
    junkHeld,
    owned,
    PRAYER_POTIONS,
    potionTopUp,
    potsHeld,
    provision,
    replacementOrb,
    sourceBankOnly,
    sourceFrom,
    sourceGems,
    sourceGoldBars,
    sourcePickaxe,
    warnLegendsReadiness,
    type LqItem
} from './supplies.js';
import { LQ_SHOP } from './areas.js';
import { ARDRIGAL, SNAKE_WEED } from '../../data/jungleHerbs.js';
import { identifyHerb, pickHerb } from './gather.js';
import { readLegendsProgress } from './journal.js';
import { driveUntil } from './scene.js';

// Why: Each sealed Karamja pocket requires its scripted exit before normal pathfinding can resume.

/** A step out of whatever pocket we are standing in, or null on open ground. */
function escapePocket(snap: QuestSnapshot): QuestStep | null {
    // Why: The underground shaman cave has no pocket id, so include it explicitly before treating the tile as open ground.
    const area = legendsArea(snap.tile);
    if (legendsPocket(snap.tile) !== null || area === 'viyeldiCaves' || area === 'shamanCaves') {
        return step('climb back out of the caves', leaveCaves);
    }
    if (area === 'jungle') {
        return step('cut back out of the Kharazi Jungle', leaveJungle);
    }
    return null;
}

/** Take `whenOpen` only once we are somewhere a bank walk can start from. */
function inTheOpen(snap: QuestSnapshot, whenOpen: QuestStep): QuestStep {
    return escapePocket(snap) ?? whenOpen;
}

// Why: Each leg has different fixed-slot costs, so food limits are set per leg from the remaining inventory space.
const FOOD = { jungle: 4, trials: 7, fight: 9 } as const;

const MACHETE_KIT = [
    { item: { id: LQ_ID.MACHETE, name: LQ_ITEM.MACHETE }, qty: 1 }
] as const;

const MAP_KIT = [
    { item: { id: LQ_ID.PAPYRUS, name: LQ_ITEM.PAPYRUS }, qty: 6 },
    { item: { id: LQ_ID.CHARCOAL, name: LQ_ITEM.CHARCOAL }, qty: 6 }
] as const;

const BOWL_KIT = [
    { item: { id: LQ_ID.GOLD_BAR, name: LQ_ITEM.GOLD_BAR }, qty: 2 },
    { item: { id: LQ_ID.HAMMER, name: LQ_ITEM.HAMMER }, qty: 1 },
    { item: { id: LQ_ID.KNIFE, name: LQ_ITEM.KNIFE }, qty: 1 }
] as const;

const BRAVERY_KIT = [
    { item: { id: LQ_ID.VIAL_WATER, name: LQ_ITEM.VIAL_WATER }, qty: 1 }
] as const;

const TRIALS_KIT = [
    { item: { id: LQ_ID.ROPE, name: LQ_ITEM.ROPE }, qty: 1 }
] as const;

/** Bank first, then Jiminua's counter in Tai Bwo Wannai. */
function fromShop(snap: QuestSnapshot, kit: readonly { item: { id: number; name: string }; qty: number }[]): QuestStep | null {
    return sourceFrom(snap, kit, LQ_SHOP.JIMINUA, SHOP_GP.JIMINUA, LEG_BANK.karamja);
}

// Why: `jungle_tree` empties every filled bowl state, so leave the island before filling it.

/** Holding a golden bowl with anything in it. */
function carryingWater(snap: QuestSnapshot): boolean {
    return [LQ_ID.GOLD_BOWL_WATER, LQ_ID.GOLD_BOWL_PURE, LQ_ID.GOLD_BOWL_BLESSED_WATER, LQ_ID.GOLD_BOWL_BLESSED_PURE]
        .some(id => held(snap, id) > 0);
}

// Why: Several quest rewards fail silently with a full pack, so clear spent mapping, forging, and boulder items first.

/** Every state a forged bowl can be in. */
const BOWLS: readonly number[] = [
    LQ_ID.GOLD_BOWL, LQ_ID.GOLD_BOWL_BLESSED, LQ_ID.GOLD_BOWL_WATER,
    LQ_ID.GOLD_BOWL_PURE, LQ_ID.GOLD_BOWL_BLESSED_WATER, LQ_ID.GOLD_BOWL_BLESSED_PURE
];

/** What the quest is done with, given where it has got to. */
function spentNow(snap: QuestSnapshot): number[] {
    const spent: number[] = [LQ_ID.VIAL];
    if (held(snap, LQ_ID.MAP_COMPLETE) > 0 || (!held(snap, LQ_ID.MAP) && (snap.stage ?? 0) >= LQ_STAGE.MAPPED_JUNGLE)) {
        spent.push(LQ_ID.PAPYRUS, LQ_ID.CHARCOAL);
    }
    // Why: The hammer is done after forging, and the machete can cut the reed without the knife.
    if (held(snap, LQ_ID.GOLD_BOWL_BLESSED) > 0 || held(snap, LQ_ID.GOLD_BOWL_BLESSED_PURE) > 0) {
        spent.push(LQ_ID.HAMMER, LQ_ID.KNIFE);
    }
    // Why: Any bowl state proves the sketch has served its only purpose.
    if (BOWLS.some(id => held(snap, id) > 0)) {
        spent.push(LQ_ID.GOLD_BOWL_SKETCH);
    }
    // Why: Keep Prayer potions until the final demon dies; stage 8 still has three demon fights, guardians, and the trials ahead.
    if ((snap.stage ?? 0) >= LQ_STAGE.DEFEATED_NEZI_FINAL) {
        spent.push(...PRAYER_POTIONS.map(pot => pot.id));
    }
    return spent.filter(id => held(snap, id) > 0);
}

/** Drop the named items, wherever we are standing. */
function ditch(ids: readonly number[]): (log: (m: string) => void) => Promise<boolean> {
    return async log => {
        const spent = Inventory.items().filter(item => ids.includes(item.id));
        for (const item of spent) {
            await item.interact('Drop');
            await Execution.delayTicks(1);
        }
        log(`dropped ${spent.length} spent item(s)`);
        return spent.length > 0;
    };
}

// Why: Bank and shop errands leave the island, and re-entry empties the bowl, so complete them before filling it.

/** A kit errand, routed back out to open ground when it was decided from inside. */
function offIsland(snap: QuestSnapshot, kit: QuestStep | null): QuestStep | null {
    if (!kit) {
        return null;
    }
    return legendsArea(snap.tile) === 'mainland' ? kit : inTheOpen(snap, kit);
}

/** Everything a descent to the winch spends, whether or not it is the first. */
function gateKit(snap: QuestSnapshot): QuestStep | null {
    return sourceBankOnly(snap, DESCENT_KIT)
        ?? sourceFrom(snap, ORB_RUNE_KIT, LQ_SHOP.MAGIC_GUILD, SHOP_GP.MAGIC_GUILD, LEG_BANK.runes)
        ?? sourcePickaxe(snap, LEG_BANK.karamja)
        // Why: the rope is tied once and recovered from the beams afterwards, but the first descent has no beams to search, and a spare costs a few coins at Jiminua's.
        ?? fromShop(snap, TRIALS_KIT);
}

// Why: The gate consumes the orb, so skip the kit check after crossing it.

/** The 2 pockets past the magic gate, where the orb it shattered is spent. */
const PAST_GATE: readonly LegendsPocket[] = ['winchRoom', 'viyeldiLedge'];

/** The descent kit, asked for anywhere the gate is still ahead of us. */
function descentKit(snap: QuestSnapshot): QuestStep | null {
    const at = legendsPocket(snap.tile);
    if (legendsArea(snap.tile) === 'viyeldiCaves' || (at !== null && PAST_GATE.includes(at))) {
        return null;
    }
    return offIsland(snap, gateKit(snap));
}

// Why: the book lies short of the magic gate, so the orb, its cast and the rope wait in the bank and food goes in their slots.

/** Everything the way to the Book of Binding swallows, none of which can be fetched from inside. */
function trialsKit(snap: QuestSnapshot): QuestStep | null {
    const kit = sourceBankOnly(snap, BANK_ONLY_KIT)
        ?? sourceFrom(snap, RUNE_KIT, LQ_SHOP.MAGIC_GUILD, SHOP_GP.MAGIC_GUILD, LEG_BANK.runes)
        ?? sourceGems(snap, LEG_BANK.karamja)
        ?? bankOnly(snap, { id: LQ_ID.LOCKPICK, name: LQ_ITEM.LOCKPICK }, 1)
        ?? sourcePickaxe(snap, LEG_BANK.karamja);
    if (kit?.kind === 'withdraw' && held(snap, LQ_ID.CHISEL) && GEM_ROCKS.every(gem => held(snap, gem.id))) {
        return { ...kit, room: { caps: [{ id: LQ_ID.CHISEL, qty: 0 }] } };
    }
    return kit;
}

// Why: At level 70, three flasks keep Protect from Melee active through the three aggressive guardians.
/** 3 flasks of 4 doses: 14 minutes of protection and the last slot the descent leaves. */
const FIGHT_POTS = 3;

// Why: Summoning drains 90% Prayer, so reserve a potion slot before filling remaining space with food.

/** Coin, prayer potions, food and a melee kit, taken only where a booth is reachable. */
function upkeep(snap: QuestSnapshot, food: number, pots = 0): QuestStep | null {
    const bank = LEG_BANK.karamja;
    return foodRoom(snap, food, bank)
        ?? coinTopUp(snap, undefined, bank)
        ?? potionTopUp(snap, pots, bank)
        ?? (heldFood(snap) < Math.ceil(food / 2) ? foodTopUp(snap, food, bank) : null)
        ?? swapWeapon(snap, bank)
        ?? dressForCombat(snap, bank);
}

// Why: Trials, chopping, and random events add items to an already tight pack, so reserve space before withdrawals.

/** Free slots at or below which a bank trip empties the pack of junk on its way past. */
const JUNK_RESERVE = 4;

/** Make room: at the booth the step was going to anyway, or on the ground. */
function makeRoom(snap: QuestSnapshot, chosen: QuestStep): QuestStep {
    // Why: a deposit makes the room itself, and eating for a slot first would cost the food it is made for.
    if (chosen.kind === 'deposit') return chosen;
    // Why: Deposit before bank or shop errands when useful junk is present; otherwise the planner could repeat a no-op deposit.
    if ((chosen.kind === 'withdraw' || chosen.kind === 'buy') && (snap.freeSlots ?? 28) <= JUNK_RESERVE && junkHeld(snap)) {
        return deposit(chosen.bank ?? LEG_BANK.karamja);
    }
    // Why: Dropping is irreversible, so wait until the pack is full.
    if ((snap.freeSlots ?? 1) > 0) {
        return chosen;
    }
    // Why: a pack with spent kit in it is already being dropped by the step above, and 2 drops racing each other shed one item a pass.
    const junk = spentNow(snap).length > 0 ? [] : ditchIds(snap);
    if (junk.length > 0) {
        return step('drop what the quest has no use for', ditch(junk));
    }
    // Why: 28 wanted things still leave no slot for the reed, the herb or the lump about to be handed over, and the lobster count is the only float in the pack.
    // Why: eating below the float's top-up threshold buys a slot the next withdraw spends on another lobster, a loop after a death, so only the surplus is edible.
    const spare = heldFood(snap) - Math.ceil(foodFor(snap, snap.stage ?? 0) / 2);
    const worst = FOOD_FOR_SLOT.find(f => held(snap, f.id) > 0);
    return spare > 0 && worst ? step(`eat a ${worst.name.toLowerCase()} to make room`, eatOne) : chosen;
}

/** Eat the worst food held, for the slot. */
async function eatOne(log: (m: string) => void): Promise<boolean> {
    const held = Inventory.items();
    const worst = FOOD_FOR_SLOT.find(f => held.some(item => item.id === f.id));
    const food = worst ? held.find(item => item.id === worst.id) : undefined;
    if (!food) {
        log('no food left to eat for the slot');
        return false;
    }
    if (!(await food.interact('Eat'))) return false;
    return Execution.delayUntilTicks(() => Inventory.items().every(item => item.slot !== food.slot || item.id !== food.id), 2);
}

// Why: the pack is tightest through the trials and the fights want the most food, so the float is chosen by where the quest is.
// Why: the Book of Binding in the pack says the trials are behind us and the octagram demon is next; both are stage 10.
function foodFor(snap: QuestSnapshot, stage: number): number {
    // Why: nothing after the last demon is a fight. The gilded totem is a walk to Radimus and 4 training sessions, so a fight float there (and `potsFor` reads this) is a bank trip for flasks the quest never drinks.
    if (stage >= LQ_STAGE.DEFEATED_NEZI_FINAL) {
        return FOOD.jungle;
    }
    // Why: everything from the winch down is a fight, 3 aggressive guardians then the demon at the source, so the trials float ends where the trials do.
    // Why: the stage turns on the way down the winch, past the last booth, so the potion in the pack speaks for the first descent.
    if (held(snap, LQ_ID.BOOK_OF_BINDING) > 0 || held(snap, LQ_ID.BRAVERY_POTION) > 0 || stage >= LQ_STAGE.ENTER_LOWER_DUNGEON) {
        return FOOD.fight;
    }
    if (stage >= LQ_STAGE.ASKED_GUJUO_WATER) {
        // Why: the runes and the gems for the book can leave less room than the float wants, and one slot has to stay free for what the leg picks up.
        const foodSlots = heldFood(snap) + (snap.freeSlots ?? 28) - 1;
        return Math.max(0, Math.min(FOOD.trials, foodSlots));
    }
    return FOOD.jungle;
}

// Why: the blessing is a prayer roll that takes 5 points a miss and refuses below 42, so the leg needs a flask as much as the demon does; a plain bowl in the pack says it hasn't happened yet.

/** How many prayer flasks this stage's next step wants. */
function potsFor(snap: QuestSnapshot, stage: number): number {
    if (foodFor(snap, stage) === FOOD.fight) {
        return FIGHT_POTS;
    }
    return held(snap, LQ_ID.GOLD_BOWL) > 0 ? BLESS_POTS : 0;
}

// Why: the trance takes 5 points a miss and misses about 3 times in 5, and a 42 bar is one dose back to full, so the doses are the throws and one potion buys 4.
const BLESS_POTS = 2;

// Why: the shopping happens before Radimus is asked for the quest, because both counters are a sea crossing from everything the quest then does.

function stageStart(snap: QuestSnapshot): QuestStep {
    return inTheOpen(snap, provision(snap) ?? step('ask Radimus Erkle for the quest', startQuest));
}

// Why: Radimus keeps a free machete in the cupboard beside his desk and refuses a second one, so the counter in Shilo is the fallback.
// Why: The cupboard counts banked machetes but gives none, so withdraw an existing one instead of retrying the cupboard.

function stageMapping(snap: QuestSnapshot): QuestStep {
    // Why: the completed notes are the mapping's receipt, so holding them means the leg is done whatever the varp says: `radimus_notes.rs2` only advances the stage when it swaps the notes and clears the 3 section bits as it goes.
    // Why: Without this guard, `mapJungle` returns immediate success on every stage-1 iteration.
    if (held(snap, LQ_ID.MAP_COMPLETE) > 0) {
        return stageBullroarer(snap);
    }
    if (held(snap, LQ_ID.MACHETE) === 0) {
        const machete = { id: LQ_ID.MACHETE, name: LQ_ITEM.MACHETE };
        return inTheOpen(snap, fromBank(snap, machete, 1)
            ?? step("take the machete from Radimus' cupboard", takeMachete));
    }
    const kit = legendsArea(snap.tile) === 'mainland'
        ? sourceBankOnly(snap, BANK_ONLY_KIT) ?? fromShop(snap, MAP_KIT)
        : null;
    if (kit) {
        return kit;
    }
    // Why: a missed sketch spends papyrus or charcoal, the counter that sells both is past the band, and the walk to it can't chop.
    const spent = held(snap, LQ_ID.PAPYRUS) === 0 || held(snap, LQ_ID.CHARCOAL) === 0;
    return (spent ? escapePocket(snap) : null) ?? step('map all three thirds of the Kharazi Jungle', mapJungle);
}

const GUJUO_RESCUE_PREFER = [
    'I will release Ungadulu...',
    'How do we make the totem pole?',
    'What can we do instead then?',
    'Can you get your people together?',
    'I want to develop friendly relations with your people.',
    'I was hoping to attract the attention of a native.'
];

const acceptRescue = talkGujuo(GUJUO_RESCUE_PREFER, undefined, 150_000, 'I will release Ungadulu...');

/** The gilded totem out of the bank, once Gujuo has given it. */
function bankedGift(snap: QuestSnapshot): QuestStep | null {
    // Why: Gujuo counts the bank before he hands another over, so an unread one is scanned first.
    return snap.stage === LQ_STAGE.GOT_GILDED_TOTEM ? fromBank(snap, { id: LQ_ID.GILDED_TOTEM, name: LQ_ITEM.GILDED_TOTEM }) : null;
}

function recoverJungleKit(snap: QuestSnapshot, stage: number): QuestStep | null {
    const gift = bankedGift(snap);
    if (gift) return gift;
    const needsRoarer = stage <= LQ_STAGE.GOT_GILDED_TOTEM && !held(snap, LQ_ID.GILDED_TOTEM) && !held(snap, LQ_ID.BULLROARER);
    if (needsRoarer) {
        const roarer = fromBank(snap, { id: LQ_ID.BULLROARER, name: LQ_ITEM.BULLROARER }, 1);
        if (roarer) return roarer;
    }
    if (held(snap, LQ_ID.MAP_COMPLETE)) {
        return needsRoarer ? step('trade a copy of the map for the bull roarer', getBullroarer) : null;
    }
    const hasNotes = held(snap, LQ_ID.MAP) > 0;
    if (hasNotes && !needsRoarer && !held(snap, LQ_ID.GILDED_TOTEM)) return null;

    const finished = fromBank(snap, { id: LQ_ID.MAP_COMPLETE, name: LQ_ITEM.MAP_COMPLETE }, 1);
    if (finished) return finished;
    if (!hasNotes) {
        return fromBank(snap, { id: LQ_ID.MAP, name: LQ_ITEM.MAP }, 1)
            ?? step('buy a replacement map from Radimus', replaceMap);
    }
    return fromShop(snap, MAP_KIT) ?? step('redraw the map of the Kharazi Jungle', mapJungle);
}

function stageBullroarer(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.BULLROARER) === 0) {
        return step('trade a copy of the map for the bull roarer', getBullroarer);
    }
    return step('swing the bull roarer and befriend Gujuo', acceptRescue);
}

function stageCave(): QuestStep {
    return step('find Ungadulu and talk through the flames', speakToUngadulu);
}

// Why: the sketch is Gujuo's answer to the pure-water question and the only client-visible proof that the stage moved with it.

function stageWater(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.GOLD_BOWL_SKETCH) === 0 && owned(snap, LQ_ID.GOLD_BOWL) === 0) {
        return step('ask Gujuo where the sacred water is', askGujuoForWater);
    }
    return stageBowl(snap);
}

// Why: a pack with its full kit has no other reason to visit a booth, so an unread bank is not scanned for these.

/** Take back the first of these quest items the bank is known to hold. */
function drawKnown(snap: QuestSnapshot, items: readonly LqItem[]): QuestStep | null {
    const item = items.find(i => banked(snap, i.id) > 0);
    return item ? fromBank(snap, item) : null;
}

/** A bowl forged earlier and left in the bank, the one with the least left to do first. */
function bankedBowl(snap: QuestSnapshot): QuestStep | null {
    return drawKnown(snap, [
        { id: LQ_ID.GOLD_BOWL_BLESSED, name: LQ_ITEM.GOLD_BOWL_BLESSED },
        { id: LQ_ID.GOLD_BOWL_BLESSED_PURE, name: LQ_ITEM.GOLD_BOWL_BLESSED_PURE },
        { id: LQ_ID.GOLD_BOWL, name: LQ_ITEM.GOLD_BOWL }
    ]);
}

/** The book itself when an earlier trip left it in the bank, else what the trials ask for it. */
function bookOrKit(snap: QuestSnapshot): QuestStep | null {
    return drawKnown(snap, [{ id: LQ_ID.BOOK_OF_BINDING, name: LQ_ITEM.BOOK_OF_BINDING }]) ?? trialsKit(snap);
}

function stageBowl(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.GOLD_BOWL_BLESSED_PURE) > 0) {
        return stageBook(snap);
    }
    if (held(snap, LQ_ID.GOLD_BOWL_BLESSED) === 0 && held(snap, LQ_ID.GOLD_BOWL) === 0) {
        const forged = bankedBowl(snap);
        if (forged) {
            return inTheOpen(snap, forged);
        }
        const bars = legendsArea(snap.tile) === 'mainland' ? sourceGoldBars(snap, LEG_BANK.karamja) : null;
        if (bars) {
            return bars;
        }
        const kit = legendsArea(snap.tile) === 'mainland' ? fromShop(snap, BOWL_KIT) : null;
        return kit ?? inTheOpen(snap, step('hammer two gold bars into a golden bowl', makeGoldenBowl));
    }
    if (held(snap, LQ_ID.GOLD_BOWL) > 0) {
        return step('have Gujuo bless the golden bowl', blessBowl);
    }
    const bookHeld = held(snap, LQ_ID.BOOK_OF_BINDING) > 0;
    // Why: the trials ask for no water, and the trip for the fight kit after them boils a filled bowl dry, so the book comes before the pool.
    // Why: the book is gone once the demon it calls is dead, and nothing sells the gems for another.
    if (!bookHeld && (snap.stage ?? 0) < LQ_STAGE.DEFEATED_NEZI_FIRE) {
        return stageBook(snap);
    }
    // Why: `jungle_tree` evaporates a filled bowl on every chop, so the last errand off the island runs before the pool.
    // Why: with the book in hand the next thing after the fill is a level-187 demon, and the bowl is still empty here, so this is the last free bank trip.
    const off = bookHeld ? offIsland(snap, upkeep(snap, FOOD.fight, FIGHT_POTS)) : null;
    if (off) {
        return off;
    }
    if (bookHeld && potsHeld(snap) === 0) {
        return inTheOpen(snap, prepareItem('Prayer potion(4)', FIGHT_POTS));
    }
    if (held(snap, LQ_ID.HOLLOW_REED) === 0) {
        return step('cut a hollow reed at the sacred pool', cutReed);
    }
    return step('syphon the sacred pool into the blessed bowl', fillBowlFromPool);
}

// Why: the book is conjured in the gem room and the magic gate past it is one-way, so this leg stops one crossing short of the winch.

async function bookLeg(log: (m: string) => void): Promise<boolean> {
    if (!(await enterShamanCave(log)) || !(await descendToGemRoom(log))) {
        return false;
    }
    return takeBookOfBinding(log);
}

// Why: the demon is `npc_del`ed on death, so his leaving the scene ends the fight; without it the loop sits out its budget and reports a win as a failure.

async function summonAndFight(log: (m: string) => void): Promise<boolean> {
    if (!(await summonDemon(log))) {
        return false;
    }
    const gone = (): boolean => !Npcs.query().name(LQ_NPC.NEZIKCHENED).within(14).exists();
    return fight({ npc: LQ_NPC.NEZIKCHENED, done: gone, ms: 420_000 }, log);
}

function stageBook(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.BOOK_OF_BINDING) === 0) {
        return offIsland(snap, bookOrKit(snap)) ?? step('fetch the Book of Binding from the gem room', bookLeg);
    }
    if (held(snap, LQ_ID.GOLD_BOWL_BLESSED_PURE) === 0) {
        return stageBowl(snap);
    }
    // Why: `stageBowl` fetches the fight kit while the bowl is empty, but a run arriving here with it filled never went through that, and `choose` only reaches its upkeep on the mainland while this is decided in the caves. Opening the book runs `stat_sub(prayer, 0, 90)`, a level-187 demon on a tenth of a prayer bar.
    // Why: the trip boils the bowl, and `stageBowl` refills it on the way back; a flask is worth a refill against this fight.
    const fightKit = offIsland(snap, upkeep(snap, FOOD.fight, FIGHT_POTS));
    if (fightKit) {
        return fightKit;
    }
    if (potsHeld(snap) === 0) {
        return inTheOpen(snap, prepareItem('Prayer potion(4)', FIGHT_POTS));
    }
    return step('open the Book of Binding on Ungadulu', summonAndFight);
}

function stageSeeds(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.YOMMI_SEEDS) === 0 && held(snap, LQ_ID.YOMMI_SEEDS_GERM) === 0) {
        return step('ask Ungadulu for the Yommi tree seeds', askForSeeds);
    }
    if (held(snap, LQ_ID.YOMMI_SEEDS_GERM) > 0) {
        return step('find the sacred pool fouled', findPoolDried);
    }
    if (held(snap, LQ_ID.GOLD_BOWL_BLESSED_PURE) === 0) {
        return stageBowl(snap);
    }
    return step('germinate the seeds in the bowl of sacred water', germinateSeeds);
}

// Why: only `gujuo_helpme` moves the varp, and it's 3 menus deep: pool-dried, then the source, then the offer of help.
// Why: the goodbye outranks the source question because the menu after the recipe offers both, and picking the source again walks the chain a second time.
const GUJUO_POTION_PREFER = [
    'If I went, could you help me?',
    'If I went in search of the source, could you help me?',
    'The water pool has dried up and I need more water.',
    'Where can I get more water for the Yommi tree?',
    'Ok thanks for your help.',
    'Where is the source of the spring of pure water?'
];

const askForRecipe = talkGujuo(GUJUO_POTION_PREFER, undefined, 150_000, 'If I went, could you help me?');

const BRAVERY_MIXTURES = [
    { id: LQ_ID.SNAKEWEED_MIXTURE, herb: ARDRIGAL },
    { id: LQ_ID.ARDRIGAL_MIXTURE, herb: SNAKE_WEED }
];

function stagePotion(snap: QuestSnapshot): QuestStep {
    // Why: a run without a potion beside the winch has drunk it there, so a climb that failed is tried again before another is brewed.
    const drunk = legendsPocket(snap.tile) === 'winchRoom' && snap.noProgress < 3;
    if (drunk || held(snap, LQ_ID.BRAVERY_POTION) > 0) {
        return descentKit(snap) ?? step('climb down the winch into the Viyeldi caves', descendLeg);
    }
    const mixtures = BRAVERY_MIXTURES.filter(mix => held(snap, mix.id) > 0);
    const ready = mixtures.find(mix => held(snap, mix.herb.id) > 0);
    if (ready) {
        return step(`finish the bravery potion with ${ready.herb.name}`, log => finishBraveryPotion(ready.herb, ready.id, log));
    }
    const open = escapePocket(snap);
    if (open) {
        return open;
    }
    const herbs = mixtures.length ? mixtures.map(mix => mix.herb) : [SNAKE_WEED, ARDRIGAL];
    const missingHerbs = herbs.filter(herb => !held(snap, herb.id) && !held(snap, herb.unidId));
    const needsVial = !mixtures.length && !held(snap, LQ_ID.VIAL_WATER);
    if ((snap.freeSlots ?? 28) < missingHerbs.length + Number(needsVial)) {
        const spareRunes = RUNE_KIT.map(({ item }) => item.id).filter(id => held(snap, id));
        if (spareRunes.length) return deposit(LEG_BANK.karamja, spareRunes);
    }
    for (const herb of herbs) {
        if (held(snap, herb.id) > 0) {
            continue;
        }
        if (held(snap, herb.unidId) > 0) {
            return step(`identify the ${herb.name}`, identifyHerb(herb));
        }
        return step(`pick the ${herb.name}`, pickHerb(herb));
    }
    const vial = fromShop(snap, BRAVERY_KIT);
    if (vial?.kind === 'withdraw' && held(snap, LQ_ID.CHISEL)) {
        return { ...vial, room: { caps: [{ id: LQ_ID.CHISEL, qty: 0 }] } };
    }
    if (vial) {
        return vial;
    }
    return {
        kind: 'useOn',
        item: LQ_ITEM.SNAKE_WEED,
        targetKind: 'item',
        target: LQ_ITEM.VIAL_WATER,
        anchor: LEG_BANK.karamja,
        product: LQ_ITEM.SNAKEWEED_MIXTURE
    };
}

// Why: the rope refuses anyone who hasn't drunk the potion, and the refusal is a chat line with no prompt, so drink before the climb.

async function drinkBravery(log: (m: string) => void): Promise<boolean> {
    const dose = Inventory.items().find(item => item.id === LQ_ID.BRAVERY_POTION);
    if (!dose) {
        return true;
    }
    // Why: A pending journal close cancels the Drink dialogue opened in the same tick.
    await Execution.delayTicks(2);
    if (!(await dose.interact('Drink'))) {
        return false;
    }
    // Why: Drink only asks whether you're sure; the swig and the bit the winch checks are behind the yes.
    return driveUntil(
        () => !Inventory.items().some(item => item.id === LQ_ID.BRAVERY_POTION),
        ["Yes, I'll bravely drink the bravery potion."],
        log,
        20_000
    );
}

async function descendLeg(log: (m: string) => void): Promise<boolean> {
    // Why: the swig counts for good but nothing shows that it was taken, so it waits for the winch, and a descent that turns back before it has its potion yet.
    if (!(await enterShamanCave(log)) || !(await descendToWinch(log)) || !(await drinkBravery(log))) {
        return false;
    }
    return climbDownWinch(log);
}

// Why: every leg below the winch stands on a tile the walker can't path to from anywhere else, so a run resumed on the surface climbs back down before it acts.

function viyeldiStep(snap: QuestSnapshot, name: string, run: (log: (m: string) => void) => Promise<boolean>): QuestStep {
    if (legendsArea(snap.tile) !== 'viyeldiCaves') {
        return descentKit(snap) ?? step('climb back down to the Viyeldi caves', descendLeg);
    }
    return step(name, run);
}

function stageCrystal(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.HEART_CRYSTAL_GLOW) > 0 || held(snap, LQ_ID.HEART_CRYSTAL) > 0) {
        return stageRecess(snap);
    }
    return viyeldiStep(snap, 'take the dragon heart off the three guardians', forgeHeartCrystal);
}

function stageRecess(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.HEART_CRYSTAL) > 0) {
        return viyeldiStep(snap, "charge the heart on the dragon's eye", chargeHeartCrystal);
    }
    return viyeldiStep(snap, 'slot the glowing heart into the recess', fillRecess);
}

function stageSpirit(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.HOLY_FORCE) > 0) {
        return viyeldiStep(snap, 'read the Holy Force at the spirit and kill it', banishSourceDemon);
    }
    if (held(snap, LQ_ID.DEATH_DAGGER) > 0) {
        return step('take the black dagger to Ungadulu', daggerToUngadulu);
    }
    return viyeldiStep(snap, 'push the boulder and hear Echned Zekin out', takeBlackDagger);
}

async function returnToUngadulu(log: (m: string) => void): Promise<boolean> {
    return await climbLedges(log) && await enterOctagram(log, 'touch');
}

async function daggerToUngadulu(log: (m: string) => void): Promise<boolean> {
    return await returnToUngadulu(log) && await tradeDaggerForSpell(log);
}

function stageSacredWater(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.GOLD_BOWL_BLESSED_PURE) > 0) {
        return stageGrow(snap);
    }
    if (held(snap, LQ_ID.GOLD_BOWL_BLESSED) === 0) {
        return waitStep('no empty blessed bowl to fill at the source');
    }
    return viyeldiStep(snap, 'shift the boulder and fill the bowl at the source', collectSacredWater);
}

const EAT_BELOW_HP = 0.6;

async function recoverBeforeTrials(log: (m: string) => void, progress: CustomStepProgress): Promise<boolean> {
    const target = Math.ceil(Skills.level('hitpoints') * EAT_BELOW_HP);
    let hp = Skills.effective('hitpoints');
    while (hp < target && !Game.inCombat()) {
        if (hp <= 0 || EventSignal.pending()) return false;
        await Sustain.run();
        if (Skills.effective('hitpoints') === hp && !Game.inCombat() && !EventSignal.pending()) {
            log(`resting at ${hp} HP before the trials corridor`);
            await Execution.delayUntil(() => EventSignal.pending() || Game.inCombat() || Skills.effective('hitpoints') !== hp, 90_000);
        }
        if (EventSignal.pending()) {
            progress.interruptedHealHp = hp;
            return false;
        }
        const next = Skills.effective('hitpoints');
        if (next <= hp) return next > 0 && Game.inCombat();
        Execution.noteProgress();
        progress.progressAt = Date.now();
        hp = next;
    }
    return hp > 0 && !EventSignal.pending();
}

function stageGrow(snap: QuestSnapshot): QuestStep {
    // Why: the carve moves the varp only when the pole is lifted, so for one tick the tree is done and the stage still says it is not.
    if (held(snap, LQ_ID.TOTEM_POLE) > 0) {
        return stageReplace(snap);
    }
    if (held(snap, LQ_ID.YOMMI_SEEDS_GERM) === 0) {
        if (held(snap, LQ_ID.YOMMI_SEEDS) > 0 && held(snap, LQ_ID.GOLD_BOWL_BLESSED_PURE) > 0) {
            return step('germinate the seeds in the bowl of sacred water', germinateSeeds);
        }
        if (held(snap, LQ_ID.YOMMI_SEEDS) === 0) {
            for (const id of [LQ_ID.YOMMI_SEEDS_GERM, LQ_ID.YOMMI_SEEDS]) {
                const count = banked(snap, id);
                if (count > 0) {
                    const take = fromBank(snap, { id, name: LQ_ITEM.YOMMI_SEEDS }, count);
                    if (take) return inTheOpen(snap, take);
                }
            }
            return inOctagram(snap.tile)
                ? step('ask Ungadulu for another set of seeds', askForSeeds)
                : step('return to Ungadulu for replacement Yommi seeds', returnToUngadulu);
        }
    }
    if (held(snap, LQ_ID.GOLD_BOWL_BLESSED_PURE) === 0) {
        if (held(snap, LQ_ID.GOLD_BOWL_BLESSED) === 0) {
            const bowl = fromBank(snap, { id: LQ_ID.GOLD_BOWL_BLESSED, name: LQ_ITEM.GOLD_BOWL_BLESSED }, 1);
            return bowl ? inTheOpen(snap, bowl) : stageBowl(snap);
        }
        if (legendsArea(snap.tile) === 'viyeldiCaves') {
            return step('fill the bowl again at the source', collectSacredWater);
        }
        if (legendsArea(snap.tile) === 'shamanCaves') {
            return step('climb back out of the caves', leaveCaves);
        }
        return step('refill the blessed bowl at the restored jungle pool', fillBowlFromPool);
    }
    const area = legendsArea(snap.tile);
    if (area === 'viyeldiCaves' || area === 'shamanCaves') {
        const exit = step('climb back out of the caves', log => leaveCaves(log, () => recoverBeforeTrials(log, exit)));
        return exit;
    }
    return step('grow a Yommi tree and carve a totem pole', growTotemPole);
}

function stageReplace(snap: QuestSnapshot): QuestStep {
    if (held(snap, LQ_ID.GILDED_TOTEM) > 0) {
        return inTheOpen(snap, step('take the gilded totem to Radimus', handInTotem));
    }
    const gift = bankedGift(snap);
    if (gift) {
        return inTheOpen(snap, gift);
    }
    if (held(snap, LQ_ID.TOTEM_POLE) > 0) {
        // Why: replacing the totem spawns Nezikchened for the last time, and the totems stand in the Kharazi jungle where `choose` never reaches its upkeep, so the fight kit is asked for here.
        const kit = offIsland(snap, upkeep(snap, FOOD.fight, FIGHT_POTS));
        if (kit) {
            return kit;
        }
        if (potsHeld(snap) === 0) {
            return inTheOpen(snap, prepareItem('Prayer potion(4)', FIGHT_POTS));
        }
        return step('replace the evil totem and kill what comes out', replaceEvilTotem);
    }
    return step('collect the gilded totem from Gujuo', takeGildedTotem);
}

export function decide(snap: QuestSnapshot): QuestStep {
    if (snap.journal === 'inProgress' && (snap.stage ?? 0) < LQ_STAGE.COMPLETE && held(snap, LQ_ID.SWAMP_ROCK) > 0) {
        return step('drop the trial rocks', dropTrialRocks);
    }
    const chosen = choose(snap);
    if (snap.journal === 'inProgress' && snap.stage === LQ_STAGE.RECEIVED_DAGGER
        && held(snap, LQ_ID.HOLY_FORCE) && legendsArea(snap.tile) === 'mainland') {
        const orb = replacementOrb(snap, chosen);
        if (orb) return orb;
    }
    return makeRoom(snap, chosen);
}

function choose(snap: QuestSnapshot): QuestStep {
    const area: LegendsArea = legendsArea(snap.tile);
    const stage = snap.stage ?? -1;

    if (snap.journal === 'complete' || stage >= LQ_STAGE.COMPLETE) {
        return escapePocket(snap) ?? { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    if (snap.stage === undefined) {
        return waitStep('Legends Quest journal stage unavailable');
    }
    if (area === 'unknown') {
        return waitStep('player location unavailable');
    }

    const spent = (snap.freeSlots ?? 9) <= 1 ? spentNow(snap) : [];
    if (spent.length > 0) {
        return step('drop what the quest has finished with', ditch(spent));
    }

    // Why: the Karamja ships and Hajedy's cart each want coin, and the walk to the jungle is "unreachable" without it, so the float comes before any leg.
    // Why: only on open ground, as a top-up decided inside a sealed pocket sends the walker at a booth it can't reach.
    // Why: never with water in the bowl, since the only way back into the jungle is a chop and every chop boils it off.
    if (area === 'mainland' && !carryingWater(snap)) {
        const kit = upkeep(snap, foodFor(snap, stage), potsFor(snap, stage));
        if (kit) {
            // Why: what the quest is finished with goes out before the bank hands anything over, or the top-up is capped by whatever room the junk left.
            const finished = spentNow(snap);
            return finished.length > 0 ? step('drop what the quest has finished with', ditch(finished)) : kit;
        }
        // Why: the machete and the axe open the jungle band and every leg from the map onwards crosses it, so a death that drops them is a dead run unless they're replaced like food.
        // Why: stage 1 is left alone, since Radimus hands the first machete over for nothing.
        if (stage >= LQ_STAGE.MAPPED_JUNGLE && stage < LQ_STAGE.RETURNED_TO_RADIMUS) {
            const missing = sourceBankOnly(snap, BANK_ONLY_KIT)
                ?? fromShop(snap, MACHETE_KIT)
                ?? recoverJungleKit(snap, stage);
            if (missing) return missing;
        }
    }

    switch (stage) {
        case LQ_STAGE.NOT_STARTED:
            return stageStart(snap);
        case LQ_STAGE.STARTED:
            return stageMapping(snap);
        case LQ_STAGE.MAPPED_JUNGLE:
        case LQ_STAGE.GOT_BULLROARER:
        case LQ_STAGE.SWUNG_BULLROARER:
            return stageBullroarer(snap);
        case LQ_STAGE.ACCEPTED_RESCUE:
        case LQ_STAGE.FOUND_ENTRANCE:
            return stageCave();
        case LQ_STAGE.SPOKE_UNGADULU:
            return stageWater(snap);
        case LQ_STAGE.ASKED_GUJUO_WATER:
            return stageBowl(snap);
        case LQ_STAGE.FILLED_BOWL:
        case LQ_STAGE.SUMMONED_NEZI_FIRE:
            return stageBook(snap);
        case LQ_STAGE.DEFEATED_NEZI_FIRE:
            return stageSeeds(snap);
        case LQ_STAGE.GERMINATED_SEEDS:
            // Why: the pool is a jungle loc and `cutReed` walks in on its own, so wrapping this in an escape sends the run out through the band and back for nothing.
            return step('find the sacred pool fouled', findPoolDried);
        case LQ_STAGE.POOL_DRIED:
            return step('ask Gujuo for the bravery potion recipe', askForRecipe);
        case LQ_STAGE.TALK_GUJUO_POOL:
            return stagePotion(snap);
        case LQ_STAGE.ENTER_LOWER_DUNGEON:
            return stageCrystal(snap);
        case LQ_STAGE.CRYSTAL_SMELTED:
            return stageRecess(snap);
        case LQ_STAGE.HEART_IN_RECESS:
            return viyeldiStep(snap, 'cross the barrier and rouse the spirit', crossAndRouse);
        case LQ_STAGE.PUSHED_BOULDER:
        case LQ_STAGE.RECEIVED_DAGGER:
            return stageSpirit(snap);
        case LQ_STAGE.DEFEATED_NEZI_WATER:
            return stageSacredWater(snap);
        case LQ_STAGE.SACRED_WATER:
            return stageGrow(snap);
        case LQ_STAGE.COLLECTED_TOTEM:
        case LQ_STAGE.SPAWNED_NEZI_FINAL:
        case LQ_STAGE.DEFEATED_NEZI_FINAL:
        case LQ_STAGE.REPLACED_TOTEM:
        case LQ_STAGE.GOT_GILDED_TOTEM:
            return stageReplace(snap);
        case LQ_STAGE.RETURNED_TO_RADIMUS:
        case LQ_STAGE.TRAINING_1:
        case LQ_STAGE.TRAINING_2:
        case LQ_STAGE.TRAINING_3:
        case LQ_STAGE.TRAINING_4:
            return inTheOpen(snap, step("take Radimus' four training sessions", takeTraining));
        default:
            return waitStep(`Legends Quest stage ${stage} is not implemented`);
    }
}

async function crossAndRouse(log: (m: string) => void): Promise<boolean> {
    if (!(await crossBarrier(log))) {
        return false;
    }
    return takeBlackDagger(log);
}

export const legends: QuestModule = {
    record: questRecord('legends'),
    bank: LEG_BANK.karamja,
    travelArea: tile => LEG_BANK.karamja.distanceTo(tile) <= 2 ? 'shiloBank' : 'unknown',
    exit: async log => await leaveCaves(log) && await leaveJungle(log),
    ownsInventory: true,
    coinFloat: 0,
    readProgress: readLegendsProgress,
    sustain: { foods: [...LQ_FOODS], eatBelowHp: EAT_BELOW_HP },
    warnReadiness: warnLegendsReadiness,
    decide
};

export { enterGuild, enterJungle, deposit };
