import { reader, type WorldTile } from '../../adapter/ClientAdapter.js';
import { BotHost } from '../BotHost.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Sustain } from '../../api/sustain/Sustain.js';
import { fleeCandidates, stepOffCandidates } from './eventEvade.js';
import { Game } from '../../api/game/Game.js';
import { chebyshev } from '../../event/webwalk/geometry/followMath.js';
import { Reachability } from '../../event/webwalk/geometry/Reachability.js';
import { Navigator } from '../../event/webwalk/Navigator.js';
import { DirectNavigator } from '../../event/webwalk/DirectNavigator.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { ENT_LIFE_TICKS, ENT_NPC_IDS } from '../../data/woodcuttingLocations.js';
import { Bank } from '../../api/bank/Bank.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Shop } from '../../api/shop/Shop.js';
import { Npcs } from '../../api/npcs/Npcs.js';
import { GroundItems } from '../../api/grounditems/GroundItems.js';
import { MIME_SQUARE, performMimeStage } from './solvers/Mime.js';
import { rubLamp, solveAllBoxes } from './solvers/StrangeBox.js';
import { MAZE_SQUARE, solveMaze } from './maze/solveMaze.js';
import { SettingsStore } from '../Settings.js';
import { lampSkillUnderLock } from '../../api/combat/defenceLock.js';

const DIALOG_EVENT_NPCS = ['genie', 'drunken dwarf', 'mysterious old man', 'sandwich lady', 'frog'];
const PICK_EVENT_NPCS = ['strange plant'];

// Why: the plant spawns within one tile of whoever it is for and never moves, and clicking someone else's answers "It's not here for you", so anything further out is a walk the run cannot cash in. At Seers bank the old eight-tile reach kept finding the ones that spawn on the woodcutters.
/** How far a strange plant may be and still be ours: its spawn tile plus a step or two of drift. */
export const PLANT_REACH = 3;

/** Whether this npc is a pickable event close enough to belong to us. */
export function pickEventNear(npc: { name: string | null; distance: number }): boolean {
    const name = npc.name?.toLowerCase();
    return name !== undefined && PICK_EVENT_NPCS.includes(name) && npc.distance <= PLANT_REACH;
}

/** FACE_ENTITY values at or above this are a player slot; below it they are an npc index. */
const FACE_ENTITY_PLAYER = 32768;

// Why: a talking random follows the player it spawned for, so its FACE_ENTITY names that player and a Talk-to from anyone else only draws "Sorry, but I'm trying to talk to another player".
/** Whether this event npc is following a player who is not us. An absent facing or an unknown slot of our own stays ours, since abandoning our own event runs it down to its fail teleport. */
export function eventNpcTargetsAnotherPlayer(npc: { faceEntity: number }, selfSlot: number): boolean {
    return selfSlot >= 0
        && npc.faceEntity >= FACE_ENTITY_PLAYER
        && npc.faceEntity - FACE_ENTITY_PLAYER !== selfSlot;
}

const idRange = (lo: number, hi: number): number[] => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
const ANGRY_PLANT_ID = 408;
const HOSTILE_EVENT_NPC_IDS = new Set<number>([
    ...idRange(391, 396), // River troll  (macro_rivertrollguardian_1..6)
    ANGRY_PLANT_ID,
    411,                  // Swarm        (macro_swarm)
    ...idRange(413, 418), // Rock Golem   (macro_golemguardian_1..6)
    ...idRange(419, 424), // Zombie       (macro_zombie1..6)
    ...idRange(425, 430), // Shade        (macro_shade1..6)
    ...idRange(431, 436), // Watchman     (macro_watchman1..6)
    ...idRange(438, 443)  // Tree spirit  (macro_dryhadguardian_1..6)
]);

const GAS_CHEST_LOC_ID = 2141;
/** Whirlpool fishing-spot variants (macro). 406 is the fourth changetype id. */
const WHIRLPOOL_NPC_IDS = [403, 404, 405, 406];
const SMOKING_ROCK_ID_MIN = 2119;
const SMOKING_ROCK_ID_MAX = 2138;
function locHazard(id: number): string | null {
    if (id === GAS_CHEST_LOC_ID) return 'poisonous gas';
    if (id >= SMOKING_ROCK_ID_MIN && id <= SMOKING_ROCK_ID_MAX) return 'smoking rock';
    return null;
}

/** How far to step off a hazard: gas damages the tile beside it and a whirlpool only takes gear from a re-click. */
export const HAZARD_STEP = 4;
const FISHING_GEAR = [
    'small fishing net',
    'big fishing net',
    'fishing rod',
    'oily fishing rod',
    'fly fishing rod',
    'harpoon',
    'lobster pot'
];
const GEAR_LOSS_WINDOW_MS = 90_000;
const GEAR_RECOVERY_RANGE = 10;
/** Detection range for hostile gathering randoms that attack from several tiles away. */
const HOSTILE_ENGAGE_DISTANCE = 8;

export function isHostileEventNpc(
    npc: {
        id: number;
        distance: number;
    },
    playerDamaged: boolean
): boolean {
    return playerDamaged
        && HOSTILE_EVENT_NPC_IDS.has(npc.id)
        && npc.distance <= HOSTILE_ENGAGE_DISTANCE;
}

/**
 * The active Ent chop: facing the NPC, adjacent, and animating.
 * Why: matching every Ent would pause unrelated chopping until it despawns.
 */
export function isEntHijack(
    npc: { id: number; index: number; distance: number },
    selfFaceEntity: number,
    animating: boolean
): boolean {
    if (!ENT_NPC_IDS.has(npc.id) || npc.distance > 1 || !animating) {
        return false;
    }
    return selfFaceEntity === npc.index;
}

export class GearLossTracker {
    private held = new Set<string>();
    private lost = new Map<string, number>();
    private wasSuppressed = false;
    private lastFishingTick = -Infinity;
    private canRecover = false;

    constructor(private readonly windowMs = GEAR_LOSS_WINDOW_MS) {}

    update(heldNow: readonly string[], suppressedNow: boolean, nowMs: number, fishingNearby: boolean, tick: number): void {
        if (fishingNearby) this.lastFishingTick = tick;
        this.canRecover = tick >= this.lastFishingTick && tick - this.lastFishingTick <= 1 && !suppressedNow && !this.wasSuppressed;
        const now = new Set(heldNow.map(s => s.toLowerCase()).filter(s => FISHING_GEAR.includes(s)));
        for (const gear of now) this.lost.delete(gear);
        if (this.canRecover) {
            for (const gear of this.held) {
                if (!now.has(gear)) {
                    this.lost.set(gear, nowMs);
                }
            }
        }
        this.held = now;
        this.wasSuppressed = suppressedNow;
    }

    recentlyLost(gear: string, nowMs: number): boolean {
        const at = this.lost.get(gear.toLowerCase());
        return this.canRecover && at !== undefined && nowMs - at <= this.windowMs;
    }
}

type EventKind =
    | 'dialog'
    | 'pick'
    | 'evade'
    | 'lost-tool'
    | 'box'
    | 'lamp'
    | 'hazard'
    | 'hijack'
    | 'lost-gear'
    | 'mime'
    | 'maze';

interface DetectedEvent {
    kind: EventKind;
    name: string;
    /** Where a hazard stands, so the step off it goes the other way. */
    tile?: WorldTile;
}

const MAX_ATTEMPTS = 4; // bounded retries before the script resumes
const GIVE_UP_COOLDOWN_MS = 45000; // ignore the failed event for this long
const PICK_WAIT_MS = 80_000;

/** Maze and mime trap the player; box and lamp rewards cannot be dropped. */
const TRAPPED_KINDS: ReadonlySet<EventKind> = new Set(['maze', 'mime', 'box', 'lamp']);

export function plantStrategy(ops: readonly (string | null)[]): 'pick' | 'evade' {
    const canPick = ops.some(a => a !== null && /pick|take/i.test(a));
    const canAttack = ops.some(a => a !== null && /attack/i.test(a));
    return !canPick && canAttack ? 'evade' : 'pick';
}

const PROTECTED_FROM_DROP = /(handle|head$|axe|pick|hammer|chisel|knife|tinderbox|rod|net|harpoon)/i;

export function pickSacrificial(names: (string | null)[]): string | null {
    const counts = new Map<string, number>();
    for (const n of names) {
        if (n && !PROTECTED_FROM_DROP.test(n)) {
            counts.set(n, (counts.get(n) ?? 0) + 1);
        }
    }
    let best: string | null = null;
    let bestCount = 0;
    for (const [name, count] of counts) {
        if (count > bestCount) {
            best = name;
            bestCount = count;
        }
    }
    return best;
}

export function handleLocation(invNames: (string | null)[], wornNames: (string | null)[]): 'worn' | 'inventory' | null {
    const isHandle = (n: string | null): boolean => n !== null && /(axe|pickaxe) handle/i.test(n);
    if (wornNames.some(isHandle)) {
        return 'worn';
    }
    if (invNames.some(isHandle)) {
        return 'inventory';
    }
    return null;
}

class RandomEventsImpl {
    grindTargets: string[] = [];

    lampSkill = 'strength';

    private ignoredProvider: () => readonly string[] = () => [];

    private readonly gearLoss = new GearLossTracker();

    private attempts = new Map<string, number>();
    private cooldownUntil = new Map<string, number>();

    handling = false;

    private lastCheckTick = -1;
    private lastPending = false;

    /** True while a random event is detected or the handler owns the player; tick listeners must send nothing. */
    busy(): boolean {
        return this.handling || this.pending();
    }

    /** True when a random is active but not inside its handler. */
    pending(): boolean {
        if (this.handling) {
            return false;
        }
        const t = BotHost.tickCount;
        if (t !== this.lastCheckTick) {
            this.lastCheckTick = t;
            try {
                this.lastPending = this.detect() !== null;
            } catch {
                // Scene rebuild / deltime-0 during teleports must not poison the tick.
                this.lastPending = false;
            }
        }
        return this.lastPending;
    }

    setGrindTargets(names: string[]): void {
        this.grindTargets = names.map(n => n.toLowerCase());
    }

    setIgnoredRandoms(names: readonly string[] | (() => readonly string[])): void {
        this.ignoredProvider = typeof names === 'function' ? names : () => names;
    }

    isIgnored(name: string): boolean {
        const want = name.toLowerCase();
        return this.ignoredProvider().some(n => n.toLowerCase() === want);
    }

    setLampSkill(skill: string): void {
        this.lampSkill = skill;
    }

    /** Live Global setting, with setLampSkill / default as fallback for tests; never Defence while DefenceLock is on. */
    private resolveLampSkill(): string {
        return lampSkillUnderLock(SettingsStore.globalBag().str('lampSkill', this.lampSkill));
    }

    private cooledDown(sig: string): boolean {
        const until = this.cooldownUntil.get(sig);
        return until !== undefined && performance.now() < until;
    }

    detect(): DetectedEvent | null {
        try {
            const event = this.detectRaw();
            if (!event) {
                return null;
            }
            // Why: Brimhaven platforms are 5x5, so evading Swarm never despawns it (#597).
            if (this.isIgnored(event.name)) {
                return null;
            }
            if (this.cooledDown(`${event.kind}:${event.name}`)) {
                return null;
            }
            return event;
        } catch {
            return null;
        }
    }

    private detectRaw(): DetectedEvent | null {
        const me = reader.worldTile();
        if (me && me.level === 0) {
            if (me.x >> 6 === MIME_SQUARE.mx && me.z >> 6 === MIME_SQUARE.mz) {
                return { kind: 'mime', name: 'mime' };
            }
            if (me.x >> 6 === MAZE_SQUARE.mx && me.z >> 6 === MAZE_SQUARE.mz) {
                return { kind: 'maze', name: 'maze' };
            }
        }

        try {
            const scene = this.detectSceneEvents();
            if (scene) {
                return scene;
            }
        } catch {
            // Scene rebuild / deltime-0: npcs/locs can throw. Inventory-held events still need solving.
        }

        if (handleLocation(Inventory.items().map(i => i.name), Equipment.items().map(i => i.name)) !== null) {
            return { kind: 'lost-tool', name: 'lost tool' };
        }

        if (Inventory.contains('Strange box')) {
            return { kind: 'box', name: 'strange box' };
        }

        if (Inventory.contains('Lamp')) {
            return { kind: 'lamp', name: 'lamp' };
        }

        return null;
    }

    private detectSceneEvents(): DetectedEvent | null {
        // Scene may be empty mid-teleport; npcs() can still walk combatCycle stamps.
        const npcs = reader.npcs();
        this.gearLoss.update(
            Inventory.items().flatMap(item => item.name ? [item.name] : []),
            Bank.isOpen() || Shop.isOpen(),
            Date.now(),
            npcs.some(npc => npc.distance <= GEAR_RECOVERY_RANGE && (npc.name?.toLowerCase() === 'fishing spot' || WHIRLPOOL_NPC_IDS.includes(npc.id))),
            BotHost.tickCount
        );

        const selfSlot = reader.selfSlot();
        for (const npc of npcs) {
            const name = npc.name?.toLowerCase();
            if (!name) {
                continue;
            }
            if (DIALOG_EVENT_NPCS.includes(name) && npc.distance <= 6 && !eventNpcTargetsAnotherPlayer(npc, selfSlot)) {
                return { kind: 'dialog', name };
            }
            if (pickEventNear(npc) && plantStrategy(npc.ops) === 'pick') {
                return { kind: 'pick', name };
            }
        }

        const playerDamaged = reader.takingDamage();
        for (const npc of npcs) {
            if (isHostileEventNpc(npc, playerDamaged)) {
                return { kind: 'evade', name: npc.name?.toLowerCase() ?? 'event monster' };
            }
        }

        let animating = false;
        try {
            animating = Game.animating();
        } catch {
            animating = false;
        }
        const selfFace = reader.selfFaceEntity();
        for (const npc of npcs) {
            if (isEntHijack(npc, selfFace, animating)) {
                return { kind: 'hijack', name: 'ent' };
            }
        }

        for (const loc of reader.locs()) {
            const name = locHazard(loc.id);
            if (name && loc.distance <= (name === 'smoking rock' ? 2 : 1)) {
                return { kind: 'hazard', name, tile: loc.tile };
            }
        }
        for (const npc of npcs) {
            if (WHIRLPOOL_NPC_IDS.includes(npc.id) && npc.distance <= 3) {
                return { kind: 'hazard', name: 'whirlpool', tile: npc.tile };
            }
        }

        for (const gear of FISHING_GEAR) {
            if (!this.gearLoss.recentlyLost(gear, Date.now()) || Inventory.contains(gear)) {
                continue;
            }
            const onGround = GroundItems.query()
                .where(g => (g.name?.toLowerCase() ?? '') === gear)
                .within(GEAR_RECOVERY_RANGE)
                .nearest();
            if (onGround) {
                return { kind: 'lost-gear', name: gear };
            }
        }

        return null;
    }

    async handle(log: (msg: string) => void): Promise<boolean> {
        // Single-flight: frame guardian + Supervisor must not nest.
        if (this.handling) {
            return false;
        }
        this.handling = true;
        try {
            // detect/handle must never throw into ScriptRunner; a thrown error marks the script crashed even when the maze or dialog later succeeds.
            return await this.handleInner(log);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            log(`random event: handler error (continuing): ${msg}`);
            return false;
        } finally {
            this.handling = false;
        }
    }

    private async handleInner(log: (msg: string) => void): Promise<boolean> {
        const event = this.detect();
        if (!event) {
            return false;
        }

        const sig = `${event.kind}:${event.name}`;
        const n = (this.attempts.get(sig) ?? 0) + 1;
        this.attempts.set(sig, n);
        if (n > MAX_ATTEMPTS) {
            if (TRAPPED_KINDS.has(event.kind)) {
                log(`random event: ${event.name} — attempt ${n}; still present, so retrying instead of handing back to the script`);
            } else {
                this.attempts.delete(sig);
                this.cooldownUntil.set(sig, performance.now() + GIVE_UP_COOLDOWN_MS);
                log(
                    `random event: gave up on ${event.name} after ${MAX_ATTEMPTS} attempts — ignoring it for ${GIVE_UP_COOLDOWN_MS / 1000}s`
                );
                return false;
            }
        }

        let acted = false;
        switch (event.kind) {
            case 'dialog':
                acted = await this.handleDialog(event.name, log);
                break;
            case 'pick':
                acted = await this.handlePick(event.name, log);
                break;
            case 'evade':
                acted = await this.handleEvade(event.name, log);
                break;
            case 'hazard':
                acted = await this.handleHazard(event.name, event.tile, log);
                break;
            case 'hijack':
                acted = await this.handleHijack(log);
                break;
            case 'mime':
                acted = await performMimeStage(log);
                break;
            case 'maze':
                acted = await solveMaze(log);
                break;
            case 'lost-tool':
                acted = await this.handleLostTool(log);
                break;
            case 'lost-gear':
                acted = await this.handleLostGear(event.name, log);
                break;
            case 'box':
                acted = await solveAllBoxes(log);
                break;
            case 'lamp':
                // Read Global.lampSkill each time so mid-run changes apply without restart.
                acted = await rubLamp(this.resolveLampSkill(), log);
                break;
            default:
                break;
        }

        let after: DetectedEvent | null = null;
        try {
            after = this.detectRaw();
        } catch {
            after = null;
        }
        if (!after || `${after.kind}:${after.name}` !== sig) {
            this.attempts.delete(sig);
        }
        return acted;
    }

    private async handleDialog(name: string, log: (msg: string) => void): Promise<boolean> {
        log(`random event: ${name} — talking through it`);
        const npc = Npcs.query()
            .where(n => (n.name?.toLowerCase() ?? '') === name)
            .where(n => !eventNpcTargetsAnotherPlayer(n.snap, reader.selfSlot()))
            .nearest();
        if (!npc) {
            return false;
        }

        await npc.interact('Talk-to');
        await Execution.delayUntil(() => ChatDialog.isOpen(), 5000);

        for (let i = 0; i < 25; i++) {
            if (!ChatDialog.isOpen()) {
                break;
            }
            if (ChatDialog.options().length > 0) {
                await ChatDialog.chooseOption();
            } else if (ChatDialog.canContinue()) {
                await ChatDialog.continue();
            } else {
                await Execution.delayTicks(1);
            }
            const stillThere = reader.npcs().some(n => (n.name?.toLowerCase() ?? '') === name);
            if (!stillThere && !ChatDialog.isOpen()) {
                break;
            }
        }

        log(`random event: ${name} cleared`);
        return true;
    }

    private plantNotOurs(sinceText: string): boolean {
        for (const line of reader.chat(5)) {
            if (line.text === sinceText) {
                break;
            }
            if (/not here for you/i.test(line.text)) {
                return true;
            }
        }
        return false;
    }

    private async waitWithSustain(done: () => boolean, timeoutMs: number): Promise<boolean> {
        const deadline = performance.now() + timeoutMs;
        let ready = done();
        while (!ready && performance.now() < deadline) {
            await Sustain.run();
            const remaining = deadline - performance.now();
            if (remaining <= 0) break;
            ready = await Execution.delayUntil(done, Math.min(600, remaining));
        }
        return ready;
    }

    private async handlePick(name: string, log: (msg: string) => void): Promise<boolean> {
        const deadline = performance.now() + PICK_WAIT_MS;
        let announced = false;
        while (performance.now() < deadline) {
            const plant = Npcs.query()
                .where(n => (n.name?.toLowerCase() ?? '') === name)
                .nearest();
            if (!plant) {
                return true;
            }
            if (plantStrategy(plant.actions()) === 'evade') {
                return isHostileEventNpc(plant.snap, reader.takingDamage())
                    ? await this.handleEvade(name, log)
                    : true;
            }
            const plantChanged = (): boolean => !reader.npcs().some(n =>
                n.index === plant.index && plantStrategy(n.ops) === 'pick'
            );
            if (!announced) {
                log(`random event: ${name} — picking the fruit as soon as it ripens`);
                announced = true;
            }
            const op = plant.actions().find(a => /pick|take/i.test(a));
            if (op) {
                const before = Inventory.count('Strange fruit');
                const sinceText = reader.chat(1)[0]?.text ?? '';
                await plant.interact(op);
                await this.waitWithSustain(
                    () => Inventory.count('Strange fruit') > before
                        || plantChanged()
                        || this.plantNotOurs(sinceText),
                    6000
                );
                if (this.plantNotOurs(sinceText)) {
                    this.cooldownUntil.set(`pick:${name}`, performance.now() + GIVE_UP_COOLDOWN_MS);
                    log(`random event: ${name} isn't ours ("it's not here for you") — ignoring it for ${GIVE_UP_COOLDOWN_MS / 1000}s`);
                    return true;
                }
                if (Inventory.count('Strange fruit') > before || !reader.npcs().some(n => (n.name?.toLowerCase() ?? '') === name)) {
                    log(`random event: ${name} — fruit picked`);
                    return true;
                }
                if (plantChanged()) {
                    continue;
                }
            }
            await this.waitWithSustain(plantChanged, 2400);
        }
        log(`random event: ${name} — fruit never ripened in this pass; will retry`);
        return true;
    }

    private async escapeTile(me: WorldTile, threat: WorldTile): Promise<WorldTile | undefined> {
        const candidates = fleeCandidates(me, threat, 12);
        const local = candidates.find(t => Reachability.canReach(t, { maxSteps: 1500 }));
        if (local && chebyshev(local, threat) > HOSTILE_ENGAGE_DISTANCE) return local;

        const exit = candidates.find(t => Reachability.walkable(t));
        if (!exit || (local && chebyshev(exit, threat) <= HOSTILE_ENGAGE_DISTANCE)) return local;
        const path = await Navigator.findPath(me, exit, { ...Traversal.pureWalk, maxExpansions: 1500, timeoutMs: 600 });
        if (path.ok && path.cost <= 32 && path.hops.length === 1 && path.hops[0].kind === 'door') return exit;
        return local;
    }

    private async handleEvade(name: string, log: (msg: string) => void): Promise<boolean> {
        const me = Game.tile();
        const threat = Npcs.query()
            .where(n => (n.name?.toLowerCase() ?? '') === name)
            .nearest();
        if (!me || !threat) {
            return false;
        }

        log(`random event: ${name} attacking — evading (it despawns once we're away)`);
        const current = () => reader.npcs().find(n => n.index === threat.index && n.id === threat.id);
        let attacker = threat.snap;
        let deadline = Infinity;
        for (let attempt = 0; attempt < 2; attempt++) {
            const here = Game.tile();
            if (!here) return false;
            const from = attacker.tile;
            const flee = await this.escapeTile(here, from);
            const timeoutMs = Math.min(20_000, deadline - performance.now());
            if (timeoutMs <= 0) return false;
            if (!flee || !await Traversal.walkTo(flee, { ...Traversal.pureWalk, radius: 2, timeoutMs, log })) {
                log('random event: unable to escape, waiting in place');
                await this.waitWithSustain(() => !current(), Math.min(6000, deadline - performance.now()));
                return false;
            }

            deadline = Math.min(deadline, performance.now() + 45_000);
            const ready = await this.waitWithSustain(() => {
                const npc = current();
                return !npc || (npc.distance <= 2 && chebyshev(npc.tile, from) > 0 && reader.takingDamage());
            }, deadline - performance.now());
            const pursuer = current();
            if (ready && pursuer) {
                log(`random event: ${name} caught up during evade`);
                attacker = pursuer;
                continue;
            }
            log(pursuer ? `random event: ${name} still around after evade` : `random event: ${name} despawned`);
            if (pursuer?.id === ANGRY_PLANT_ID) return true;
            await Traversal.walkTo(me, { ...Traversal.pureWalk, radius: 3, timeoutMs: 20_000, log });
            return true;
        }
        return false;
    }

    // Why: with our own tile as the threat every candidate sits the same distance away, so the sort is a no-op and the first reachable compass tile can land beside the hazard we are leaving.
    private async handleHazard(name: string, at: WorldTile | undefined, log: (msg: string) => void): Promise<boolean> {
        const me = Game.tile();
        if (!me) {
            return false;
        }
        log(`random event: ${name} — stepping away`);
        const flee = fleeCandidates(me, at ?? me, HAZARD_STEP).find(t => Reachability.canReach(t, { maxSteps: 600 }));
        if (flee) {
            await Traversal.walkTo(flee, { radius: 1, timeoutMs: 15_000, log });
        }
        await Execution.delayUntilTicks(() => {
            if (!Game.sceneReady() || !at) return false;
            const onTile = (tile: WorldTile) => tile.x === at.x && tile.z === at.z && tile.level === at.level;
            return name === 'whirlpool'
                ? !reader.npcs().some(npc => WHIRLPOOL_NPC_IDS.includes(npc.id) && onTile(npc.tile))
                : !reader.locs().some(loc => onTile(loc.tile) && locHazard(loc.id) === name);
        }, 60);
        return true;
    }

    private async handleHijack(log: (msg: string) => void): Promise<boolean> {
        const me = Game.tile();
        if (!me) {
            return false;
        }
        const ent = Npcs.query()
            .where(n => ENT_NPC_IDS.has(n.id) && n.distance() <= 1)
            .nearest();
        if (!ent) {
            return false;
        }
        log('random event: ent — cancelling chop');
        const candidates = stepOffCandidates(me, ent.tile());
        const step = candidates.find(t => Reachability.canReach(t, { maxSteps: 400 })) ?? candidates[0];
        if (step) {
            DirectNavigator.walk(step);
            await Execution.delayTicks(1);
        }
        // Why: the Ent stays for 60 ticks; pending() must not keep the grove paused after we cancel.
        this.cooldownUntil.set('hijack:ent', performance.now() + ENT_LIFE_TICKS * 600 + 4000);
        return true;
    }

    private async freeSlot(log: (msg: string) => void): Promise<void> {
        if (!Inventory.isFull()) {
            return;
        }
        const drop = pickSacrificial(Inventory.items().map(i => i.name));
        if (!drop) {
            log('random event: pack full and nothing sacrificial to drop — attempting recovery anyway');
            return;
        }
        const item = Inventory.first(drop);
        if (item) {
            log(`random event: dropping one ${drop} to free a slot`);
            const before = Inventory.used();
            await item.interact('Drop');
            await Execution.delayUntil(() => Inventory.used() < before, 4000);
        }
    }

    private async handleLostTool(log: (msg: string) => void): Promise<boolean> {
        log('random event: lost tool — recovering the head');
        const where = handleLocation(Inventory.items().map(i => i.name), Equipment.items().map(i => i.name));
        if (where === null) {
            return false;
        }

        const wasWorn = where === 'worn';
        if (wasWorn) {
            const worn = Equipment.items().find(i => /(axe|pickaxe) handle/i.test(i.name ?? ''));
            await this.freeSlot(log);
            if (worn?.name != null && !(await Equipment.unequip(worn.name))) {
                log('random event: could not unequip the handle — will retry next pass');
                return false;
            }
        }

        const head = GroundItems.query()
            .where(g => /(axe|pickaxe) head/i.test(g.snap.name ?? ''))
            .within(12)
            .nearest();
        if (head) {
            await this.freeSlot(log);
            const before = Inventory.used();
            await head.interact('Take');
            await Execution.delayUntil(() => Inventory.used() > before, 6000);
        }

        const headItem = Inventory.items().find(i => /(axe|pickaxe) head/i.test(i.name ?? ''));
        const handleItem = Inventory.items().find(i => /(axe|pickaxe) handle/i.test(i.name ?? ''));
        if (!headItem || !handleItem) {
            log('random event: head or handle still missing — cannot reattach yet');
            return true;
        }
        const before = Inventory.used();
        await headItem.useOn(handleItem);
        if (!(await Execution.delayUntil(() => Inventory.used() < before, 5000))) {
            log('random event: reattach did not resolve');
            return true;
        }

        if (wasWorn) {
            const tool = Inventory.items().find(i => /(pickaxe|axe)$/i.test(i.name ?? '') && i.actions().some(o => /wield|wear/i.test(o)));
            if (tool?.name != null) {
                const rewielded = await Equipment.equip(tool.name);
                log(rewielded ? `random event: ${tool.name} reattached and re-wielded` : `random event: ${tool.name} reattached (re-wield failed — it stays in the pack)`);
                return true;
            }
        }
        log('random event: tool reattached');
        return true;
    }

    private async handleLostGear(name: string, log: (msg: string) => void): Promise<boolean> {
        const drop = GroundItems.query()
            .where(g => (g.name?.toLowerCase() ?? '') === name)
            .within(GEAR_RECOVERY_RANGE)
            .nearest();
        if (!drop) {
            return false;
        }
        log(`random event: recovering our ${name} (big fish)`);
        const before = Inventory.used();
        await drop.interact('Take');
        const got = await Execution.delayUntil(() => Inventory.used() > before, 8000);
        log(got ? `random event: ${name} recovered` : `random event: could not pick the ${name} back up`);
        return true;
    }

}

/**
 * Detects and resolves random events.
 * Why: events are matched by npc id because names collide with ordinary monsters.
 * @see docs/reference/api-events.md
 */
export const RandomEvents = new RandomEventsImpl();

EventSignal.setProvider(includeHandling => (includeHandling && RandomEvents.handling) || RandomEvents.pending());
