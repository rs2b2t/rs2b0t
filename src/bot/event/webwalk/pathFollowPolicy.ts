// Plan once, then repath only on stall, deviation, or an explicit request.

import { SettingsStore } from '../../runtime/Settings.js';

/** Default server ticks with no tile change before stall repath. */
export const DEFAULT_PATH_STALL_TICKS = 5;

/** Default Chebyshev distance from the published path before deviation repath. */
export const DEFAULT_PATH_DEVIATION_CHEBYSHEV = 10;

// Why: path progress counts a tile as reached from this far away, so any trigger below it opens a band where the walker believes it is at a hop and refuses to cross it.

/** The corridor-snap radius (`WalkExecutor.CORRIDOR`). */
export const PATH_CORRIDOR = 3;

// Why: the hop trigger must cover the snap corridor or the walker can skip a hop without emitting a click.
export const DEFAULT_TRANSPORT_APPROACH_CHEBYSHEV = 4;

// Why: the server moves a player on the tick after it decodes the click, so a step sent on the frame a door's leaf swings crosses one tick after the open, and each tick waited here is a tick spent standing in the doorway.
// Why: 1 keeps every walker on the timing its live proofs were recorded at; a script opts into 0 per walk.

/** Default server ticks between a door showing open and the step through it. */
export const DEFAULT_DOOR_STEP_TICKS = 1;

// Why: a script's walks start in many places (its steps, the shared helpers, the walker's own hops), so an option on each call would miss most of them.
let scriptDefaults: PathFollowOverrides = {};

/** Follow options for every walk of the running script that does not name its own; null puts the shipped ones back. */
export function setPathFollowDefaults(over: PathFollowOverrides | null): void {
    scriptDefaults = over ?? {};
}

interface PathFollowConfig {
    /** Server ticks without a tile change before repath (default 5). */
    stallTicks: number;
    /** Chebyshev off the published path before repath (default 10). */
    deviationChebyshev: number;
    /** Chebyshev to hop approach tile before executing the hop (default 4). */
    transportApproachChebyshev: number;
    /** Server ticks between a door showing open and the step through it (default 1, 0 steps on the open frame). */
    doorStepTicks: number;
    /** Go on after a stair as soon as the client shows the new level, not after two ticks (default false). */
    stairsOnScene: boolean;
}

export interface PathFollowOverrides {
    stallTicks?: number;
    deviationChebyshev?: number;
    transportApproachChebyshev?: number;
    doorStepTicks?: number;
    stairsOnScene?: boolean;
}

/** Resolve follow stickiness: walk opts, then the script's defaults, then Global settings, then the shipped defaults. */
export function resolvePathFollowConfig(over?: PathFollowOverrides | null): PathFollowConfig {
    const want: PathFollowOverrides = { ...scriptDefaults, ...over };
    let gStall = DEFAULT_PATH_STALL_TICKS;
    let gDev = DEFAULT_PATH_DEVIATION_CHEBYSHEV;
    try {
        const bag = SettingsStore.globalBag();
        gStall = bag.num('navPathStallTicks', DEFAULT_PATH_STALL_TICKS);
        gDev = bag.num('navPathDeviation', DEFAULT_PATH_DEVIATION_CHEBYSHEV);
    } catch {
    // Detached tests and pre-settings boot use defaults.
    }
    return {
        stallTicks: Math.max(1, want.stallTicks ?? gStall),
        deviationChebyshev: Math.max(1, want.deviationChebyshev ?? gDev),
        // Never below the corridor snap, see DEFAULT_TRANSPORT_APPROACH_CHEBYSHEV.
        transportApproachChebyshev: Math.max(
            PATH_CORRIDOR,
            want.transportApproachChebyshev ?? DEFAULT_TRANSPORT_APPROACH_CHEBYSHEV
        ),
        doorStepTicks: Math.max(0, Math.floor(want.doorStepTicks ?? DEFAULT_DOOR_STEP_TICKS)),
        stairsOnScene: want.stairsOnScene ?? false
    };
}
