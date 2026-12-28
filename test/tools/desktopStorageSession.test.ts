import { afterEach, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import type { DesktopStorage } from '../../src/bot/runtime/desktopStorage.js';

const desktopRequire = createRequire(new URL('../../desktop/storage-session.cjs', import.meta.url));
const { sharedStorage } = desktopRequire('./shared-storage.cjs');
const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

type Update = { version: number; changes: Record<string, string | null>; append?: string[] };
type StorageReply = {
    value?: string | (string | null)[] | boolean | null | { getItems: boolean };
    error?: string;
    snapshot?: { version: number; data: Record<string, string> };
};

class Frame {
    url = 'http://localhost:8081/bot.html';
    detached = false;
    destroyed = false;
    fails = false;
    framesInSubtree: Frame[] = [this];
    received: Update[] = [];
    isDestroyed() { return this.destroyed; }
    send(_channel: string, update: Update) {
        if (this.fails) throw new Error('Render frame was disposed');
        this.received.push(update);
    }
}

async function fixture(origin = 'http://localhost:8081', shared?: string) {
    const directory = shared ?? mkdtempSync(join(tmpdir(), 'rs2b0t-storage-session-test-'));
    if (!shared) cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const store = sharedStorage(join(directory, 'Shared Storage'));
    store.seed({});
    type Handler = (event: { senderFrame: Frame }, message: unknown) => unknown;
    const handlers = new Map<string, Handler>();
    const ipcMain = Object.assign(new EventEmitter(), { handle: (id: string, fn: Handler) => handlers.set(id, fn) });
    const app = Object.assign(new EventEmitter(), { getPath: () => directory, setPath: () => {} });
    const main = new Frame(), child = new Frame(), nested = new Frame(), plain = new Frame();
    main.framesInSubtree = [main, child, nested, plain];
    child.framesInSubtree = [child, nested];
    const contents = Object.assign(new EventEmitter(), { mainFrame: main, isDestroyed: () => false });
    let watch!: (event: string, file: string) => void;
    const module = { exports: {} as { prepareStorage: (app: unknown) => { start: (url: string) => Promise<void> } } };
    runInNewContext(readFileSync(new URL('../../desktop/storage-session.cjs', import.meta.url), 'utf8'), {
        module, URL, process: { env: { B0T_PROFILE_DIR: directory, B0T_RUNTIME_DIR: directory } },
        require: (name: string) => name === 'electron' ? { ipcMain, webContents: { getAllWebContents: () => [contents] } }
            : name === 'node:fs' ? { ...fs, watch: (_dir: string, callback: typeof watch) => { watch = callback; return { close() {} }; } }
                : desktopRequire(name)
    });
    main.url = origin + '/bot.html';
    await module.exports.prepareStorage(app).start(origin);
    cleanups.push(() => app.emit('quit'));
    const request = (frame: Frame, method: string, ...args: unknown[]) => {
        const event = { sender: contents, senderFrame: frame, returnValue: undefined as unknown as StorageReply };
        ipcMain.emit('rs2b0t-storage', event, method, ...args);
        return event.returnValue;
    };
    function preload() {
        let bridge!: DesktopStorage;
        runInNewContext(readFileSync(new URL('../../desktop/preload.cjs', import.meta.url), 'utf8'), {
            queueMicrotask,
            require: () => ({
                contextBridge: { exposeInMainWorld: (_: string, api: DesktopStorage) => { bridge = api; } },
                ipcRenderer: {
                    on: () => {},
                    sendSync: (_: string, method: string) => request(main, method),
                    invoke: async (id: string, message: unknown) => handlers.get(id)!({ senderFrame: main }, message)
                }
            })
        });
        return bridge;
    }
    return { main, child, nested, plain, contents, request, store, directory, preload, watch: () => watch('rename', 'storage.json') };
}
const key = 'rs2b0t:set:Fisher:method';

test('local WALL preloads share active partners across ports while foreign and detached frames cannot read them', async () => {
    const one = await fixture();
    const two = await fixture('http://localhost:8082', one.directory);
    const remote = await fixture('https://example.org', one.directory);
    const message = { session: 'one', activeQuest: 'hero', available: true };
    await one.preload().exchangeQuestPeers!(message);
    const read = two.preload().exchangeQuestPeers!;
    expect(await read(null)).toEqual([{ message, seen: expect.any(Number) }]);
    expect(one.store.snapshot()).toEqual({});
    two.main.detached = true;
    expect(await read(null)).toEqual([]);
    two.main.detached = false;
    two.main.url = 'http://localhost:8081/bot.html';
    expect(await read(null)).toEqual([]);
    expect(remote.preload().exchangeQuestPeers).toBeUndefined();
});

test('batch reads return requested values in order before the file watcher runs', async () => {
    const f = await fixture();
    const keys = ['rs2b0t:a:selectedScript', 'rs2b0t:b:selectedScript'];
    f.request(f.child, 'snapshot');
    f.store.setItem(keys[1], 'Miner');
    expect(f.request(f.main, 'getItems', keys)).toEqual({ value: [null, 'Miner'], snapshot: undefined });
    expect(f.child.received).toEqual([]);
});

test('storage changes reach registered bridges only, with the writer updated by its response', async () => {
    const f = await fixture();
    f.request(f.main, 'snapshot');
    f.request(f.child, 'snapshot');
    const response = f.request(f.main, 'setItem', key, 'Shrimps');
    expect(response.snapshot?.data[key]).toBe('Shrimps');
    expect(f.child.received).toEqual([{ version: 1, changes: { [key]: 'Shrimps' } }]);
    expect(f.main.received).toEqual([]);
    expect(f.plain.received).toEqual([]);
    expect(f.nested.received).toEqual([]);
});

test('subframe navigation unregisters its subtree until the new document requests a snapshot', async () => {
    const f = await fixture();
    for (const frame of [f.main, f.child, f.nested]) f.request(frame, 'snapshot');
    f.contents.emit('did-start-navigation', { isSameDocument: false, isMainFrame: false, frame: f.child });
    f.request(f.main, 'setItem', key, 'Trout');
    expect(f.child.received).toEqual([]);
    expect(f.nested.received).toEqual([]);
    expect(f.request(f.child, 'snapshot').snapshot?.data[key]).toBe('Trout');
    f.request(f.main, 'setItem', key, 'Salmon');
    expect(f.child.received.at(-1)?.changes[key]).toBe('Salmon');
    expect(f.nested.received).toEqual([]);
});

test('same-document navigation keeps the subscription and external writes notify it', async () => {
    const f = await fixture();
    f.request(f.child, 'snapshot');
    f.contents.emit('did-start-navigation', { isSameDocument: true, isMainFrame: false, frame: f.child });
    f.store.setItem(key, 'Lobster');
    f.watch();
    expect(f.child.received.at(-1)?.changes[key]).toBe('Lobster');
    expect(f.plain.received).toEqual([]);
});

test.each(['detached', 'destroyed', 'fails'] as const)('a %s peer cannot break a persisted settings write or delivery to other peers', async state => {
    const f = await fixture();
    for (const frame of [f.child, f.nested]) f.request(frame, 'snapshot');
    f.child[state] = true;
    const response = f.request(f.main, 'setItem', key, 'Shrimps');
    expect(response.error).toBeUndefined();
    expect(response.snapshot?.data[key]).toBe('Shrimps');
    expect(f.child.received).toEqual([]);
    expect(f.nested.received.at(-1)?.changes[key]).toBe('Shrimps');
});

test.each(['navigation', 'destroyed'])('window %s removes all subscriptions', async action => {
    const f = await fixture();
    for (const frame of [f.main, f.child]) f.request(frame, 'snapshot');
    if (action === 'navigation') f.contents.emit('did-start-navigation', { isSameDocument: false, isMainFrame: true, frame: f.main });
    else f.contents.emit('destroyed');
    f.store.setItem(key, 'Trout');
    f.watch();
    expect(f.main.received).toEqual([]);
    expect(f.child.received).toEqual([]);
});

test('a frame that leaves the trusted origin loses access and stops receiving snapshots', async () => {
    const f = await fixture();
    f.request(f.child, 'snapshot');
    f.child.url = 'https://example.invalid/';
    expect(f.request(f.child, 'setItem', key, 'bad').error).toBe('Invalid storage request');
    f.request(f.main, 'setItem', key, 'Shrimps');
    expect(f.store.getItem(key)).toBe('Shrimps');
    expect(f.child.received).toEqual([]);
});

test('coalesced external writes send one ordered delta and preserve the full writer response', async () => {
    const f = await fixture();
    const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map(name => key + name);
    for (const k of [a, b, c, d]) f.store.setItem(k, 'old');
    expect(f.request(f.child, 'snapshot').snapshot?.version).toBe(1);
    f.store.setItem(e, 'added');
    f.store.removeItem(a);
    f.store.removeItem(c);
    f.store.setItem(c, 'old');
    f.store.setItem(b, '');
    f.watch();
    const reply = f.request(f.main, 'compareAndSet', b, 'old', 'ignored');
    expect(reply).toEqual({ value: false, snapshot: { version: 2, data: { [b]: '', [d]: 'old', [e]: 'added', [c]: 'old' } } });
    expect(f.child.received).toEqual([{ version: 2, changes: { [a]: null, [b]: '', [e]: 'added' }, append: [c] }]);
    expect(Object.keys(f.child.received[0].changes)).toEqual([a, b, e]);
});

test('the nested NextGen WALL and its bot share settings without reading or notifying OG', async () => {
    const f = await fixture();
    f.child.url = 'http://localhost:18889/multibox.html';
    f.nested.url = 'http://localhost:18889/bot.html?box=walltest';
    f.request(f.main, 'setItem', key, 'OG');
    expect(f.request(f.child, 'snapshot').snapshot?.data).toEqual({});
    f.request(f.nested, 'setItem', key, 'NextGen');
    expect(f.request(f.child, 'getItem', key).value).toBe('NextGen');
    expect(f.request(f.main, 'getItem', key).value).toBe('OG');
    expect(f.main.received).toEqual([]);
    expect(f.child.received).toEqual([{ version: 1, changes: { [key]: 'NextGen' } }]);
    f.main.url = 'http://localhost:8000/';
    expect(f.request(f.nested, 'getItem', key).error).toBe('Invalid storage request');
});
