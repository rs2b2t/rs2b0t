export interface QuestPreparationRequest {
    allowHerbCleaning?: boolean;
    minCombat?: number;
    skills?: readonly { skill: string; level: number }[];
    items?: readonly { item: string; id?: number; count: number }[];
    food?: { item: string; count: number };
}

export type QuestPreparationResult = 'ready' | 'working';

export type PreparationFailure = 'market unavailable' | 'market verification' | 'bank unavailable' | 'supplies missing'
    | 'no progress' | 'activity ended' | 'interrupted' | 'supplier out of stock' | 'requirements blocked' | 'provisioning failed';

export class PreparationError extends Error {
    constructor(message: string, readonly category: PreparationFailure = 'requirements blocked') {
        super(message);
    }
}
