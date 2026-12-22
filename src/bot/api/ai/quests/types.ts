interface SkillReq {
    skill: string;
    level: number;
}

interface QuestRequirements {
    minQuestPoints?: number;
    skills?: SkillReq[];
    quests?: string[];
}

export interface QuestItem {
    id?: number;
    name: string;
    qty: number;
    kind: 'mustHave' | 'acquirable';
}

export interface QuestRecord {
    id: string;
    name: string;
    questPoints: number;
    requirements: QuestRequirements;
    items: QuestItem[];
}

export interface PlayerState {
    questPoints: number;
    skillLevels: Map<string, number>;
    completedQuests: Set<string>;
}

export interface BankInventorySnapshot {
    counts: Map<string, number>;
    /** False until a bank has been read; an unread bank isn't an empty one. */
    bankKnown?: boolean;
}

type QuestStatusV = 'DONE' | 'READY' | 'BLOCKED';

export interface QuestEligibility {
    id: string;
    name: string;
    status: QuestStatusV;
    reasons: string[];
}

export interface RequirementResult {
    ok: boolean;
    reason: string;
}

export interface ItemResult {
    name: string;
    qty: number;
    kind: 'mustHave' | 'acquirable';
    present: number;
    ok: boolean;
    willGather: boolean;
}
