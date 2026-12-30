const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { createHash } = require('node:crypto');
const { nextgenOrigin, validFrame } = require('./wall-origin.cjs');
const { sharedStorage } = require('./shared-storage.cjs');

function prepareStorage(app) {
    const directory = process.env.B0T_PROFILE_DIR ? resolve(process.env.B0T_PROFILE_DIR) : app.getPath('userData');
    const cacheRoot = process.env.B0T_RUNTIME_DIR ?? tmpdir();
    fs.mkdirSync(cacheRoot, { recursive: true });
    const runtime = fs.mkdtempSync(join(cacheRoot, 'rs2b0t-session-'));
    const storeDir = join(directory, 'Shared Storage');
    const store = sharedStorage(storeDir);
    const legacy = join(directory, 'Local Storage');
    if (!store.initialized() && fs.existsSync(legacy)) {
        const fingerprint = () => {
            const hash = createHash('sha256');
            for (const name of fs.readdirSync(legacy, { recursive: true }).sort()) {
                const file = join(legacy, name);
                if (fs.statSync(file).isFile()) hash.update(name).update(fs.readFileSync(file));
            }
            return hash.digest('hex');
        };
        let copied = false;
        for (let attempt = 0; attempt < 5 && !copied; attempt++) {
            try {
                const before = fingerprint();
                fs.rmSync(join(runtime, 'Local Storage'), { recursive: true, force: true });
                fs.cpSync(legacy, join(runtime, 'Local Storage'), { recursive: true });
                copied = fingerprint() === before;
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
            }
        }
        if (!copied) {
            fs.rmSync(runtime, { recursive: true, force: true });
            throw new Error('Existing saved settings are changing. Close the older app once, then launch again to migrate them.');
        }
    }
    app.setPath('userData', runtime);
    app.setPath('sessionData', runtime);
    let watcher;
    app.on('quit', () => {
        watcher?.close();
        fs.rmSync(runtime, { recursive: true, force: true });
    });
    return {
        async start(serverUrl) {
            const { BrowserWindow, ipcMain, session, net } = require('electron');
            if (!store.initialized()) {
                const migrationUrl = 'http://localhost:8081/__rs2b0t_profile_migration__';
                session.defaultSession.protocol.handle('http', request => (request.url === migrationUrl ? new Response('<!doctype html><title>Profile migration</title>') : net.fetch(request, { bypassCustomProtocolHandlers: true })));
                const hidden = new BrowserWindow({ show: false });
                try {
                    await hidden.loadURL(migrationUrl);
                    const entries = await hidden.webContents.executeJavaScript('Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith("rs2b0t:")))');
                    store.seed(entries);
                } finally {
                    hidden.destroy();
                    session.defaultSession.protocol.unhandle('http');
                }
            }
            const origin = new URL(serverUrl).origin;
            require('./profile-keys.cjs').registerProfileKeys(ipcMain, require('electron').safeStorage, directory, origin);
            const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(serverUrl).hostname);
            if (local) {
                const peers = require('./quest-peers.cjs').questPeers(join(directory, 'Quest Peers'));
                app.on('quit', peers.close);
                ipcMain.handle('rs2b0t-quest-peers', (event, message) => validFrame(event.senderFrame, origin) ? peers.exchange(message) : []);
            }
            const og = storageBridge(store, frame => validFrame(frame, origin), local);
            const nextOrigin = nextgenOrigin(origin);
            let next;
            ipcMain.on('rs2b0t-storage', (event, method, ...args) => {
                try {
                    const frame = event.senderFrame;
                    if (validFrame(frame, origin)) {
                        event.returnValue = og.request(event, method, args);
                    } else if (nextOrigin && validFrame(frame, nextOrigin) && validFrame(event.sender.mainFrame, origin)) {
                        next ??= storageBridge(sharedStorage(join(directory, 'NextGen Storage')), frame => validFrame(frame, nextOrigin));
                        event.returnValue = next.request(event, method, args);
                    } else throw new Error('Invalid storage request');
                } catch (error) {
                    event.returnValue = { error: error.message };
                }
            });
            watcher = fs.watch(storeDir, (_, file) => {
                if (String(file) !== 'storage.json') return;
                og.refresh();
            });
        }
    };
}

module.exports = { prepareStorage };

function storageBridge(store, valid, questPeers = false) {
    const clients = new Map();
    const tracked = new WeakSet();
    function register(event) {
        const contents = event.sender;
        if (!tracked.has(contents)) {
            const remove = frames => {
                for (const [frame, owner] of clients) {
                    if (owner === contents && (!frames || frames.has(frame))) clients.delete(frame);
                }
            };
            contents.on('did-start-navigation', details => {
                if (details.isSameDocument) return;
                remove(details.isMainFrame ? null : new Set(details.frame?.framesInSubtree ?? []));
            });
            contents.once('destroyed', () => remove(null));
            tracked.add(contents);
        }
        clients.set(event.senderFrame, contents);
    }
    let snapshot = { version: 0, data: store.snapshot() };
    function refresh(sender) {
        const next = store.snapshot();
        const previous = snapshot.data;
        const keys = Object.keys(next);
        const changes = {};
        // Why: coalesced remove/reinsert writes can move keys even when their values match.
        let orderedPrefix = 0;
        for (const key of Object.keys(previous)) {
            if (previous[key] !== next[key]) changes[key] = next[key] ?? null;
            if (key === keys[orderedPrefix]) orderedPrefix++;
        }
        for (const key of keys) {
            if (Object.hasOwn(previous, key)) continue;
            changes[key] = next[key];
            if (key === keys[orderedPrefix]) orderedPrefix++;
        }
        if (!Object.keys(changes).length) return snapshot;
        snapshot = { version: snapshot.version + 1, data: next };
        const update = { version: snapshot.version, changes };
        if (orderedPrefix < keys.length) update.append = keys.slice(orderedPrefix);
        for (const frame of clients.keys()) {
            try {
                if (!valid(frame)) clients.delete(frame);
                else if (frame !== sender) frame.send('rs2b0t-storage-changed', update);
            } catch {
                clients.delete(frame);
            }
        }
        return snapshot;
    }
    const reads = new Set(['getItem', 'getItems', 'keys']);
    const methods = new Set([...reads, 'snapshot', 'setItem', 'removeItem', 'compareAndSet']);
    return {
        refresh,
        request(event, method, args) {
            if (!methods.has(method)) throw new Error('Invalid storage request');
            register(event);
            const value = method === 'snapshot' ? { getItems: true, questPeers } : store[method](...args);
            return { value, snapshot: reads.has(method) ? undefined : refresh(event.senderFrame) };
        }
    };
}
