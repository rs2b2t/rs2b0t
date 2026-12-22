import { CLUE_DB } from './data/cluedb.js';
import { CLUE_GATES, meetsClueQuest } from './data/clueGates.js';
import { TALK_ANCHORS } from './data/talkAnchors.js';
import type { QuestStatus } from '../../ui/questlog/Quests.js';
import { wildernessLevelAt } from '../../../event/webwalk/wilderness.js';

interface Requirements { quests: string[]; skills: Record<string, number>; wilderness?: boolean }
interface State { levels: Record<string, number>; quests: Record<string, boolean>; inProgressQuests?: readonly string[] }

export const BRIMHAVEN_ROPESWING = { clueId: 2805, agility: 10 } as const;

export function questSnapshot(rows: { name: string; status: QuestStatus }[]) {
    return {
        quests: Object.fromEntries(rows.map(({ name, status }) => [name, status === 'complete'])),
        inProgressQuests: rows.filter(row => row.status === 'inProgress').map(row => row.name)
    };
}

export function hasClueQuest(id: number, quest: string, state: State): boolean {
    if (state.quests[quest]) return true;
    return meetsClueQuest(id, quest, state.inProgressQuests?.includes(quest) ? 'inProgress' : 'notStarted');
}

export function clueRequirements(id: number): Requirements {
    const clue = CLUE_DB[id];
    const coord = clue?.coord ?? TALK_ANCHORS[id];
    const quests = CLUE_GATES[id] ? [CLUE_GATES[id].quest] : [];
    const skills: Record<string, number> = {};
    if ([3532, 3534, 3536].includes(id)) quests.push('Legends Quest');
    if (id === 3522) quests.push('Biohazard');
    if (id === BRIMHAVEN_ROPESWING.clueId) skills.agility = BRIMHAVEN_ROPESWING.agility;
    if ([3526, 3528].includes(id)) skills.agility = 15;
    return { quests, skills, wilderness: !!coord && wildernessLevelAt(coord) > 0 };
}

export function missingClueRequirements(id: number, state: State): Requirements {
    const req = clueRequirements(id);
    return {
        quests: req.quests.filter(quest => !hasClueQuest(id, quest, state)),
        skills: Object.fromEntries(Object.entries(req.skills).filter(([skill, level]) => (state.levels[skill] ?? 1) < level))
    };
}
