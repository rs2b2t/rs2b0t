export interface QuestPreparationRequest {
    skills?: readonly { skill: string; level: number }[];
    items?: readonly { item: string; id?: number; count: number }[];
    food?: { item: string; count: number };
    /** A "1 Defence" account: preparation never trains Defence or fights in a style that pays it. */
    oneDefence?: boolean;
}

export type QuestPreparationResult = 'ready' | 'working';
