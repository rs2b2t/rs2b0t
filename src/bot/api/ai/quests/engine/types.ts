import type Tile from '../../../../geometry/Tile.js';
import type { WorldTile } from '../../../../adapter/ClientAdapter.js';
import type { QuestStatus } from '#/bot/api/ui/questlog/Quests.js';
import type { QuestPreparationRequest } from './preparationTypes.js';
import type { QuestRecord } from '../types.js';
import type { NpcStop, LadderHop } from '../exec/primitives.js';
import type { RoomKeep } from './room.js';
import type { FightReading } from '../fight/decide.js';
import type { EscapePlan } from '../fight/escape.js';
import type { Foe } from '../fight/melee.js';

export interface QuestIncident {
    quest: string;
    stage: number | null;
    step: string;
    reason: string;
    occurrence: string;
    status: 'open' | 'recovered' | 'blocked';
    evidence: Record<string, unknown>;
}

export interface QuestProgress {
    stage: number;
    /** Journal-visible sub-progress. `name`, or `name:N` for a counted flag. */
    flags: ReadonlySet<string>;
}

export function hasFlag(progress: QuestProgress | undefined, name: string): boolean {
    return progress?.flags.has(name) ?? false;
}

export function flagValue(progress: QuestProgress | undefined, name: string): number | undefined {
    const prefix = name + ':';
    for (const flag of progress?.flags ?? []) {
        if (flag.startsWith(prefix)) {
            const value = Number(flag.slice(prefix.length));
            return Number.isFinite(value) ? value : undefined;
        }
    }
    return undefined;
}

export interface QuestSnapshot {
    journal: QuestStatus;
    inv: Map<string, number>;
    /** Inventory totals keyed by exact server object ID. */
    invIds?: ReadonlyMap<number, number>;
    worn: Set<string>;
    /** Equipped object IDs. */
    wornIds?: ReadonlySet<number>;
    noProgress: number;
    bankCoins: number;
    /** Exact server quest stage when the quest module exposes one. */
    stage?: number;
    /** Stage plus journal sub-progress, when the module exposes readProgress. */
    progress?: QuestProgress;
    /** Last complete bank view observed by this engine instance. */
    bank?: ReadonlyMap<string, number>;
    /** Last complete bank view keyed by exact server object ID. */
    bankIds?: ReadonlyMap<number, number>;
    bankKnown?: boolean;
    tile?: WorldTile | null;
    // Why: absent means the snapshot doesn't report it, and a step that needs prayer treats that as "not short".
    /** Current prayer points. */
    prayer?: number;
    /** Attack level, which is the tier of melee weapon the account can wield. */
    attack?: number;
    strength?: number;
    /** Ranged level, which is the tier of bow the account can wield. */
    ranged?: number;
    magic?: number;
    mining?: number;
    /** Base Defence, Hitpoints and Prayer levels, and the combat level aggressive monsters compare against. */
    defence?: number;
    hitpoints?: number;
    prayerLevel?: number;
    combatLevel?: number;
    freeSlots?: number;
    combatXp?: number;
}

export { heldId, bankedId } from './snapshotItems.js';

/** Fight one npc to its death, eating by the host's sustain and leaving only a fight it is losing. */
export interface FightStep {
    kind: 'fight';
    /** Display name of the npc. */
    npc: string;
    /** Exact npc id when several share the name. */
    npcId?: number;
    /** Where the npc is found; the step walks here first. */
    anchor: Tile;
    /** Tiles from the account the target may stand, default 16. */
    radius?: number;
    /** Milliseconds before an unfinished fight gives up, default 3 minutes. */
    budgetMs?: number;
    /** Protection prayer held from the first blow to the end of the step, drunk for at `PRAYER_FLOOR`. */
    pray?: ProtectionKind;
    /** Strikes are thrown at it in place of blows, while the pack pays for them. */
    strikes?: boolean;
    /** The npc as the quest planned for it, when it also casts, shoots or breathes; absent reads its content stats. */
    foe?: Foe;
    /** Hitpoints a minute the fight is priced to cost; absent prices it from the npc's stats. */
    pricedPerMinute?: number;
    /** Where a fight that is left walks to; absent walks to the nearest bank. */
    retreat?: Tile;
    /** For an npc other players call too: the server's answer to a blow at one of theirs, and the indexes it was heard for. */
    others?: { refusal: RegExp; has(index: number): boolean; add(index: number): void };
    /** A quest's own reason to leave, asked at every look; null fights on. */
    leave?: (reading: FightReading) => string | null;
    /** Carry teleport jewellery into the fight and leave by teleport when the walk out could kill, or always. */
    escape?: EscapePlan;
}

export interface CustomStepProgress {
    progressAt?: number;
    interruptedHealHp?: number;
}

export type QuestStep =
    | { kind: 'talk'; stop: NpcStop }
    | { kind: 'grabGround'; item: string; anchor: Tile; waitIfMissing?: boolean }
    | { kind: 'pickLoc'; loc: string; op: string; item: string; anchor: Tile }
    | { kind: 'interactLoc'; loc: string; op: string; anchor: Tile; expectItem?: string }
    | { kind: 'useOn'; item: string; targetKind: 'npc' | 'loc' | 'item'; target: string; anchor: Tile; product?: string }
    | { kind: 'equip'; item: string }
    | { kind: 'scanBank'; bank?: Tile }
    | { kind: 'withdraw'; items: { name: string; qty: number; id?: number; stackable?: boolean }[]; bank?: Tile; leaveOpen?: boolean; kit?: string; room?: RoomKeep }
    | { kind: 'deposit'; keep: string[]; caps?: readonly { id: number; qty: number }[]; keepIds?: readonly number[]; fullBankTools?: readonly number[]; fullBankKeep?: readonly number[]; fullBankFallback?: { id: number; qty: number }; onBankShortfall?: (slots: number) => void; bank?: Tile; leaveOpen?: boolean; exactKeep?: boolean; shed?: readonly number[]; room?: number; roomKeep?: RoomKeep; reason?: string }
    | { kind: 'mineRock'; rock: string; item: string; qty: number; anchor: Tile }
    | { kind: 'buy'; item: string; alternative?: string; qty: number; shop: { npc: string; anchor: Tile }; estGp: number; bank?: Tile; restockTicks?: number }
    | (CustomStepProgress & { kind: 'custom'; name: string; cooperative?: boolean; handoffAt?: Tile; needIds?: readonly number[]; waitMs?: number; timeoutReason?: string; run: (log: (m: string) => void) => Promise<boolean> })
    | FightStep
    | { kind: 'wait'; reason: string; cooperative?: boolean; bankLoadout?: boolean; minCombat?: number; prepareFood?: QuestPreparationRequest['food']; prepareItems?: QuestPreparationRequest['items'] }
    | { kind: 'done' };

export type ProtectionKind = 'melee' | 'magic' | 'missiles';

export interface QuestPrayer {
    protect: ProtectionKind;
    /** Prayer potion doses drawn into the float alongside the food. */
    potions?: number;
    /** The quest's fights are won without it, always or by an account this holds for, so the level is not trained before the quest starts. */
    optional?: true | (() => boolean);
    /** Held up through combat instead of flicked, for a quest whose own fight loop reads whether it is up. */
    steady?: true;
}

export interface QuestSustain {
    /** Food display names this quest can source and use for traversal upkeep. */
    foods: readonly string[];
    /** Hitpoints fraction below which the host should eat, from 0 to 1. */
    eatBelowHp: number;
}

// Why: an instanced or one-way area has a way out the walk graph lacks, so a bank walk from inside plans nothing.
// Why: the engine runs `leave` only when a bank walk or a quest switch cannot be planned; the quest's own legs inside are untouched.

/** A place no walk leaves, with the way out its quest knows. */
export interface QuestPocket {
    /** For the log, and the key a failed way out is held under. */
    name: string;
    contains(tile: WorldTile): boolean;
    /** Takes the account out; true once it stands outside. It may land in another pocket, which is left in turn. */
    leave(log: (m: string) => void): Promise<boolean>;
}

export interface QuestModule {
    travelArea?: (tile: NonNullable<QuestSnapshot['tile']>) => string;
    record: QuestRecord;
    autoRetaliate?: boolean | ((snap: QuestSnapshot) => boolean);
    onStart?: () => void;
    hops?: LadderHop[];
    // Why: most quests sit in one town, so naming its bank beats working it out.
    // Why: `'nearest'` is for the ones that don't; a quest spread across 4 kingdoms pays for a pinned bank on every leg.

    /** The bank this quest uses. */
    bank?: Tile | 'nearest';
    grind?: string[];
    food?: number;
    gather?: Record<string, (snap: QuestSnapshot, need: number) => QuestStep>;
    tools?: string[];
    fullBankTools?: readonly number[] | ((snap: QuestSnapshot) => readonly number[]);
    fullBankKeep?: readonly number[];
    fullBankFallback?: { id: number; qty: number };
    // Why: for the quests that end somewhere the navigator can't leave on its own.

    /** Walked when the quest is finished, before the retreat to a bank; true once a bank walk can start. */
    exit?: (log: (m: string) => void) => Promise<boolean>;
    recover?: (tile: WorldTile) => QuestStep | null;
    resumeAt?: (tile: WorldTile) => boolean;
    resumeWithPack?: (snap: QuestSnapshot) => boolean;
    /** Places no walk leaves, with their way out; while stranded in one, only quests whose pocket or `resumeAt` covers the tile run. */
    pockets?: readonly QuestPocket[];
    /** The module owns all banking/loadout decisions, including restarts in bankless areas. */
    ownsInventory?: boolean;
    // Why: food is the bulkiest withdrawal, so a module that arms itself from the bank has to be dressed before the pack fills.
    /** False to hold the food float back this pass; absent means withdraw it as soon as the bank is known. */
    foodReady?: (snap: QuestSnapshot) => boolean;
    /** Read an exact quest stage from client-visible state. Async journals are supported. */
    readStage?: () => number | undefined | Promise<number | undefined>;
    /** Supersedes readStage: the stage plus sub-progress the stage number cannot carry. */
    readProgress?: () => QuestProgress | undefined | Promise<QuestProgress | undefined>;
    /** Optional quest-specific survival policy applied while this module is active. */
    sustain?: QuestSustain;
    // Why: declared only on the quests whose fights threaten the account; a level-2 goblin isn't worth the points.
    /** Protection prayer to hold through this quest's fights, and the doses it carries. */
    pray?: QuestPrayer;
    /** Lost fights and deaths in one fight step inside a day before the quest is held out of the queue, default 2. */
    maxNearDeaths?: number;
    // Why: set 0 when the quest spends nothing, as a default 1000 still draws walking-around money on the first provision pass.

    /** Spending money to keep in the pack, default `COIN_FLOAT`. */
    coinFloat?: number;
    // Why: for advisories such as "the live harness only proved X stats", never a hard gate.

    /** One-shot advisory when this module becomes the active runner; null when the account looks fine. */
    warnReadiness?: () => string | null;
    /** Extra log lines when this quest decides a step (or on death); context for stuck runs. Piloted on Tourist Trap. */
    observe?: (snap: QuestSnapshot, step: QuestStep) => readonly string[];
    /** The quest's own items by id; setting it lets the engine draw one back from the bank when a step needs it. */
    toolIds?: readonly number[];
    /** Ids the quest is done with, never drawn back and banked by a resume trim. */
    spent?: (snap: QuestSnapshot) => readonly number[];
    /** True when the next fight or walk needs the food float back after it was eaten; the engine redraws it once. */
    foodAgain?: (snap: QuestSnapshot) => boolean;
    /** Ids another quest's drop-junk step must leave in the pack. */
    keepFromDrop?: readonly number[];
    decide(snap: QuestSnapshot): QuestStep;
}
