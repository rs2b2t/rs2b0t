import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { blocks, field, filesUnder } from '../lib/content.js';
import { parseObjPack } from './parse.js';

const content = process.env.CONTENT_DIR ?? join(homedir(), 'code', 'rs2b2t-content');
const pack = parseObjPack(readFileSync(join(content, 'pack/obj.pack'), 'utf8'));
const labels = new Map<string, string>();
for (const file of filesUnder(join(content, 'scripts'), '.obj')) {
    for (const obj of blocks(readFileSync(file, 'utf8'))) {
        const name = field(obj.lines, 'name');
        if (name && name.toLowerCase() !== 'null') labels.set(obj.id, name);
    }
}

const names: (string | number | null)[] = [];
for (const [slug, id] of pack) {
    if (slug.startsWith('cert_')) names[id] = pack.get(slug.slice(5)) ?? null;
    else names[id] = labels.get(slug) ?? (/^obj_\d+$/.test(slug) ? null : slug.replaceAll('_', ' '));
}

const out = 'src/bot/data/itemNames.json';
const data = JSON.stringify(names, null, 2) + '\n';
if (process.argv.includes('--check')) {
    if (readFileSync(out, 'utf8') !== data) throw new Error(`Regenerate ${out} with bun tools/items/gen-itemnames.ts`);
} else {
    writeFileSync(out, data);
}
