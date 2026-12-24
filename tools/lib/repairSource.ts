import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function repairSource(root = resolve(import.meta.dir, '../..')): string {
    const files = [...new Bun.Glob('src/**/*').scanSync({ cwd: root, onlyFiles: true }), 'bot.bundle.ts', 'tools/lib/buildWallClient.ts', 'bun.lock', 'tsconfig.json', 'package.json'];
    const hash = createHash('sha256');
    for (const file of files.sort()) {
        hash.update(file).update('\0').update(createHash('sha256').update(readFileSync(join(root, file))).digest());
    }
    return hash.digest('hex');
}
