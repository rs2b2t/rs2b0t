import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { DAERO_BAR } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { DAERO_TRAINING_LINES, MonkeyMadnessConfig } from '#/bot/api/ai/quests/defs/monkeymadness/config.js';
import { finish } from '#/bot/api/ai/quests/defs/monkeymadness/mainland.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Reach } from '#/bot/api/walking/Reach.js';

const STRENGTH = 'Focus on increasing strength and stamina...';
const ATTACK = 'Focus on improving attack and defence techniques...';

afterEach(() => {
    mock.restore();
    MonkeyMadnessConfig.training = 'Leave it';
});

/** Daero at the bar once the quest is complete: a page, his menu, and the experience for a training taken. */
function daero(menu: string[]) {
    const { x, z, level } = DAERO_BAR.anchor;
    const state = { now: 0, chat: 'shut' as 'shut' | 'page' | 'menu', defence: 0, talks: 0, chosen: [] as (string | undefined)[], log: [] as string[] };
    spyOn(performance, 'now').mockImplementation(() => state.now);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.now += ticks * 600; });
    spyOn(Execution, 'delayUntil').mockImplementation(async done => done());
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Quests, 'status').mockReturnValue('complete');
    spyOn(Skills, 'xp').mockImplementation(() => state.defence);
    spyOn(Game, 'tile').mockReturnValue({ x, z: z + 1, level });
    spyOn(Game, 'runEnabled').mockReturnValue(true);
    spyOn(reader, 'npcs').mockReturnValue([{
        index: 1, id: 1407, name: 'Daero', anim: -1, level: 0, size: 1, tile: { x, z, level }, distance: 1,
        ops: ['Talk-to'], inCombat: false, health: 1, totalHealth: 1, faceEntity: -1
    }]);
    spyOn(reader, 'toLocal').mockReturnValue({ lx: 1, lz: 1 });
    spyOn(Reach, 'entityOp').mockImplementation(async () => { state.talks++; state.chat = 'page'; return 'done'; });
    spyOn(ChatDialog, 'isOpen').mockImplementation(() => state.chat !== 'shut');
    spyOn(ChatDialog, 'canContinue').mockImplementation(() => state.chat === 'page');
    spyOn(ChatDialog, 'continue').mockImplementation(async () => { state.chat = 'menu'; return true; });
    spyOn(ChatDialog, 'options').mockImplementation(() => state.chat === 'menu' ? menu : []);
    spyOn(ChatDialog, 'chooseOption').mockImplementation(async option => {
        state.chosen.push(option);
        state.chat = 'shut';
        state.defence += option === ATTACK ? 35_000 : 20_000;
        return true;
    });
    spyOn(actions, 'walkTo').mockImplementation(() => { state.chat = 'shut'; return true; });
    return state;
}

test.each([
    { training: 'Strength and Hitpoints', line: STRENGTH, other: ATTACK },
    { training: 'Attack and Defence', line: ATTACK, other: STRENGTH }
] as const)('$training takes its own line wherever it stands', async ({ training, line, other }) => {
    expect(DAERO_TRAINING_LINES[training]).toBe(line);
    for (const menu of [[line, other], [other, line]]) {
        const state = daero(menu);
        MonkeyMadnessConfig.training = training;
        expect(await finish(message => state.log.push(message))).toBe(true);
        expect(state.chosen).toEqual([line]);
        expect(state.log.at(-1)).toBe(`Daero's training taken: ${training}`);
        mock.restore();
    }
});

test.each([
    { training: 'Strength and Hitpoints', menu: ['Focus on strength', ATTACK] },
    { training: 'Attack and Defence', menu: [STRENGTH, 'Focus on attack'] }
] as const)('a menu without the line for $training is shut unanswered', async ({ training, menu }) => {
    const state = daero([...menu]);
    MonkeyMadnessConfig.training = training;
    expect(await finish(message => state.log.push(message))).toBe(true);
    expect(state.talks).toBe(1);
    expect(state.chosen).toEqual([]);
    expect(state.chat).toBe('shut');
    expect(state.log.join('\n')).toContain(`no preferred option in [${menu.join(' | ')}]`);
    expect(state.log.at(-1)).toContain('was not seen to pay');
});

test('without a pick Daero is not asked', async () => {
    const state = daero([STRENGTH, ATTACK]);
    expect(await finish(message => state.log.push(message))).toBe(true);
    expect(state.talks).toBe(0);
    expect(state.log).toEqual(["Daero's training is left: talk to him at the Grand Tree's bar to take it"]);
});
