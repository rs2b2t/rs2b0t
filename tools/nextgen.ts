import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const wallPort = 18889;
export type NextgenWall = {
    root: string;
    parent: string;
    inbox: string;
    account: string;
    env: Record<string, string>;
};

export const origin = 'https://v1.rs2b2t.com';
const files = ['collision.lcnav.gz', 'SCC1_Florestan.sf2'];
const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

async function download(path: string) {
    const response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(`NextGen ${path} returned HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
}

async function run(args: string[], env: Record<string, string> = {}) {
    const child = Bun.spawn([process.execPath, ...args], { env: { ...process.env, ...env }, stdout: 'inherit', stderr: 'inherit' });
    if (await child.exited !== 0) throw Error('NextGen build failed');
}

async function build(out: string, release?: string) {
    const stock = release ? readFileSync(join(release, 'engine/public/client/client.js')) : await download('/client/client.js');
    const modulus = /BigInt\("(\d{250,})"\),BigInt\("65537"\)/.exec(stock.toString())?.[1];
    if (!modulus) throw Error('Cannot verify the NextGen public login key');
    const client = hash(stock);
    const account = release ? '' : process.env.B0T_NEXTGEN_ACCOUNT ?? '';
    if (account && !/^[a-z0-9_]{1,12}$/.test(account)) throw Error('Invalid NextGen character');
    const env = {
        TARGET: 'nextgen', B0T_OUT_DIR: out, NEXTGEN_RSAN: modulus,
        B0T_NEXTGEN_ACCOUNT: account, B0T_NEXTGEN_WALL: release ? '0' : '1'
    };
    mkdirSync(out, { recursive: true });
    if (release) {
        const pins = JSON.parse(readFileSync(join(release, 'source.json'), 'utf8'));
        const engine = join(release, 'engine');
        const assets = join(engine, 'public/client');
        if (pins['client-revision'] !== 291 || pins['engine-default-revision'] !== 291 || hash(readFileSync(join(assets, 'client.js'))) !== client) {
            throw Error('Expected the current NextGen 291 release');
        }
        await run(['tools/nav/build-collision.ts', '--engine', engine, '--out', join(out, 'collision.lcnav')]);
        copyFileSync(join(assets, files[1]), join(out, files[1]));
        const assetsSha256 = Object.fromEntries(files.map(file => [file, hash(readFileSync(join(out, file)))]));
        writeFileSync(join(out, 'nextgen.json'), JSON.stringify({ revision: 291, client, assetsSha256 }));
    } else {
        const info = JSON.parse((await download('/rs2b0t/bot/nextgen.json')).toString());
        if (info.revision !== 291 || info.client !== client) throw Error('NextGen has changed. Wait for an updated WALL build.');
        for (const file of files) {
            const data = await download('/rs2b0t/bot/' + file);
            if (hash(data) !== info.assetsSha256[file]) throw Error('NextGen asset mismatch: ' + file);
            writeFileSync(join(out, file), data);
        }
    }
    await run(['bot.bundle.ts'], env);
    return env;
}

async function pack(release: string, dest: string) {
    mkdirSync(dest);
    const out = join(dest, 'bot');
    await build(out, release);
    for (const name of new Bun.Glob('*.map').scanSync(out)) rmSync(join(out, name));
    for (const name of ['target.json', 'collision.lcnav']) rmSync(join(out, name));
    copyFileSync(join(out, 'version.json'), join(dest, 'version.json'));
    for (const [page, script] of [['multibox', 'multibox'], ['bot', 'botclient']]) {
        const version = hash(readFileSync(join(out, script + '.js'))).slice(0, 16);
        const html = readFileSync('public-bot/' + page + '.html', 'utf8')
            .replace(/src="\.\/bot\/(multibox|botclient)\.js[^"]*"/, `src="./bot/${script}.js?v=${version}"`)
            .replace(/<title>.*?<\/title>/, '<title>rs2b0t | NextGen</title>');
        writeFileSync(join(dest, page + '.html'), html);
    }
}

export async function prepareNextgen(parent: string, instance: string): Promise<NextgenWall> {
    const root = join(instance, 'nextgen');
    const env = await build(join(root, 'out'));
    const inbox = join(homedir(), '.local/state/rs2b0t/nextgen/quest-inbox/reports.sqlite');
    return { parent, root, inbox, env, account: env.B0T_NEXTGEN_ACCOUNT };
}

if (import.meta.main) {
    if (process.argv[2] !== '--pack' || process.argv.length !== 5) throw Error('Usage: bun tools/nextgen.ts --pack RELEASE DEST');
    await pack(process.argv[3], process.argv[4]);
}
