/** Daero's line for each training (mm_daero.rs2 `daero_training`). Each pays 35,000 XP in the two skills it is named after and 20,000 in the other two. */
export const DAERO_TRAINING_LINES = {
    'Strength and Hitpoints': 'Focus on increasing strength and stamina...',
    'Attack and Defence': 'Focus on improving attack and defence techniques...'
} as const;

export type DaeroTraining = 'Leave it' | keyof typeof DAERO_TRAINING_LINES;

export const DAERO_TRAINING_OPTIONS: readonly DaeroTraining[] = ['Leave it', 'Strength and Hitpoints', 'Attack and Defence'];

// Why: both trainings pay Defence, which a character may be keeping low, and Daero offers them until one is taken, so neither is taken unless the player picks it.
export const MonkeyMadnessConfig: { training: DaeroTraining } = { training: 'Leave it' };
