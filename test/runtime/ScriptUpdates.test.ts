import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import { ScriptUpdates } from '#/bot/runtime/ScriptUpdates.js';

test('a catalog update is validated before installation and preserves external overrides', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wall-catalog-'));
    const previous = ScriptRegistry.list().filter(meta => ScriptRegistry.ownsBuiltin(meta.name));
    const name = 'Reload fixture';
    const initial = { name, description: 'first', create: () => { throw new Error('unused'); } };
    const external = { ...initial, name: 'External override' };
    const file = 'wall-builtins-test.js';
    const release = (runtime: string, asset = file) => writeFileSync(join(dir, 'scripts.json'), JSON.stringify({ runtime, file: asset, host: 'wall-host-new.js', source: 'verified' }));
    try {
        ScriptRegistry.installBuiltins([...previous, initial, { ...external }]);
        ScriptRegistry.register(external);
        const updates = new ScriptUpdates('wall-builtins-first.js', 'runtime', pathToFileURL(join(dir, 'host.js')).href);
        release('incompatible');
        await expect(updates.prepare(name, new Set(['stale']))).rejects.toThrow('verification');
        expect(await updates.prepare(name)).toEqual({ host: 'wall-host-new.js', file, runtime: 'incompatible' });
        release('runtime', '../bad.js');
        await expect(updates.prepare(name)).rejects.toThrow('Invalid script update');
        await Bun.write(join(dir, file), `export const builtins = [${[name, external.name].map(n =>
            `{name:${JSON.stringify(n)},description:'second',create(){}}`).join(',')}];`);
        release('runtime');
        await expect(updates.prepare(name, new Set(['stale']))).rejects.toThrow('verification');
        const install = await updates.prepare(name, new Set(['verified']));
        expect(ScriptRegistry.get(name)).toBe(initial);
        if (typeof install !== 'function') throw Error('expected a script update');
        expect(updates.installedSource).toBe('');
        install();
        expect(updates.installedSource).toBe('verified');
        expect(updates.currentRelease).toEqual({ file, runtime: 'runtime', host: 'host.js' });
        expect(ScriptRegistry.get(name)?.description).toBe('second');
        expect(ScriptRegistry.get(external.name)).toBe(external);
        release('runtime');
        expect(await updates.prepare(name)).toBeNull();
    } finally {
        ScriptRegistry.unregister(external.name);
        ScriptRegistry.installBuiltins(previous);
        rmSync(dir, { recursive: true, force: true });
    }
});
