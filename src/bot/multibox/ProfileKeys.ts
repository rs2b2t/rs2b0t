import { desktopStorage } from '../runtime/desktopStorage.js';

export interface ProfileKeys {
    read(id: string): Promise<CryptoKey | undefined>;
    write(id: string, key: CryptoKey): Promise<void>;
    remove(id: string): Promise<void>;
}

interface DesktopKeys {
    read(id: string): Promise<string | null>;
    write(id: string, encoded: string): Promise<void>;
    remove(id: string): Promise<void>;
}

async function browserKey(id: string, action: 'get' | 'put' | 'delete', value?: CryptoKey): Promise<CryptoKey | undefined> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('rs2b0t-profile-keys', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('keys');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
    });
    try {
        return await new Promise<CryptoKey | undefined>((resolve, reject) => {
            const tx = db.transaction('keys', action === 'get' ? 'readonly' : 'readwrite');
            const keys = tx.objectStore('keys');
            const request = action === 'get' ? keys.get(id) : action === 'put' ? keys.put(value, id) : keys.delete(id);
            tx.oncomplete = () => resolve(action === 'get' ? request.result : undefined);
            tx.onabort = () => reject(tx.error);
        });
    } finally {
        db.close();
    }
}

function desktop(): DesktopKeys {
    const host = globalThis as { rs2b0tProfileKeys?: DesktopKeys };
    if (!host.rs2b0tProfileKeys) throw new Error('Desktop key storage unavailable');
    return host.rs2b0tProfileKeys;
}

export const profileKeys: ProfileKeys = {
    async read(id) {
        if (!desktopStorage) return browserKey(id, 'get');
        const encoded = await desktop().read(id);
        if (!encoded) return undefined;
        return crypto.subtle.importKey('raw', Uint8Array.from(atob(encoded), c => c.charCodeAt(0)), 'AES-GCM', false, ['encrypt', 'decrypt']);
    },
    async write(id, key) {
        const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
        if (desktopStorage) return desktop().write(id, btoa(String.fromCharCode(...raw)));
        const local = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
        await browserKey(id, 'put', local);
    },
    async remove(id) {
        if (desktopStorage) return desktop().remove(id);
        await browserKey(id, 'delete');
    }
};
