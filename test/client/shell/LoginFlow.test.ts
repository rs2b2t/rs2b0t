import { expect, mock, test } from 'bun:test';

import { MiniMenuAction } from '#/client/shell/MiniMenuAction.js';
import { ClientProt } from '#/client/io/ClientProt.js';
import LinkList from '#/client/datastruct/LinkList.js';
import type ClientStream from '#/client/io/ClientStream.js';
import { fetchJagChecksums } from '#/client/config/jagChecksums.js';
import { resetLoginKey } from '#/client/config/loginKey.js';

mock.module('#/client/3rdparty/audio.js', () => ({
    playWave: async (): Promise<void> => {},
    setWaveVolume: (): void => {}
}));
mock.module('#/client/3rdparty/tinymidipcm.js', () => ({
    playMidi: (): void => {},
    setMidiVolume: (): void => {},
    stopMidi: (): void => {}
}));

const { Client } = await import('#/client/shell/Client.js');

interface AttemptView {
    cancelled: boolean;
    stream: ClientStream | null;
    done: Promise<void>;
}

interface LoginClientView {
    jagChecksum: number[];
    reloadGameCache(login: boolean): void;
    ingame: boolean;
    loginscreen: number;
    loginSelect: number;
    loginMes1: string;
    loginMes2: string;
    loginUser: string;
    loginPass: string;
    statSessionGeneration: number;
    invUpdateState: Map<number, { generation: number; fullGeneration: number; transmitting: boolean }>;
    loginAttempt: AttemptView | null;
    stream: ClientStream | null;
    out: {
        pos: number;
        data: Uint8Array;
        p1(value: number): void;
    };
    titleScreenDraw(): Promise<void>;
    openLoginStream(): Promise<ClientStream>;
    loginSleep(ms: number): Promise<void>;
    startLogin(username: string, password: string): boolean;
    cancelLoginAttempt(): void;
    prepareWorldSwitch(): boolean;
    cancelWorldSwitch(): void;
    requestLogout(): void;
    doAction(optionId: number): void;
    gameLoop(): Promise<void>;
    lostCon(): Promise<void>;
    allowLoginRetry(): boolean;
    clientButton(com: { clientCode: number }): boolean;
    onLogoutRequested(): void;
    logout(): Promise<void>;
}

class FakeLoginStream {
    closeCount = 0;
    readCount = 0;
    private readonly reads: number[];

    constructor(response: number) {
        this.reads = [...new Array<number>(8).fill(0), response];
    }

    write(_src: Uint8Array, _len: number): void {}

    async read(): Promise<number> {
        this.readCount++;
        const value = this.reads.shift();
        if (value === undefined) {
            throw new Error('fake login stream ran out of bytes');
        }
        return value;
    }

    async readBytes(_dst: Uint8Array, _off: number, _len: number): Promise<void> {}

    close(): void {
        this.closeCount++;
    }
}

class DeferredFirstReadStream {
    closeCount = 0;
    readCount = 0;
    private readonly firstRead: Deferred<number>;
    private readonly reads: number[];

    constructor(firstRead: Deferred<number>, response: number) {
        this.firstRead = firstRead;
        this.reads = [...new Array<number>(7).fill(0), response, ...(response === 2 ? [0, 0] : [])];
    }

    write(_src: Uint8Array, _len: number): void {}

    async read(): Promise<number> {
        this.readCount++;
        if (this.readCount === 1) {
            return this.firstRead.promise;
        }
        const value = this.reads.shift();
        if (value === undefined) {
            throw new Error('deferred login stream ran out of bytes');
        }
        return value;
    }

    async readBytes(_dst: Uint8Array, _off: number, _len: number): Promise<void> {}

    close(): void {
        this.closeCount++;
    }
}

interface Deferred<T> {
    promise: Promise<T>;
    resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => {
        resolve = done;
    });
    return { promise, resolve };
}

function asClientStream(stream: FakeLoginStream | DeferredFirstReadStream): ClientStream {
    return stream as unknown as ClientStream;
}

function bareClient(openLoginStream: () => Promise<ClientStream>): LoginClientView {
    const client = Object.create(Client.prototype) as LoginClientView;
    Object.assign(client, {
        jagChecksum: [0, 1, 2, 3, 4, 5, 6, 7, 8],
        ingame: false,
        loginscreen: 0,
        loginSelect: 0,
        loginMes1: '',
        loginMes2: '',
        loginUser: '',
        loginPass: '',
        statSessionGeneration: 0,
        invUpdateState: new Map(),
        loginAttempt: null,
        worldLogoutAt: -Infinity,
        stream: null,
        out: {
            pos: 0,
            data: new Uint8Array(64),
            p1Enc(this: { p1(value: number): void }, value: number): void { this.p1(value); },
            p2(this: { p1(value: number): void }, value: number): void { this.p1(value >> 8); this.p1(value); },
            p1(this: { pos: number; data: Uint8Array }, value: number): void {
                this.data[this.pos++] = value;
            }
        },
        titleScreenDraw: async (): Promise<void> => {},
        openLoginStream,
        loginSleep: async (): Promise<void> => {}
    });
    return client;
}

test('programmatic login immediately uses the native screen and rejects a concurrent attempt', async () => {
    const firstStream = new FakeLoginStream(5);
    const secondStream = new FakeLoginStream(5);
    const streams = [firstStream, secondStream];
    let opens = 0;
    const client = bareClient(async () => asClientStream(streams[opens++]));

    expect(client.startLogin('alice', 'secret')).toBe(true);
    expect(client.loginscreen).toBe(2);
    expect(client.loginUser).toBe('alice');
    expect(client.loginPass).toBe('secret');
    expect(client.loginMes1).toBe('');
    expect(client.loginMes2).toBe('Connecting to server...');
    expect(client.statSessionGeneration).toBe(1);
    expect(client.startLogin('mallory', 'other')).toBe(false);
    expect(client.statSessionGeneration).toBe(1);

    await client.loginAttempt!.done;
    expect(opens).toBe(1);
    expect(client.loginMes1).toBe('Your account is already logged in.');
    expect(client.loginMes2).toBe('Try again in 60 secs...');
    expect(firstStream.closeCount).toBe(1);
    expect(client.loginAttempt).toBeNull();

    expect(client.startLogin('alice', 'secret')).toBe(true);
    expect(client.statSessionGeneration).toBe(2);
    await client.loginAttempt!.done;
    expect(opens).toBe(2);
});

test('server retry stays inside one public login attempt', async () => {
    const retryStream = new FakeLoginStream(1);
    const resultStream = new FakeLoginStream(5);
    const streams = [retryStream, resultStream];
    const retryDelay = deferred<void>();
    let opens = 0;
    const client = bareClient(async () => asClientStream(streams[opens++]));
    client.loginSleep = async (): Promise<void> => retryDelay.promise;

    expect(client.startLogin('alice', 'secret')).toBe(true);
    expect(client.statSessionGeneration).toBe(1);
    const done = client.loginAttempt!.done;
    while (retryStream.closeCount === 0) {
        await Bun.sleep(0);
    }

    expect(client.startLogin('mallory', 'other')).toBe(false);
    expect(opens).toBe(1);
    retryDelay.resolve();
    await done;

    expect(opens).toBe(2);
    expect(client.statSessionGeneration).toBe(1);
    expect(retryStream.closeCount).toBe(1);
    expect(client.loginMes1).toBe('Your account is already logged in.');
    expect(client.loginMes2).toBe('Try again in 60 secs...');
});

function crcResponse(values: number[]): Response {
    const buffer = new ArrayBuffer(40);
    const data = new DataView(buffer);
    values.forEach((value, index) => data.setInt32(index * 4, value));
    data.setInt32(36, values.reduce((sum, value) => ((sum << 1) + value) | 0, 1234));
    return new Response(buffer);
}

test('invalid CRC responses cannot replace a working cache', async () => {
    const fetchBefore = globalThis.fetch;
    const values = [0, 1, -1234, 3, 4, 5, 6, 7, 8];
    const buffer = await crcResponse(values).arrayBuffer();
    const corrupt = buffer.slice(0);
    new DataView(corrupt).setInt32(8, 456);
    try {
        for (const response of [new Response(corrupt), new Response(buffer.slice(0, 36)), new Response(buffer, { status: 503 }), crcResponse([...values.slice(0, 8), 0])]) {
            globalThis.fetch = Object.assign(async () => response, { preconnect: fetchBefore.preconnect });
            expect(await fetchJagChecksums()).toBeNull();
        }
    } finally {
        globalThis.fetch = fetchBefore;
    }
});

test('a changed world CRC reloads game data before another login', async () => {
    const rejected = new FakeLoginStream(6);
    const client = bareClient(async () => asClientStream(rejected));
    const reloads: boolean[] = [];
    client.reloadGameCache = login => reloads.push(login);
    const fetchBefore = globalThis.fetch;
    const requests: string[] = [];
    globalThis.fetch = Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
        requests.push(String(url) + ' ' + init?.cache);
        return crcResponse([0, 1, -1234, 3, 4, 5, 6, 7, 8]);
    }, { preconnect: fetchBefore.preconnect });
    try {
        expect(client.startLogin('alice', 'secret')).toBe(true);
        await client.loginAttempt!.done;
        expect(requests).toEqual(['/crc no-store']);
        expect(reloads).toEqual([true]);
        expect(client.jagChecksum[2]).toBe(2);
        expect(rejected.closeCount).toBe(1);
    } finally {
        globalThis.fetch = fetchBefore;
    }
});

test('a rotated login key retries and settles within the same public attempt', async () => {
    const rejected = new FakeLoginStream(6);
    const result = new FakeLoginStream(5);
    const streams = [rejected, result];
    let opens = 0;
    let refreshes = 0;
    const client = bareClient(async () => asClientStream(streams[opens++]));
    const fetchBefore = globalThis.fetch;
    resetLoginKey();
    globalThis.fetch = Object.assign(async (url: RequestInfo | URL) => {
        if (url === '/crc') return crcResponse(client.jagChecksum);
        refreshes++;
        return new Response('9'.repeat(309));
    }, { preconnect: fetchBefore.preconnect });
    try {
        expect(client.startLogin('alice', 'secret')).toBe(true);
        const done = client.loginAttempt!.done;
        expect(await Promise.race([done.then(() => 'settled'), Bun.sleep(100).then(() => 'stuck')])).toBe('settled');
        expect(opens).toBe(2);
        expect(refreshes).toBe(1);
        expect(rejected.closeCount).toBe(1);
        expect(result.closeCount).toBe(1);
        expect(client.statSessionGeneration).toBe(1);
        expect(client.loginAttempt).toBeNull();
        expect(client.loginMes1).toBe('Your account is already logged in.');
    } finally {
        client.cancelLoginAttempt();
        globalThis.fetch = fetchBefore;
        resetLoginKey();
    }
});

test('world switching during CRC refresh prevents a stale frame reload', async () => {
    const rejected = new FakeLoginStream(6);
    const fetching = deferred<void>();
    const response = deferred<Response>();
    let opens = 0;
    const client = bareClient(async () => { opens++; return asClientStream(rejected); });
    let reloads = 0;
    client.reloadGameCache = () => { reloads++; };
    const fetchBefore = globalThis.fetch;
    resetLoginKey();
    globalThis.fetch = Object.assign(async () => { fetching.resolve(); return response.promise; }, { preconnect: fetchBefore.preconnect });
    try {
        expect(client.startLogin('alice', 'secret')).toBe(true);
        const done = client.loginAttempt!.done;
        await fetching.promise;
        expect(client.prepareWorldSwitch()).toBe(false);
        response.resolve(crcResponse([0, 1, -1234, 3, 4, 5, 6, 7, 8]));
        expect(await Promise.race([done.then(() => 'settled'), Bun.sleep(100).then(() => 'stuck')])).toBe('settled');
        expect(opens).toBe(1);
        expect(reloads).toBe(0);
        expect(rejected.closeCount).toBe(1);
        expect(client.prepareWorldSwitch()).toBe(true);
        expect(client.startLogin('alice', 'secret')).toBe(false);
    } finally {
        client.cancelLoginAttempt();
        globalThis.fetch = fetchBefore;
        resetLoginKey();
    }
});

test('a cancelled key refresh cannot join or retry the replacement login', async () => {
    const rejected = new FakeLoginStream(6);
    const fetching = deferred<void>();
    const response = deferred<Response>();
    const nextRead = deferred<number>();
    const next = new DeferredFirstReadStream(nextRead, 5);
    let opens = 0;
    const client = bareClient(async () => asClientStream(opens++ === 0 ? rejected : next));
    const fetchBefore = globalThis.fetch;
    resetLoginKey();
    globalThis.fetch = Object.assign(async (url: RequestInfo | URL) => {
        if (url === '/crc') return crcResponse(client.jagChecksum);
        fetching.resolve();
        return response.promise;
    }, { preconnect: fetchBefore.preconnect });
    try {
        expect(client.startLogin('alice', 'secret')).toBe(true);
        const oldDone = client.loginAttempt!.done;
        await fetching.promise;
        client.cancelLoginAttempt();
        expect(client.startLogin('bob', 'other')).toBe(true);
        const nextAttempt = client.loginAttempt!;
        response.resolve(new Response('9'.repeat(309)));
        expect(await Promise.race([oldDone.then(() => 'settled'), Bun.sleep(100).then(() => 'stuck')])).toBe('settled');
        expect(client.loginAttempt).toBe(nextAttempt);
        expect(opens).toBe(2);
        expect(client.loginUser).toBe('bob');
        nextRead.resolve(0);
        await nextAttempt.done;
        expect(client.loginAttempt).toBeNull();
    } finally {
        nextRead.resolve(0);
        client.cancelLoginAttempt();
        globalThis.fetch = fetchBefore;
        resetLoginKey();
    }
});

test('cancelling a pending socket releases the gate and closes stale work', async () => {
    const pendingOpen = deferred<ClientStream>();
    const staleStream = new FakeLoginStream(5);
    const nextStream = new FakeLoginStream(5);
    let opening = false;
    let opens = 0;
    const client = bareClient(async () => {
        opens++;
        if (opens === 1) {
            opening = true;
            return pendingOpen.promise;
        }
        return asClientStream(nextStream);
    });

    expect(client.startLogin('alice', 'secret')).toBe(true);
    const done = client.loginAttempt!.done;
    while (!opening) {
        await Bun.sleep(0);
    }
    client.cancelLoginAttempt();
    client.loginscreen = 0;
    client.loginUser = '';
    client.loginPass = '';
    expect(client.loginAttempt).toBeNull();
    expect(client.startLogin('bob', 'new secret')).toBe(true);
    const nextDone = client.loginAttempt!.done;
    pendingOpen.resolve(asClientStream(staleStream));
    await Promise.all([done, nextDone]);

    expect(staleStream.closeCount).toBe(1);
    expect(nextStream.closeCount).toBe(1);
    expect(client.loginscreen).toBe(2);
    expect(client.loginUser).toBe('bob');
    expect(client.loginPass).toBe('new secret');
    expect(client.loginMes1).toBe('Your account is already logged in.');
    expect(client.loginMes2).toBe('Try again in 60 secs...');
    expect(client.loginAttempt).toBeNull();
});

test('a cancelled read cannot consume bytes from the replacement login stream', async () => {
    const oldFirstRead = deferred<number>();
    const nextFirstRead = deferred<number>();
    const oldStream = new DeferredFirstReadStream(oldFirstRead, 5);
    const nextStream = new DeferredFirstReadStream(nextFirstRead, 5);
    const streams = [oldStream, nextStream];
    let opens = 0;
    const client = bareClient(async () => asClientStream(streams[opens++]));

    expect(client.startLogin('alice', 'secret')).toBe(true);
    const oldDone = client.loginAttempt!.done;
    while (oldStream.readCount === 0) {
        await Bun.sleep(0);
    }

    client.cancelLoginAttempt();
    expect(client.startLogin('bob', 'new secret')).toBe(true);
    const nextDone = client.loginAttempt!.done;
    while (nextStream.readCount === 0) {
        await Bun.sleep(0);
    }

    oldFirstRead.resolve(0);
    await Bun.sleep(0);
    expect(oldStream.readCount).toBe(8);
    expect(nextStream.readCount).toBe(1);

    nextFirstRead.resolve(0);
    await Promise.all([oldDone, nextDone]);
    expect(nextStream.readCount).toBe(9);
    expect(client.loginUser).toBe('bob');
    expect(client.loginMes1).toBe('Your account is already logged in.');
});

test('transport failures release the gate and show native connection feedback', async () => {
    const resultStream = new FakeLoginStream(11);
    let opens = 0;
    const client = bareClient(async () => {
        opens++;
        if (opens === 1) {
            throw new Error('synthetic connection failure');
        }
        return asClientStream(resultStream);
    });
    const originalError = console.error;
    console.error = (): void => {};
    try {
        expect(client.startLogin('alice', 'secret')).toBe(true);
        await client.loginAttempt!.done;
        expect(client.loginMes1).toBe('');
        expect(client.loginMes2).toBe('Error connecting to server.');
        expect(client.loginAttempt).toBeNull();

        expect(client.startLogin('alice', 'secret')).toBe(true);
        await client.loginAttempt!.done;
        expect(client.loginMes1).toBe('Login server rejected session.');
        expect(client.loginMes2).toBe('Please try again.');
    } finally {
        console.error = originalError;
    }
});


test('world switching blocks new login and waits for an in-flight attempt to finish', async () => {
    const firstRead = deferred<number>();
    const stream = new DeferredFirstReadStream(firstRead, 5);
    const client = bareClient(async () => asClientStream(stream));
    expect(client.startLogin('alice', 'secret')).toBe(true);
    const done = client.loginAttempt!.done;
    expect(client.prepareWorldSwitch()).toBe(false);
    expect(client.startLogin('bob', 'secret')).toBe(false);
    firstRead.resolve(0);
    await done;
    expect(client.prepareWorldSwitch()).toBe(true);
    expect(client.startLogin('bob', 'secret')).toBe(false);
    expect(stream.closeCount).toBe(1);
});

test('world switching requests server logout without dropping the game connection', () => {
    const stream = new FakeLoginStream(5);
    const client = bareClient(async () => asClientStream(stream));
    client.ingame = true;
    client.stream = asClientStream(stream);
    expect(client.prepareWorldSwitch()).toBe(false);
    expect(stream.closeCount).toBe(0);
    expect(Array.from(client.out.data.slice(0, client.out.pos))).toEqual([ClientProt.IF_BUTTON, 9, 154]);
    client.prepareWorldSwitch();
    expect(client.out.pos).toBe(3);
    client.ingame = false;
    expect(client.prepareWorldSwitch()).toBe(true);
});


test('cancelling a world switch permits a fresh manual login', async () => {
    const client = bareClient(async () => asClientStream(new FakeLoginStream(5)));
    expect(client.prepareWorldSwitch()).toBe(true);
    expect(client.startLogin('alice', 'secret')).toBe(false);
    client.cancelWorldSwitch();
    expect(client.startLogin('alice', 'secret')).toBe(true);
    await client.loginAttempt!.done;
});


test('a successful admission arriving during a world switch still requires actual logout', async () => {
    const firstRead = deferred<number>();
    const stream = new DeferredFirstReadStream(firstRead, 2);
    const client = bareClient(async () => asClientStream(stream));
    Object.assign(client, {
        in: { pos: 0 }, mouseTracking: [], chatText: [], players: [], npc: [], playerAppearanceBuffer: [],
        projectiles: new LinkList(), spotanims: new LinkList(), collision: [],
        groundObj: Array.from({ length: 4 }, () => Array.from({ length: 104 }, () => new Array(104).fill(null))),
        idkDesignColour: [], playerOp: [], playerOpPriority: [],
        validateIdkDesign: () => {}, prepareGame: () => {}
    });
    expect(client.startLogin('alice', 'secret')).toBe(true);
    const done = client.loginAttempt!.done;
    expect(client.prepareWorldSwitch()).toBe(false);
    firstRead.resolve(0);
    await done;
    expect(client.ingame).toBe(true);
    expect(client.prepareWorldSwitch()).toBe(false);
    expect(stream.closeCount).toBe(0);
    await client.logout();
    expect(stream.closeCount).toBe(1);
    expect(client.prepareWorldSwitch()).toBe(true);
    expect(client.startLogin('alice', 'secret')).toBe(false);
});

test('the in-game logout button notifies the bot before the session closes', () => {
    const client = bareClient(async () => asClientStream(new FakeLoginStream(5)));
    let requested = 0;
    client.onLogoutRequested = () => requested++;
    expect(client.clientButton({ clientCode: 205 })).toBe(true);
    expect(requested).toBe(1);
});

test('logout action works before its interface is loaded', () => {
    const client = bareClient(async () => asClientStream(new FakeLoginStream(5)));
    let requested = 0;
    Object.assign(client, {
        ingame: true,
        menuAction: [MiniMenuAction.IF_BUTTON], menuParamA: [0], menuParamB: [0], menuParamC: [2458],
        onLogoutRequested: () => requested++
    });
    client.doAction(0);
    expect(requested).toBe(1);
    expect(Array.from(client.out.data.slice(0, client.out.pos))).toEqual([ClientProt.IF_BUTTON, 9, 154]);
});

test('server socket closure after intentional logout immediately clears the player session', async () => {
    const stream = new FakeLoginStream(5);
    const client = bareClient(async () => asClientStream(stream));
    Object.assign(client, { ingame: true, players: [], stream: Object.assign(stream, { closed: true }) });
    client.requestLogout();
    let logouts = 0;
    client.logout = async () => { logouts++; client.ingame = false; };
    await client.gameLoop();
    expect(logouts).toBe(1);
    expect(client.ingame).toBe(false);
});

test('an intentional logout never enters native reconnect after the logout timer expires', async () => {
    let attempts = 0;
    const client = bareClient(async () => { attempts++; return asClientStream(new FakeLoginStream(5)); });
    client.ingame = true;
    client.requestLogout();
    Object.assign(client, { logoutTimer: 0 });
    let logouts = 0;
    client.logout = async () => { logouts++; };
    await client.lostCon();
    expect(logouts).toBe(1);
    expect(attempts).toBe(0);
});

test('a dropped socket defers to the wall when a native reconnect has no permit', async () => {
    let attempts = 0;
    const client = bareClient(async () => { attempts++; return asClientStream(new FakeLoginStream(5)); });
    client.ingame = true;
    client.allowLoginRetry = () => false;
    client.logout = async () => { client.ingame = false; };
    await client.lostCon();
    expect(client.ingame).toBe(false);
    expect(attempts).toBe(0);
});

test('a server-directed retry also waits for a new wall permit', async () => {
    let attempts = 0;
    const client = bareClient(async () => asClientStream(new FakeLoginStream(++attempts === 1 ? 1 : 5)));
    client.allowLoginRetry = () => false;
    expect(client.startLogin('alice', 'test')).toBe(true);
    await client.loginAttempt!.done;
    expect(attempts).toBe(1);
    expect(client.loginAttempt).toBeNull();
});
