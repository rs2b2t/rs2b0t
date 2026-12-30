import type { WorldNumber } from '../../client/config/worlds.js';
import { WALK_OPTIONS } from '../api/map/WalkDestinations.js';
import type { SlotSnapshot } from './types.js';
import { isRosterScript, type RosterClient } from './RosterTypes.js';
import { readProfileScript, readProfileScripts, writeProfileScript, readScriptSettings, replaceScriptSettings, storedScripts } from './RosterStorage.js';

export interface RosterProfile {
    username: string;
    tab: string;
    world: WorldNumber;
    slot?: SlotSnapshot;
}

export type RosterCommand =
    | { kind: 'assign'; script: string; start?: boolean }
    | { kind: 'copy'; script: string; source: string; start?: boolean }
    | { kind: 'travel'; destination: string }
    | { kind: 'world'; world: WorldNumber }
    | { kind: 'start' | 'stop' | 'reload' | 'quest' | 'rescue' };

export interface RosterResult {
    username: string;
    state: 'pending' | 'done' | 'skipped' | 'failed';
    message: string;
}

export interface RosterHooks {
    profiles(): RosterProfile[];
    client(profile: RosterProfile): RosterClient | null;
    load?(profile: RosterProfile): SlotSnapshot | null;
    setWorld(profile: RosterProfile, world: WorldNumber): Promise<boolean>;
}

type FindProfile = (username: string) => RosterProfile | undefined;

interface PendingTarget {
    deadline?: number;
    timeout?(): void;
    check(find: FindProfile): void;
}

function active(state: string): boolean {
    return state === 'running' || state === 'paused' || state === 'stopping';
}

export function rosterError(error: unknown): string {
    return error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message : 'Action failed. Try again.';
}

export class RosterActions {
    private running = false;
    private pending = new Set<PendingTarget>();
    private watcher?: ReturnType<typeof setTimeout>;

    constructor(private hooks: RosterHooks) {}

    get busy(): boolean { return this.running; }

    profiles(): RosterProfile[] { return this.hooks.profiles(); }

    scripts(): string[] {
        return this.scriptCatalog(this.profiles()).scripts;
    }

    scriptCatalog(profiles: RosterProfile[]) {
        const usernames = profiles.map(p => p.username);
        const selections = readProfileScripts(usernames);
        const names = new Set(storedScripts(usernames, selections));
        for (const profile of profiles) {
            for (const name of this.hooks.client(profile)?.scripts() ?? []) names.add(name);
        }
        return { scripts: [...names].filter(isRosterScript).sort(), selections };
    }

    selectedScript(profile: RosterProfile, selections?: ReadonlyMap<string, string>): string {
        return this.hooks.client(profile)?.selectedScript() ?? selections?.get(profile.username) ?? readProfileScript(profile.username);
    }

    settings(source: string, script: string): Record<string, string> {
        if (!isRosterScript(script)) throw new Error('Choose a script.');
        const profile = this.profiles().find(p => p.username === source);
        if (!profile) throw new Error('Source profile is no longer available.');
        return this.hooks.client(profile)?.readSettings(script) ?? readScriptSettings(source, script);
    }

    async run(usernames: string[], command: RosterCommand, onResult?: (result: RosterResult) => void): Promise<RosterResult[]> {
        if (this.running) throw new Error('A roster action is already running.');
        if ((command.kind === 'assign' || command.kind === 'copy') && !this.scripts().includes(command.script)) throw new Error('Choose an available script.');
        if (command.kind === 'travel' && !WALK_OPTIONS.includes(command.destination)) throw new Error('Choose a named destination.');
        if (command.kind === 'world' && ![1, 2, 3].includes(command.world)) throw new Error('Choose World 1, 2, or 3.');
        const values = command.kind === 'copy' ? { ...this.settings(command.source, command.script) } : null;
        const targets = [...new Set(usernames)];
        const notify = (result: RosterResult): void => {
            try { onResult?.(result); }
            catch (err) { console.error('[rs2b0t] roster progress failed', err); }
        };
        this.running = true;
        try {
            for (const username of targets) notify({ username, state: 'pending', message: 'Waiting…' });
            return await Promise.all(targets.map(async username => {
                let result: RosterResult;
                try {
                    result = await this.apply(username, command, values);
                } catch (err) {
                    result = { username, state: 'failed', message: rosterError(err) };
                }
                notify(result);
                return result;
            }));
        } finally {
            this.running = false;
        }
    }

    async edit(profile: RosterProfile): Promise<void> {
        if (this.running) throw new Error('A roster action is already running.');
        const current = this.profiles().find(p => p.username === profile.username);
        const client = current?.slot ? this.hooks.client(current) : null;
        if (!current?.slot?.ready || !client) throw new Error('Load this profile and wait for its client before editing.');
        if (current.slot.switchingWorld !== null) throw new Error('Wait for the world switch before editing.');
        this.running = true;
        try {
            await this.withClient(current, client, () => client.editSettings());
        } finally {
            this.running = false;
        }
    }

    private poll(nextPoll = performance.now()): void {
        const now = performance.now();
        const pollClients = now >= nextPoll;
        if (pollClients) nextPoll = now + 100;
        let wakeAt = nextPoll;
        let profiles: Map<string, RosterProfile> | undefined;
        const find: FindProfile = username => {
            if (!profiles) {
                const index = new Map<string, RosterProfile>();
                for (const profile of this.profiles()) {
                    if (!index.has(profile.username)) index.set(profile.username, profile);
                }
                profiles = index;
            }
            return profiles.get(username);
        };
        for (const target of this.pending) {
            if (target.deadline !== undefined) {
                if (performance.now() >= target.deadline) {
                    target.timeout?.();
                    continue;
                }
                wakeAt = Math.min(wakeAt, target.deadline);
            }
            if (pollClients) target.check(find);
        }
        if (this.pending.size) this.watcher = setTimeout(() => this.poll(nextPoll), Math.max(0, Math.ceil(wakeAt - performance.now())));
    }

    private watch(target: PendingTarget): void {
        this.pending.add(target);
        this.watcher ??= setTimeout(() => this.poll(), 100);
    }

    private unwatch(target: PendingTarget): void {
        this.pending.delete(target);
        if (!this.pending.size) {
            clearTimeout(this.watcher);
            this.watcher = undefined;
        }
    }

    private waitForStartup(username: string, id: number): Promise<SlotSnapshot> {
        return new Promise((resolve, reject) => {
            const target: PendingTarget = {
                check: find => {
                    try {
                        const current = find(username);
                        if (!current?.slot || current.slot.id !== id) throw new Error('Client was removed or replaced during startup.');
                        if (current.slot.startupFailed) throw new Error('Client startup failed. Reload the profile and retry.');
                        if (!current.slot.ready && current.slot.switchingWorld === null) return;
                        resolve(current.slot);
                    } catch (error) {
                        reject(error);
                    }
                    this.unwatch(target);
                }
            };
            this.watch(target);
        });
    }

    private withClient(profile: RosterProfile, client: RosterClient, operation: () => Promise<void>): Promise<void> {
        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (success: boolean, error?: unknown): void => {
                if (settled) return;
                settled = true;
                this.unwatch(target);
                if (success) resolve();
                else reject(error);
            };
            const cancel = (message: string): void => {
                if (settled) return;
                const error = new Error(message);
                try { client.stopScript(); } catch { finish(false, error); return; }
                finish(false, error);
            };
            const check = (find: FindProfile): boolean => {
                let valid = false;
                try {
                    const target = find(profile.username);
                    valid = !!target?.slot && target.slot.id === profile.slot?.id && this.hooks.client(target) === client;
                } catch { valid = false; }
                if (!valid) cancel('Client was removed or replaced during the action.');
                return valid;
            };
            const target = {
                deadline: performance.now() + 11_000,
                timeout: () => cancel('Timed out waiting for the script action.'),
                check
            };
            this.watch(target);
            try {
                operation().then(() => {
                    if (!settled && check(name => this.profiles().find(p => p.username === name))) finish(true);
                }, error => finish(false, error));
            } catch (error) {
                finish(false, error);
            }
        });
    }

    private async apply(username: string, command: RosterCommand, values: Record<string, string> | null): Promise<RosterResult> {
        const done = (message: string): RosterResult => ({ username, state: 'done', message });
        const skip = (message: string): RosterResult => ({ username, state: 'skipped', message });
        const profile = this.profiles().find(p => p.username === username);
        if (!profile) return skip('Profile is no longer available.');
        if (command.kind === 'rescue') {
            const slot = profile.slot;
            if (!slot?.ready || slot.switchingWorld !== null) return skip('Load this profile and finish switching worlds first.');
            const client = this.hooks.client(profile);
            if (!client) return skip('Client script controls are unavailable.');
            if (slot.scriptState === 'running' && slot.scriptName === 'AIOQuester') {
                if (!client.recoverQuestPairs) return skip('Reload this client to enable quest partner recovery.');
                return done(client.recoverQuestPairs());
            }
            if (active(slot.scriptState) || client.selectedScript() !== 'AIOQuester') return skip('Only running or idle questers can join.');
            await this.withClient(profile, client, () => client.configureScript('AIOQuester', null, true));
            return done('Started the saved quest queue with partner recovery.');
        }
        if (command.kind === 'quest') {
            const slot = profile.slot ?? this.hooks.load?.(profile);
            if (!slot) return skip('Could not load this profile. Check whether another WALL has it open.');
            const ready = slot.ready ? slot : await this.waitForStartup(username, slot.id);
            if (ready.switchingWorld !== null) return skip('World switch in progress.');
            if (active(ready.scriptState)) return skip('Script is already active.');
            const current = { ...profile, slot: ready };
            const client = this.hooks.client(current);
            if (!client) throw new Error('Client script controls are unavailable.');
            await this.withClient(current, client, () => client.configureScript('AIOQuester', null, true));
            return done(ready.ingame ? 'AIOQuester started.' : 'AIOQuester started. Waiting for login.');
        }
        if (command.kind === 'copy' && command.source === username) return skip('Source profile.');
        if (profile.slot?.switchingWorld !== null && profile.slot?.switchingWorld !== undefined) return skip('World switch in progress.');
        if (command.kind === 'world') {
            if (!await this.hooks.setWorld(profile, command.world)) throw new Error('Could not switch world. Check the bot.');
            return done(profile.slot ? `World ${command.world} switch requested.` : `World ${command.world} saved.`);
        }
        const client = profile.slot ? this.hooks.client(profile) : null;
        if (profile.slot && (!profile.slot.ready || !client)) return skip('Client is loading. Try again when ready.');
        if (command.kind === 'assign' || command.kind === 'copy') {
            if (client) {
                await this.withClient(profile, client, () => client.configureScript(command.script, values ? { ...values } : null, !!command.start));
            } else {
                if (values) replaceScriptSettings(username, command.script, { ...values });
                if (command.kind === 'assign' || command.start) writeProfileScript(username, command.script);
            }
            const message = command.kind === 'assign' ? `Selected ${command.script}.` : `Copied ${command.script} settings.`;
            return done(command.start ? `${message} ${client ? 'Script started.' : 'Load this profile to start.'}` : message);
        }

        if (!client) return skip('Load this profile first.');
        if (command.kind === 'travel') {
            if (!profile.slot?.ingame) return skip('Log in before travelling.');
            await this.withClient(profile, client, () => client.travelTo(command.destination));
            return done(`WalkTo started: ${command.destination}.`);
        }
        if (command.kind === 'reload') {
            if (!client.reloadScript) return skip('Reload this profile to enable script updates.');
            return done(await client.reloadScript());
        }
        if (command.kind === 'start') {
            if (profile.slot && active(profile.slot.scriptState)) return skip('Script is already active.');
            client.startScript();
            return done('Script started.');
        }
        client.stopScript();
        return done('Stop requested.');
    }
}
