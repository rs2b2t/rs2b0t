import { botFrameUrl, type WorldNumber } from '../../client/config/worlds.js';
import { NEXTGEN, supportsWorldRouting } from '../../client/config/target.js';
import type { Account, RenderMode, SlotHandle, SlotOps, SlotStatus } from './types.js';
import type { ArmourTrip, ArmourTripStatus } from '../runtime/WorldSwitch.js';
import type { LoginCoordination } from '../runtime/LoginCoordination.js';
import type { RosterClient } from './RosterTypes.js';
import { paintThumbnail } from './ThumbnailPainter.js';

const LOGICAL_W = 1100;
const LOGICAL_H = 620;

// Must match multibox.html: #mbx-rail width and .mbx-clip size.
const RAIL_W = 264;
const TILE_W = 236;
const TILE_H = 155;

// bot.html uses [game-wrap | 8px gap | 330px panel] inside the 1100x620 client.
// game-stage is the largest centered 765:503 box in game-wrap.
const PANEL_W = 330;
const ROOT_GAP = 8;
const STAGE_W = 765;
const STAGE_H = 503;
const WRAP_W = LOGICAL_W - PANEL_W - ROOT_GAP;
const STAGE_K = Math.min(WRAP_W / STAGE_W, LOGICAL_H / STAGE_H);
const GAME_W = STAGE_W * STAGE_K;
const GAME_H = STAGE_H * STAGE_K;
const GAME_X = (WRAP_W - GAME_W) / 2;
const GAME_Y = (LOGICAL_H - GAME_H) / 2;

// Cover-fit the game region into a rail tile from the top-left origin.
const CROP_K = Math.max(TILE_W / GAME_W, TILE_H / GAME_H);
const CROP_TX = TILE_W / 2 - (GAME_X + GAME_W / 2) * CROP_K;
const CROP_TY = TILE_H / 2 - (GAME_Y + GAME_H / 2) * CROP_K;
const CROP_TRANSFORM = `translate(${CROP_TX}px, ${CROP_TY}px) scale(${CROP_K})`;

// docs/reference/multibox.md#slots
// Rail (background) slots paint at ~1fps while the focused slot draws every frame.
// Why: many bots stay cheap on a laptop, and setting it per-iframe leaves the standalone client its own RenderGate default.
const RAIL_BACKGROUND_INTERVAL_MS = 1000;
const MIRROR_INTERVAL_MS = 1000;

function railWidth(): number {
    return document.getElementById('mbx-rail')?.offsetWidth ?? RAIL_W;
}

interface Lcb {
    roster?: RosterClient | null;
    readonly world: WorldNumber | null;
    prepareWorldSwitch(): boolean;
    cancelWorldSwitch(): void;
    client: { constructor: { loopCycle: number } };
    reader: { ingame(): boolean; localPlayerName(): string | null };
    renderGate: { drawn: number; backgroundIntervalMs: number };
    runner: { state: string; meta: { name: string } | null };
    setRenderMode(mode: RenderMode): void;
    startSelectedScript(): void;
    stopScript(): void;
    setRendererEnabled(enabled: boolean): void;
    setCredentials(u: string, p: string): void;
    setAutoLogin(on: boolean): void;
    setLoginCoordination(coordination: LoginCoordination | null): void;
}
interface LcbWindow extends Window { rs2b0t?: Lcb; }

class FrameStartupQueue {
    private active = 0;
    private waiting = new Set<() => void>();

    constructor(private limit: number) {}

    enqueue(start: () => void): () => void {
        let running = false;
        const admit = (): void => {
            running = true;
            this.active++;
            start();
        };
        this.waiting.add(admit);
        this.advance();
        return () => {
            this.waiting.delete(admit);
            if (!running) return;
            running = false;
            this.active--;
            this.advance();
        };
    }

    private advance(): void {
        const next = this.waiting.values().next().value;
        if (this.active >= this.limit || !next) return;
        this.waiting.delete(next);
        next();
    }
}

class DomSlotHandle implements SlotHandle {
    readonly el: HTMLDivElement;

    private scaler: HTMLDivElement;
    private iframe: HTMLIFrameElement;
    private mirror: HTMLCanvasElement;
    private readonly mirrorStart: number;
    private mirrorTimer?: number;
    private win: LcbWindow | null = null;
    private pending: Array<(l: Lcb) => void> | null = [];
    private destroyed = false;
    private cancelStartup: () => void = () => {};
    private mode: RenderMode = 'background';
    private onResize = (): void => this.applyLayout();

    private trip?: {
        home: WorldNumber;
        script: string;
        phase: ArmourTripStatus;
        resume: boolean;
        purchased?: boolean;
        reason?: string;
        overrides: [string, string][];
    };

    constructor(private account: Account, private worldRouting: boolean, private startups: FrameStartupQueue,
        private switchWorld?: (world: WorldNumber) => Promise<void>) {
        this.el = document.createElement('div');
        this.el.className = 'mbx-slot';
        this.el.draggable = true;
        if (!worldRouting) this.el.dataset.localEngine = 'true';

        const cap = document.createElement('div');
        cap.className = 'mbx-cap';
        const dot = document.createElement('span');
        dot.className = 'mbx-dot';
        const name = document.createElement('span');
        name.className = 'mbx-name';
        name.textContent = account.username;
        const close = document.createElement('button');
        close.className = 'mbx-close';
        close.type = 'button';
        close.title = 'remove bot';
        close.textContent = '✕';
        cap.append(dot, name, close);

        const controls = document.createElement('div');
        controls.className = 'mbx-world-controls';
        const select = document.createElement('select');
        select.className = 'mbx-world-select';
        select.setAttribute('aria-label', `World for ${account.username}`);
        for (const world of [1, 2, 3]) {
            const option = document.createElement('option');
            option.value = String(world);
            option.textContent = `World ${world}`;
            select.appendChild(option);
        }
        select.value = String(account.world ?? 1);
        const change = document.createElement('button');
        change.className = 'mbx-world-switch';
        change.type = 'button';
        change.textContent = 'Switch';
        select.addEventListener('change', () => {
            if (select.disabled) return;
            change.disabled = select.value === (select.dataset.worldState?.split(':')[0] ?? String(this.account.world ?? 1));
        });
        const cancel = document.createElement('button');
        cancel.className = 'mbx-world-cancel';
        cancel.type = 'button';
        cancel.textContent = 'Cancel';
        cancel.hidden = true;
        controls.append(select, change, cancel);
        const scriptStatus = document.createElement('div');
        scriptStatus.className = 'mbx-script-status';
        scriptStatus.setAttribute('aria-live', 'polite');

        const body = document.createElement('div');
        body.className = 'mbx-body';
        const clip = document.createElement('div');
        clip.className = 'mbx-clip';
        this.scaler = document.createElement('div');
        this.scaler.className = 'mbx-scaler';
        this.iframe = this.createFrame();
        this.scaler.appendChild(this.iframe);
        clip.appendChild(this.scaler);

        // The focused bot's live iframe is lifted over the main pane, so its rail
        // tile mirrors that canvas instead, every bot stays visible in the rail.
        this.mirror = document.createElement('canvas');
        this.mirror.className = 'mbx-mirror';
        this.mirror.width = TILE_W;
        this.mirror.height = TILE_H;

        // An iframe swallows clicks, so the rail would never see them; this overlay
        // sits above it and lets a tile click switch which bot is active.
        const hit = document.createElement('div');
        hit.className = 'mbx-hit';

        body.append(clip, this.mirror, hit);
        this.el.append(cap);
        if (worldRouting) this.el.append(controls);
        this.el.append(scriptStatus, body);
        this.mirrorStart = performance.now();
        this.applyLayout();
    }

    reloadWorld(world: WorldNumber): void {
        if (this.destroyed || !this.worldRouting) return;
        if (this.trip?.phase !== 'switching') this.trip = undefined;
        this.cancelStartup();
        const frame = this.createFrame();
        this.win = null;
        this.pending = [];
        this.iframe.replaceWith(frame);
        this.iframe = frame;
        this.account = { ...this.account, world };
        this.startFrame(true);
    }

    private createFrame(): HTMLIFrameElement {
        const frame = document.createElement('iframe');
        frame.className = 'mbx-frame';
        frame.title = this.account.username;
        if (this.worldRouting && this.switchWorld) {
            const armourTrip: ArmourTrip = {
                status: () => this.trip?.phase ?? 'home',
                visit: () => frame === this.iframe && this.visitMarket(),
                returnHome: (success, reason) => frame === this.iframe && this.returnFromMarket(success, reason),
                failureReason: () => this.trip?.reason,
                clearFailure: () => {
                    if (frame === this.iframe && this.trip?.phase === 'failed') this.trip = undefined;
                }
            };
            Object.assign(frame, { armourTrip });
        }
        return frame;
    }

    private visitMarket(): boolean {
        const { world, scriptName, scriptState } = this.status();
        if (this.destroyed || this.trip || !world || world === 1 || scriptState !== 'running' ||
            (scriptName !== 'JiveDragons' && scriptName !== 'ClueSolver' && scriptName !== 'AutoGatherer' && scriptName !== 'AccountLeveler' && scriptName !== 'AIOQuester')) return false;
        const scriptPrefix = scriptName.toLowerCase() + '.';
        const overrides = [...new URLSearchParams(this.win?.location.search)].filter(([key]) =>
            key.toLowerCase().startsWith(scriptPrefix) || key.toLowerCase().startsWith('global.'));
        this.trip = { home: world, script: scriptName, phase: 'home', resume: true, overrides };
        void this.switchForTrip(1, 'shopping');
        return true;
    }

    private returnFromMarket(success: boolean, reason?: string): boolean {
        const trip = this.trip;
        const { world, scriptName, scriptState } = this.status();
        if (!trip || this.destroyed || world !== 1 || scriptState !== 'running' || scriptName !== trip.script) return false;
        if (trip.phase !== 'shopping' && trip.phase !== 'return-pending') return false;
        if (trip.purchased === undefined) {
            trip.purchased = success;
            trip.reason = success ? undefined : reason;
        }
        void this.switchForTrip(trip.home, trip.purchased ? 'home' : 'failed');
        return true;
    }

    private async switchForTrip(world: WorldNumber, next: ArmourTripStatus): Promise<void> {
        const trip = this.trip!;
        trip.phase = 'switching';
        trip.resume = true;
        try {
            await this.switchWorld!(world);
        } catch (error) {
            if (this.trip === trip) {
                trip.phase = world === 1 ? 'failed' : 'return-pending';
                if (world === 1) trip.reason = error instanceof Error ? error.message : String(error);
            }
            return;
        }
        if (this.destroyed || this.trip !== trip) return;
        trip.phase = next;
        this.whenReady(l => {
            if (this.trip !== trip) return;
            if (next === 'home') this.trip = undefined;
            if (trip.resume && l.roster?.selectedScript() === trip.script) l.startSelectedScript();
        });
    }

    startFrame(switching = false): void {
        const frame = this.iframe;
        const wall = new URL(location.href);
        if (!this.worldRouting) wall.searchParams.delete('world');
        const url = botFrameUrl(wall, this.account.username, this.worldRouting ? this.account.world : undefined);
        if (NEXTGEN) url.searchParams.delete('nodeid');
        if (switching) url.searchParams.set('autologin', '0');
        for (const [key, value] of this.trip?.overrides ?? []) url.searchParams.append(key, value);
        this.el.dataset.startup = 'Queued to load';
        let timeout: number;
        let pollTimer: number;
        let released = false;
        const finish = (): void => {
            released = true;
            if (this.win) window.clearTimeout(timeout);
            frame.removeEventListener('mbx-client-initialized', finish);
            frame.removeEventListener('error', finish);
            delete this.el.dataset.startup;
            release();
        };
        const poll = (atDeadline = false): void => {
            if (this.win) return;
            const w = frame.contentWindow as LcbWindow | null;
            let bridge: Lcb | undefined;
            try {
                bridge = w?.rs2b0t;
            } catch {
                bridge = undefined;
            }
            if (bridge) {
                this.win = w;
                if (released) window.clearTimeout(timeout);
                const flush = this.pending ?? [];
                this.pending = [];
                for (const fn of flush) fn(bridge);
            } else if (atDeadline) {
                this.el.dataset.startup = 'Startup timed out';
                this.pending = null;
            } else {
                pollTimer = window.setTimeout(poll, 50);
            }
        };
        const release = this.startups.enqueue(() => {
            this.el.dataset.startup = 'Loading';
            frame.addEventListener('mbx-client-initialized', finish);
            frame.addEventListener('error', finish);
            timeout = window.setTimeout(() => {
                window.clearTimeout(pollTimer);
                finish();
                poll(true);
            }, 180_000);
            frame.src = url.href;
            poll();
        });
        this.cancelStartup = () => {
            window.clearTimeout(timeout);
            window.clearTimeout(pollTimer);
            finish();
        };
    }

    cancelWorldSwitch(): void {
        if (!this.worldRouting) return;
        this.whenReady(l => l.cancelWorldSwitch());
    }

    prepareWorldSwitch(): boolean {
        if (!this.worldRouting) return false;
        if (!this.win?.rs2b0t) {
            return false;
        }
        return this.win.rs2b0t.prepareWorldSwitch();
    }

    setRenderMode(mode: RenderMode): void {
        if (!this.destroyed && mode === 'focused' && this.mode !== 'focused') {
            const elapsed = Math.floor(performance.now() - this.mirrorStart);
            this.mirrorTimer = window.setTimeout(() => {
                this.mirrorTimer = window.setInterval(this.paintMirror, MIRROR_INTERVAL_MS);
                this.paintMirror();
            }, MIRROR_INTERVAL_MS - elapsed % MIRROR_INTERVAL_MS);
        } else if (mode !== 'focused' && this.mode === 'focused') {
            window.clearTimeout(this.mirrorTimer);
        }
        this.mode = mode;
        this.whenReady(l => {
            l.renderGate.backgroundIntervalMs = RAIL_BACKGROUND_INTERVAL_MS;
            l.setRenderMode(mode);
        });
        this.applyLayout();
    }

    roster(): RosterClient | null {
        return this.destroyed ? null : this.win?.rs2b0t?.roster ?? null;
    }

    startScript(): void {
        this.whenReady(l => l.startSelectedScript());
    }

    stopScript(): void {
        if (this.trip) this.trip.resume = false;
        this.whenReady(l => l.stopScript());
    }

    setRendererEnabled(enabled: boolean): void {
        this.whenReady(l => l.setRendererEnabled(enabled));
    }

    setCredentials(u: string, p: string): void {
        this.whenReady(l => l.setCredentials(u, p));
    }

    setAutoLogin(on: boolean): void {
        this.whenReady(l => l.setAutoLogin(on));
    }

    setLoginCoordination(coordination: LoginCoordination | null): void {
        this.whenReady(l => l.setLoginCoordination(coordination));
    }

    status(): SlotStatus {
        const l = this.win?.rs2b0t;
        if (!l) {
            return { ready: false, startupFailed: this.pending === null || this.win !== null, ingame: false, world: null, player: null, loopCycle: 0, drawn: 0, scriptState: 'idle', scriptName: null };
        }
        const ingame = l.reader.ingame();
        const world = ingame && (l.world === 1 || l.world === 2 || l.world === 3) ? l.world : null;
        return { ready: true, ingame, world, player: l.reader.localPlayerName(), loopCycle: l.client.constructor.loopCycle, drawn: l.renderGate.drawn, scriptState: l.runner.state, scriptName: l.runner.meta?.name ?? null };
    }

    destroy(): void {
        this.destroyed = true;
        this.cancelStartup();
        window.clearTimeout(this.mirrorTimer);
        window.removeEventListener('resize', this.onResize);
        this.el.remove();
    }

    private paintMirror = (): void => {
        if (this.mode !== 'focused' || railWidth() === 0) {
            return;
        }
        const doc = this.iframe.contentDocument;
        const game = doc?.getElementById('canvas') as HTMLCanvasElement | null;
        const overlay = doc?.getElementById('overlay') as HTMLCanvasElement | null;
        paintThumbnail(this.mirror.getContext('2d')!, game, overlay, TILE_W, TILE_H);
    };

    private whenReady(fn: (l: Lcb) => void): void {
        if (this.win?.rs2b0t) {
            fn(this.win.rs2b0t);
        } else {
            this.pending?.push(fn);
        }
    }

    private applyLayout(): void {
        const focused = this.mode === 'focused';
        this.el.classList.toggle('is-focused', focused);
        if (focused) {
            // Fill the main pane (viewport minus the rail): contain-fit keeps the 1100×620 client visible, letterboxing empty space.
            // Why: map-picker chrome must fit inside the 620px client, see WorldMapPicker.
            const mainW = window.innerWidth - railWidth();
            const mainH = window.innerHeight;
            const k = Math.min(mainW / LOGICAL_W, mainH / LOGICAL_H);
            const dx = (mainW - LOGICAL_W * k) / 2;
            const dy = (mainH - LOGICAL_H * k) / 2;
            this.scaler.style.transform = `translate(${dx}px, ${dy}px) scale(${k})`;
            window.addEventListener('resize', this.onResize);
        } else {
            // rail thumbnail: crop the client to the game viewport alone
            this.scaler.style.transform = CROP_TRANSFORM;
            window.removeEventListener('resize', this.onResize);
        }
    }
}

function flexOrder(el: HTMLElement): number {
    const order = Number.parseInt(el.style.order, 10);
    return Number.isFinite(order) ? order : 0;
}

/**
 * Return rail slots in their visual flex order.
 * Why: their DOM order stays fixed because moving an iframe ancestor reloads its browsing context in Firefox.
 */
export function orderedSlotElements(root: ParentNode): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>('.mbx-slot')).sort((a, b) => flexOrder(a) - flexOrder(b));
}

export class DomSlotOps implements SlotOps {
    private startups: FrameStartupQueue;
    constructor(private railEl: HTMLElement, private beforeEl: HTMLElement, private worldRouting = supportsWorldRouting(), parallelism = 4) {
        this.startups = new FrameStartupQueue(parallelism);
    }

    spawn(account: Account, switchWorld?: (world: WorldNumber) => Promise<void>): SlotHandle {
        const handle = new DomSlotHandle(account, this.worldRouting, this.startups, switchWorld);
        this.railEl.insertBefore(handle.el, this.beforeEl);
        handle.startFrame();
        this.applyVisualOrder(orderedSlotElements(this.railEl));
        return handle;
    }

    move(handle: SlotHandle, before: SlotHandle | null): void {
        const moving = handle as DomSlotHandle;
        const target = before as DomSlotHandle | null;
        const slots = orderedSlotElements(this.railEl);
        const fromIndex = slots.indexOf(moving.el);
        if (fromIndex < 0 || target === moving) {
            return;
        }

        slots.splice(fromIndex, 1);
        const toIndex = target === null ? slots.length : slots.indexOf(target.el);
        if (toIndex < 0) {
            return;
        }
        slots.splice(toIndex, 0, moving.el);
        this.applyVisualOrder(slots);
    }

    private applyVisualOrder(slots: HTMLElement[]): void {
        // Negative values keep every slot before the add/resources controls,
        // whose default flex order is zero.
        const first = -slots.length;
        slots.forEach((slot, index) => {
            slot.style.order = String(first + index);
        });
    }
}
