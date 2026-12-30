import { isRosterScript, type RosterClient } from '../multibox/RosterTypes.js';
import { ScriptRunner } from '../runtime/ScriptRunner.js';
import { ScriptRegistry } from '../runtime/ScriptRegistry.js';
import { SettingsStore } from '../runtime/Settings.js';
import type BotPanel from './BotPanel.js';

function requireScript(script: string): void {
    if (!isRosterScript(script)) throw new Error('Choose a script.');
}

export function createRosterClient(panel: BotPanel): RosterClient {
    return {
        scripts: () => ScriptRegistry.list().map(meta => meta.name).filter(isRosterScript),
        selectedScript: () => panel.selectedScriptName(),
        readSettings: script => {
            requireScript(script);
            const meta = ScriptRegistry.get(script);
            if (!meta) throw new Error(`Unknown script: ${script}`);
            return Object.fromEntries(Object.entries(meta.settingsSchema ?? {}).map(([key, def]) =>
                [key, SettingsStore.displayString(meta.name, key, def)]));
        },
        assignScript: script => { requireScript(script); panel.assignScript(script); },
        copySettings: (script, values) => { requireScript(script); panel.copyScriptSettings(script, values); },
        configureScript: async (script, values, start) => { requireScript(script); await panel.configureScript(script, values, start); },
        startScript: () => panel.startRosterScript(),
        reloadScript: () => panel.reloadScript(),
        recoverQuestPairs() {
            const bot = ScriptRunner.bot;
            if (ScriptRunner.state !== 'running' || !bot || !('recoverQuestPairs' in bot) || typeof bot.recoverQuestPairs !== 'function') {
                throw new Error('Start the updated AIOQuester first.');
            }
            return bot.recoverQuestPairs();
        },
        stopScript: () => panel.stopScript(),
        travelTo: destination => panel.travelTo(destination),
        editSettings: () => panel.editRosterSettings()
    };
}
