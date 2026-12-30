import { describe, expect, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { ScriptRunner } from '#/bot/runtime/ScriptRunner.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { AutoRelogin, AutoReloginImpl } from '#/bot/runtime/AutoRelogin.js';
import type {
    LoginCoordination,
    LoginQueueStatus
} from '#/bot/runtime/LoginCoordination.js';

describe('AutoRelogin title-screen flag (#215)', () => {
    test('isAutoLogin mirrors setAutoLogin', () => {
        AutoRelogin.setAutoLogin(true);
        expect(AutoRelogin.isAutoLogin()).toBe(true);
        AutoRelogin.setAutoLogin(false);
        expect(AutoRelogin.isAutoLogin()).toBe(false);
    });

    test('onAutoLoginChange notifies when the flag flips', () => {
        const seen: boolean[] = [];
        const off = AutoRelogin.onAutoLoginChange(on => seen.push(on));
        AutoRelogin.setAutoLogin(true);
        AutoRelogin.setAutoLogin(true);
        AutoRelogin.setAutoLogin(false);
        off();
        AutoRelogin.setAutoLogin(true);
        expect(seen).toEqual([true, false]);
        AutoRelogin.setAutoLogin(false);
    });

    test('title screen does not auto-login when the checkbox is off and no script is running', () => {
        const original = {
            ingame: reader.ingame,
            loginMessage: reader.loginMessage,
            login: actions.login
        };
        let loginCalls = 0;
        try {
            reader.ingame = () => false;
            reader.loginMessage = () => '';
            actions.login = () => {
                loginCalls++;
                return true;
            };
            AutoRelogin.setCredentials('title-off-test', 'test');
            AutoRelogin.setAutoLogin(false);
            AutoRelogin.enable();
            BotHost.onFrame();
            BotHost.onFrame();
            expect(loginCalls).toBe(0);
        } finally {
            AutoRelogin.setAutoLogin(false);
            AutoRelogin.setCredentials('', '');
            reader.ingame = original.ingame;
            reader.loginMessage = original.loginMessage;
            actions.login = original.login;
        }
    });

    test('title screen auto-logins when the checkbox is on', () => {
        const original = {
            ingame: reader.ingame,
            loginMessage: reader.loginMessage,
            login: actions.login
        };
        let loginCalls = 0;
        try {
            reader.ingame = () => false;
            reader.loginMessage = () => '';
            actions.login = () => {
                loginCalls++;
                return true;
            };
            AutoRelogin.setCredentials('title-on-test', 'test');
            AutoRelogin.setAutoLogin(true);
            AutoRelogin.enable();
            BotHost.onFrame();
            expect(loginCalls).toBe(1);
        } finally {
            AutoRelogin.setAutoLogin(false);
            AutoRelogin.setCredentials('', '');
            reader.ingame = original.ingame;
            reader.loginMessage = original.loginMessage;
            actions.login = original.login;
        }
    });
});

describe('AutoRelogin multibox permit state', () => {
    test('tracks denial and clears before login or when its inputs are cancelled', () => {
        const original = {
            ingame: reader.ingame,
            loginMessage: reader.loginMessage,
            login: actions.login
        };
        let permitsAvailable = false;
        let loginCalls = 0;
        let queueAtLogin = true;
        let deniedStatus: LoginQueueStatus = { position: 3, total: 3 };
        let currentQueueStatus: LoginQueueStatus | null = null;
        const coordination: LoginCoordination = {
            requestPermit: () => {
                if (!permitsAvailable) {
                    currentQueueStatus = deniedStatus;
                    return false;
                }
                currentQueueStatus = null;
                return true;
            },
            queueStatus: () => currentQueueStatus,
            leaveQueue: () => {
                currentQueueStatus = null;
            },
            holdFor: () => {}
        };

        try {
            reader.ingame = () => false;
            reader.loginMessage = () => '';
            actions.login = () => {
                queueAtLogin = AutoRelogin.loginQueueStatus() !== null;
                loginCalls++;
                return true;
            };
            AutoRelogin.setCredentials('queue-state-test', 'test');
            AutoRelogin.setLoginCoordination(coordination);
            AutoRelogin.setAutoLogin(true);
            AutoRelogin.enable();

            BotHost.onFrame();
            expect(AutoRelogin.loginQueueStatus()).toEqual({ position: 3, total: 3 });
            AutoRelogin.setLoginCoordination(coordination);
            expect(AutoRelogin.loginQueueStatus()).toEqual({ position: 3, total: 3 });
            expect(loginCalls).toBe(0);

            currentQueueStatus = { position: 2, total: 2 };
            expect(AutoRelogin.loginQueueStatus()).toEqual({ position: 2, total: 2 });
            currentQueueStatus = { position: 1, total: 1 };
            expect(AutoRelogin.loginQueueStatus()).toEqual({ position: 1, total: 1 });
            permitsAvailable = true;
            BotHost.onFrame();
            expect(AutoRelogin.loginQueueStatus()).toBeNull();
            expect(queueAtLogin).toBe(false);
            expect(loginCalls).toBe(1);

            AutoRelogin.setAutoLogin(false);
            expect(AutoRelogin.loginQueueStatus()).toBeNull();
            permitsAvailable = false;
            deniedStatus = { position: 1, total: 1 };
            expect(AutoRelogin.loginNow()).toBe(false);
            expect(AutoRelogin.loginQueueStatus()).toBeNull();
            AutoRelogin.setAutoLogin(true);
            BotHost.onFrame();
            expect(AutoRelogin.loginQueueStatus()).toEqual({ position: 1, total: 1 });

            AutoRelogin.setCredentials('', '');
            expect(AutoRelogin.loginQueueStatus()).toBeNull();

            AutoRelogin.setCredentials('queue-state-test', 'test');
            BotHost.onFrame();
            expect(AutoRelogin.loginQueueStatus()).toEqual({ position: 1, total: 1 });
            AutoRelogin.setLoginCoordination(null);
            expect(currentQueueStatus).toBeNull();
            expect(AutoRelogin.loginQueueStatus()).toBeNull();

            AutoRelogin.setLoginCoordination(coordination);
            BotHost.onFrame();
            expect(AutoRelogin.loginQueueStatus()).toEqual({ position: 1, total: 1 });
            reader.ingame = () => true;
            BotHost.onFrame();
            expect(AutoRelogin.loginQueueStatus()).toBeNull();
        } finally {
            AutoRelogin.setAutoLogin(false);
            AutoRelogin.setCredentials('', '');
            AutoRelogin.setLoginCoordination(null);
            reader.ingame = original.ingame;
            reader.loginMessage = original.loginMessage;
            actions.login = original.login;
        }
    });
});


test('shutdown stops script and checkbox reconnects until explicitly cancelled', () => {
    const relogin = new AutoReloginImpl();
    const originalState = Object.getOwnPropertyDescriptor(ScriptRunner, 'state');
    Object.defineProperty(ScriptRunner, 'state', { configurable: true, value: 'running' });
    const original = { ingame: reader.ingame, login: actions.login, addFrameListener: BotHost.addFrameListener };
    let frame = (): void => {};
    let attempts = 0;
    try {
        BotHost.addFrameListener = listener => { frame = listener; return () => {}; };
        reader.ingame = () => false;
        actions.login = () => { attempts++; return true; };
        relogin.setCredentials('switch-test', 'test');
        relogin.enable(true);
        frame();
        expect(attempts).toBe(1);
        relogin.shutdown();
        relogin.setAutoLogin(true);
        relogin.enable(true);
        frame();
        expect(relogin.loginNow()).toBe(false);
        expect(relogin.isAutoLogin()).toBe(false);
        expect(attempts).toBe(1);
        Object.defineProperty(ScriptRunner, 'state', { configurable: true, value: 'idle' });
        relogin.cancelWorldSwitch();
        frame();
        expect(attempts).toBe(1);
        expect(relogin.isAutoLogin()).toBe(false);
        expect(relogin.loginNow()).toBe(true);
        expect(attempts).toBe(2);
    } finally {
        relogin.setCredentials('', '');
        if (originalState) Object.defineProperty(ScriptRunner, 'state', originalState);
        else Reflect.deleteProperty(ScriptRunner, 'state');
        reader.ingame = original.ingame;
        actions.login = original.login;
        BotHost.addFrameListener = original.addFrameListener;
    }
});

test('intentional logout stops the script and reconnect loop until explicitly enabled', () => {
    const relogin = new AutoReloginImpl();
    const original = { ingame: reader.ingame, login: actions.login, loginMessage: reader.loginMessage, addFrameListener: BotHost.addFrameListener };
    const stop = spyOn(ScriptRunner, 'stop');
    let frame = (): void => {};
    let attempts = 0;
    try {
        BotHost.addFrameListener = listener => { frame = listener; return () => {}; };
        reader.ingame = () => false;
        reader.loginMessage = () => '';
        actions.login = () => { attempts++; return true; };
        relogin.setCredentials('logout-test', 'test');
        relogin.enable(true);
        relogin.logoutRequested();
        frame();
        expect(stop).toHaveBeenCalledWith('Logout');
        expect(attempts).toBe(0);
        expect(relogin.isAutoLogin()).toBe(false);
        expect(relogin.loginQueueStatus()).toBeNull();
        relogin.setAutoLogin(true);
        frame();
        expect(attempts).toBe(1);
    } finally {
        relogin.setCredentials('', '');
        reader.ingame = original.ingame;
        reader.loginMessage = original.loginMessage;
        actions.login = original.login;
        BotHost.addFrameListener = original.addFrameListener;
        stop.mockRestore();
    }
});

test.each([
    { message: 'Login attempts exceeded.', wait: 65_000, shared: true },
    { message: 'Your account is already logged in.', wait: 60_000, shared: false },
    { message: 'The server is being updated.', wait: 60_000, shared: true }
])('auto-login respects $message once per response, then resumes the paused script', ({ message, wait, shared }) => {
    let now = 0;
    let online = true;
    let reply = '';
    let attempts = 0;
    let permits = 0;
    let busy = false;
    const holds: number[] = [];
    const relogin = new AutoReloginImpl();
    const originalState = Object.getOwnPropertyDescriptor(ScriptRunner, 'state');
    Object.defineProperty(ScriptRunner, 'state', { configurable: true, value: 'running' });
    const spies = [
        spyOn(performance, 'now').mockImplementation(() => now),
        spyOn(reader, 'ingame').mockImplementation(() => online),
        spyOn(reader, 'sceneState').mockReturnValue(2),
        spyOn(reader, 'loginMessage').mockImplementation(() => reply),
        spyOn(reader, 'loginBusy').mockImplementation(() => busy),
        spyOn(actions, 'login').mockImplementation(() => { attempts++; reply = ''; return true; }),
        spyOn(ScriptRunner, 'pause').mockImplementation(() => {}),
        spyOn(ScriptRunner, 'resume').mockImplementation(() => {})
    ];
    try {
        relogin.setLoginCoordination({
            requestPermit: () => { permits++; return true; },
            queueStatus: () => null, leaveQueue: () => {}, holdFor: ms => holds.push(ms)
        });
        relogin.setCredentials('reconnect', 'test');
        const frame = () => relogin['onFrame']();
        frame();
        online = false;
        frame();
        expect(relogin.isPausedForReconnect()).toBe(true);
        now = 6000;
        frame();
        reply = message;
        frame();
        now += wait - 1;
        frame();
        expect(attempts).toBe(1);
        expect(holds).toEqual(shared ? [wait] : []);
        now++;
        busy = true;
        frame();
        expect(permits).toBe(1);
        busy = false;
        frame();
        expect(attempts).toBe(2);
        online = true;
        frame();
        frame();
        expect(ScriptRunner.resume).toHaveBeenCalledTimes(1);
    } finally {
        relogin.setCredentials('', '');
        for (const spy of spies) spy.mockRestore();
        if (originalState) Object.defineProperty(ScriptRunner, 'state', originalState);
        else Reflect.deleteProperty(ScriptRunner, 'state');
    }
});

test('native throttle delays the wall once and repeated penalties stay local to that slot', () => {
    let now = 0;
    let online = true;
    let response = '';
    const holds: number[] = [];
    const relogin = new AutoReloginImpl();
    const spies = [
        spyOn(performance, 'now').mockImplementation(() => now),
        spyOn(reader, 'ingame').mockImplementation(() => online),
        spyOn(reader, 'loginMessage').mockImplementation(() => response),
        spyOn(actions, 'login').mockReturnValue(true)
    ];
    try {
        relogin.setLoginCoordination({
            requestPermit: () => true, queueStatus: () => null, leaveQueue: () => {}, holdFor: ms => holds.push(ms)
        });
        relogin.setCredentials('reconnect', 'test');
        relogin.setAutoLogin(true);
        const frame = () => relogin['onFrame']();
        frame();
        online = false;
        response = 'Login attempts exceeded.';
        frame();
        now += 64_999;
        frame();
        expect(actions.login).not.toHaveBeenCalled();
        now++;
        frame();
        frame();
        expect(holds).toEqual([65_000, 65_000]);
        now += 65_000;
        frame();
        expect(actions.login).toHaveBeenCalledTimes(1);
        now += 45_000;
        frame();
        expect(actions.login).toHaveBeenCalledTimes(2);
    } finally {
        relogin.setCredentials('', '');
        for (const spy of spies) spy.mockRestore();
    }
});

test('NextGen waits for the game server before queueing and backs off after a full retry cycle', async () => {
    let available = false;
    let probes = 0;
    const relogin = new AutoReloginImpl(async () => { probes++; return available; });
    const clock = spyOn(performance, 'now').mockReturnValue(0);
    const login = spyOn(actions, 'login').mockReturnValue(true);
    const ingame = spyOn(reader, 'ingame').mockReturnValue(false);
    const message = spyOn(reader, 'loginMessage').mockReturnValue('');
    let permits = 0;
    relogin.setLoginCoordination({
        requestPermit: () => { permits++; return true; },
        queueStatus: () => null, leaveQueue: () => {}, holdFor: () => {}
    });
    const run = async (now: number) => {
        clock.mockReturnValue(now);
        relogin['onFrame']();
        await Bun.sleep(0);
        relogin['onFrame']();
    };
    try {
        relogin.setCredentials('fixture', 'test');
        relogin.setAutoLogin(true);
        await run(0);
        await run(9000);
        expect(probes).toBe(1);
        expect(permits).toBe(0);
        expect(login).not.toHaveBeenCalled();
        available = true;
        for (let n = 0; n < 15; n++) await run(15000 + n * 9000);
        expect(login).toHaveBeenCalledTimes(15);
        await run(150000);
        await run(150001);
        await run(300000);
        expect(login).toHaveBeenCalledTimes(15);
        await run(450000);
        expect(login).toHaveBeenCalledTimes(16);
    } finally {
        relogin.shutdown();
        relogin.setCredentials('', '');
        clock.mockRestore();
        login.mockRestore();
        ingame.mockRestore();
        message.mockRestore();
    }
});
