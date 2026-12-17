import type { AbstractBot } from '../api/bot/Bot.js';
import type { SettingsBag, SettingsSchema } from './Settings.js';

export interface ScriptMeta {
    name: string;
    description: string;
    version?: string;
    category?: string;
    tags?: string[];
    origin?: string;
    settingsSchema?: SettingsSchema;
    create(settings?: SettingsBag): AbstractBot;
}

class ScriptRegistryImpl {
    runtime?: string;
    private metas = new Map<string, ScriptMeta>();
    private changeListeners = new Set<() => void>();

    private builtins = new Map<string, ScriptMeta>();

    ownsBuiltin(name: string): boolean {
        return this.builtins.has(name) && this.builtins.get(name) === this.get(name);
    }

    private readonly files = new WeakMap<ScriptMeta, string>();

    buildFile(meta: ScriptMeta): string | undefined {
        return this.files.get(meta);
    }

    installBuiltins(catalog: ScriptMeta[], file?: string): void {
        if (file) for (const meta of catalog) this.files.set(meta, file);
        const next = new Map(catalog.map(meta => [meta.name, meta]));
        for (const name of this.builtins.keys()) {
            if (!next.has(name) && this.ownsBuiltin(name)) this.metas.delete(name);
        }
        for (const [name, meta] of next) {
            if (!this.metas.has(name) || this.ownsBuiltin(name)) this.metas.set(name, meta);
        }
        this.builtins = next;
        this.notify();
    }

    register(meta: ScriptMeta): void {
        this.metas.set(meta.name, meta);
        this.notify();
    }

    /** Drop a registration. External scripts and test fixtures both need to leave. */
    unregister(name: string): boolean {
        const removed = this.metas.delete(name);
        if (removed) {
            this.notify();
        }

        return removed;
    }

    private notify(): void {
        for (const listener of this.changeListeners) {
            try {
                listener();
            } catch (err) {
                console.error('[rs2b0t] registry listener error', err);
            }
        }
    }

    list(): ScriptMeta[] {
        return [...this.metas.values()];
    }

    get(name: string): ScriptMeta | undefined {
        return this.metas.get(name) ?? (name === 'NatureCrafter' ? this.metas.get('JiveRC') : undefined);
    }

    onChange(cb: () => void): () => void {
        this.changeListeners.add(cb);
        return () => this.changeListeners.delete(cb);
    }
}

export const ScriptRegistry = new ScriptRegistryImpl();
