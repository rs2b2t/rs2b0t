import { ScriptRegistry, type ScriptMeta } from './ScriptRegistry.js';

export interface ClientRelease {
    host: string;
    file: string;
    runtime: string;
}

export class ScriptUpdates {
    installedSource = '';

    get build(): string { return this.file.replace(/\.js$/, ''); }

    constructor(private file: string, private readonly runtime: string, private readonly base: string) {}

    get currentRelease(): ClientRelease {
        return { file: this.file, runtime: this.runtime, host: new URL(this.base).pathname.split('/').pop()! };
    }

    async prepare(name: string, verifiedSources?: ReadonlySet<string>): Promise<(() => void) | ClientRelease | null> {
        if (!ScriptRegistry.ownsBuiltin(name)) throw new Error('Select a built-in script to reload.');
        const url = new URL('./scripts.json', this.base);
        url.searchParams.set('t', String(Date.now()));
        const response = await fetch(url, { cache: 'no-store', headers: { 'X-Wall-Reload': '1' }, signal: AbortSignal.timeout(30_000) });
        if (!response.ok) throw new Error('Could not fetch the script update.');
        const { file, runtime, host, source } = await response.json();
        if (typeof file !== 'string' || !/^wall-builtins-[a-zA-Z0-9_-]+\.js$/.test(file)) throw new Error('Invalid script update.');
        if (verifiedSources && !verifiedSources.has(source)) throw new Error('Waiting for verification of the current checkout.');
        if (runtime !== this.runtime) {
            if (typeof runtime !== 'string' || !runtime || typeof host !== 'string' || !/^wall-host-[a-zA-Z0-9_-]+\.js$/.test(host)) {
                throw new Error('Invalid client update.');
            }
            this.installedSource = '';
            return { file, host, runtime };
        }
        if (file === this.file) {
            this.installedSource = source ?? '';
            return null;
        }
        const { builtins } = await import(new URL(file, this.base).href) as { builtins: ScriptMeta[] };
        if (!Array.isArray(builtins) || !builtins.every(meta => typeof meta?.name === 'string' && typeof meta.create === 'function') ||
            !builtins.some(meta => meta.name === name)) throw new Error('The new build is missing the selected script.');
        return () => {
            ScriptRegistry.installBuiltins(builtins, file);
            this.file = file;
            this.installedSource = source ?? '';
        };
    }
}
