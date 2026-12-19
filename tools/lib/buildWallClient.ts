import { repairSource } from './repairSource';
import { createHash } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export async function buildWallClient(out: string, define: Record<string, string>, minify: boolean, skipCurrent = false): Promise<boolean> {
    const source = repairSource();
    const build = await Bun.build({
        entrypoints: ['src/bot/host.ts', 'src/bot/scripts/builtins.ts'],
        naming: { entry: 'wall-[name]-[hash].js', chunk: 'wall-shared-[hash].js' },
        splitting: true,
        sourcemap: 'linked',
        define,
        minify
    });
    if (!build.success) throw new AggregateError(build.logs, 'WALL build failed');
    const artifacts = new Map(await Promise.all(build.outputs.map(async asset => [basename(asset.path), await asset.text()] as const)));
    const entry = (prefix: string) => [...artifacts.keys()].find(name => name.startsWith(prefix) && name.endsWith('.js'))!;
    const main = entry('wall-host-');
    const file = entry('wall-builtins-');
    function dependencies(entry: string): Set<string> {
        const found = new Set<string>();
        function visit(name: string): void {
            for (const [, chunk] of artifacts.get(name)!.matchAll(/["']\.\/(wall-shared-[\w-]+\.js)["']/g)) {
                if (found.has(chunk)) continue;
                found.add(chunk);
                visit(chunk);
            }
        }
        visit(entry);
        return found;
    }
    const client = dependencies(main);
    const shared = [...dependencies(file)].filter(chunk => client.has(chunk)).sort();
    if (!shared.length) throw new Error('Missing shared WALL runtime');
    const hostCode = artifacts.get(main)!.split('\n//# debugId=')[0]!.split('\n//# sourceMappingURL=')[0]!
        .replaceAll(define['process.env.BUILD_TIME']!, '"build time"');
    const runtime = createHash('sha256').update(hostCode).update([...client].sort().join('\n')).digest('hex');
    if (source !== repairSource()) throw new Error('WALL source changed during the build. Retry the update.');
    const manifest = JSON.stringify({ file, runtime, host: main, source }) + '\n';
    const published = Bun.file(join(out, 'scripts.json'));
    if (skipCurrent && await published.exists()) {
        const previous = await published.json();
        if (previous.file === file && previous.runtime === runtime && previous.source === source && previous.host) return false;
    }
    const bootstrap = await Bun.build({
        entrypoints: ['src/bot/main.ts'],
        naming: 'botclient.js',
        external: ['./wall-*'],
        define: {
            ...define,
            'process.env.WALL_HOST_MODULE': JSON.stringify('./' + main),
            'process.env.WALL_CATALOG_FILE': JSON.stringify(file),
            'process.env.WALL_SHARED_HASH': JSON.stringify(runtime)
        },
        sourcemap: 'linked',
        minify
    });
    if (!bootstrap.success) throw new AggregateError(bootstrap.logs, 'WALL bootstrap build failed');
    function publish(name: string, content: string): void {
        const path = join(out, name);
        writeFileSync(path + '.' + process.pid, content);
        renameSync(path + '.' + process.pid, path);
    }
    for (const [name, content] of artifacts) publish(name, content);
    for (const asset of bootstrap.outputs) publish(basename(asset.path), await asset.text());
    publish('scripts.json', manifest);
    return true;
}
