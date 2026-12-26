/** What the walker knows about this pass of a walk. */
interface WalkPass {
    /** The player changed tile since the last pass. */
    moved: boolean;
    /** Path tiles left. */
    remaining: number;
    /** Path tiles to the next door, stair or other crossing; null for none. */
    toCrossing: number | null;
}

/** Path tiles that must lie ahead: an item use takes a tick or two to land, and a run covers two tiles in each. */
const CLEAR_AHEAD = 6;

/**
 * Work a script does while the player walks a path, such as fletching arrows.
 * Why: using an item clears whatever the player was about to do, so it must never run with a door, a talk or an attack pending. `Sustain`
 * runs in fights and waits as well, which is why this is a hook of its own that only the walker calls.
 */
export const WalkAside = {
    hook: null as (() => Promise<void>) | null,

    set(hook: (() => Promise<void>) | null): void {
        this.hook = hook;
    },

    async run(pass: WalkPass): Promise<void> {
        if (!this.hook || !pass.moved || pass.remaining < CLEAR_AHEAD) return;
        if (pass.toCrossing !== null && pass.toCrossing < CLEAR_AHEAD) return;
        await this.hook();
    }
};
