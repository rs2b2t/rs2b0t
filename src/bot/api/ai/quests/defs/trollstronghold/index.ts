import { customStep as custom, prepareItem, talkTo, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { actions, type WorldTile } from '../../../../../adapter/ClientAdapter.js';
import { approxRunTilesBeforeEmpty } from '../../../../../event/webwalk/geometry/edgeCosts.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { foodCount as edibleCount, foodForms, foodHealAmount, isEdibleFood } from '../../../../combat/food.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import Tile from '../../../../../geometry/Tile.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { Skills } from '../../../../skills/Skills.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { questRecord } from '../../data/quests.js';
import { questFoodRequest } from '../../engine/preparationPolicy.js';
import { bankedName as banked, hasName as held, heldName as heldCount, wornName as worn } from '../../engine/snapshotItems.js';
import { hasFlag, type CustomStepProgress, type QuestModule, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { talkChoosingBy } from '../../exec/primitives.js';
import { DEFAULT_ATTACK_TICKS, foeByNpc, foeMaxHit } from '../../fight/melee.js';
import { bitesIn, foodPoolHeal, PRAYER_DRAIN_TICKS } from '../../fight/model.js';
import { QuestFood, questFoodNames } from '../../food.js';
import { QuestLoadout, questWornGear } from '../../gear.js';
import { weaponOf } from '../../../../loadout/loadoutPlan.js';
import {
    ARENA_EXIT,
    BOOT_COST,
    COIN_FLOAT,
    COMBAT_FOODS,
    PRAYER_POTIONS,
    PRAYER_POTION_TARGET,
    DENULTH_START,
    DUNSTAN_FINISH,
    FALADOR_WEST_BANK,
    FOOD_FLOOR,
    FOOD_TARGET,
    ITEM,
    TENZING_BOOTS,
    TENZING_DONE_RULES,
    TILE,
    WALK_FOOD,
    arenaExitCrossing,
    committed,
    dosesIn,
    keySlotFree,
    opensPrisonDoorItself,
    prisonSide,
    trollZone,
    walkDosesShort,
    type TrollZone
} from './areas.js';
import { attackable, fight, PROTECT, protectedWalk } from './combat.js';
import { TROLL_FLAG, TROLL_STAGE, readTrollStrongholdProgress } from './journal.js';

export {
    parseTrollStrongholdJournal,
    readTrollStrongholdProgress,
    TROLL_FLAG,
    TROLL_QUEST,
    TROLL_STAGE
} from './journal.js';
export { trollZone, committed, ITEM, COMBAT_FOODS, FOOD_TARGET, FALADOR_WEST_BANK } from './areas.js';

// Snapshot helpers

const CAKE_SLICE = 'Slice of cake';
const CAKES = [CAKE_SLICE, 'Cake', '2/3 cake'];
const GENERAL_RETRY_FOODS = [...COMBAT_FOODS, 'Shrimps'];

function healingPerSlot(name: string): number {
    return bitesIn(name) * foodHealAmount(name);
}

function foodNames(snap?: QuestSnapshot): string[] {
    if (!snap) return questFoodNames(GENERAL_RETRY_FOODS);
    if ((snap.progress?.stage ?? snap.stage) !== TROLL_STAGE.DEFEATED_DAD || held(snap, ITEM.PRISON_KEY)) {
        return questFoodNames(COMBAT_FOODS);
    }
    const carried = heldCount(snap, CAKE_SLICE);
    const availableHp = (carried + banked(snap, CAKE_SLICE)) * foodHealAmount(CAKE_SLICE);
    const retry = hasFlag(snap.progress, TROLL_FLAG.ENTERED_STRONGHOLD);
    const foods = retry ? GENERAL_RETRY_FOODS : COMBAT_FOODS;
    const topUp = retry && foodPoolHeal(snap.inv, COMBAT_FOODS) >= GENERAL_FOOD_HP;
    if (retry && !topUp && availableHp < GENERAL_FOOD_HP) {
        const cakeHp = CAKES.reduce((sum, name) => sum + (heldCount(snap, name) + banked(snap, name)) * healingPerSlot(name), 0);
        if (cakeHp >= GENERAL_FOOD_HP) return questFoodNames([...foods, ...CAKES]);
    }
    return questFoodNames(carried >= FOOD_FLOOR || availableHp >= GENERAL_FOOD_HP || topUp ? [...foods, CAKE_SLICE] : foods);
}

function foodCount(snap: QuestSnapshot, foods = foodNames(snap)): number {
    return foods.reduce((total, name) => total + heldCount(snap, name), 0);
}

const DAD = foeByNpc(1125);
const DAD_MAX_HIT = DAD ? foeMaxHit(DAD) : 27;
// Why: eight Trout (56 HP) ran out with a max hit (27 HP) still to cover.
const DAD_FOOD_HP = 56 + DAD_MAX_HIT;
const GENERAL = foeByNpc(1115);
const GENERAL_MAX_HIT = GENERAL ? foeMaxHit(GENERAL) : 38;
// Why: the crossing can use eight Bread (32 HP) before the General's 38 max hit.
const CROSSING_FOOD_HP = 32;
const GENERAL_FOOD_HP = CROSSING_FOOD_HP + GENERAL_MAX_HIT;

function generalOpeningHeal(maxHp: number): number {
    // Why: the second swing can land before the retreat clears melee range.
    return 2 * GENERAL_MAX_HIT + 1 - maxHp;
}

function hasFightFood(snap: QuestSnapshot, foods = foodNames(snap), count = foodCount(snap, foods)): boolean {
    if (count < FOOD_FLOOR) return false;
    if ((snap.progress?.stage ?? snap.stage) !== TROLL_STAGE.DEFEATED_DAD || held(snap, ITEM.PRISON_KEY)) return true;
    const prayer = (snap.prayer ?? 0) > 0 ? snap.prayerLevel ?? 0 : 0;
    if (prayer >= PROTECT.melee.level) return true;
    const healing = foodPoolHeal(snap.inv, foods);
    const zone = trollZone(snap.tile);
    const crossingAhead = zone !== 'stronghold' && (zone !== 'mountain' || !snap.tile || onEastApproach(snap.tile));
    if (crossingAhead && prayer < PROTECT.missiles.level && healing < CROSSING_FOOD_HP) return false;
    return !snap.hitpoints || healing >= generalOpeningHeal(snap.hitpoints);
}

function hasMissileProtection(snap: QuestSnapshot): boolean {
    return (snap.prayer ?? 0) > 0 && (snap.prayerLevel ?? 0) >= PROTECT.missiles.level;
}

function generalFoodHp(snap: QuestSnapshot): number {
    const reserve = RETURN_HP - (snap.hitpoints ?? RETURN_HP);
    if (reserve <= 0) return GENERAL_FOOD_HP;
    // Why: trips can cost nine Lobsters before the return crossing, or 25 Shrimps on a retry.
    const retry = hasFlag(snap.progress, TROLL_FLAG.ENTERED_STRONGHOLD);
    let remaining = FOOD_TARGET;
    let healing = 0;
    for (const name of foodNames(snap)) {
        const available = heldCount(snap, name) + banked(snap, name);
        const count = Math.min(remaining, available);
        healing += count * foodHealAmount(name);
        remaining -= count;
        if (!remaining) {
            if (available > count) healing += foodHealAmount(name);
            break;
        }
    }
    if (!retry) return Math.max(GENERAL_FOOD_HP, healing + reserve);
    const retryHp = Math.max(25 * foodHealAmount('Shrimps'), healing) + reserve;
    if (held(snap, 'Shrimps')) return retryHp;
    if (hasMissileProtection(snap)) {
        const ticks = (snap.prayer ?? 0) * PRAYER_DRAIN_TICKS;
        if (ticks >= 2 * THROWER_TICKS || PRAYER_POTIONS.some(name => held(snap, name) || banked(snap, name) > 0)) return retryHp;
    }
    const availableHp = COMBAT_FOODS.reduce((sum, name) =>
        sum + (heldCount(snap, name) + banked(snap, name)) * foodHealAmount(name), 0);
    const tripHp = THROWER_DAMAGE + GENERAL_MAX_HIT + TROLL_MAX_HIT + reserve;
    return Math.max(retryHp, Math.min(availableHp, tripHp));
}

// Loadout

/** Refusals are silent, `equip` returns false, so a re-picked item burns the run. */
const unwearable = new Set<string>();

const TIERS = ['rune', 'adamant', 'mithril', 'black', 'steel', 'iron', 'bronze'] as const;

const GEAR_SLOTS: readonly { slot: string; kinds: readonly string[] }[] = [
    // Troll General slash defence is 60 against 35 for stab and crush, so a longsword out-damages the same tier of scimitar here.
    { slot: 'weapon', kinds: ['2h sword', 'longsword', 'scimitar', 'battleaxe', 'warhammer', 'mace', 'sword'] },
    { slot: 'body', kinds: ['platebody', 'chainbody'] },
    { slot: 'legs', kinds: ['platelegs', 'plateskirt'] },
    { slot: 'helm', kinds: ['full helm', 'med helm'] },
    { slot: 'shield', kinds: ['kiteshield', 'sq shield'] }
];

function bestInBank(snap: QuestSnapshot, kinds: readonly string[]): string | null {
    for (const tier of TIERS) {
        for (const kind of kinds) {
            const name = `${tier} ${kind}`;
            if (unwearable.has(name)) {
                continue;
            }
            if (banked(snap, name) > 0 || held(snap, name)) {
                // Display casing: every log line and step label carries this name.
                return name[0]!.toUpperCase() + name.slice(1);
            }
        }
    }
    return null;
}

function wearingSlot(snap: QuestSnapshot, kinds: readonly string[]): boolean {
    for (const name of snap.worn) {
        if (kinds.some(kind => name.endsWith(kind))) {
            return true;
        }
    }
    return false;
}

/** What ran before loadouts existed. */
function scavengedGear(snap: QuestSnapshot): string[] {
    const out: string[] = [];
    for (const { slot, kinds } of GEAR_SLOTS) {
        if (wearingSlot(snap, kinds) || (slot === 'shield' && out.some(n => n.endsWith('2h sword')))) {
            continue;
        }
        const pick = bestInBank(snap, kinds);
        if (pick) {
            out.push(pick);
        }
    }
    return out;
}

/** A declared loadout is taken literally; declaring nothing falls back to scavenging. */
export function plannedGear(snap: QuestSnapshot): string[] {
    const declared = Object.values(questWornGear(snap));
    const names = declared.length > 0 ? declared : scavengedGear(snap);
    return names.filter(name => !unwearable.has(name.toLowerCase()) && !worn(snap, name));
}

function potionsHeld(snap: QuestSnapshot): number {
    return PRAYER_POTIONS.reduce((total, name) => total + heldCount(snap, name), 0);
}

function keepSet(snap: QuestSnapshot, foods: string[]): string[] {
    return [
        ...PRAYER_POTIONS,
        ITEM.COINS,
        ITEM.CLIMBING_BOOTS,
        ITEM.PRISON_KEY,
        ITEM.CELL_KEY_1,
        ITEM.CELL_KEY_2,
        ...foods,
        ...plannedGear(snap)
    ].map(n => n.toLowerCase());
}

function scanBank(): QuestStep {
    return { kind: 'scanBank', bank: FALADOR_WEST_BANK };
}

/** The kit in one step; a step per piece pays a task hand-off each, and `equip` already waits for the item to land. Refusals are shed. */
export function wearAll(names: readonly string[]): QuestStep {
    return {
        kind: 'custom',
        name: `wear ${names.join(', ')}`,
        run: async log => {
            for (const name of names) {
                if (Equipment.contains(name) || (await Equipment.equip(name))) {
                    continue;
                }
                log(`cannot wear ${name} — level or quest requirement; banking it and moving on`);
                unwearable.add(name.toLowerCase());
            }
            return true;
        }
    };
}

const wearOrShed = (name: string): QuestStep => wearAll([name]);

// Why: the boots are required, so a refusal is a dead end.
// Why: `opheld2,death_climbingboots` only lets them on once Death Plateau is complete, so the step says so and parks.

/** Wear the climbing boots. */
function wearBoots(): QuestStep {
    if (unwearable.has(ITEM.CLIMBING_BOOTS.toLowerCase())) {
        return waitStep('the server will not let these Climbing boots on — Death Plateau is not actually complete');
    }
    return wearOrShed(ITEM.CLIMBING_BOOTS);
}

function withdraw(items: { name: string; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items, bank: FALADOR_WEST_BANK };
}

// Why: this runs on every decide() tick while you're still on the mainland, so each branch has to be idempotent.
// Why: a step that does not change the snapshot spins here forever.

/** The loadout, in one pure pass; null when the pack is ready. */
export function prepare(snap: QuestSnapshot, zone: TrollZone = 'mainland', foodHp = 0, prayerLevel = Skills.level('prayer')): QuestStep | null {
    const bootsReady = held(snap, ITEM.CLIMBING_BOOTS) || worn(snap, ITEM.CLIMBING_BOOTS);
    const foods = foodNames(snap);
    const have = foodCount(snap, foods);
    const ready = hasFightFood(snap, foods, have);
    // Past the stile a bank trip means climbing back down the secret way; only a spent pack or missing boots is worth that.
    if (committed(zone) && bootsReady && ready) {
        if (!worn(snap, ITEM.CLIMBING_BOOTS)) {
            return wearBoots();
        }
        // Only the bank is out of reach up here.
        const carried = plannedGear(snap).filter(name => held(snap, name));
        if (carried.length > 0) {
            return wearAll(carried);
        }
        return null;
    }

    if (!snap.bankKnown) {
        return scanBank();
    }

    const keep = keepSet(snap, foods);
    if ([...snap.inv.keys()].some(name => !keep.includes(name))) {
        return { kind: 'deposit', keep, bank: FALADOR_WEST_BANK, exactKeep: true };
    }

    // One visit: Tenzing is 40 tiles west and the bank is east.
    const fromBank: { name: string; qty: number }[] = [];
    // One purchase, a standing float would mean a bank trip for 12gp of change.
    const needsBootMoney = !bootsReady && banked(snap, ITEM.CLIMBING_BOOTS) === 0;
    if (needsBootMoney && heldCount(snap, ITEM.COINS) < COIN_FLOAT && banked(snap, ITEM.COINS) > 0) {
        fromBank.push({
            name: ITEM.COINS,
            qty: Math.min(COIN_FLOAT - heldCount(snap, ITEM.COINS), banked(snap, ITEM.COINS))
        });
    }
    if (!bootsReady && banked(snap, ITEM.CLIMBING_BOOTS) > 0) {
        fromBank.push({ name: ITEM.CLIMBING_BOOTS, qty: 1 });
    }
    // A loadout names what you want; the bank may not have it.
    const missing: string[] = [];
    for (const name of plannedGear(snap)) {
        if (held(snap, name)) {
            continue;
        }
        if (banked(snap, name) > 0) {
            fromBank.push({ name, qty: 1 });
        } else {
            missing.push(name);
        }
    }
    // Optional for the fights, which are winnable on food alone; the walk over the throwers takes the doses its Protect from Missiles needs.
    let wantPotions = PRAYER_POTION_TARGET - potionsHeld(snap);
    let dosesShort = walkDosesShort(prayerLevel, snap.prayer ?? prayerLevel, dosesIn(snap.inv), false);
    for (const name of PRAYER_POTIONS) {
        if (wantPotions <= 0 && dosesShort <= 0) {
            break;
        }
        const available = banked(snap, name);
        if (available > 0) {
            const per = dosesIn(new Map([[name, 1]]));
            const take = Math.min(available, Math.max(wantPotions, Math.ceil(dosesShort / per)));
            fromBank.push({ name, qty: take });
            wantPotions -= take;
            dosesShort -= take * per;
        }
    }

    const food = foods.find(name => banked(snap, name) > 0);
    if (food) {
        let qty = FOOD_TARGET - have;
        if (foodHp > 0) {
            const heal = hasFlag(snap.progress, TROLL_FLAG.ENTERED_STRONGHOLD) ? healingPerSlot : foodHealAmount;
            const healing = foods.reduce((sum, name) => sum + heldCount(snap, name) * heal(name), 0);
            const kitSlots = fromBank.reduce((sum, item) => sum + (item.name === ITEM.COINS ? 1 : item.qty), 0);
            const roomBeforeKey = (snap.freeSlots ?? 28) - kitSlots - 1;
            const needed = Math.ceil((foodHp - healing) / heal(food));
            qty = Math.min(roomBeforeKey, Math.max(qty, needed));
        }
        if (qty > 0) fromBank.push({ name: food, qty: Math.min(qty, banked(snap, food)) });
    }
    if (fromBank.length > 0) {
        return withdraw(fromBank);
    }

    // Wear it here; the detour to Tenzing is 40 tiles of carrying it.
    const toWear = plannedGear(snap).filter(name => held(snap, name));
    if (toWear.length > 0) {
        return wearAll(toWear);
    }

    if (!bootsReady) {
        if (heldCount(snap, ITEM.COINS) < BOOT_COST) {
            return waitStep(`need ${BOOT_COST} gp for Climbing boots — bank has none`);
        }
        return custom('buy Climbing boots from Tenzing (12gp)', buyBoots);
    }
    if (!worn(snap, ITEM.CLIMBING_BOOTS)) {
        return wearBoots();
    }

    const stage = snap.progress?.stage ?? snap.stage;
    const huntingGeneral = stage === TROLL_STAGE.DEFEATED_DAD && !held(snap, ITEM.PRISON_KEY);
    if (huntingGeneral && zone === 'mainland' && held(snap, 'Shrimps') && !hasMissileProtection(snap)
        && hasFlag(snap.progress, TROLL_FLAG.ENTERED_STRONGHOLD) && (snap.hitpoints ?? RETURN_HP) < RETURN_HP
        && foodPoolHeal(snap.inv, foods) < foodHp) {
        return prepareItem('Trout', Math.ceil(foodHp / foodHealAmount('Trout')));
    }
    if (have === 0 || (huntingGeneral && !ready)) {
        const step = waitStep(`no combat food in the bank (tried ${foods.join(', ')})`);
        if (stage === TROLL_STAGE.STARTED || huntingGeneral) {
            const preferred = QuestFood.name || 'Trout';
            const item = questFoodRequest(trollstronghold, preferred, snap.bank)?.item ?? preferred;
            step.prepareFood = { item, count: Math.max(FOOD_TARGET, Math.ceil(foodHp / foodHealAmount(item))) };
        }
        return step;
    }
    // Why: the Thrower Trolls below the first rocks and on the mountain open on sight, and a walk never fights back.
    if (have < WALK_FOOD) {
        return waitStep(`not walking under the Thrower Trolls on ${have} food: ${WALK_FOOD} wanted and the bank has no more`);
    }
    const short = walkDosesShort(prayerLevel, snap.prayer ?? prayerLevel, dosesIn(snap.inv), false);
    if (short > 0) {
        return waitStep(`not walking under the Thrower Trolls: Protect from Missiles there and back wants ${short} more prayer potion doses and the bank has none (or restore the bar at an altar)`);
    }
    // Missing armour is survivable; a missing weapon is not worth walking up for.
    const weapon = weaponOf(QuestLoadout.current);
    if (weapon !== null && missing.some(name => name.toLowerCase() === weapon.toLowerCase())) {
        return waitStep(`loadout weapon '${weapon}' is not in the bank`);
    }
    if (!wearingSlot(snap, GEAR_SLOTS[0]!.kinds)) {
        return waitStep('no melee weapon — put one in your loadout, or bank one');
    }
    return null;
}

// Custom steps

const WALK = { radius: 4, attempts: 4, timeoutMs: 300_000 } as const;

async function walkTo(tile: Tile, radius: number, log: (m: string) => void, sustainAfterFirstClick = false): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === tile.level && tile.distanceTo(here) <= radius) {
        return true;
    }
    return Traversal.walkResilient(tile, { ...WALK, radius, log, sustainAfterFirstClick });
}

/** Mountain side of the troll pass, where the thrower gauntlet begins. */
const CAVE_MOUTH = new Tile(2908, 3654, 0);
const INSIDE_PASS = new Tile(2907, 10035, 0);
const THROWER_CORRIDOR = { minX: 2879, maxX: 2920, minZ: 3685, maxZ: 3711, level: 0 };
const PASS_BEND = new Tile(2916, 10025, 0);
const EAST_BEND = new Tile(2908, 3696, 0);
const THROWER_APPROACH = new Tile(2902, 3700, 0);
const THROWER_BEND = new Tile(2898, 3701, 0);
// Why: 34 HP and five Shrimps ran out from the bend. 49 HP and a Lobster made it through from the approach.
const THROWER_DAMAGE = 49;
// Why: throwers can keep hitting from tick 25 through 54 of the return run.
const THROWER_TICKS = 30;
const THROWER_DIRECT_HP = 61;
const SOUTH_BEND = new Tile(2862, 3663, 0);
// Why: the path to the cave takes 107 to 110 steps from within one tile of the bend.
const RETURN_STEPS = 110;
const MOUNTAIN_TROLL = foeByNpc(1138);
const TROLL_MAX_HIT = MOUNTAIN_TROLL ? foeMaxHit(MOUNTAIN_TROLL) : 13;
// Why: the bank walk takes hits in both the arena and the Secret Way.
const PASS_HP = 1 + 2 * TROLL_MAX_HIT;
// Why: the foodless bank walk took 45 damage at the arena cave exit before the fatal hit.
const FOODLESS_PASS_HP = 45 + TROLL_MAX_HIT + 1;
// Why: the foodless return took 53 damage before the last hit.
const RETURN_HP = 53 + TROLL_MAX_HIT + 1;
/** troll_thrower attackrange is 8; arm a little before they can start. */
const THROWER_RANGE = 11;

function throwerNear(): boolean {
    return Npcs.query().name('Thrower Troll').within(THROWER_RANGE).nearest() !== null;
}

function onEastApproach(tile: WorldTile): boolean {
    return tile.x >= EAST_BEND.x
        || EAST_BEND.distanceTo(tile) <= EAST_BEND.distanceTo(THROWER_APPROACH)
        || THROWER_APPROACH.distanceTo(tile) <= THROWER_APPROACH.distanceTo(THROWER_BEND);
}

function crossingSupplies(foods: string[]): { stocked: boolean; healing: number } {
    const pack = Inventory.items().filter(item => isEdibleFood(item, foods));
    const healing = pack.reduce((hp, item) => hp + healingPerSlot(item.name!), 0);
    const stocked = pack.length >= FOOD_FLOOR && (Prayer.available('Protect from Missiles') || healing >= CROSSING_FOOD_HP);
    return { healing, stocked };
}

// Why: 5 thrower trolls between the cave exit and the stronghold door open on sight at 8 tiles, and a walk never fights back, so the crossing is pure damage Protect from Missiles blocks outright.
// Why: prayer drains per tick, and held from Falador it empties the bar before the level-113 general is in sight.
// Why: the crossing is its own leg with the prayer following the throwers: up while one is in range, down once the last is behind us, about 40 tiles before the door.



/** Walk to the stronghold under a threat-tracking protection prayer. */
async function walkToStronghold(tile: Tile, radius: number, log: (m: string) => void, stage: number): Promise<boolean> {
    if (!(await crossArenaExit(stage, true, log))) {
        return false;
    }
    const zone = trollZone(Game.tile());
    if (zone === 'stronghold') {
        return walkTo(tile, radius, log);
    }
    if (zone !== 'mountain' && !(await walkTo(CAVE_MOUTH, 3, log))) {
        return false;
    }
    return protectedWalk('missiles', throwerNear, async () => {
        const here = Game.tile();
        if (tile === TILE.GENERAL && here && here.x >= SOUTH_BEND.x) {
            const foods = [...foodNames(), 'Cake'].flatMap(foodForms);
            let turnBack = false;
            if (onEastApproach(here)) {
                const beforeEastBend = here.x >= EAST_BEND.x && here.z <= EAST_BEND.z;
                if (beforeEastBend && crossingSupplies(foods).stocked && !(await walkTo(EAST_BEND, 0, log))) return false;
                const { stocked, healing } = crossingSupplies(foods);
                turnBack = !stocked;
                if (stocked && healing < GENERAL_FOOD_HP && !Prayer.available('Protect from Missiles')) {
                    const pastApproach = here.x < THROWER_APPROACH.x;
                    if (!pastApproach && !(await walkTo(THROWER_APPROACH, 0, log))) return false;
                    const hp = Skills.effective('hitpoints');
                    const approachHp = hp + crossingSupplies(foods).healing;
                    turnBack = approachHp <= THROWER_DAMAGE;
                    const direct = hp >= THROWER_DAMAGE && approachHp >= THROWER_DIRECT_HP;
                    if (!turnBack && !direct) {
                        if (!(await walkTo(THROWER_BEND, 0, log))) return false;
                        const bend = crossingSupplies(foods);
                        turnBack = !bend.stocked || Skills.effective('hitpoints') + bend.healing <= THROWER_DAMAGE;
                    }
                }
            }
            if (!turnBack && !(await walkTo(SOUTH_BEND, 1, log))) return false;
            if (turnBack || edibleCount(Inventory.items(), foods) < FOOD_FLOOR) {
                if (Game.autoRetaliateOn()) Game.setAutoRetaliate(false);
                if (turnBack) await walkTo(CAVE_MOUTH, 1, log);
                return false;
            }
        }
        return walkTo(tile, radius, log);
    }, log);
}

function targeted(): boolean {
    return Npcs.query().where(npc => npc.targetsMe()).exists();
}

function saveFoodForThrowers(minHp: number): boolean {
    const here = Game.tile();
    if (!here || Skills.level('hitpoints') >= minHp || Skills.effective('hitpoints') < PASS_HP) return false;
    return SOUTH_BEND.distanceTo(here) <= 1
        || (TILE.OUTSIDE_STRONGHOLD.distanceTo(here) <= 1 && !Game.inCombat() && !targeted());
}

function safeToSaveFood(): boolean {
    return saveFoodForThrowers(RETURN_HP) && !Game.inCombat() && !targeted() && !throwerNear();
}

export function reserveTrollReturnFood(stage: number | undefined): boolean {
    return stage === TROLL_STAGE.DEFEATED_DAD && safeToSaveFood()
        && !Prayer.available('Protect from Missiles') && !Inventory.contains(ITEM.PRISON_KEY)
        && edibleCount(Inventory.items(), [...foodNames(), 'Cake'].flatMap(foodForms)) < FOOD_FLOOR;
}

const REGEN_TICKS = 100;
type CrossingProgress = CustomStepProgress & { nextRegenTick?: number };

async function restBeforeCrossing(
    minHp: number, before: string, step: CrossingProgress, log: (m: string) => void
): Promise<boolean> {
    const target = Math.min(minHp, Skills.level('hitpoints'));
    let hp = Skills.effective('hitpoints');
    let lastHeal = -Infinity;
    // Why: the combat flag can linger for six seconds after the last hit.
    const underAttack = () => Game.inCombat() && (Skills.effective('hitpoints') < hp || targeted());
    while (hp > 0 && hp < target && !underAttack() && !throwerNear()) {
        if (EventSignal.pending()) return false;
        if (!saveFoodForThrowers(minHp)) await Sustain.run();
        if (Skills.effective('hitpoints') === hp && !EventSignal.pending() && !underAttack()) {
            log(`resting at ${hp} HP before ${before}`);
            await Execution.delayUntil(() => EventSignal.pending() || Skills.effective('hitpoints') !== hp || underAttack(), 90_000);
        }
        if (EventSignal.pending()) {
            step.interruptedHealHp = hp;
            return false;
        }
        if (underAttack()) break;
        const next = Skills.effective('hitpoints');
        if (next <= hp) return false;
        const tick = Game.tick();
        step.nextRegenTick = next === hp + 1 && tick - lastHeal === REGEN_TICKS ? tick + REGEN_TICKS : undefined;
        lastHeal = next === hp + 1 ? tick : -Infinity;
        Execution.noteProgress();
        step.progressAt = Date.now();
        hp = next;
    }
    return !EventSignal.pending() && Skills.effective('hitpoints') > 0;
}

export function restBeforeMountainReturn(step: CustomStepProgress, log: (m: string) => void): Promise<boolean> {
    const target = Prayer.available('Protect from Missiles') ? PASS_HP : RETURN_HP;
    return restBeforeCrossing(target, 'the mountain', step, log);
}

function passHp(approach: boolean): number {
    if (Prayer.available('Protect from Melee')) return PASS_HP;
    if (!edibleCount(Inventory.items(), [...foodNames(), 'Cake'].flatMap(foodForms))) return FOODLESS_PASS_HP;
    return approach ? PASS_HP + TROLL_MAX_HIT : PASS_HP;
}

function recoverInPass(here: QuestSnapshot['tile']): QuestStep | null {
    const hp = Skills.effective('hitpoints');
    if (!here || hp <= 0) return null;
    const approach = here.z > PASS_BEND.z + 1;
    if (hp >= Math.min(passHp(approach), Skills.level('hitpoints'))) return null;
    if (!approach && (targeted() || throwerNear())) return null;
    const step = custom('recover in Troll Pass before the arena', async log => {
        if (approach && !(await walkTo(PASS_BEND, 1, log))) return false;
        return restBeforeCrossing(passHp(false), 'the arena', step, log);
    });
    return step;
}

async function prepareReturnRun(step: CrossingProgress, log: (m: string) => void): Promise<boolean> {
    const food = edibleCount(Inventory.items(), [...foodNames(), 'Cake'].flatMap(foodForms));
    if (food >= FOOD_FLOOR) return true;
    const threatened = () => Game.inCombat() || targeted() || throwerNear();
    const stop = () => EventSignal.pending() || Skills.effective('hitpoints') <= 0;
    const interrupted = () => stop() || threatened();
    let energy = Game.energy();
    while (approxRunTilesBeforeEmpty(Game.weight(), energy * 100) < RETURN_STEPS) {
        if (!(await Execution.delayUntilTicks(() => interrupted() || Game.energy() > energy, 30))) return false;
        if (interrupted()) return !stop();
        energy = Game.energy();
        Execution.noteProgress();
        step.progressAt = Date.now();
    }
    if (!food && step.nextRegenTick !== undefined && Skills.level('hitpoints') < RETURN_HP) {
        // Why: the throwers dealt 55 damage on ticks 25 through 54 from the bend. Aim for a heal mid-run.
        const wait = step.nextRegenTick - Game.tick() - 32;
        if (wait > 0 && await Execution.delayUntilTicks(interrupted, wait)) return !stop();
    }
    if (Game.runEnabled() || interrupted()) return !stop();
    log(`enabling run at ${energy}% energy before the throwers`);
    if (!actions.setRun(true)) return false;
    return await Execution.delayUntilTicks(() => interrupted() || Game.runEnabled(), 5) && !stop();
}

function returnThroughPass(): QuestStep {
    const step = custom('return through Troll Pass to restock', async log => {
        if (trollZone(Game.tile()) === 'stronghold' && !(await walkTo(TILE.OUTSIDE_STRONGHOLD, 1, log))) return false;
        const here = Game.tile();
        if (!here || EventSignal.pending() || Skills.effective('hitpoints') <= 0) return false;
        if (CAVE_MOUTH.distanceTo(here) > 1) {
            if (!Prayer.available('Protect from Missiles')) {
                const atExit = TILE.OUTSIDE_STRONGHOLD.distanceTo(here) <= 1;
                const fleeingToBend = here.x < SOUTH_BEND.x && !atExit && Game.inCombat();
                if (!fleeingToBend && !(await restBeforeCrossing(RETURN_HP, 'the mountain', step, log))) return false;
                if (here.x < SOUTH_BEND.x) {
                    if (!(await walkSavingFood(() => walkTo(SOUTH_BEND, 1, log), safeToSaveFood))) return false;
                    if (!Game.inCombat() && !(await restBeforeCrossing(RETURN_HP, 'the throwers', step, log))) return false;
                }
                const at = Game.tile();
                if (at && SOUTH_BEND.distanceTo(at) <= 1 && !(await prepareReturnRun(step, log))) return false;
            }
            if (!(await protectedWalk('missiles', throwerNear, () => walkTo(CAVE_MOUTH, 1, log), log))) return false;
        }
        if (!(await restBeforeCrossing(passHp(true), 'Troll Pass', step, log))) return false;
        return Traversal.walkResilient(INSIDE_PASS, { ...WALK, radius: 1, avoidZones: [THROWER_CORRIDOR], log });
    });
    return step;
}

// Why: below stage 20 the Arena Exit sets Dad on the player instead of opening, so walks plan it only for a finished quest; from 20 until then the quest crosses it here.

/** Cross the Arena Exit by hand toward or away from the mountain when the walker cannot plan it; true once on the wanted side. */
async function crossArenaExit(stage: number, toPastExit: boolean, log: (m: string) => void): Promise<boolean> {
    const way = (): 'north' | 'south' | null => arenaExitCrossing(stage, Game.tile(), toPastExit);
    const first = way();
    if (first === null) {
        return true;
    }
    const stand = first === 'north' ? ARENA_EXIT.SOUTH : ARENA_EXIT.NORTH;
    const approach = (): Promise<boolean> => walkTo(stand, 1, log);
    if (!(await (first === 'south' ? protectedWalk('missiles', throwerNear, approach, log) : approach()))) {
        return false;
    }
    for (let attempt = 0; attempt < 3 && way() !== null; attempt++) {
        const exit = Locs.query().name('Arena Exit').action('Open').within(3).nearest();
        if (!exit) {
            log('no Arena Exit to open within 3 tiles');
            return false;
        }
        log(`opening the Arena Exit ${first}bound at stage ${stage}`);
        if (await exit.interact('Open')) {
            await Execution.delayUntil(() => way() === null, 5000);
        }
    }
    return way() === null;
}

// Why: the first unlock spends the Prison key and sets stage 30; after that the door opens with no key, but walks plan it only for a finished quest.

/** Unlock the Prison Door by hand from stage 30; true once on the cells' side. */
async function throughPrisonDoor(stage: number, log: (m: string) => void): Promise<boolean> {
    if (!opensPrisonDoorItself(stage) || prisonSide(Game.tile())) {
        return true;
    }
    if (!(await walkToStronghold(TILE.PRISON_DOOR, 1, log, stage))) {
        return false;
    }
    for (let attempt = 0; attempt < 3 && !prisonSide(Game.tile()); attempt++) {
        const door = Locs.query().name('Prison Door').action('Unlock').within(3).nearest();
        if (!door) {
            log('no Prison Door to unlock within 3 tiles');
            return false;
        }
        if (await door.interact('Unlock')) {
            await Execution.delayUntil(() => prisonSide(Game.tile()), 6000);
        }
    }
    if (!prisonSide(Game.tile())) {
        log('the Prison Door did not let us through');
    }
    return prisonSide(Game.tile());
}

/** Free a slot for the prison key: the General drops it on the floor, and a full pack cannot take it. */
async function makeKeyRoom(log: (m: string) => void): Promise<boolean> {
    const inv = new Map<string, number>();
    for (const item of Inventory.items()) {
        const name = (item.name ?? '').toLowerCase();
        if (name) {
            inv.set(name, (inv.get(name) ?? 0) + item.count);
        }
    }
    const plan = keySlotFree(inv, Inventory.free());
    if (plan === null) {
        log('no free slot for the prison key, and no food or empty vial to give up for one');
        return false;
    }
    if (plan.op === 'none') {
        return true;
    }
    const item = Inventory.first(plan.item);
    if (!item || !(await item.interact(plan.op))) {
        return false;
    }
    const ok = await Execution.delayUntil(() => Inventory.free() > 0, 3000);
    log(`room for the prison key: ${plan.op} ${plan.item} (free slot ${ok})`);
    return ok;
}

async function takePrisonKey(log: (m: string) => void): Promise<boolean> {
    if (!Inventory.contains(ITEM.PRISON_KEY) && GroundItems.query().name(ITEM.PRISON_KEY).within(12).nearest() !== null) {
        await makeKeyRoom(log);
    }
    return takeGround(ITEM.PRISON_KEY, log);
}

async function buyBoots(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(ITEM.CLIMBING_BOOTS) || Equipment.contains(ITEM.CLIMBING_BOOTS)) {
        return true;
    }
    if (Inventory.count(ITEM.COINS) < BOOT_COST) {
        log(`need ${BOOT_COST} coins for Climbing boots`);
        return false;
    }
    // Radius 1: Tenzing is inside his hut, and any wider radius is satisfied on the doorstep with the shut door in the way.
    if (!(await walkTo(TILE.TENZING, 1, log))) {
        return false;
    }
    const before = Inventory.count(ITEM.CLIMBING_BOOTS);
    // Why: judge by the boots; Tenzing's shop loop often leaves an objbox up, so `talkChoosingBy` reports failure for a talk that already handed them over and the retry walks the leg twice.
    await talkChoosingBy(TENZING_BOOTS.npc, TENZING_DONE_RULES, TENZING_BOOTS.prefer, log);
    return Execution.delayUntil(() => Inventory.count(ITEM.CLIMBING_BOOTS) > before, 8000);
}

// Why: below 20 hitpoints `defeat_dad` fires, setting the quest stage, healing Dad to full and offering a forfeit dialogue.
// Why: draining that dialogue is the win condition; leaving it up loses the win.

/** Fight Dad to his forfeit and drain the dialogue. */
async function fightDad(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(TILE.DAD, 6, log))) {
        return false;
    }
    let forfeited = false;
    let seen = false;
    const find = (): ReturnType<typeof attackable> => {
        const npc = attackable('Dad', 20);
        if (npc) {
            seen = true;
        }
        return npc;
    };
    return fight(
        {
            what: 'Dad',
            target: find,
            // Why: the Arena Exit re-adds him while the quest is below stage 20, and the Arena Entrance only spawns him once, so the Exit is the way back after a resume.
            onMissing: async () => {
                log('Dad is not in the arena — poking the Arena Exit to bring him back');
                if (!(await walkTo(new Tile(2916, 3628, 0), 1, log))) {
                    return false;
                }
                const exit = Locs.query().name('Arena Exit').action('Open').within(6).nearest();
                if (exit) {
                    await exit.interact('Open');
                    await Execution.delayTicks(3);
                }
                return true;
            },
            // The death path also sets the stage, so a Dad who vanished after we engaged counts as a win.
            won: () => forfeited || (seen && attackable('Dad', 24) === null && !Game.inCombat()),
            onDialogue: () => {
                forfeited = true;
            },
            dialogue: ["I'll be going now."],
            protect: 'melee',
            retreat: {
                maxHit: DAD_MAX_HIT,
                panicHp: heal => DAD_MAX_HIT - 2 * heal,
                foods: [...foodNames(), 'Cake'].flatMap(foodForms),
                leave: () => retreatTo(TILE.ARENA_GATE, 0, log)
            },
            guard: 600
        },
        log
    );
}

async function takeGround(name: string, log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(name)) {
        return true;
    }
    const drop = GroundItems.query().name(name).within(12).nearest();
    if (!drop) {
        return false;
    }
    log(`taking ${name}`);
    if (!(await drop.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.contains(name), 8000);
}

async function walkSavingFood(walk: () => Promise<boolean>, save: () => boolean): Promise<boolean> {
    const host = Sustain.hook;
    const sustain = async () => {
        if (!save()) await host?.();
    };
    Sustain.set(sustain);
    try {
        return await walk();
    } finally {
        if (Sustain.hook === sustain) Sustain.set(host);
    }
}

function retreatTo(tile: Tile, radius: number, log: (m: string) => void): Promise<boolean> {
    const start = Game.tick();
    // Why: both walkResilient and followPath can spend a tick eating before the first walk click.
    return walkSavingFood(() => walkTo(tile, radius, log, tile === TILE.OUTSIDE_STRONGHOLD), () => Game.tick() === start);
}

async function huntGeneral(stage: number, log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(ITEM.PRISON_KEY) || (await takePrisonKey(log))) {
        return true;
    }
    if (!(await walkToStronghold(TILE.GENERAL, 5, log, stage))) {
        return false;
    }
    await makeKeyRoom(log);
    const keyIsOurs = (): boolean =>
        Inventory.contains(ITEM.PRISON_KEY) || GroundItems.query().name(ITEM.PRISON_KEY).within(12).nearest() !== null;
    const ok = await fight(
        {
            what: 'Troll General',
            target: () => attackable('Troll General', 12),
            won: keyIsOurs,
            // Cowardly hunt mode: they never open on us, so a missing general is a respawn wait.
            onMissing: async () => walkToStronghold(TILE.GENERAL, 5, log, stage),
            protect: 'melee',
            retreat: {
                maxHit: GENERAL_MAX_HIT,
                disableRetaliationBeforeAttack: true,
                foodFloor: FOOD_FLOOR,
                minOpeningHeal: generalOpeningHeal(Skills.level('hitpoints')),
                panicHp: (heal, next = heal, hitGap) => {
                    const maxHp = Skills.level('hitpoints');
                    // Why: hits closer than one swing leave too little time to count on a second bite.
                    const secondBite = hitGap < (GENERAL?.attackTicks ?? DEFAULT_ATTACK_TICKS) ? 0 : next;
                    const oneBite = Math.min(Math.floor(maxHp / 2), GENERAL_MAX_HIT - heal);
                    return Math.max(Math.floor(maxHp / 4), oneBite, GENERAL_MAX_HIT - heal - secondBite);
                },
                foods: [...foodNames(), 'Cake'].flatMap(foodForms),
                leave: () => retreatTo(TILE.OUTSIDE_STRONGHOLD, 1, log)
            },
            guard: 900
        },
        log
    );
    if (!ok) {
        return false;
    }
    return takePrisonKey(log);
}

/** With the key in the pack the walker plans the Prison Door, and the unlock spends the key. */
async function enterPrison(stage: number, log: (m: string) => void): Promise<boolean> {
    return walkToStronghold(TILE.PRISON_LANDING, 3, log, stage);
}

// Why: cell keys sit on the belts of 2 sleeping guards, and pickpocketing is the quiet way.
// Why: a failed steal wakes the guard and killing the woken guard drops the same key, so neither outcome is a dead end.

const EMPTY_POCKET = /^You pick the guard's pocket but find nothing\.$/;

async function freePrisoner(guard: string, key: string, stand: Tile, door: Tile, log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < 25; attempt++) {
        if (Inventory.contains(key) || (await takeGround(key, log))) {
            return unlockCell(key, door, stand, log);
        }
        if (!(await walkTo(stand, 2, log))) {
            return false;
        }
        const sleeping = Npcs.query().name(guard).action('Pickpocket').within(6).nearest();
        if (sleeping && Skills.effective('thieving') >= 30) {
            const mark = GameMessages.mark();
            if (await sleeping.interact('Pickpocket')) {
                await Execution.delayUntil(() => Inventory.contains(key) || GameMessages.sawSince(mark, EMPTY_POCKET), 5000);
                if (Inventory.contains(key)) {
                    log(`pickpocketed ${guard} for ${key}`);
                    return unlockCell(key, door, stand, log);
                }
                // Why: a successful empty pickpocket means the key is held or the prisoner is already free.
                if (GameMessages.sawSince(mark, EMPTY_POCKET)) {
                    log(`${guard} has no ${key}, prisoner already free`);
                    return true;
                }
            }
            await Execution.delayTicks(2);
            continue;
        }
        // Awake (or Thieving too low): put it down and take the key off the floor.
        const woken = attackable(guard, 8);
        if (!woken) {
            await Execution.delayTicks(2);
            continue;
        }
        await fight(
            {
                what: guard,
                target: () => attackable(guard, 8),
                won: () =>
                    Inventory.contains(key) || GroundItems.query().name(key).within(8).nearest() !== null,
                protect: 'melee',
                guard: 400
            },
            log
        );
    }
    log(`could not get ${key} from ${guard}`);
    return false;
}

async function unlockCell(key: string, door: Tile, stand: Tile, log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(stand, 1, log))) {
        return false;
    }
    const cell = Locs.query()
        .name('Cell Door')
        .action('Unlock')
        .where(l => l.tile().x === door.x && l.tile().z === door.z)
        .nearest();
    if (!cell) {
        log(`no Cell Door to Unlock at (${door.x},${door.z})`);
        return false;
    }
    const before = Inventory.count(key);
    if (!(await cell.interact('Unlock'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.count(key) < before, 8000);
}

const GODRIC_DOOR = new Tile(2832, 10078, 0);
const EADGAR_DOOR = new Tile(2832, 10082, 0);

export function freeEadgarCell(log: (m: string) => void): Promise<boolean> {
    return freePrisoner('Berry', ITEM.CELL_KEY_2, TILE.EADGAR_CELL, EADGAR_DOOR, log);
}

// Why: freeing Godric advances the stage and `decide()` then walks out to Dunstan, so anything optional happens first.
// Why: Eadgar is optional here and required for Eadgar's Ruse, which is worth one pickpocket while standing here.

/** Free both prisoners, Eadgar before Godric. */
async function freePrisoners(stage: number, freedEadgar: boolean, log: (m: string) => void): Promise<boolean> {
    if (!(await throughPrisonDoor(stage, log)) || !(await walkToStronghold(TILE.PRISON_LANDING, 4, log, stage))) {
        return false;
    }
    if (!freedEadgar && !(await freeEadgarCell(log))) {
        log('could not free Mad Eadgar, carrying on to Godric');
    }
    return freePrisoner('Twig', ITEM.CELL_KEY_1, TILE.GODRIC_CELL, GODRIC_DOOR, log);
}

// decide

const MAINLAND_BOUND = new Set<QuestStep['kind']>(['scanBank', 'deposit', 'withdraw', 'talk']);

/** A bank trip or a mainland talk from the mountain side first crosses the Arena Exit, which walks plan only for a finished quest. */
function viaArenaExit(snap: QuestSnapshot, stage: number, step: QuestStep): QuestStep {
    if (!MAINLAND_BOUND.has(step.kind) || arenaExitCrossing(stage, snap.tile, false) !== 'south') {
        return step;
    }
    return custom('leave the mountain by the Arena Exit', log => crossArenaExit(stage, false, log));
}

export function decide(snap: QuestSnapshot): QuestStep {
    const stage = snap.progress?.stage ?? snap.stage;
    if (snap.journal === 'complete' || (stage ?? 0) >= TROLL_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    if (stage === undefined) {
        return waitStep('Troll Stronghold journal stage unavailable');
    }
    if (stage === TROLL_STAGE.NOT_STARTED && Quests.status('Death Plateau') !== 'complete') {
        return waitStep('Death Plateau must be complete before Troll Stronghold');
    }

    const zone = trollZone(snap.tile);

    if (stage === TROLL_STAGE.NOT_STARTED) {
        return prepare(snap, 'mainland', DAD_FOOD_HP) ?? talkTo(DENULTH_START);
    }
    if (stage === TROLL_STAGE.STARTED) {
        return prepare(snap, zone, DAD_FOOD_HP) ?? custom('defeat Dad in the troll arena', fightDad);
    }
    if (stage === TROLL_STAGE.DEFEATED_DAD) {
        const hasKey = held(snap, ITEM.PRISON_KEY);
        const prep = prepare(snap, zone, hasKey ? 0 : generalFoodHp(snap));
        if (prep) {
            if (!hasKey && (prep.kind === 'scanBank' || prep.kind === 'withdraw' || prep.kind === 'deposit' || (prep.kind === 'wait' && prep.prepareFood))) {
                if (zone === 'stronghold' || zone === 'mountain') return returnThroughPass();
                if (zone === 'trollPass') return recoverInPass(snap.tile) ?? prep;
            }
            return viaArenaExit(snap, stage, prep);
        }
        return hasKey
            ? custom('unlock the troll prison', log => enterPrison(stage, log))
            : custom('kill a Troll General for the Prison key', log => huntGeneral(stage, log));
    }
    if (stage === TROLL_STAGE.ENTERED_PRISON) {
        // A resume can land here from anywhere, a death sends you to Lumbridge, and the prison needs the boots on.
        const prep = prepare(snap, zone);
        if (prep) {
            return viaArenaExit(snap, stage, prep);
        }
        const freedEadgar = hasFlag(snap.progress, TROLL_FLAG.FREED_EADGAR);
        return custom(
            freedEadgar ? 'free Godric from his cell' : 'free Mad Eadgar and Godric from their cells',
            log => freePrisoners(stage, freedEadgar, log)
        );
    }
    if (stage === TROLL_STAGE.FREED_GODRIC) {
        return viaArenaExit(snap, stage, talkTo(DUNSTAN_FINISH));
    }
    return waitStep(`unrecognized Troll Stronghold stage ${stage}`);
}

function warnTrollStrongholdReadiness(): string | null {
    const bits: string[] = [];
    const combat = Math.min(Skills.level('attack'), Skills.level('strength'), Skills.level('defence'));
    if (Skills.level('agility') < 15) {
        bits.push('Agility 15 is required for the secret-way rocks');
    }
    if (Skills.level('prayer') < 43) {
        bits.push('Protect from Melee (Prayer 43) turns Dad and the level-113 generals into a formality');
    }
    if (Skills.level('thieving') < 30) {
        bits.push('Thieving 30 steals the cell keys; below it both guards have to be killed');
    }
    if (combat < 50 || Skills.level('hitpoints') < 50) {
        bits.push(`combat looks light for a level-113 general (att/str/def≈${combat}, hp=${Skills.level('hitpoints')})`);
    }
    return bits.length > 0 ? `Troll Stronghold: ${bits.join('; ')}` : null;
}

export const trollstronghold: QuestModule = {
    record: questRecord('troll'),
    autoRetaliate: snap => {
        if ((snap.progress?.stage ?? snap.stage) !== TROLL_STAGE.DEFEATED_DAD || held(snap, ITEM.PRISON_KEY)) return true;
        return !committed(trollZone(snap.tile)) || hasFightFood(snap);
    },
    pray: { protect: 'melee', potions: 2 },
    bank: FALADOR_WEST_BANK,
    travelArea: tile => FALADOR_WEST_BANK.distanceTo(tile) <= 2 ? 'faladorWestBank' : 'unknown',
    grind: ['Dad', 'Troll General', 'Twig', 'Berry'],
    tools: [
        'coins',
        'climbing boots',
        'prison key',
        'cell key 1',
        'cell key 2',
        ...COMBAT_FOODS.map(f => f.toLowerCase())
    ],
    ownsInventory: true,
    readProgress: readTrollStrongholdProgress,
    sustain: { foods: foodNames(), eatBelowHp: 0.6 },
    coinFloat: COIN_FLOAT,
    warnReadiness: warnTrollStrongholdReadiness,
    decide
};
