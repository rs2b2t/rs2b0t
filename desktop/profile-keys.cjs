const { nextgenOrigin, validFrame } = require('./wall-origin.cjs');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { join } = require('node:path');
const { sharedStorage } = require('./shared-storage.cjs');

function windowsKey(value, encrypt) {
    const action = encrypt ? 'Protect' : 'Unprotect';
    const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}($bytes,$null,'CurrentUser'))`;
    const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return new Promise((resolve, reject) => {
        const child = execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10000 }, (error, output) => {
            if (error) reject(new Error('Windows profile key storage unavailable'));
            else resolve(output.trim());
        });
        child.stdin.on('error', reject);
        child.stdin.end(value);
    });
}

function registerProfileKeys(ipc, safeStorage, directory, origin) {
    const store = sharedStorage(join(directory, 'Profile Keys'));
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname);
    const scope = createHash('sha256').update(loopback ? 'local WALL' : origin).digest('hex');
    const nextOrigin = nextgenOrigin(origin);
    ipc.handle('rs2b0t-profile-key', async (event, action, id, value) => {
        const frame = event.senderFrame;
        const main = event.sender.mainFrame;
        const next = nextOrigin && validFrame(frame, nextOrigin) && frame.parent === main && validFrame(main, origin);
        if (!next && (!frame || frame !== main || frame.isDestroyed() || frame.detached)) throw new Error('Invalid profile key request');
        const url = new URL(frame.url);
        if (url.origin !== (next ? nextOrigin : origin) || !url.pathname.endsWith('/multibox.html') || typeof id !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(id)) throw new Error('Invalid profile key request');
        if (url.protocol !== 'https:' && !loopback) throw new Error('Profile keys require a secure connection');
        const name = (next ? 'rs2b0t:nextgen:' : 'rs2b0t:') + scope + ':' + id;
        if (action === 'remove') return store.removeItem(name);
        const saved = store.getItem(name);
        if (action === 'read' && !saved) return null;
        if (process.platform !== 'win32' && (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && !['kwallet', 'kwallet5', 'kwallet6', 'gnome_libsecret'].includes(safeStorage.getSelectedStorageBackend())))) {
            throw new Error('OS profile key storage unavailable');
        }
        if (action === 'read') return process.platform === 'win32' ? windowsKey(saved, false) : safeStorage.decryptString(Buffer.from(saved, 'base64'));
        if (action !== 'write' || typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error('Invalid profile key');
        const sealed = process.platform === 'win32' ? await windowsKey(value, true) : safeStorage.encryptString(value).toString('base64');
        store.setItem(name, sealed);
    });
}

module.exports = { registerProfileKeys };
