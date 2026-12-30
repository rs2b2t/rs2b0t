// docs/QUESTS.md
import { customStep, talkTo, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { spilloverStep } from '../../engine/provisioning.js';
import { BANK_SLOTS, UNBANKABLE_IDS } from '../../engine/room.js';
import { carriedRations, QUEST_FOOD_ITEMS } from '../../food.js';
import { Game } from '../../../../game/Game.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import { heldId as held } from '../../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { talkStrict } from '../../exec/primitives.js';
import {
    ARROWS_WANTED,
    IKOV_BOWS,
    IKOV_FOODS,
    IKOV_NAME,
    IKOV_OBJ,
    IKOV_TILE,
    LUCIEN_START,
    pastSouthGate,
    ROOTS_WANTED,
    WINELDA_STOP,
    nearSideOfLava
} from './areas.js';
import {
    arrowsSecured,
    bootsStep,
    escapePocket,
    pullTrapLever,
    southGateOpen,
    stockIceArrows,
    templeWalk,
    unlockSouthGate,
    wearFearPendant,
    wearingBoots
} from './dungeon.js';
import { fightFireWarrior, killLucien } from './fight.js';
import { IKOV_GEAR_NAMES, RANGED_ARMOUR_NAMES, rangedArmourStep } from './gear.js';
import { IKOV_STAGE, readIkovStage } from './journal.js';
import { heldOrBanked, HOB_ARRIVAL_RADIUS, restockStep, suppliesStep } from './supplies.js';
import { joinTheGuardians, leaveTheFarSide } from './temple.js';

const IKOV_ID = 'ikov';

/** Names the one spillover deposit must not bin; `depositPlan` matches on substrings. */
const IKOV_TOOLS = [
    'coins',
    'candle',
    'tinderbox',
    'knife',
    'iron axe',
    'yew logs',
    'flax',
    'bow string',
    ...IKOV_BOWS.map(bow => bow.name.toLowerCase()),
    'ice arrows',
    'boots of lightness',
    'pendant',
    'limpwurt root',
    'lever',
    'shiny key',
    ...IKOV_GEAR_NAMES
];

/** Lobster target and refill threshold for the Fire Warrior leg. */
const WARRIOR_FOOD = 8;
const WARRIOR_FOOD_FLOOR = 2;

// Why: the lava bridge weighs the pack, and stackables are free, so the trim is about the non-stackables the surface legs leave behind, the yew shortbow (3lb) and the iron axe most of all.
const BRIDGE_KEEP = ['coins', 'pendant', 'boots of lightness', 'ice arrows', 'lever', ...IKOV_FOODS.map(name => name.toLowerCase())];
const BOOTS_KEEP = [...BRIDGE_KEEP, 'candle', 'tinderbox', 'knife'];
const BOOTS_TOOLS = [IKOV_OBJ.KNIFE, IKOV_OBJ.TINDERBOX, IKOV_OBJ.LIT_CANDLE, IKOV_OBJ.UNLIT_CANDLE];
const FULL_BANK_TOOLS = [IKOV_OBJ.KNIFE, IKOV_OBJ.LIT_CANDLE];
const BRIDGE_WORN = new Set(['boots of lightness', 'pendant of lucien']);

function bridgeTrimStep(snap: QuestSnapshot, needBoots: boolean): QuestStep | null {
    const trim = spilloverStep(snap, BOOTS_KEEP);
    if (trim) return needBoots ? { ...trim, fullBankTools: FULL_BANK_TOOLS } : trim;
    if ([...snap.worn].some(name => !BRIDGE_WORN.has(name))) {
        return { kind: 'custom', name: 'remove equipment for the lava bridge', run: async () => {
            for (const item of Equipment.items()) {
                if (item.name && !BRIDGE_WORN.has(item.name.toLowerCase()) && !(await Equipment.unequip(item.name))) return false;
            }
            return true;
        } };
    }
    if (!wearingBoots() || Game.weight() < 0) return null;

    const tools = BOOTS_TOOLS.filter(id => held(snap, id) > 0);
    const slots = Math.max(0, BANK_SLOTS - (snap.bankIds?.size ?? 0));
    const retained = tools.filter(id => !snap.bankIds?.has(id)).slice(slots);
    const bankTools = tools.length > retained.length;
    // Why: With the knife still in the pack, five sharks and the lever read 0 kg on the return crossing.
    let remaining = retained.includes(IKOV_OBJ.KNIFE) ? 4 : 5;
    if (!bankTools) remaining = Math.min(remaining, Math.max(1, carriedRations(snap) - 1));
    const caps = [];
    for (const { id } of QUEST_FOOD_ITEMS) {
        const count = held(snap, id);
        const qty = Math.min(count, remaining);
        if (count > qty) caps.push({ id, qty });
        remaining -= qty;
    }
    if (!caps.length && !bankTools) return null;
    return { kind: 'deposit', keep: BRIDGE_KEEP, keepIds: [...UNBANKABLE_IDS, ...retained], caps };
}

/** Winelda's 20 roots are 20 slots; only coins, food and the pendant ride with them. */
const ROOTS_KEEP = ['coins', 'pendant', 'limpwurt root', ...IKOV_FOODS.map(name => name.toLowerCase())];

// Why: keeping the farm's food leaves 19 slots for a 20-root withdraw, which retries until the watchdog fires.
/** Nothing rides to Winelda but her roots and the pendant. */
const FERRY_KEEP = ['coins', 'pendant', 'limpwurt root'];

/** Withdraw anything the next leg needs that the pack does not already hold. */
function withdrawFor(snap: QuestSnapshot, wanted: { name: string; id: number; qty: number }[]): QuestStep | null {
    const missing = wanted.filter(item => held(snap, item.id) < item.qty);
    if (missing.length === 0) {
        return null;
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }
    const available = missing.filter(item => (snap.bankIds?.get(item.id) ?? 0) > 0);
    if (available.length === 0) {
        return null;
    }
    return { kind: 'withdraw', items: available.map(item => ({ name: item.name, id: item.id, qty: item.qty })) };
}

// Why: the lava bridge fails at any non-negative weight, so the bow and the arrows stay in the bank until the ice-arrow leg is done.
function bootsKitStep(snap: QuestSnapshot): QuestStep | null {
    const wanted: { name: string; id: number; qty: number }[] = [{ name: IKOV_NAME.KNIFE, id: IKOV_OBJ.KNIFE, qty: 1 }];
    const canLight = held(snap, IKOV_OBJ.UNLIT_CANDLE) > 0 && held(snap, IKOV_OBJ.TINDERBOX) > 0;
    if (!held(snap, IKOV_OBJ.LIT_CANDLE) && !canLight) {
        if (heldOrBanked(snap, IKOV_OBJ.LIT_CANDLE) > 0) {
            wanted.push({ name: IKOV_NAME.LIT_CANDLE, id: IKOV_OBJ.LIT_CANDLE, qty: 1 });
        } else {
            wanted.push(
                { name: IKOV_NAME.CANDLE, id: IKOV_OBJ.UNLIT_CANDLE, qty: 1 },
                { name: IKOV_NAME.TINDERBOX, id: IKOV_OBJ.TINDERBOX, qty: 1 }
            );
        }
    }
    const withdraw = withdrawFor(snap, wanted);
    if (withdraw) return withdraw;
    if (!held(snap, IKOV_OBJ.KNIFE)) {
        return { kind: 'grabGround', item: IKOV_NAME.KNIFE, anchor: IKOV_TILE.KNIFE_SPAWN, waitIfMissing: true };
    }
    return null;
}

function warriorStep(snap: QuestSnapshot): QuestStep {
    const owned = IKOV_BOWS.filter(bow => heldOrBanked(snap, bow.id) > 0);
    const usable = owned.filter(bow => bow.ranged <= (snap.ranged ?? 40));
    const bow = usable.find(bow => snap.wornIds?.has(bow.id))
        ?? usable.find(bow => held(snap, bow.id) > 0) ?? usable[0];
    if (!bow) {
        const first = owned[0];
        return waitStep(first ? `need Ranged ${first.ranged} to wield ${first.name}` : 'need a strung yew or magic bow');
    }
    if (!snap.wornIds?.has(bow.id)) {
        const withdraw = withdrawFor(snap, [{ ...bow, qty: 1 }]);
        if (withdraw) return withdraw;
    }
    // Why: the ice-chest circuit is 4 minutes of damage that eats the engine's one-shot float, so the bot reaches the Fire Warrior's door on an empty pack unless this leg refills it.
    const food = restockStep(snap, WARRIOR_FOOD, WARRIOR_FOOD_FLOOR);
    if (food) {
        return food;
    }
    const key = IKOV_NAME.ICE_ARROWS.toLowerCase();
    const banked = snap.bank?.get(key) ?? 0;
    if (!snap.worn.has(key) && !snap.inv.get(key) && banked > 0) {
        return { kind: 'withdraw', items: [{ name: IKOV_NAME.ICE_ARROWS, qty: Math.min(banked, ARROWS_WANTED) }] };
    }
    return { kind: 'custom', name: 'shoot the Fire Warrior of Lesarkus', run: log => fightFireWarrior(log, bow.id) };
}

// Why: Lucien re-issues only when `obj_gettotal` reads zero, and that counts the bank, so a banked pendant is one he refuses to replace.
function haveFearPendant(snap: QuestSnapshot): boolean {
    return heldOrBanked(snap, IKOV_OBJ.PENDANT_LUCIEN) > 0 || snap.wornIds?.has(IKOV_OBJ.PENDANT_LUCIEN) === true;
}

// Why: back on the near side at stage 60 the ferry walk crosses the Chamber of Fear's north gate again, so the pendant comes back before the guardians' leg; across the lava there is no walk back to Lucien.
// Why: Lucien counts the bank before he hands out another pendant, so an unread bank is read before he is asked.
function guardiansPendantStep(snap: QuestSnapshot): QuestStep | null {
    if (!snap.tile || !nearSideOfLava(snap.tile)) {
        return null;
    }
    if (snap.bankKnown && !haveFearPendant(snap)) {
        return talkTo(LUCIEN_START);
    }
    if (snap.wornIds?.has(IKOV_OBJ.PENDANT_LUCIEN) === true) {
        return null;
    }
    return withdrawFor(snap, [{ name: IKOV_NAME.PENDANT_LUCIEN, id: IKOV_OBJ.PENDANT_LUCIEN, qty: 1 }]);
}

// Why: `gotoNpc` walks without the bridge exclusion, and the ledge is 4 stage-gated doors deep, so the approach is the module's own walk.
async function talkToWinelda(log: (m: string) => void): Promise<boolean> {
    if (!(await escapePocket(log))) {
        return false;
    }
    if (!(await wearFearPendant(log))) {
        return false;
    }
    if (!(await templeWalk(IKOV_TILE.WINELDA, 2, log))) {
        return false;
    }
    return talkStrict(WINELDA_STOP.npc, WINELDA_STOP.prefer, log);
}

async function finishForArmadyl(log: (m: string) => void): Promise<boolean> {
    if (!(await leaveTheFarSide(log))) {
        return false;
    }
    return killLucien(log);
}

export function decide(snap: QuestSnapshot, fletchingLevel?: number): QuestStep {
    if (snap.journal === 'complete') {
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    const stage = snap.stage;
    if (stage === undefined) {
        return waitStep('Temple of Ikov journal stage unavailable');
    }
    if (stage === IKOV_STAGE.NOT_STARTED) {
        return talkTo(LUCIEN_START);
    }
    if (stage >= IKOV_STAGE.HELPING_ARMADYL) {
        return customStep('leave the temple and banish Lucien', finishForArmadyl);
    }

    if (stage >= IKOV_STAGE.PAID_WINELDA) {
        const pendant = guardiansPendantStep(snap);
        return pendant ?? customStep('join the Guardians of Armadyl', joinTheGuardians);
    }

    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }

    // Why: Lucien re-issues the pendant and the Door of Fear is shut without it; this sits below the stage-60 return so it can't fire on the far side of the lava, which has no walk back.
    if (!haveFearPendant(snap)) {
        return talkTo(LUCIEN_START);
    }
    const pendant = withdrawFor(snap, [{ name: IKOV_NAME.PENDANT_LUCIEN, id: IKOV_OBJ.PENDANT_LUCIEN, qty: 1 }]);
    if (pendant && snap.wornIds?.has(IKOV_OBJ.PENDANT_LUCIEN) !== true) {
        return pendant;
    }

    if (stage >= IKOV_STAGE.SPOKEN_WINELDA) {
        if (heldOrBanked(snap, IKOV_OBJ.LIMPWURT_ROOT) < ROOTS_WANTED) {
            const roots = suppliesStep(snap, { candle: false, bow: false, roots: true }, fletchingLevel);
            if (roots) {
                return roots;
            }
        }
        // Why: 20 unstackable roots plus coins and food fill the pack, so anything else has to go before the withdraw can land.
        const gathered = heldOrBanked(snap, IKOV_OBJ.LIMPWURT_ROOT) >= ROOTS_WANTED;
        const room = spilloverStep(snap, gathered ? FERRY_KEEP : ROOTS_KEEP);
        if (room) {
            return room;
        }
        const carry = withdrawFor(snap, [{ name: IKOV_NAME.LIMPWURT_ROOT, id: IKOV_OBJ.LIMPWURT_ROOT, qty: ROOTS_WANTED }]);
        if (carry) {
            return carry;
        }
        return customStep('pay Winelda her twenty limpwurt roots', talkToWinelda);
    }

    if (stage >= IKOV_STAGE.KILLED_WARRIOR) {
        return customStep('ask Winelda for the ferry across the lava', talkToWinelda);
    }

    // Why: the candle only lights the stairs down to the boots, so it leaves the kit once the boots are had.
    const needBoots = !wearingBoots() && heldOrBanked(snap, IKOV_OBJ.BOOTS) === 0;
    const supplies = suppliesStep(snap, { candle: needBoots, bow: true, roots: false }, fletchingLevel);
    if (supplies) {
        return supplies;
    }

    if (!arrowsSecured(snap) || needBoots) {
        // Why: the boots and the lever are both on the far side of a bridge that fails at any non-negative weight, so that descent carries the crossing kit and no armour.
        if (needBoots || !southGateOpen()) {
            const trim = bridgeTrimStep(snap, needBoots);
            if (trim) {
                return trim;
            }
            const kit = needBoots ? bootsKitStep(snap) : null;
            if (kit) {
                return kit;
            }
            // Why: `fetchBoots` completes one descent leg at a time, so keep it as a separate step before checking the gate.
            const boots = bootsStep(snap);
            if (boots) {
                return boots;
            }
            return customStep('unlock the south gate', unlockSouthGate);
        }
        // Why: past the lever the ice cavern needs no crossing, so this is the first leg that can wear anything, and 9 level-61 ice spiders stand on the circuit.
        const armour = rangedArmourStep(snap);
        if (armour) {
            return armour;
        }
        return customStep('stock ice arrows from the temple chests', stockIceArrows);
    }

    if (stage < IKOV_STAGE.PULLED_LEVER) {
        return customStep('disarm and pull the trap lever', pullTrapLever);
    }

    return warriorStep(snap);
}

export const ikov: QuestModule = {
    record: questRecord(IKOV_ID),
    travelArea: tile => {
        if (IKOV_TILE.HOBGOBLINS.distanceTo(tile) <= HOB_ARRIVAL_RADIUS) return 'hobgoblinCamp';
        return pastSouthGate(tile) ? 'iceCavern' : 'unknown';
    },
    // Why: the quest touches Ardougne, Catherby, Seers and the temple, so no one booth is close to every leg.
    bank: 'nearest',
    // Why: Winelda's 20 unstackable roots plus coins and the pendant leave 7 slots for the float.
    food: 6,
    grind: ['Hobgoblin', 'Fire Warrior of Lesarkus', 'Lucien'],
    tools: IKOV_TOOLS,
    fullBankTools: snap => {
        if (snap.journal === 'notStarted') return FULL_BANK_TOOLS;
        if (snap.stage !== IKOV_STAGE.STARTED || heldOrBanked(snap, IKOV_OBJ.BOOTS)) return [];
        return snap.wornIds?.has(IKOV_OBJ.PENDANT_LUCIEN) ? FULL_BANK_TOOLS : [...FULL_BANK_TOOLS, IKOV_OBJ.PENDANT_LUCIEN];
    },
    // Why: the ice cavern and the hobgoblin camp are crowds the bank may not dress for; 0.55 left 38 hp against 3 level-42 attackers and the bot died at 12 roots.
    sustain: { foods: IKOV_FOODS, eatBelowHp: 0.75 },
    readProgress: async () => {
        const stage = await readIkovStage();
        return stage === undefined ? undefined : { stage, flags: new Set<string>() };
    },
    observe: (snap, step) => {
        const t = snap.tile;
        const where = t ? `(${t.x},${t.z},${t.level})` : '(?)';
        return [
            `ikov: stage=${snap.stage ?? '?'} at ${where} step=${step.kind}`,
            `ikov: boots=${wearingBoots() ? 'worn' : 'no'} arrows=${snap.inv.get(IKOV_NAME.ICE_ARROWS.toLowerCase()) ?? 0}`
                + ` roots=${held(snap, IKOV_OBJ.LIMPWURT_ROOT)} pendant=${haveFearPendant(snap) ? 'yes' : 'no'}`
                + ` armour=${RANGED_ARMOUR_NAMES.filter(name => snap.worn.has(name)).length}/4 gate=${southGateOpen() ? 'open' : 'shut'}`
                + ` weight=${Game.weight()}kg`
        ];
    },
    decide: snap => decide(snap, Skills.effective('fletching'))
};

export { IKOV_STAGE };
