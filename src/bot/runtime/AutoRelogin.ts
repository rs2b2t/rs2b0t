import { actions, reader } from '../adapter/ClientAdapter.js';
import { BotHost } from './BotHost.js';
import { Credentials } from './Credentials.js';
import { LoginBackoff, RATE_LIMIT_FIRST_MS } from './LoginBackoff.js';
import type {
    LoginCoordination,
    LoginQueueStatus
} from './LoginCoordination.js';
import { ScriptRunner } from './ScriptRunner.js';

const FIRST_RETRY_MS = 6000;
const RECONNECT_INTERVAL_MS = 9000;
const BUSY_RETRY_MS = 250;
const MAX_ATTEMPTS = 15;

export async function nextgenOnline(): Promise<boolean> {
    const response = await fetch('/crc0', { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(4000) });
    return response.ok && (await response.arrayBuffer()).byteLength === 40;
}

export class AutoReloginImpl {
    private probing = false;
    private readyUntil = 0;
    private offline = false;

    constructor(private readonly probe = process.env.RS2B0T_NEXTGEN_WALL ? nextgenOnline : undefined) {}

    private async checkConnection(probe: () => Promise<boolean>): Promise<void> {
        this.probing = true;
        const ready = await probe().catch(() => false);
        this.probing = false;
        if (!this.reconnecting || this.shuttingDown) return;
        if (ready) {
            this.readyUntil = performance.now() + 5000;
            if (this.offline) this.log('info', 'NextGen connection restored');
        } else {
            this.cancelQueuedLogin();
            this.nextAttemptAt = performance.now() + 15000;
            if (!this.offline) this.log('warn', 'NextGen unavailable. Waiting for the game server before retrying.');
        }
        this.offline = !ready;
    }

    private shuttingDown = false;
    private enabled = false;
    private autoLogin = false;
    private autoLoginListeners = new Set<(on: boolean) => void>();

    private wasIngame = false;
    private reconnecting = false;
    private wePaused = false;
    private attempts = 0;
    private nextAttemptAt = 0;
    private nextQueueLogAt = 0;
    private backoff = new LoginBackoff();
    private delayedAttempt = 0;
    private coordination: LoginCoordination | null = null;

    private reconnectOnce = false;

    enable(autoLogin = false, reconnectOnce = false): void {
        if (this.shuttingDown) return;
        this.reconnectOnce ||= reconnectOnce;
        // Notify UI even when already enabled, Multibox / URL may arm after the panel paints (#215).
        if (autoLogin && !this.autoLogin) {
            this.setAutoLogin(true);
        }
        if (this.enabled) {
            return;
        }
        this.enabled = true;
        BotHost.addFrameListener(() => this.onFrame());
    }

    cancelWorldSwitch(): void {
        this.shuttingDown = false;
        this.wasIngame = false;
        this.clearReconnect();
    }

    logoutRequested(): void {
        ScriptRunner.stop('Logout');
        this.setAutoLogin(false);
        this.wasIngame = false;
        this.clearReconnect();
    }

    shutdown(): void {
        this.shuttingDown = true;
        this.setAutoLogin(false);
        this.clearReconnect();
    }

    setAutoLogin(on: boolean): void {
        if (on && this.shuttingDown) return;
        if (!on) this.reconnectOnce = false;
        const was = this.autoLogin;
        this.autoLogin = on;
        // Title checkbox off stops title-only reconnects; a running or paused script still reconnects via scriptActive(), so don't clear that mid-flight (#215).
        if (!on && !this.scriptActive()) {
            this.clearReconnect();
        }
        if (was !== on) {
            for (const cb of this.autoLoginListeners) {
                cb(on);
            }
        }
    }

    /** Whether title-screen auto-login is armed (UI should mirror this). */
    isAutoLogin(): boolean {
        return this.autoLogin;
    }

    /** Keep the Global checkbox in sync when Multibox / URL / console arms the flag. */
    onAutoLoginChange(cb: (on: boolean) => void): () => void {
        this.autoLoginListeners.add(cb);
        return () => {
            this.autoLoginListeners.delete(cb);
        };
    }

    private clearReconnect(): void {
        this.reconnecting = false;
        this.wePaused = false;
        this.cancelQueuedLogin();
        this.attempts = 0;
        this.nextAttemptAt = 0;
        this.delayedAttempt = 0;
        this.backoff.reset();
    }

    /** Live FIFO position while waiting for the shared multibox login permit. */
    loginQueueStatus(): LoginQueueStatus | null {
        return this.coordination?.queueStatus() ?? null;
    }

    setLoginCoordination(coordination: LoginCoordination | null): void {
        if (coordination === this.coordination) {
            return;
        }
        this.cancelQueuedLogin();
        this.coordination = coordination;
    }

    setCredentials(username: string, password: string): void {
        if (username.length > 0) {
            Credentials.save(username, password);
        } else {
            Credentials.clear();
            this.cancelQueuedLogin();
        }
    }

    allowNativeRetry(): boolean {
        if (this.shuttingDown) return false;
        if (!this.coordination || this.coordination.requestPermit()) return true;
        this.cancelQueuedLogin();
        return false;
    }

    loginNow(): boolean {
        if (this.shuttingDown) return false;
        const c = Credentials.get();
        if (!c || reader.ingame() || reader.loginBusy()) {
            return false;
        }
        if (this.coordination !== null) {
            const wasQueued = this.coordination.queueStatus() !== null;
            if (!this.coordination.requestPermit()) {
                if (!wasQueued) {
                    this.coordination.leaveQueue();
                }
                return false;
            }
        }
        return actions.login(c.username, c.password);
    }

    private cancelQueuedLogin(): void {
        this.nextQueueLogAt = 0;
        this.coordination?.leaveQueue();
    }

    isPausedForReconnect(): boolean {
        return this.wePaused;
    }

    private scriptActive(): boolean {
        const state = ScriptRunner.state;
        return state === 'running' || state === 'paused';
    }

    private log(level: 'info' | 'warn' | 'error', msg: string): void {
        ScriptRunner.ctx?.addLog(level, msg);
        if (!ScriptRunner.ctx) {
            console.log(`[rs2b0t] ${msg}`);
        }
    }

    private onFrame(): void {
        if (this.shuttingDown) return;
        if (reader.ingame()) {
            this.reconnectOnce = false;
            this.cancelQueuedLogin();
            const live = actions.loginCredentials();
            if (live.username.length > 0) {
                this.setCredentials(live.username, live.password);
            }

            if (this.reconnecting && reader.sceneState() === 2) {
                this.log('info', `auto-relogin: back ingame as '${live.username}' after ${this.attempts} attempt(s)`);
                if (this.wePaused) {
                    ScriptRunner.resume();
                }
                this.reconnecting = false;
                this.wePaused = false;
                this.attempts = 0;
                this.backoff.reset();
                this.delayedAttempt = 0;
            }

            this.wasIngame = true;
            return;
        }

        const c = Credentials.get();
        // Why: title-screen auto-login is checkbox-only, and a running or paused script still reconnects after a disconnect so unattended scripts survive a DC (#215).
        // Why: mid-reconnect must not keep logging in once the script is stopped and the checkbox is off, which read as "cannot turn off autologin" in Multibox.
        const wantLogin = c !== null && (this.reconnectOnce || this.autoLogin || this.scriptActive());

        const loginMessage = reader.loginMessage();
        const rateLimited = loginMessage.startsWith('Login attempts exceeded') || loginMessage.startsWith('Login limit exceeded');
        const alreadyOnline = loginMessage.startsWith('Your account is already logged in');
        const updating = loginMessage.startsWith('The server is being updated');
        if (this.wasIngame) {
            this.wasIngame = false;
            if (wantLogin) {
                this.reconnecting = true;
                this.attempts = rateLimited || alreadyOnline || updating ? 1 : 0;
                this.delayedAttempt = 0;
                this.nextAttemptAt = performance.now() + FIRST_RETRY_MS;
                if (ScriptRunner.state === 'running') {
                    ScriptRunner.pause();
                    this.wePaused = true;
                }
                this.log('warn', `disconnected — logging back in as '${c?.username}'`);
            }
        } else if (wantLogin && !this.reconnecting) {
            this.reconnecting = true;
            this.attempts = 0;
            this.nextAttemptAt = performance.now();
        } else if (this.reconnecting && !wantLogin) {
            this.clearReconnect();
            return;
        }

        if (!this.reconnecting || !c) {
            this.cancelQueuedLogin();
            return;
        }

        if (this.attempts > 0 && this.delayedAttempt !== this.attempts && (rateLimited || alreadyOnline || updating)) {
            this.delayedAttempt = this.attempts;
            const holdMs = rateLimited ? this.backoff.next() : 60_000;
            this.nextAttemptAt = performance.now() + holdMs;
            this.cancelQueuedLogin();
            if (!alreadyOnline) this.coordination?.holdFor(Math.min(holdMs, RATE_LIMIT_FIRST_MS));
            this.log('warn', `auto-login: ${loginMessage.split('\n')[0]} Waiting ${Math.round(holdMs / 1000)}s`);
        }

        if (performance.now() < this.nextAttemptAt || reader.loginBusy()) return;

        if (this.attempts >= MAX_ATTEMPTS) {
            this.log('warn', `auto-login: ${MAX_ATTEMPTS} attempts failed, retrying in 5 minutes`);
            this.cancelQueuedLogin();
            this.attempts = 0;
            this.delayedAttempt = 0;
            this.nextAttemptAt = performance.now() + 300_000;
            return;
        }

        if (this.probe && performance.now() >= this.readyUntil) {
            if (!this.probing) void this.checkConnection(this.probe);
            return;
        }

        if (this.coordination && !this.coordination.requestPermit()) {
            const now = performance.now();
            if (now >= this.nextQueueLogAt) {
                const queue = this.loginQueueStatus();
                this.log('info', `auto-login: queued by multibox login coordinator${queue ? ` (${queue.position} of ${queue.total})` : ''}`);
                this.nextQueueLogAt = now + 30_000;
            }
            return;
        }
        this.nextQueueLogAt = 0;

        if (!actions.login(c.username, c.password)) {
            this.nextAttemptAt = performance.now() + BUSY_RETRY_MS;
            return;
        }

        this.attempts++;
        this.nextAttemptAt = performance.now() + RECONNECT_INTERVAL_MS;
        this.log('info', `auto-login: attempt ${this.attempts}/${MAX_ATTEMPTS} as '${c.username}'`);
    }
}

export const AutoRelogin = new AutoReloginImpl();
