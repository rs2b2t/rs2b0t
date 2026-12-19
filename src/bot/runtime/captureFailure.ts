import { resolveNodeId, WORLDS } from '../../client/config/worlds.js';
import { reader } from '../adapter/ClientAdapter.js';
import { ScriptRegistry } from './ScriptRegistry.js';
import { boxId } from './box.js';
import { recordQuestReport, type FailureIncident } from './QuestReports.js';

export function captureFailure(event: FailureIncident, file: string): void {
    try {
        const commit = process.env.GIT_COMMIT ?? 'unknown';
        const bundle = /(?:^|\/)(wall-(?:builtins|shared|host)-[\w-]+)\.js$/.exec(file)?.[1];
        const nodeId = typeof location === 'undefined' || !location.host ? null : resolveNodeId(location.host, new URLSearchParams(location.search));
        void recordQuestReport({
            ...event, profile: boxId() || reader.localPlayerName() || 'standalone', build: bundle ?? commit, runtime: ScriptRegistry.runtime,
            evidence: { tile: reader.worldTile(), ...event.evidence, commit, world: WORLDS.find(w => w.nodeId === nodeId)?.number ?? null, nodeId }
        });
    } catch (error) {
        console.error('Could not capture failure report', error);
    }
}
