import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLiveProxy } from '../../tools/live-proxy.js';

const cleanups: (() => void)[] = [];

function fixtureRoot(target = 'proxy', account?: string): string {
    const root = mkdtempSync(join(tmpdir(), 'rs2b0t-routing-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'out'));
    mkdirSync(join(root, 'public-bot'));
    writeFileSync(join(root, 'out/botclient.js'), 'fixture bundle');
    writeFileSync(join(root, 'out/target.json'), JSON.stringify({ target, account, worldRouting: 1, botclientSha256: createHash('sha256').update('fixture bundle').digest('hex') }));
    writeFileSync(join(root, 'out/collision.lcnav.gz'), 'fixture collision');
    writeFileSync(join(root, 'public-bot/multibox.html'), 'one local wall');
    writeFileSync(join(root, 'public-bot/bot.html'), 'same-origin bot');
    return root;
}

async function routeTraffic() {
    const requests: string[] = [];
    function upstream(world: number) {
        const server = Bun.serve({
            port: 0,
            fetch(request, server) {
                const path = new URL(request.url).pathname;
                requests.push(`${world}:${path}`);
                if (request.headers.get('upgrade') === 'websocket' && server.upgrade(request)) return;
                return new Response(`${world}:${path}`);
            },
            websocket: {
                message(ws, data) {
                    ws.send(`${world}:${new Uint8Array(data as Buffer)[0]}`);
                }
            }
        });
        cleanups.push(() => server.stop(true));
        return `http://127.0.0.1:${server.port}`;
    }
    const proxy = await startLiveProxy({ port: 0, root: fixtureRoot(), upstreams: { 1: upstream(1), 2: upstream(2), 3: upstream(3) } });
    cleanups.push(() => proxy.stop(true));
    const origin = `http://127.0.0.1:${proxy.port}`;
    assert.equal(await (await fetch(origin + '/multibox.html')).text(), 'one local wall');
    for (const world of [1, 2, 3]) {
        for (const path of ['/crc', '/title-123', '/config456', '/versionlist0', '/loginkey', '/client/client.js']) {
            const response = await fetch(`${origin}/__rs2b0t/world/${world}${path}`);
            assert.equal(response.status, 200);
            assert.equal(await response.text(), `${world}:${path}`);
        }
        for (const opcode of [14, 15]) {
            const reply = await new Promise<string>((resolve, reject) => {
                const ws = new WebSocket(`ws://127.0.0.1:${proxy.port}/__rs2b0t/world/${world}`, 'binary');
                ws.onopen = () => ws.send(new Uint8Array([opcode]));
                ws.onmessage = event => {
                    ws.close();
                    resolve(String(event.data));
                };
                ws.onerror = reject;
            });
            assert.equal(reply, `${world}:${opcode}`);
        }
    }
    process.env.B0T_PROFILE_DIR = fixtureRoot();
    const inbox = origin + '/__rs2b0t/quest-reports';
    const headers = { 'x-wall-inbox': '1', 'content-type': 'application/json', origin };
    const report = { profile: 'test', build: 'test', quest: 'legends', stage: 25, step: 'map', reason: 'unmatched dialogue', occurrence: 'test', status: 'open', firstSeen: new Date().toISOString(), updatedAt: new Date().toISOString(), evidence: { options: ['I need another machete.'] } };
    const requestCount = requests.length;
    assert.equal((await fetch(inbox, {method:'POST', headers, body:JSON.stringify(report)})).status, 204);
    assert.deepEqual(await (await fetch(inbox + '?id=test', {headers})).json(), report);
    assert.deepEqual(await (await fetch(inbox, {headers})).json(), [{...report,evidence:{}}]);
    assert.equal((await fetch(inbox, {headers:{...headers,origin:'https://unrelated.example'}})).status, 403);
    assert.equal(requests.length, requestCount);
    const forwarded = requests.length;
    for (const path of [
        '/__rs2b0t/world/3',
        '/__rs2b0t/world/4/crc',
        '/__rs2b0t/world/02/crc',
        '/__rs2b0t/world/2/prometheus',
        '/__rs2b0t/world/2/setup',
        '/__rs2b0t/world/3/setup',
        '/__rs2b0t/world/3/prometheus',
        '/__rs2b0t/world/1/../2/admin',
        '/prometheus',
        '/setup',
        '/anything'
    ]) {
        assert.equal((await fetch(origin + path)).status, 404);
    }
    assert.equal((await fetch(origin + '/__rs2b0t/world/2/crc', { method: 'POST', body: 'no' })).status, 405);
    assert.equal(requests.length, forwarded);
}

async function discardClosedFrame() {
    const proxy = await startLiveProxy({ port: 0, root: fixtureRoot() });
    cleanups.push(() => proxy.stop(true));
    const NativeWebSocket = globalThis.WebSocket;
    const attemptedClose = Promise.withResolvers<void>();
    const sent: unknown[] = [];
    const created = Promise.withResolvers<DeferredSocket>();
    class DeferredSocket {
        opened = false;
        onopen: ((event: Event) => void) | null = null;
        onmessage: ((event: MessageEvent) => void) | null = null;
        binaryType = 'arraybuffer';
        constructor() {
            created.resolve(this);
        }
        send(value: unknown) {
            sent.push(value);
        }
        close() {
            attemptedClose.resolve();
            if (!this.opened) throw new Error('CONNECTING close failed');
        }
    }
    Object.defineProperty(globalThis, 'WebSocket', { configurable: true, writable: true, value: DeferredSocket });
    try {
        const downstream = new NativeWebSocket(`ws://127.0.0.1:${proxy.port}/__rs2b0t/world/2`);
        await new Promise<void>((resolve, reject) => {
            downstream.onopen = () => {
                downstream.send(new Uint8Array([14]));
                downstream.close();
                resolve();
            };
            downstream.onerror = reject;
        });
        await attemptedClose.promise;
        const pending = await created.promise;
        pending.opened = true;
        pending.onopen?.(new Event('open'));
        assert.equal(sent.length, 0, 'removed frame login bytes reached a late-opening upstream');
    } finally {
        Object.defineProperty(globalThis, 'WebSocket', { configurable: true, writable: true, value: NativeWebSocket });
    }
}

async function nextgenIsolation() {
    const opened: string[] = [];
    const og = await startLiveProxy({ port: 0, root: fixtureRoot(), openNextgen: async origin => { opened.push(origin); } });
    cleanups.push(() => og.stop(true));
    const parent = 'http://127.0.0.1:' + og.port;
    const action = parent + '/__rs2b0t/nextgen';
    const headers = { origin: parent, 'x-wall-nextgen': '1' };
    assert.equal((await fetch(action)).status, 403);
    assert.equal((await fetch(action, { method: 'POST', headers: { origin: parent } })).status, 403);
    assert.equal((await fetch(action, { method: 'POST', headers: { ...headers, origin: 'https://example.com' } })).status, 403);
    assert.deepEqual(opened, []);
    assert.equal((await fetch(action, { method: 'POST', headers })).status, 200);
    assert.deepEqual(opened, [parent]);

    const root = fixtureRoot('nextgen', 'walltest');
    const nextgenWall = { root, parent, env: {}, account: 'walltest', inbox: join(root, 'reports.sqlite') };
    await assert.rejects(startLiveProxy({ port: 0, root, nextgenWall: { ...nextgenWall, account: 'other' } }), /metadata/);
    const ng = await startLiveProxy({ port: 0, root, nextgenWall });
    cleanups.push(() => ng.stop(true));
    const origin = 'http://127.0.0.1:' + ng.port;
    const frame = { headers: { 'sec-fetch-dest': 'iframe' } };
    assert.equal((await fetch(origin + '/multibox.html')).status, 403);
    assert.equal((await fetch(origin + '/multibox.html', frame)).status, 200);
    assert.equal((await fetch(origin + '/bot.html?box=walltest', frame)).status, 200);
    for (const query of ['box=other', 'box=walltest&world=1', 'box=walltest&nodeid=10']) {
        assert.equal((await fetch(origin + '/bot.html?' + query, frame)).status, 403);
    }
    assert.equal((await fetch(origin + '/__rs2b0t/world/1/crc')).status, 404);
    const inboxHeaders = { 'x-wall-inbox': '1', origin };
    assert.deepEqual(await (await fetch(origin + '/__rs2b0t/quest-reports', { headers: inboxHeaders })).json(), []);
}

async function rejectStaleBundle() {
    const root = fixtureRoot();
    writeFileSync(join(root, 'out/botclient.js'), 'stale w1.rs2b2t.com');
    await assert.rejects(startLiveProxy({ port: 0, root }), /metadata/);
}

async function launchBesideExistingProxy() {
    const firstRoot = fixtureRoot();
    const secondRoot = fixtureRoot();
    writeFileSync(join(secondRoot, 'public-bot/multibox.html'), 'second wall');
    const first = await startLiveProxy({ port: 0, root: firstRoot });
    cleanups.push(() => first.stop(true));
    await assert.rejects(startLiveProxy({ port: first.port, root: secondRoot }), { code: 'EADDRINUSE' });
    const [second, third] = await Promise.all([startLiveProxy({ port: first.port, autoPort: true, root: secondRoot }), startLiveProxy({ port: first.port, autoPort: true, root: fixtureRoot() })]);
    cleanups.push(
        () => second.stop(true),
        () => third.stop(true)
    );
    assert.equal(new Set([first.port, second.port, third.port]).size, 3);
    assert.ok(second.port! > first.port!);
    assert.equal(await (await fetch(`http://127.0.0.1:${second.port}/multibox.html`)).text(), 'second wall');
    second.stop(true);
    assert.equal(await (await fetch(`http://127.0.0.1:${first.port}/multibox.html`)).text(), 'one local wall');
}

async function nextgenTraffic() {
    const game = Bun.serve({
        port: 0,
        fetch(req, server) {
            const path = new URL(req.url).pathname;
            if (path === '/rs2b0t/socket' && !req.headers.has('origin') && !req.headers.has('cookie') && server.upgrade(req)) return;
            return new Response(path);
        },
        websocket: { message(ws, data) { ws.send(data); } }
    });
    cleanups.push(() => game.stop(true));
    const root = fixtureRoot('nextgen', '');
    const nextgenWall = { root, parent: 'http://127.0.0.1:8081', env: {}, account: '', inbox: join(root, 'reports.sqlite') };
    await assert.rejects(startLiveProxy({ port: 0, root }), /Stale/);
    const proxy = await startLiveProxy({ port: 0, root, nextgenWall, upstreams: { 1: game.url.origin, 2: '', 3: '' } });
    cleanups.push(() => proxy.stop(true));
    const origin = 'http://127.0.0.1:' + proxy.port;
    assert.equal(await (await fetch(origin + '/crc')).text(), '/crc');
    assert.equal((await fetch(origin + '/__rs2b0t/world/1/crc')).status, 404);
    await new Promise<void>((resolve, reject) => {
        const Socket = WebSocket as typeof WebSocket & { new (url: string, options: Bun.WebSocketOptions): WebSocket };
        const ws = new Socket(origin.replace('http:', 'ws:') + '/', { headers: { Origin: origin } });
        ws.onopen = () => ws.send('connected');
        ws.onmessage = event => { assert.equal(event.data, 'connected'); resolve(); ws.close(); };
        ws.onerror = reject;
        ws.onclose = () => reject(Error('NextGen connection closed'));
    });
}

try {
    await nextgenTraffic();
    await launchBesideExistingProxy();
    await routeTraffic();
    await nextgenIsolation();
    await rejectStaleBundle();
    await discardClosedFrame();
    console.log('three-world HTTP/game/cache routing and build metadata passed');
} finally {
    for (const cleanup of cleanups.reverse()) cleanup();
}
