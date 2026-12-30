import { expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('multi-wall launcher builds through the existing launcher once with the requested count', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wall-launch-'));
    try {
        mkdirSync(join(dir, 'tools'));
        const script = join(dir, 'tools/b0t-multi.sh');
        copyFileSync(join(import.meta.dir, '../../tools/b0t-multi.sh'), script);
        writeFileSync(join(dir, 'tools/b0t.sh'), 'echo "open $B0T_WALL_COUNT $B0T_GAME $*"\n');
        const run = (...args: string[]) => spawnSync('sh', [script, ...args], {
            encoding: 'utf8', env: { ...process.env, B0T_VIEWER: 'electron', B0T_NO_OPEN: '0' }
        });
        expect(run().stdout.trim()).toBe('open 3 og');
        expect(run('5').stdout.trim()).toBe('open 5 og');
        expect(run('1').stdout.trim()).toBe('open 1 og');
        expect(run('1', 'nextgen').stdout.trim()).toBe('open 1 nextgen');
        expect(run('1', 'nextgen', '--check').stdout.trim()).toBe('open 1 nextgen --check');
        for (const args of [['2', 'nextgen'], ['1', 'other'], ['1', 'og', '--check'], ['1', 'nextgen', 'extra']]) {
            expect(run(...args).status).toBe(2);
        }
        for (const value of ['0', '-1', '1.5', 'two']) expect(run(value).status).toBe(2);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
