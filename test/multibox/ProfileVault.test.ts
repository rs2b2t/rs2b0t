import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ProfileVault, type Profile } from '#/bot/multibox/ProfileVault.js';

const KEY = 'rs2b0t:multibox:profiles';
const LEGACY_KEY = 'rs2b0t:multibox:accounts';

const clearAll = () => {
    sessionStorage.clear();
    localStorage.clear();
};
beforeEach(clearAll);
afterEach(clearAll);

function expectEncryptedEnvelope(): void {
    const base64 = expect.stringMatching(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({
        v: 1, kdf: 'PBKDF2-SHA256', iter: 310000, salt: base64, iv: base64, ct: base64
    });
}

describe('ProfileVault', () => {
    test('empty → setup unlocks with an empty list and writes an encrypted blob', async () => {
        const v = new ProfileVault();
        expect(v.status()).toBe('empty');
        await v.setup('pw');
        expect(v.status()).toBe('unlocked');
        expect(v.list()).toEqual([]);
        expectEncryptedEnvelope();
    });

    test('round-trip: upsert/remove survive a real lock/unlock cycle', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'hunter2' });
        await v.upsert({ username: 'bob', password: 'b' });
        await v.remove('bob');
        const v2 = new ProfileVault();
        expect(v2.status()).toBe('locked');
        expect(await v2.unlock('pw')).toBe(true);
        expect(v2.list()).toEqual([{ username: 'alice', password: 'hunter2', tab: 'Main' }]);
    });

    test('a failed delete keeps the profile through a tab save and a successful retry stays deleted', async () => {
        const storage = quotaLimitedStorage();
        const v = new ProfileVault(storage);
        const profile: Profile = { username: 'alice', password: 'a', world: 2 };
        await v.setup('pw');
        await v.upsert(profile);

        storage.failNextWrite = true;
        await expect(v.remove('alice')).rejects.toThrow('storage full');
        expect(v.list()).toEqual([{ ...profile, tab: 'Main' }]);
        await v.saveTabState(['miners'], new Map([['alice', 'miners']]), 'miners');
        const reopened = new ProfileVault(storage);
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list()).toEqual([{ ...profile, tab: 'miners' }]);

        const retry = v.remove('alice');
        const save = v.saveTabState(['miners'], new Map(), 'Main');
        await Promise.all([retry, save]);
        expect(v.list()).toEqual([]);
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.snapshot()).toEqual({ profiles: [], tabs: ['miners'], activeTab: 'Main' });
    });

    test('stored blob never contains plaintext', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'hunter2' });
        expectEncryptedEnvelope();
    });

    test('reorder is encrypted and survives locking and unlocking', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        await v.upsert({ username: 'bob', password: 'b' });
        await v.upsert({ username: 'carol', password: 'c' });

        await v.reorder(['carol', 'alice', 'bob']);
        expect(v.list().map(profile => profile.username)).toEqual(['carol', 'alice', 'bob']);
        expectEncryptedEnvelope();

        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list().map(profile => profile.username)).toEqual(['carol', 'alice', 'bob']);
    });

    test('reorder ignores duplicates and unknown profiles, then appends unloaded profiles', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        await v.upsert({ username: 'bob', password: 'b' });
        await v.upsert({ username: 'carol', password: 'c' });

        await v.reorder(['carol', 'missing', 'carol']);
        expect(v.list().map(profile => profile.username)).toEqual(['carol', 'alice', 'bob']);
    });

    test('concurrent profile changes persist in call order', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        await v.upsert({ username: 'bob', password: 'b' });

        const add = v.upsert({ username: 'carol', password: 'c' });
        const reorder = v.reorder(['carol', 'bob', 'alice']);
        await Promise.all([add, reorder]);

        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list().map(profile => profile.username)).toEqual(['carol', 'bob', 'alice']);
    });

    test('wrong passphrase fails to unlock and stays locked', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        const v2 = new ProfileVault();
        expect(await v2.unlock('nope')).toBe(false);
        expect(v2.status()).toBe('locked');
        expect(() => v2.list()).toThrow();
    });

    test('legacy plaintext array under the profiles key is adopted by setup', async () => {
        const profile = { username: 'old', password: 'p' };
        localStorage.setItem(KEY, JSON.stringify([profile]));
        const v = new ProfileVault();
        expect(v.status()).toBe('plaintext-legacy');
        await v.setup('pw');
        expect(v.list()).toEqual([{ ...profile, tab: 'Main' }]);
        expectEncryptedEnvelope();

        const reopened = new ProfileVault();
        expect(reopened.status()).toBe('locked');
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list()).toEqual([{ ...profile, tab: 'Main' }]);
    });

    test('pre-#30 roster key is adopted too, then deleted', async () => {
        localStorage.setItem(LEGACY_KEY, JSON.stringify([{ username: 'old', password: 'p' }]));
        const v = new ProfileVault();
        expect(v.status()).toBe('plaintext-legacy');
        await v.setup('pw');
        expect(v.list()).toEqual([{ username: 'old', password: 'p', tab: 'Main' }]);
        expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    });

    test('reset wipes to empty', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        v.reset();
        expect(v.status()).toBe('empty');
        expect(localStorage.getItem(KEY)).toBeNull();
        expect(() => v.list()).toThrow();
    });

    test('reset cannot be undone by an in-flight encrypted write', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        const pending = v.upsert({ username: 'alice', password: 'a' });
        v.reset();
        await pending;
        expect(v.status()).toBe('empty');
        expect(localStorage.getItem(KEY)).toBeNull();
    });

    test('setup while locked throws', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        const v2 = new ProfileVault();
        await expect(v2.setup('other')).rejects.toThrow();
    });

    test('every persist uses a fresh IV', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'a', password: '1' });
        const iv1 = (JSON.parse(localStorage.getItem(KEY)!) as { iv: string }).iv;
        await v.upsert({ username: 'b', password: '2' });
        const iv2 = (JSON.parse(localStorage.getItem(KEY)!) as { iv: string }).iv;
        expect(iv1).not.toBe(iv2);
    });
});

// Encrypt an arbitrary payload as ProfileVault does, so migration and
// corruption paths can be exercised against blobs the current code never writes.
async function writeBlob(pass: string, payload: unknown, iterations = 310000): Promise<void> {
    const enc = new TextEncoder();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const material = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(payload))));
    const b64 = (bytes: Uint8Array) => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
    localStorage.setItem(KEY, JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iter: iterations, salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
}

function quotaLimitedStorage() {
    return {
        failNextWrite: false,
        getItem: (key: string) => localStorage.getItem(key),
        removeItem: (key: string) => localStorage.removeItem(key),
        setItem(key: string, value: string) {
            if (this.failNextWrite) {
                this.failNextWrite = false;
                throw new DOMException('storage full', 'QuotaExceededError');
            }
            localStorage.setItem(key, value);
        }
    };
}

describe('ProfileVault tabs', () => {
    test('tab state round-trips through a real lock/unlock cycle', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        await v.upsert({ username: 'bob', password: 'b' });
        await v.saveTabState(['miners', 'mules'], new Map([['alice', 'miners']]), 'miners');
        expect(v.tabState()).toEqual({ tabs: ['miners', 'mules'], activeTab: 'miners' });

        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.tabState()).toEqual({ tabs: ['miners', 'mules'], activeTab: 'miners' });
        expect(reopened.list()).toEqual([
            { username: 'alice', password: 'a', tab: 'miners' },
            { username: 'bob', password: 'b', tab: 'Main' }
        ]);
    });

    test('upsert preserves the profile tab when re-saving a password', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'old' });
        await v.saveTabState(['m'], new Map([['alice', 'm']]), 'Main');
        await v.upsert({ username: 'alice', password: 'new' });
        expect(v.list()).toEqual([{ username: 'alice', password: 'new', tab: 'm' }]);
    });

    test('reorder keeps tab assignments', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        await v.upsert({ username: 'bob', password: 'b' });
        await v.saveTabState(['m'], new Map([['alice', 'm']]), 'Main');
        await v.reorder(['bob', 'alice']);
        expect(v.list()).toEqual([
            { username: 'bob', password: 'b', tab: 'Main' },
            { username: 'alice', password: 'a', tab: 'm' }
        ]);
    });

    test('deleting a tab clears it from profiles that are not loaded in the wall', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        await v.upsert({ username: 'bob', password: 'b' });
        await v.saveTabState(['m'], new Map([['alice', 'm'], ['bob', 'm']]), 'Main');
        // wall session with only alice loaded deletes the tab
        await v.saveTabState([], new Map([['alice', 'Main']]), 'Main');
        expect(v.list()).toEqual([
            { username: 'alice', password: 'a', tab: 'Main' },
            { username: 'bob', password: 'b', tab: 'Main' }
        ]);
    });

    test('saveTabState rejects invalid tab lists loudly', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        await expect(v.saveTabState(['Main'], new Map(), 'Main')).rejects.toThrow();
        await expect(v.saveTabState(['a', 'a'], new Map(), 'Main')).rejects.toThrow();
        await expect(v.saveTabState(['a'], new Map(), 'ghost')).rejects.toThrow(/ghost/);
        await expect(v.saveTabState(['a'], new Map([['alice', 'ghost']]), 'Main')).rejects.toThrow(/ghost/);
    });

    test('a v1 array payload unlocks with tabs migrated empty', async () => {
        await writeBlob('pw', [{ username: 'old', password: 'p' }]);
        const v = new ProfileVault();
        expect(v.status()).toBe('locked');
        expect(await v.unlock('pw')).toBe(true);
        expect(v.list()).toEqual([{ username: 'old', password: 'p', tab: 'Main' }]);
        expect(v.tabState()).toEqual({ tabs: [], activeTab: 'Main' });
    });

    test('a profile pointing at a missing tab fails the unlock loudly', async () => {
        await writeBlob('pw', { profiles: [{ username: 'x', password: '', tab: 'ghost' }], tabs: [], activeTab: 'Main' });
        const v = new ProfileVault();
        await expect(v.unlock('pw')).rejects.toThrow(/ghost/);
    });

    test('an unrecognized decrypted payload fails the unlock loudly', async () => {
        await writeBlob('pw', 'what');
        const v = new ProfileVault();
        await expect(v.unlock('pw')).rejects.toThrow();
    });

    test('replaceAll overwrites profiles and tabs and persists them', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'old', password: 'x' });
        await v.replaceAll({
            profiles: [
                { username: 'alice', password: 'a', tab: 'miners' },
                { username: 'bob', password: 'b' }
            ],
            tabs: ['miners'],
            activeTab: 'miners'
        });
        expect(v.snapshot()).toEqual({
            profiles: [
                { username: 'alice', password: 'a', tab: 'miners' },
                { username: 'bob', password: 'b', tab: 'Main' }
            ],
            tabs: ['miners'],
            activeTab: 'miners'
        });

        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.snapshot()).toEqual(v.snapshot());
    });

    test('a failed import preserves the roster for later saves and allows an explicit retry', async () => {
        const storage = quotaLimitedStorage();
        const v = new ProfileVault(storage);
        const reopen = async () => {
            const reopened = new ProfileVault(storage);
            expect(await reopened.unlock('pw')).toBe(true);
            return reopened.snapshot();
        };
        const original = { profiles: [{ username: 'original', password: 'a', tab: 'Old' }], tabs: ['Old'], activeTab: 'Old' };
        const imported = { profiles: [{ username: 'imported', password: 'b', tab: 'New' }], tabs: ['New'], activeTab: 'New' };
        await v.setup('pw');
        await v.replaceAll(original);

        storage.failNextWrite = true;
        await expect(v.replaceAll(imported)).rejects.toThrow('storage full');
        expect(await reopen()).toEqual(original);
        expect(v.snapshot()).toEqual(original);

        const later = { username: 'later', password: 'c' };
        await v.upsert(later);
        expect(await reopen()).toEqual({ ...original, profiles: [...original.profiles, { ...later, tab: 'Main' }] });

        await v.replaceAll(imported);
        expect(v.snapshot()).toEqual(imported);
        expect(await reopen()).toEqual(imported);
    });

    test('replaceAll rejects a profile pointing at a missing tab', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await expect(v.replaceAll({
            profiles: [{ username: 'x', password: '', tab: 'ghost' }],
            tabs: [],
            activeTab: 'Main'
        })).rejects.toThrow(/ghost/);
    });

    for (const fail of [true, false]) {
        test(`upsert during a ${fail ? 'failed' : 'successful'} import saves the ${fail ? 'original' : 'imported'} roster`, async () => {
            const storage = quotaLimitedStorage();
            const v = new ProfileVault(storage);
            await v.setup('pw');
            const original = { username: 'original', password: 'a' };
            const imported = { username: 'imported', password: 'b' };
            const later = { username: 'later', password: 'c' };
            await v.upsert(original);
            storage.failNextWrite = fail;
            const replace = v.replaceAll({ profiles: [imported], tabs: [], activeTab: 'Main' });
            expect(v.list()).toEqual([{ ...original, tab: 'Main' }]);
            const add = v.upsert(later);
            if (fail) await expect(replace).rejects.toThrow('storage full');
            else await replace;
            await add;
            const reopened = new ProfileVault(storage);
            expect(await reopened.unlock('pw')).toBe(true);
            const expected = [fail ? original : imported, later].map(p => ({ ...p, tab: 'Main' }));
            expect(v.list()).toEqual(expected);
            expect(reopened.list()).toEqual(expected);
        });
    }
});

describe('ProfileVault worlds', () => {
    test('W3 encrypted assignments survive reloads without changing credentials or tabs', async () => {
        await writeBlob('pw', { profiles: [{ username: 'alice', password: 'a', world: 3, tab: 'miners' }], tabs: ['miners'], activeTab: 'miners' });
        localStorage.setItem('rs2b0t:alice:selectedScript', 'Miner');
        const v = new ProfileVault();
        expect(await v.unlock('pw')).toBe(true);
        expect(v.snapshot()).toEqual({ profiles: [{ username: 'alice', password: 'a', world: 3, tab: 'miners' }], tabs: ['miners'], activeTab: 'miners' });
        expect(localStorage.getItem('rs2b0t:alice:selectedScript')).toBe('Miner');
        await v.upsert({ username: 'alice', password: 'new' });
        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list()[0]).toEqual({ username: 'alice', password: 'new', world: 3, tab: 'miners' });
    });

    test('W3 plaintext assignments survive encryption', async () => {
        localStorage.setItem(LEGACY_KEY, JSON.stringify([{ username: 'alice', password: 'a', world: 3 }]));
        const v = new ProfileVault();
        await v.setup('pw');
        expect(v.list()).toEqual([{ username: 'alice', password: 'a', world: 3, tab: 'Main' }]);
        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list()).toEqual(v.list());
    });

    test('W2 assignments stay on W2 until explicitly switched to W3', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a', world: 2 });
        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list()[0].world).toBe(2);
        await reopened.setWorld('alice', 3);
        const switched = new ProfileVault();
        expect(await switched.unlock('pw')).toBe(true);
        expect(switched.list()[0].world).toBe(3);
    });
    test('world assignments survive password saves, tab changes, reorder, and encryption', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a', world: 2 });
        await v.upsert({ username: 'legacy', password: 'b' });
        await v.upsert({ username: 'alice', password: 'new', world: 1 });
        await v.saveTabState(['miners'], new Map([['alice', 'miners']]), 'miners');
        await v.reorder(['legacy', 'alice']);

        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list()).toEqual([
            { username: 'legacy', password: 'b', tab: 'Main' },
            { username: 'alice', password: 'new', tab: 'miners', world: 2 }
        ]);
        expectEncryptedEnvelope();
    });

    test('setWorld persists only the assignment and rejects unknown usernames', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        await v.saveTabState(['miners'], new Map([['alice', 'miners']]), 'miners');
        await v.setWorld('alice', 2);
        await expect(v.setWorld('missing', 1)).rejects.toThrow(/missing/);
        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.snapshot()).toEqual({
            profiles: [{ username: 'alice', password: 'a', tab: 'miners', world: 2 }],
            tabs: ['miners'], activeTab: 'miners'
        });
    });

    test('a failed world write restores the previous assignment and permits retry', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        const stored = localStorage.getItem(KEY);
        const write = localStorage.setItem;
        Object.defineProperty(localStorage, 'setItem', { configurable: true, value: () => { throw new Error('storage full'); } });
        try {
            await expect(v.setWorld('alice', 2)).rejects.toThrow('storage full');
            expect(v.list()).toEqual([{ username: 'alice', password: 'a', tab: 'Main' }]);
            expect(localStorage.getItem(KEY)).toBe(stored);
        } finally {
            Object.defineProperty(localStorage, 'setItem', { configurable: true, value: write });
        }
        await v.setWorld('alice', 2);
        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list()[0].world).toBe(2);
    });

    test('queued assignments retain call order', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'a' });
        await Promise.all([v.setWorld('alice', 2), v.setWorld('alice', 1)]);
        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list()[0].world).toBe(1);
    });

    test('a failed assignment cannot leak into a concurrent password save', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'old', world: 1 });
        const write = localStorage.setItem;
        let writes = 0;
        Object.defineProperty(localStorage, 'setItem', { configurable: true, value: (key: string, value: string) => {
            if (++writes === 1) throw new Error('temporary write failure');
            write(key, value);
        } });
        try {
            const change = v.setWorld('alice', 2);
            await Promise.resolve();
            const save = v.upsert({ username: 'alice', password: 'new' });
            await expect(change).rejects.toThrow('temporary write failure');
            await save;
        } finally {
            Object.defineProperty(localStorage, 'setItem', { configurable: true, value: write });
        }
        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(v.list()).toEqual([{ username: 'alice', password: 'new', tab: 'Main', world: 1 }]);
        expect(reopened.list()).toEqual(v.list());
    });

    test('a failed password save preserves a concurrent successful world assignment', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.upsert({ username: 'alice', password: 'old', world: 1 });
        const write = localStorage.setItem;
        let writes = 0;
        Object.defineProperty(localStorage, 'setItem', { configurable: true, value: (key: string, value: string) => {
            if (++writes === 1) throw new Error('temporary write failure');
            write(key, value);
        } });
        try {
            const save = v.upsert({ username: 'alice', password: 'new' });
            const change = v.setWorld('alice', 2);
            await expect(save).rejects.toThrow('temporary write failure');
            await change;
        } finally {
            Object.defineProperty(localStorage, 'setItem', { configurable: true, value: write });
        }
        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(v.list()).toEqual([{ username: 'alice', password: 'old', tab: 'Main', world: 2 }]);
        expect(reopened.list()).toEqual(v.list());
    });

    test('imported assignments survive replacement and unlocking', async () => {
        const v = new ProfileVault();
        await v.setup('pw');
        await v.replaceAll({ profiles: [{ username: 'alice', password: 'a', world: 2 }], tabs: [], activeTab: 'Main' });
        const reopened = new ProfileVault();
        expect(await reopened.unlock('pw')).toBe(true);
        expect(reopened.list()[0].world).toBe(2);
    });

    for (const world of [null, '3', 0, 4, true]) {
        test(`rejects explicit invalid world ${JSON.stringify(world)} at every vault entry point`, async () => {
            const p = { username: 'alice', password: 'a', world } as Profile;
            const v = new ProfileVault();
            await v.setup('pw');
            await expect(v.upsert(p)).rejects.toThrow(/world/i);
            await expect(v.replaceAll({ profiles: [p], tabs: [], activeTab: 'Main' })).rejects.toThrow(/world/i);
            await expect(v.setWorld('alice', world as Profile['world'] & number)).rejects.toThrow(/world/i);
            expect(v.list()).toEqual([]);

            await writeBlob('pw', [p]);
            const encrypted = new ProfileVault();
            await expect(encrypted.unlock('pw')).rejects.toThrow(/world/i);
            expect(encrypted.status()).toBe('locked');

            const raw = JSON.stringify([p]);
            localStorage.setItem(KEY, raw);
            const legacy = new ProfileVault();
            await expect(legacy.setup('pw')).rejects.toThrow(/world/i);
            expect(localStorage.getItem(KEY)).toBe(raw);
        });
    }
});

describe('remembered profile keys', () => {
    function device() {
        const keys = new Map<string, CryptoKey>();
        return {
            async read(id: string) { return keys.get(id); },
            async write(id: string, key: CryptoKey) { keys.set(id, key); },
            async remove(id: string) { keys.delete(id); }
        };
    }

    test('opens an existing vault after one manual unlock and keeps the original passphrase usable', async () => {
        const keys = device();
        const original = new ProfileVault(localStorage, keys);
        await original.setup('wall-pass');
        await original.upsert({ username: 'alice', password: 'game-pass', world: 2 });
        const ciphertext = localStorage.getItem(KEY);
        const upgraded = new ProfileVault(localStorage, keys);
        expect(await upgraded.openOnDevice()).toBe(false);
        expect(await upgraded.unlock('wrong', true)).toBe(false);
        expect(await upgraded.unlock('wall-pass', true)).toBe(true);
        const restarted = new ProfileVault(localStorage, keys);
        expect(await restarted.openOnDevice()).toBe(true);
        expect(restarted.snapshot()).toEqual(original.snapshot());
        expect(localStorage.getItem(KEY)).toBe(ciphertext);
        expect(await new ProfileVault().unlock('wall-pass')).toBe(true);
    });

    test('keeps the original passphrase after editing a remembered vault with an older work factor', async () => {
        const keys = device();
        await writeBlob('old-wall-pass', [{ username: 'alice', password: 'game' }], 100000);
        const upgraded = new ProfileVault(localStorage, keys);
        expect(await upgraded.unlock('old-wall-pass', true)).toBe(true);
        const restarted = new ProfileVault(localStorage, keys);
        expect(await restarted.openOnDevice()).toBe(true);
        await restarted.setWorld('alice', 3);
        await restarted.forgetKey();
        const shared = new ProfileVault(localStorage, keys);
        expect(await shared.openOnDevice()).toBe(false);
        expect(await shared.unlock('old-wall-pass')).toBe(true);
        expect(shared.list()[0].world).toBe(3);
    });

    test('creates a vault without a passphrase, then switches it to ask every time', async () => {
        const keys = device();
        const vault = new ProfileVault(localStorage, keys);
        expect(await vault.openOnDevice()).toBe(true);
        await vault.upsert({ username: 'alice', password: 'game-pass', world: 3 });
        const restored = new ProfileVault(localStorage, keys);
        expect(await restored.openOnDevice()).toBe(true);
        await restored.requirePassphrase('shared');
        const locked = new ProfileVault(localStorage, keys);
        expect(await locked.openOnDevice()).toBe(false);
        expect(await locked.unlock('shared')).toBe(true);
        expect(locked.snapshot()).toEqual(vault.snapshot());
    });

    test('keeps plaintext legacy profiles if the device cannot save a key', async () => {
        const keys = device();
        keys.write = async () => { throw new Error('unavailable'); };
        const legacy = JSON.stringify([{ username: 'alice', password: 'legacy' }]);
        localStorage.setItem(LEGACY_KEY, legacy);
        const vault = new ProfileVault(localStorage, keys);
        expect(await vault.openOnDevice()).toBe(false);
        expect(localStorage.getItem(LEGACY_KEY)).toBe(legacy);
        expect(localStorage.getItem(KEY)).toBeNull();
    });
});
