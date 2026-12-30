import { Skills } from '../skills/Skills.js';
import { DefenceLock } from './defenceLock.js';

/**
 * A melee training style. `minimum` is a choice rather than a real style: it resolves to the lowest of
 * attack, strength and defence each time it is asked, so a fighter moves on as levels change.
 */
export type MeleeCombatStyle = 'attack' | 'strength' | 'controlled' | 'defence' | 'minimum';

const COMBAT_STYLE: Record<string, MeleeCombatStyle> = {
    attack: 'attack',
    accurate: 'attack',
    strength: 'strength',
    aggressive: 'strength',
    controlled: 'controlled',
    shared: 'controlled',
    defence: 'defence',
    defense: 'defence',
    defensive: 'defence',
    minimum: 'minimum'
};

/**
 * Melee styles a script may train.
 * Why: re-applied on every login, because the combat-mode varp isn't persisted.
 * @see docs/reference/api-game.md
 */
export const COMBAT_STYLE_OPTIONS: MeleeCombatStyle[] = ['attack', 'strength', 'controlled', 'defence', 'minimum'];

export interface CombatStyleResolution {
    requested: MeleeCombatStyle;
    effective: MeleeCombatStyle;
    mode: number;
}

export interface CombatModeLabel {
    mode: number;
    label: string;
}

interface CombatStyleBackend {
    offeredModes(): readonly CombatModeLabel[] | null;
    currentMode(): number;
    selectMode(mode: number): boolean;
}

export function parseCombatStyle(name: string): MeleeCombatStyle {
    return COMBAT_STYLE[name.trim().toLowerCase()] ?? 'strength';
}

/**
 * Parse a melee training style without defaulting.
 * Why: detects legacy `combatStyle=defence` and the like, after scripts split that field into combatStyle=melee|mage|range plus meleeStyle.
 */
export function tryParseCombatStyle(name: string): MeleeCombatStyle | null {
    return COMBAT_STYLE[name.trim().toLowerCase()] ?? null;
}

type CombatKind = 'melee' | 'mage' | 'range';

/**
 * Resolve combatStyle + meleeStyle after the melee|mage|range split.
 * Why: Preserve legacy melee values in `combatStyle` instead of applying the new strength default (#461).
 */
export function resolveSplitCombatSettings(
    rawCombatStyle: string,
    rawMeleeStyle: string | undefined
): { kind: CombatKind; meleeStyle: MeleeCombatStyle; legacyMigrated: MeleeCombatStyle | null } {
    const legacy = tryParseCombatStyle(rawCombatStyle);
    if (legacy !== null) {
        return {
            kind: 'melee',
            meleeStyle: rawMeleeStyle !== undefined ? parseCombatStyle(rawMeleeStyle) : legacy,
            legacyMigrated: rawMeleeStyle === undefined ? legacy : null
        };
    }
    const kindRaw = rawCombatStyle.trim().toLowerCase();
    const kind: CombatKind = kindRaw === 'mage' || kindRaw === 'range' ? kindRaw : 'melee';
    return {
        kind,
        meleeStyle: parseCombatStyle(rawMeleeStyle ?? 'strength'),
        legacyMigrated: null
    };
}

// Why: follows the interface's Accurate/Aggressive/Controlled/Defensive labels, because button count and position don't imply a style and duplicate styles are valid.
// Why: an unavailable requested style falls to the last defensive option, which covers the controlled-on-3-mode case and stays deterministic for spears and polearms.
// Why: an incomplete interface with neither an exact match nor a defensive option fails closed.
// Why: with `noDefence` Defensive and Controlled are never chosen; the fallback is Aggressive then Accurate, and a spear, which offers neither, resolves to null.

export interface MeleeLevels {
    attack: number;
    strength: number;
    defence: number;
}

/**
 * The style `minimum` trains: the lowest of the three, so it moves on as each levels up.
 * A tie goes attack, then strength, then defence.
 */
export function minimumMeleeStyle(attack: number, strength: number, defence: number): MeleeCombatStyle {
    let style: MeleeCombatStyle = 'attack';
    let lowest = attack;
    if (strength < lowest) {
        style = 'strength';
        lowest = strength;
    }
    if (defence < lowest) {
        style = 'defence';
    }
    return style;
}

function currentMeleeLevels(): MeleeLevels {
    return {
        attack: Skills.level('attack'),
        strength: Skills.level('strength'),
        defence: Skills.level('defence')
    };
}

/** Resolve a requested training style against the labelled buttons in the current weapon's combat interface. */
export function resolveCombatStyle(
    style: MeleeCombatStyle,
    offeredModes: readonly CombatModeLabel[],
    levels?: MeleeLevels,
    options: { noDefence?: boolean } = {}
): CombatStyleResolution | null {
    const seenModes = new Set<number>();
    const modes = offeredModes.flatMap(option => {
        const effective = parseInterfaceCombatStyle(option.label);
        if (!Number.isInteger(option.mode) || effective === null || seenModes.has(option.mode)) {
            return [];
        }
        seenModes.add(option.mode);
        return [{ mode: option.mode, style: effective }];
    });
    if (modes.length === 0) {
        return null;
    }

    // Why: minimum has no button of its own, so resolve it against the current levels before matching.
    let wanted = style;
    if (style === 'minimum') {
        const { attack, strength, defence } = levels ?? currentMeleeLevels();
        wanted = options.noDefence ? (strength < attack ? 'strength' : 'attack') : minimumMeleeStyle(attack, strength, defence);
    }
    if (options.noDefence) {
        const safe = modes.filter(option => !STYLES_PAYING_DEFENCE.has(option.style));
        const chosen = safe.find(option => option.style === wanted)
            ?? safe.find(option => option.style === 'strength')
            ?? safe.find(option => option.style === 'attack');
        return chosen ? { requested: style, effective: chosen.style, mode: chosen.mode } : null;
    }
    const selected = modes.find(option => option.style === wanted)
        ?? (style === 'minimum' ? modes.find(option => option.style === 'controlled') : undefined)
        ?? modes.findLast(option => option.style === 'defence');
    if (!selected) {
        return null;
    }

    return {
        requested: style,
        effective: selected.style,
        mode: selected.mode
    };
}

export function parseInterfaceCombatStyle(label: string): MeleeCombatStyle | null {
    switch (label.trim().replace(/^\(|\)$/g, '').trim().toLowerCase()) {
        case 'accurate':
            return 'attack';
        case 'aggressive':
            return 'strength';
        case 'controlled':
            return 'controlled';
        case 'defensive':
            return 'defence';
        default:
            return null;
    }
}

/** The melee styles the server pays Defence xp for: Defensive, and Controlled's three-way split. */
const STYLES_PAYING_DEFENCE: ReadonlySet<MeleeCombatStyle> = new Set(['defence', 'controlled']);

// Why: only melee buttons carry a readable "(Style)" label, so an unlabelled mode is a ranged tab's Accurate 0, Rapid 1 or Longrange 2, and Longrange pays Defence.

/**
 * Whether a combat-tab mode pays Defence xp, judged from the labelled buttons the tab offers; null while the tab is unread.
 * A spell cast with the Defensive mode selected pays Defence too, so the same answer covers magic.
 */
export function modePaysDefence(mode: number, offered: readonly CombatModeLabel[] | null): boolean | null {
    if (offered === null) return null;
    const labelled = offered.find(option => option.mode === mode);
    if (labelled) {
        const style = parseInterfaceCombatStyle(labelled.label);
        return style === null || STYLES_PAYING_DEFENCE.has(style);
    }
    return mode !== 0 && mode !== 1;
}

/** A mode that pays no Defence xp on the wielded weapon: Aggressive, then Accurate, then a ranged tab's Rapid; null when there is none, as on a spear. */
export function defenceFreeMode(offered: readonly CombatModeLabel[]): number | null {
    const labelled = (style: MeleeCombatStyle) => offered.find(option => parseInterfaceCombatStyle(option.label) === style)?.mode;
    const melee = labelled('strength') ?? labelled('attack');
    if (melee !== undefined) return melee;
    return offered.some(option => parseInterfaceCombatStyle(option.label) !== null) ? null : 1;
}

/** Keeps resolve, set, and assertion on the same weapon-aware mapping. */
export class CombatStyleController {
    constructor(private readonly backend: CombatStyleBackend) {}

    resolution(style: MeleeCombatStyle): CombatStyleResolution | null {
        const modes = this.backend.offeredModes();
        return modes === null ? null : resolveCombatStyle(style, modes, undefined, { noDefence: DefenceLock.on });
    }

    mode(style: MeleeCombatStyle): number | null {
        return this.resolution(style)?.mode ?? null;
    }

    has(style: MeleeCombatStyle): boolean {
        const mode = this.mode(style);
        return mode !== null && this.backend.currentMode() === mode;
    }

    set(style: MeleeCombatStyle): boolean {
        const mode = this.mode(style);
        return mode !== null && this.backend.selectMode(mode);
    }
}

export function describeCombatStyle(resolution: CombatStyleResolution): string {
    let description: string;
    switch (resolution.effective) {
        case 'attack':
            description = 'attack (training Attack)';
            break;
        case 'strength':
            description = 'strength (training Strength)';
            break;
        case 'controlled':
            description = 'controlled (training Attack, Strength & Defence)';
            break;
        case 'defence':
            description = 'defence (training Defence)';
            break;
        case 'minimum':
            description = 'minimum';
            break;
    }

    // Why: minimum resolves to a real style on purpose, so it is not an unavailable-style fallback.
    if (resolution.requested === 'minimum') {
        return `minimum → ${description}`;
    }

    if (resolution.requested !== resolution.effective) {
        return `${description.slice(0, -1)}; ${resolution.requested} unavailable)`;
    }
    return description;
}

const RANGE_STYLE_MODE: Record<string, number> = {
    accurate: 0,
    rapid: 1,
    longrange: 2,
    'long range': 2,
    'long-range': 2
};

export const RANGE_STYLE_OPTIONS = ['accurate', 'rapid', 'longrange'];

export function parseRangeStyle(name: string): number {
    return RANGE_STYLE_MODE[name.trim().toLowerCase()] ?? 1;
}
