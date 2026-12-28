import { buildWallClient } from './tools/lib/buildWallClient.js';
import fs from 'fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { buildIdentityDefines, buildIdentityLabel, resolveBuildIdentity, writeVersionJson } from './tools/lib/buildIdentity.js';

// Build src/bot/main.ts as botclient.js, keeping console output.
// Why: external scripts and self-tests use ABI property names, so skip terser; Bun only shortens locals.

const TARGET_NAME = process.env.TARGET ?? 'local';

// 1024-bit RSA keys, exponent 65537.
// Local matches the engine's private.pem; override with LOCAL_RSAE/LOCAL_RSAN. Live uses LIVE_RSAN.
const TARGET_RSA: Record<string, { rsae: string; rsan: string }> = {
    local: {
        rsae: process.env.LOCAL_RSAE ?? '65537',
        rsan:
            process.env.LOCAL_RSAN ??
            '135523076496100112838368820296627333081299340012903560093710594598681655098748405760144616526347126272127045237860467661349157596468705435014708178676542187051745346055229544524388140867808854007219907874939518784380039390430841371837588073879981616508242779530473286487605800927487856120184640386127488369021'
    },
    nextgen: { rsae: '65537', rsan: process.env.NEXTGEN_RSAN ?? '' },
    proxy: { rsae: '65537', rsan: process.env.LIVE_RSAN ?? '' },
    live: {
        rsae: '65537',
        rsan: process.env.LIVE_RSAN ?? ''
    },
    // prod runs on the game server; ops/scripts/build.sh supplies PROD_RSAN from client.js.
    prod: {
        rsae: '65537',
        rsan: process.env.PROD_RSAN ?? ''
    }
};

if (!(TARGET_NAME in TARGET_RSA)) {
    console.error(`Unknown TARGET '${TARGET_NAME}'. Valid: ${Object.keys(TARGET_RSA).join(', ')}.`);
    process.exit(1);
}

const rsa = TARGET_RSA[TARGET_NAME] ?? TARGET_RSA.local;
if (TARGET_NAME === 'nextgen' && !/^[1-9]\d{249,}$/.test(rsa.rsan)) {
    throw Error('NextGen requires the public v1 login modulus');
}
if ((TARGET_NAME === 'live' || TARGET_NAME === 'proxy' || TARGET_NAME === 'prod') && rsa.rsan === '') {
    const envVar = TARGET_NAME === 'prod' ? 'PROD_RSAN' : 'LIVE_RSAN';
    console.error(`TARGET=${TARGET_NAME} requires ${envVar} (rs2b2t rotated modulus). Aborting.`);
    process.exit(1);
}

const identity = resolveBuildIdentity();

const define: Record<string, string> = {
    'process.env.SECURE_ORIGIN': JSON.stringify(process.env.SECURE_ORIGIN ?? 'false'),
    'process.env.RS2B0T_NEXTGEN_WALL': JSON.stringify(TARGET_NAME === 'nextgen' && process.env.B0T_NEXTGEN_WALL === '1'),
    'process.env.RS2B0T_NEXTGEN_ACCOUNT': JSON.stringify(TARGET_NAME === 'nextgen' ? process.env.B0T_NEXTGEN_ACCOUNT ?? '' : ''),
    'process.env.RS2B0T_TARGET': JSON.stringify(TARGET_NAME),
    'process.env.LOGIN_RSAE': JSON.stringify(rsa.rsae),
    'process.env.LOGIN_RSAN': JSON.stringify(rsa.rsan),
    // Config decoders enable strict mode only for '1'.
    'process.env.STRICT_PACKETS': JSON.stringify(process.env.STRICT_PACKETS ?? ''),
    'process.env.STRICT_CONFIG': JSON.stringify(process.env.STRICT_CONFIG ?? ''),
    ...buildIdentityDefines(identity)
};

const args = process.argv.slice(2);
const prod = args[0] !== 'dev';

const out = process.env.B0T_OUT_DIR ?? 'out';
fs.mkdirSync(out, { recursive: true });

fs.copyFileSync('src/client/3rdparty/tinymidipcm/tinymidipcm.wasm', join(out, 'tinymidipcm.wasm'));

const entrypoints: [entry: string, output: string, workerUrlDefine?: string][] = [
    ['src/client/io/OnDemandWorker.ts', 'ondemandworker.js', 'ONDEMAND_WORKER_URL'],
    ['src/bot/event/webwalk/NavWorker.ts', 'navworker.js', 'NAV_WORKER_URL'],
    ['src/bot/main.ts', 'botclient.js'],
    ['src/bot/multibox/main.ts', 'multibox.js']
];

for (const [entry, output, workerUrlDefine] of entrypoints) {
    if (output === 'botclient.js') {
        if (!await buildWallClient(out, define, prod, args.includes('--reload-scripts'))) process.exit(0);
        continue;
    }
    const build = await Bun.build({
        entrypoints: [entry],
        naming: output,
        sourcemap: 'linked',
        define,
        minify: prod
    });

    if (!build.success) {
        build.logs.forEach((x: unknown) => console.log(x));
        process.exit(1);
    }

    const source = await build.outputs[0].text();
    const sourcemap = build.outputs[0].sourcemap ? await build.outputs[0].sourcemap.text() : '';

    fs.writeFileSync(join(out, output), source);
    fs.writeFileSync(join(out, `${output}.map`), sourcemap);
    if (workerUrlDefine && (TARGET_NAME === 'prod' || TARGET_NAME === 'nextgen')) {
        const hash = createHash('sha256').update(source).digest('hex').slice(0, 10);
        define[workerUrlDefine] = JSON.stringify(`./${output}?v=${hash}`);
    }
}

writeVersionJson(join(out, 'version.json'), identity);
fs.writeFileSync(
    join(out, 'target.json'),
    JSON.stringify({
        target: TARGET_NAME,
        ...(TARGET_NAME === 'nextgen' && { account: process.env.B0T_NEXTGEN_ACCOUNT ?? '' }),
        worldRouting: 1,
        botclientSha256: createHash('sha256')
            .update(fs.readFileSync(join(out, 'botclient.js')))
            .digest('hex')
    }) + '\n'
);
console.log(`bot bundle built (${prod ? 'prod' : 'dev'}): ${join(out, 'botclient.js')}  git=${buildIdentityLabel(identity)}`);
