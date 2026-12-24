import type { SettingsBag } from '../../runtime/Settings.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Bank } from '../../api/bank/Bank.js';
import { Inventory, type InvItem } from '../../api/inventory/Inventory.js';
import { Skills } from '../../api/skills/Skills.js';
import { Prayer } from '../../api/prayer/Prayer.js';
import { Npcs, type Npc } from '../../api/npcs/Npcs.js';
import { Locs, type Loc } from '../../api/locs/Locs.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { SUPER_ATTACK, SUPER_STRENGTH, plannedPotions, potionToSip, type PotionPlan } from '../../api/combat/boostPotions.js';
import { suppliesOf } from '../../api/loadout/loadoutPlan.js';
import { selectedLoadout } from '../../api/loadout/loadoutSetting.js';
import { Loadouts } from '../../api/loadout/loadoutStore.js';
import { scriptFood } from '../../api/loadout/loadoutPlan.js';
import type { MeleeCombatStyle } from '../../api/combat/CombatStyle.js';
import Tile from '../../geometry/Tile.js';
import { CAMPS, DEFAULT_CAMP, DEFAULT_SPOT, DEFAULT_TARGET, HUT_APPROACH, HUT_DOOR, LOCKPICK, PRAYER_POTION_RE } from './data.js';

export function resolveSpot(bag: SettingsBag, start: Tile | null): Tile {
    const mode = bag.str('spot', DEFAULT_CAMP);
    if (mode === 'Start position' && start) {
        return start;
    }
    if (mode === 'Custom') {
        return bag.tile('coordinates', DEFAULT_SPOT);
    }
    const camp = CAMPS[mode as keyof typeof CAMPS];
    return camp ? camp.spot : DEFAULT_SPOT;
}

/** Presets pick their own monster; Start position/Custom use the target setting. */
export function resolveTarget(bag: SettingsBag): string {
    const mode = bag.str('spot', DEFAULT_CAMP);
    const camp = CAMPS[mode as keyof typeof CAMPS];
    return camp ? camp.target : bag.str('target', DEFAULT_TARGET);
}

/** A dead NPC can stay in the scene, but health 0 with totalHealth 0 only means the client has not seen it fight yet. */
export function dead(npc: Npc): boolean {
    return npc.health === 0 && npc.totalHealth > 0;
}

export function livingAxes(spot: Tile, leash: number, target: string): Npc[] {
    return Npcs.query()
        .name(target)
        .action('Attack')
        .where(npc => !dead(npc) && npc.tile().distanceTo(spot) <= leash)
        .results()
        .sort((a, b) => a.distance() - b.distance());
}

/** Attack and block sequence ids per target; the block frame is what we see most often while hitting it. */
export const ENGAGED_ANIM_SEQS: Record<string, readonly number[]> = {
    'Magic axe': [185, 186], // magicaxe_attack, magicaxe_block
    'Fire giant': [128, 129] // giant_attack, giant_block
};

export function engagedAnim(npc: Npc, target: string): boolean {
    const seqs = ENGAGED_ANIM_SEQS[target];
    return seqs !== undefined && seqs.includes(npc.anim);
}

/** The first seq in the engaged list is the attack animation; the second is the block. */
export function attackAnim(target: string): number | undefined {
    return ENGAGED_ANIM_SEQS[target]?.[0];
}

export function nearestAxe(spot: Tile, leash: number, target: string): Npc | null {
    return livingAxes(spot, leash, target)[0] ?? null;
}

export function potionPlans(bag: SettingsBag): PotionPlan[] {
    return plannedPotions(suppliesOf(selectedLoadout(bag)), [SUPER_ATTACK, SUPER_STRENGTH]);
}

/** A potion's dose count from its name; 0 when the name has no `(n)`. */
export function doseOf(name: string | null | undefined): number {
    const match = /\((\d)\)/.exec(name ?? '');
    return match ? Number(match[1]) : 0;
}

/** The lowest-dose vial, so part-used potions are drunk before opening a fresh one. */
export function lowestDose<T extends { name: string | null }>(items: readonly T[]): T | null {
    let best: T | null = null;
    let bestDose = Infinity;
    for (const item of items) {
        const dose = doseOf(item.name);
        if (dose > 0 && dose < bestDose) {
            best = item;
            bestDose = dose;
        }
    }
    return best;
}

/** Total doses held, so four 1-dose vials are one 4-dose potion's worth. */
export function heldDoses(plan: PotionPlan): number {
    return Inventory.items()
        .filter(item => plan.potion.doses.includes(item.name ?? ''))
        .reduce((n, item) => n + doseOf(item.name) * item.count, 0);
}

const potionHeld = heldDoses;

/** The super potion vials held, one slot each. */
export function potionVials(plan: PotionPlan): InvItem[] {
    return Inventory.items().filter(item => plan.potion.doses.includes(item.name ?? ''));
}

/** The number of super potion vials still in the bank. */
export function bankPotionVials(plan: PotionPlan): number {
    return Bank.items().filter(item => plan.potion.doses.includes(item.name ?? '')).length;
}

export function nextPotion(plans: readonly PotionPlan[]): PotionPlan | null {
    if (plans.length === 0) {
        return null;
    }
    return potionToSip({
        plans,
        held: potionHeld,
        levels: skill => ({ base: Skills.level(skill), effective: Skills.effective(skill) })
    });
}

/** Drink the due dose. Returns true when a dose went down. */
export async function sipBoost(plans: readonly PotionPlan[], log: (m: string) => void): Promise<boolean> {
    const plan = nextPotion(plans);
    if (!plan) {
        return false;
    }
    const dose = lowestDose(Inventory.items().filter(item => plan.potion.doses.includes(item.name ?? '')));
    if (!dose) {
        return false;
    }
    const skill = plan.potion.skill;
    const before = Skills.effective(skill);
    log(`drinking ${dose.name ?? plan.flask}`);
    if (!(await dose.interact('Drink'))) {
        return false;
    }
    await Execution.delayUntil(() => Skills.effective(skill) > before, 3000);
    return true;
}

/** The first prayer potion dose in the pack, if any. */
export function prayerDose(): InvItem | null {
    return lowestDose(Inventory.items().filter(item => PRAYER_POTION_RE.test(item.name ?? '')));
}

/** Why: a dose restores ~31 points, so sipping at the first dropped point would throw most of it away. */
export function prayerLow(): boolean {
    const max = Prayer.max();
    return max > 0 && Prayer.points() <= Math.max(15, Math.floor(max * 0.35));
}

/** Drink a prayer potion when the flicker leaked a point. */
export async function sipPrayer(log: (m: string) => void): Promise<boolean> {
    const dose = prayerDose();
    if (!dose) {
        return false;
    }
    const before = Prayer.points();
    log(`drinking ${dose.name ?? 'Prayer potion'}`);
    if (!(await dose.interact('Drink'))) {
        return false;
    }
    await Execution.delayUntil(() => Prayer.points() > before, 3000);
    return true;
}

/** Combine partial potion vials into 4-dose ones; the server refuses a 4-dose input. */
export async function decantPotions(log: (m: string) => void): Promise<void> {
    const families = [/^Super attack\(\d\)$/i, /^Super strength\(\d\)$/i, /^Prayer potion\(\d\)$/i];
    for (const family of families) {
        for (let guard = 0; guard < 20; guard++) {
            const partials = Inventory.items().filter(item => family.test(item.name ?? '') && doseOf(item.name) < 4);
            if (partials.length < 2) {
                break;
            }
            const first = partials[0]!;
            const second = partials[1]!;
            log(`decanting ${first.name} + ${second.name}`);
            if (!(await first.useOn(second))) {
                break;
            }
            await Execution.delayTicks(2);
        }
    }
}

/** Count a single-bite food in the pack by its base name. */
export function foodCount(name: string): number {
    if (!name || /^off$/i.test(name)) {
        return 0;
    }
    const base = name.trim().toLowerCase();
    return Inventory.items().filter(item => (item.name ?? '').toLowerCase().startsWith(base)).length;
}

/** Eat one of the chosen food; returns false when none is left. */
export async function eatOne(name: string, log: (m: string) => void): Promise<boolean> {
    const base = name.trim().toLowerCase();
    const food = Inventory.items().find(item => (item.name ?? '').toLowerCase().startsWith(base));
    if (!food) {
        return false;
    }
    const before = Skills.effective('hitpoints');
    const name0 = food.name ?? name;
    const beforeCount = Inventory.count(name0);
    log(`eating ${name0}`);
    if (!(await food.interact('Eat'))) {
        return false;
    }
    await Execution.delayUntil(
        () => Skills.effective('hitpoints') > before || Inventory.count(name0) < beforeCount,
        2500
    );
    return true;
}

export function near(tile: Tile, radius: number): boolean {
    const here = Game.tile();
    return here !== null && Tile.from(here).distanceTo(tile) <= radius;
}

/** The hut and its door approach, where sword-fighting a swarm is worse than leaving. */
export function inHutArea(): boolean {
    const here = Game.tile();
    if (here === null || here.level !== 0) {
        return false;
    }
    return Math.abs(here.x - 3191) <= 8 && Math.abs(here.z - 3960) <= 8;
}

/** The player is through the hut door, north of the door tile. */
export function insideHut(): boolean {
    const here = Game.tile();
    if (here === null || here.level !== 0) {
        return false;
    }
    return here.z > HUT_DOOR.z && Math.abs(here.x - HUT_DOOR.x) <= 6;
}

/** The hut's own loc_2557 door, not an internal door that also has Open. */
function hutDoor(action: RegExp): Loc | null {
    return Locs.query()
        .name('Door')
        .where(loc => loc.tile().distanceTo(HUT_DOOR) <= 1
            && loc.actions().some(candidate => action.test(candidate)))
        .nearest();
}

/** True while any Swarm event NPC is loaded in the scene. */
export function swarmInScene(): boolean {
    return Npcs.all().some(npc => (npc.name ?? '').toLowerCase() === 'swarm' || npc.id === 411);
}

/** A Swarm random-event NPC close enough that leaving the hut is the safe move. */
export function swarmNear(range = 10): boolean {
    return Npcs.all().some(npc =>
        npc.distance() <= range && ((npc.name ?? '').toLowerCase() === 'swarm' || npc.id === 411));
}

/** Open the hut door from inside and step out; it closes behind us, so the return picks the lock again. */
export async function leaveHut(log: (m: string) => void): Promise<boolean> {
    for (let attempt = 1; attempt <= 3; attempt++) {
        if (!insideHut()) {
            return Traversal.walkResilient(HUT_APPROACH, { radius: 0, attempts: 1, timeoutMs: 20_000, log });
        }
        const door = hutDoor(/^open$/i);
        const op = door?.actions().find(action => /^open$/i.test(action));
        if (!door || !op) {
            log('hut door: the known exit has no Open op');
            return false;
        }
        log(`hut door at ${door.tile().x},${door.tile().z} — opening to leave (${attempt}/3)`);
        await door.interact(op);
        // Why: the open state lasts only a few ticks, so walk through on the next one.
        await Execution.delayTicks(1);
        if (await Traversal.walkResilient(HUT_APPROACH, {
            radius: 0,
            attempts: 1,
            timeoutMs: 20_000,
            log
        })) {
            return true;
        }
        log(`hut door: still inside after the exit walk — retrying (${attempt}/3)`);
    }
    return false;
}

/** Walk to the outside tile, pick the lock, confirm the tile moved inside, then go to the spot. */
export async function enterCamp(spot: Tile, camp: string, log: (m: string) => void): Promise<boolean> {
    if (camp !== 'Magic axe hut') {
        return Traversal.walkResilient(spot, { radius: 2, attempts: 1, timeoutMs: 60_000, log });
    }
    for (let attempt = 1; attempt <= 8; attempt++) {
        if (insideHut()) {
            log('hut: inside — walking to the axes');
            return Traversal.walkResilient(spot, { radius: 2, attempts: 1, timeoutMs: 30_000, log });
        }
        if (!near(HUT_APPROACH, 0)) {
            log('hut: walking to the outside tile');
            if (!(await Traversal.walkResilient(HUT_APPROACH, {
                radius: 0,
                attempts: 1,
                timeoutMs: 60_000,
                log
            }))) {
                log('hut: could not reach the outside tile');
                continue;
            }
        }
        const door = hutDoor(/^pick lock$/i);
        const op = door?.actions().find(action => /^pick lock$/i.test(action));
        if (!door || !op) {
            log('hut: no Pick Lock on the door in reach');
            await Execution.delayTicks(2);
            continue;
        }
        log(`hut: picking the lock from ${HUT_APPROACH.x},${HUT_APPROACH.z} (try ${attempt}/8)`);
        if (!(await door.interact(op))) {
            log('hut: the Pick Lock op did not send');
            await Execution.delayTicks(2);
            continue;
        }
        // Why: a failed pick leaves the player outside; a successful pick teleports to the far side.
        if (await Execution.delayUntil(() => insideHut(), 2500)) {
            log('hut: inside — walking to the axes');
            return Traversal.walkResilient(spot, { radius: 2, attempts: 1, timeoutMs: 30_000, log });
        }
        log(`hut: pick failed — retrying (${attempt}/8)`);
    }
    log('hut: could not get inside after 8 tries');
    return false;
}

/** The Lever with Pull at a lever tile, if the scene has it. */
export function findLever(tile: Tile): Loc | null {
    return Locs.query()
        .name('Lever')
        .where(loc => loc.tile().distanceTo(tile) <= 2)
        .results()
        .find(loc => loc.actions().some(action => /^pull$/i.test(action))) ?? null;
}

/**
 * Walk onto a lever tile and pull it, answering the warning if one opens.
 * Why radius 0: both levers are wall decorations operated from their own tile.
 */
export async function pullLever(
    tile: Tile,
    choice: string | null,
    log: (m: string) => void
): Promise<boolean> {
    if (!(await Traversal.walkResilient(tile, { radius: 0, attempts: 3, timeoutMs: 120_000, log }))) {
        log(`could not reach the lever at ${tile.x},${tile.z}`);
        return false;
    }
    const lever = findLever(tile);
    if (!lever) {
        log(`no Lever with Pull at ${tile.x},${tile.z}`);
        return false;
    }
    if (!(await lever.interact('Pull'))) {
        log('the lever pull was not queued');
        return false;
    }
    await Execution.delayUntil(
        () => ChatDialog.options().length > 0 || !near(tile, 1),
        5000
    );
    if (choice !== null && ChatDialog.options().length > 0) {
        await ChatDialog.chooseOption(choice);
    }
    return true;
}

export function resolveGear(bag: SettingsBag): string[] {
    const picked = bag.str('loadout', '').trim();
    if (picked === '') {
        return Equipment.items().map(item => item.name).filter((name): name is string => !!name);
    }
    const loadout = Loadouts.byName(picked) ?? selectedLoadout(bag);
    return loadout ? Object.values(loadout.worn) : [];
}

/** Blank loadout means no implicit first-loadout food; an explicit loadout supplies it. */
export function resolveFood(bag: SettingsBag): string {
    const explicit = bag.str('food', '').trim();
    if (explicit !== '') {
        return explicit;
    }
    return bag.str('loadout', '').trim() === '' ? 'Off' : scriptFood(bag, 'Off');
}

/** Inventory slots the configured supply targets need, counting each potion as a 4-dose vial. */
export function supplySlots(ctx: {
    foodName: string;
    foodQuantity: number;
    superQuantity: number;
    prayerQuantity: number;
    usePotions: boolean;
    potions: readonly PotionPlan[];
    camp?: string;
}): number {
    const supers = ctx.usePotions && ctx.superQuantity > 0 ? ctx.potions.length * ctx.superQuantity : 0;
    const prayer = ctx.prayerQuantity > 0 ? ctx.prayerQuantity : 0;
    const food = ctx.foodName !== 'Off' && ctx.foodQuantity > 0 ? ctx.foodQuantity : 0;
    const lockpick = ctx.camp === 'Magic axe hut' ? 1 : 0;
    return supers + prayer + food + lockpick;
}

/** A configuration error when the target cannot fit in the backpack, or null. */
export function supplySlotProblem(ctx: Parameters<typeof supplySlots>[0]): string | null {
    const slots = supplySlots(ctx);
    return slots > 28 ? `supply targets need ${slots} inventory slots (max 28)` : null;
}

export interface SupplyTarget {
    readonly label: string;
    readonly inv: number;
    readonly bank: number;
    readonly target: number;
}

/** The prayer potion vials held, one slot each. */
export function prayerVials(): InvItem[] {
    return Inventory.items().filter(item => PRAYER_POTION_RE.test(item.name ?? ''));
}

/** The number of prayer potion vials still in the bank. */
export function bankPrayerVials(): number {
    return Bank.items().filter(item => PRAYER_POTION_RE.test(item.name ?? '')).length;
}

export function supplyTargets(ctx: {
    foodName: string;
    foodQuantity: number;
    superQuantity: number;
    prayerQuantity: number;
    usePotions: boolean;
    potions: readonly PotionPlan[];
    camp?: string;
}): SupplyTarget[] {
    const out: SupplyTarget[] = [];
    if (ctx.usePotions && ctx.superQuantity > 0) {
        for (const plan of ctx.potions) {
            out.push({
                label: `${plan.potion.short} vials`,
                inv: potionVials(plan).length,
                bank: bankPotionVials(plan),
                target: ctx.superQuantity
            });
        }
    }
    if (ctx.prayerQuantity > 0) {
        out.push({ label: 'Prayer vials', inv: prayerVials().length, bank: bankPrayerVials(), target: ctx.prayerQuantity });
    }
    if (ctx.foodName !== 'Off' && ctx.foodQuantity > 0) {
        out.push({ label: ctx.foodName, inv: foodCount(ctx.foodName), bank: Bank.count(ctx.foodName), target: ctx.foodQuantity });
    }
    if (ctx.camp === 'Magic axe hut') {
        out.push({ label: LOCKPICK, inv: Inventory.count(LOCKPICK), bank: Bank.count(LOCKPICK), target: 1 });
    }
    return out;
}

/** A provisioning problem, or null when the target can be met from the allowed source. */
export function targetProblem(targets: readonly SupplyTarget[], bankingOn: boolean): string | null {
    const short = targets.find(target => target.inv + (bankingOn ? target.bank : 0) < target.target);
    return short
        ? `cannot meet target inventory: ${short.label} ${short.inv + (bankingOn ? short.bank : 0)}/${short.target}`
        : null;
}

export function missingGear(gear: readonly string[] = []): string[] {
    const worn = Equipment.items().map(item => item.name ?? '');
    const missing: string[] = [];
    const counts = new Map<string, number>();
    for (const name of worn) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const wanted = new Map<string, number>();
    for (const name of gear) {
        wanted.set(name, (wanted.get(name) ?? 0) + 1);
    }
    for (const [name, count] of wanted) {
        if ((counts.get(name) ?? 0) < count) {
            missing.push(name);
        }
    }
    return missing;
}

/** Equip whatever is in the pack; returns the names still missing. */
export async function equipMissingGear(gear: readonly string[], log: (m: string) => void): Promise<string[]> {
    for (let pass = 0; pass < 3; pass++) {
        const missing = missingGear(gear);
        if (missing.length === 0) {
            return [];
        }
        for (const name of missing) {
            const wanted = gear.filter(candidate => candidate === name).length;
            const worn = (): number => Equipment.items().filter(item => item.name === name).length;
            while (worn() < wanted) {
                const item = Inventory.first(name);
                const op = item?.actions().find(action => /wear|wield/i.test(action));
                if (!item || !op) {
                    break;
                }
                const before = worn();
                await item.interact(op);
                if (!(await Execution.delayUntil(() => worn() > before, 2000))) {
                    break;
                }
            }
            if (worn() < wanted && await Equipment.equip(name)) {
                log(`wearing ${name}`);
            }
        }
    }
    return missingGear(gear);
}

export function styleSet(style: MeleeCombatStyle): boolean {
    return Game.hasCombatStyle(style);
}

export function setStyle(style: MeleeCombatStyle): boolean {
    return Game.setCombatStyle(style);
}
