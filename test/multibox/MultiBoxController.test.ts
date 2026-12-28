import { describe, expect, test } from 'bun:test';
import { LoginCoordinator } from '#/bot/multibox/LoginCoordinator.js';
import { MultiBoxController } from '#/bot/multibox/MultiBoxController.js';
import type { Account, RenderMode, SlotHandle, SlotOps, SlotStatus } from '#/bot/multibox/types.js';
import type { LoginCoordination } from '#/bot/runtime/LoginCoordination.js';
import type { WorldNumber } from '#/client/config/worlds.js';
import type { RosterClient } from '#/bot/multibox/RosterTypes.js';

class FakeHandle implements SlotHandle {
    calls: string[] = [];
    mode: RenderMode = 'background';
    destroyed = false;
    switchReady = true;
    ingame = false;
    ready = true;
    rosterBridge: RosterClient | null = null;
    roster(): RosterClient | null { return this.rosterBridge; }
    world: WorldNumber | null = null;
    reloadWorld(world: WorldNumber): void { this.calls.push(`world:${world}`); }
    cancelWorldSwitch(): void { this.calls.push('cancelSwitch'); }
    prepareWorldSwitch(): boolean { this.calls.push('switch'); return this.switchReady; }
    loginCoordination: LoginCoordination | null = null;
    setRenderMode(m: RenderMode): void { this.mode = m; this.calls.push(`mode:${m}`); }
    startScript(): void { this.calls.push('start'); }
    stopScript(): void { this.calls.push('stop'); }
    setRendererEnabled(enabled: boolean): void { this.calls.push(`renderer:${enabled}`); }
    setCredentials(u: string): void { this.calls.push(`creds:${u}`); }
    setAutoLogin(on: boolean): void { this.calls.push(`autoLogin:${on}`); }
    setLoginCoordination(coordination: LoginCoordination | null): void {
        this.loginCoordination = coordination;
        this.calls.push('loginCoordination');
    }
    status(): SlotStatus { return { ready: this.ready, ingame: this.ingame, world: this.world, player: null, loopCycle: 0, drawn: 0, scriptState: 'idle', scriptName: null }; }
    destroy(): void { this.destroyed = true; this.calls.push('destroy'); }
}
class FakeOps implements SlotOps {
    handles: FakeHandle[] = [];
    accounts: Account[] = [];
    spawn(a: Account): SlotHandle { const h = new FakeHandle(); this.handles.push(h); this.accounts.push(a); return h; }
    move(handle: SlotHandle, before: SlotHandle | null): void {
        const fromIndex = this.handles.indexOf(handle as FakeHandle);
        const [moving] = this.handles.splice(fromIndex, 1);
        const toIndex = before === null ? this.handles.length : this.handles.indexOf(before as FakeHandle);
        this.handles.splice(toIndex, 0, moving);
    }
}

describe('MultiBoxController', () => {
    test('loading a group sets each render mode once and ignores repeat loads', () => {
        const ops = new FakeOps();
        const controller = new MultiBoxController(ops);
        const accounts = Array.from({ length: 61 }, (_, i) => ({ username: 'group' + i, password: '' }));
        controller.addGroup(accounts);
        controller.addGroup(accounts);
        expect(ops.handles.length).toBe(61);
        expect(ops.handles.every(handle => handle.calls.filter(call => call.startsWith('mode:')).length === 1)).toBe(true);
        expect(ops.handles[60].mode).toBe('focused');
    });

    test('group loads respect accounts already open in another wall', () => {
        const profiles = new Set<string>();
        const coordinator = Object.assign(new LoginCoordinator(), {
            claimProfile(name: string) {
                if (profiles.has(name)) return false;
                profiles.add(name);
                return true;
            },
            releaseProfile(name: string) { profiles.delete(name); }
        });
        const first = new MultiBoxController(new FakeOps(), coordinator);
        const second = new MultiBoxController(new FakeOps(), coordinator);
        const alice = { username: 'Alice', password: '' };
        first.addGroup([alice]);
        second.addGroup([{ ...alice, username: 'alice' }]);
        expect(second.snapshot()).toHaveLength(0);
        first.remove(first.snapshot()[0].id);
        second.addGroup([alice]);
        expect(second.snapshot()).toHaveLength(1);
    });

    test('roster access rejects missing, loading and switching slots', async () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const slot = c.add({ username: 'alice', password: '' })!;
        const handle = ops.handles[0];
        const bridge: RosterClient = {
            scripts: () => [], selectedScript: () => '', readSettings: () => ({}),
            assignScript() {}, copySettings() {}, startScript() {}, stopScript() {},
            configureScript: async () => {}, travelTo: async () => {}, async editSettings() {}
        };
        expect(c.rosterClient(999)).toBeNull();
        expect(c.rosterClient(slot.id)).toBeNull();
        handle.rosterBridge = bridge;
        expect(c.rosterClient(slot.id)).toBe(bridge);
        handle.ready = false;
        expect(c.rosterClient(slot.id)).toBeNull();
        handle.ready = true;
        handle.switchReady = false;
        const switching = c.switchWorld(slot.id, 2);
        expect(c.rosterClient(slot.id)).toBeNull();
        c.cancelSlotWorldSwitch(slot.id);
        await switching;
        expect(c.rosterClient(slot.id)).toBe(bridge);
        c.prepareWorldSwitch();
        expect(c.rosterClient(slot.id)).toBeNull();
        c.cancelWorldSwitch();
        c.remove(slot.id);
        expect(c.rosterClient(slot.id)).toBeNull();
    });

    test('restored slots carry their own world and older profiles inherit the default', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops, undefined, 3);
        const alice = c.add({ username: 'Alice One', password: 'a' })!;
        const bob = c.add({ username: 'bob', password: 'b', world: 1 })!;
        expect([alice.targetWorld, bob.targetWorld]).toEqual([3, 1]);
        expect(ops.accounts.map(account => account.world)).toEqual([3, 1]);
        expect(alice.world).toBeNull();
        expect(alice.switchingWorld).toBeNull();
        expect(c.add({ username: ' alice_one ', password: 'other', world: 1 })).toBeNull();
        expect(c.add({ username: '___', password: 'x' })).toBeNull();
    });

    test('a clean switch reloads only its slot and retains focus, order, tabs and shared login budget', async () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops, new LoginCoordinator({ now: () => 0 }));
        const alice = c.add({ username: 'alice', password: 'a' })!;
        c.addTab('alts');
        c.add({ username: 'bob', password: 'b', tab: 'alts', world: 2 });
        const [first, second] = ops.handles;
        const oldCoordination = first.loginCoordination!;
        expect(second.loginCoordination!.requestPermit()).toBe(true);
        expect(oldCoordination.requestPermit()).toBe(false);
        first.calls = [];
        second.calls = [];

        expect(await c.switchWorld(alice.id, 3)).toBe(true);
        expect(first.destroyed).toBe(false);
        expect(first.calls).toContain('world:3');
        expect(first.calls).toContain('autoLogin:false');
        expect(first.calls).not.toContain('creds:alice');
        expect(second.calls).toEqual([]);
        expect(oldCoordination.queueStatus()).toBeNull();
        expect(first.loginCoordination).not.toBe(oldCoordination);
        expect(first.loginCoordination!.requestPermit()).toBe(false);
        expect(c.snapshot().map(slot => [slot.id, slot.username, slot.tab, slot.targetWorld])).toEqual([
            [alice.id, 'alice', 'Main', 3], [2, 'bob', 'alts', 2]
        ]);
        expect(c.focusedId).toBe(alice.id);
        expect(c.snapshot()[0].world).toBeNull();
        expect(c.snapshot()[0].switchingWorld).toBeNull();
    });

    test('an in-flight login or logged-in slot switches automatically once ready', async () => {
        for (const ingame of [false, true]) {
            const ops = new FakeOps();
            const c = new MultiBoxController(ops);
            const alice = c.add({ username: 'alice', password: 'a' })!;
            c.add({ username: 'bob', password: 'b', world: 2 });
            const [first, second] = ops.handles;
            first.switchReady = false;
            first.ingame = ingame;
            first.world = ingame ? 1 : null;
            first.calls = [];
            second.calls = [];
            const switching = c.switchWorld(alice.id, 2);
            expect(first.calls).toEqual(['switch']);
            expect(second.calls).toEqual([]);
            expect(c.snapshot()[0]).toMatchObject({ targetWorld: 1, world: ingame ? 1 : null, switchingWorld: 2 });
            c.remove(alice.id);
            expect(first.destroyed).toBe(false);
            c.startAll();
            expect(first.calls).not.toContain('start');
            expect(second.calls).toContain('start');
            expect(c.add({ username: 'carol', password: 'c' })).not.toBeNull();
            first.switchReady = true;
            first.ingame = false;
            first.world = null;
            expect(await switching).toBe(true);
            expect(first.calls).toContain(`autoLogin:${ingame}`);
            expect(first.calls).toContain('world:2');
        }
    });

    test('a login that finishes during switching reconnects on the destination', async () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const alice = c.add({ username: 'alice', password: 'a' })!;
        const handle = ops.handles[0];
        handle.switchReady = false;
        const switching = c.switchWorld(alice.id, 2);
        handle.ingame = true;
        await new Promise(resolve => setTimeout(resolve, 150));
        handle.ingame = false;
        handle.switchReady = true;
        expect(await switching).toBe(true);
        expect(handle.calls).toContain('autoLogin:true');
    });

    test('cancel unblocks only the pending slot without restarting login or scripts', async () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const alice = c.add()!;
        c.add();
        ops.handles[0].switchReady = false;
        const switching = c.switchWorld(alice.id, 2);
        ops.handles.forEach(handle => handle.calls = []);
        c.cancelSlotWorldSwitch(alice.id);
        expect(await switching).toBe(false);
        expect(ops.handles[0].calls).toEqual(['cancelSwitch']);
        expect(ops.handles[1].calls).toEqual([]);
        expect(c.snapshot()[0]).toMatchObject({ targetWorld: 1, switchingWorld: null });
        c.startAll();
        expect(ops.handles[0].calls).toContain('start');
    });

    test('cancelling and immediately switching again does not let the old wait reload the frame', async () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const alice = c.add()!;
        const handle = ops.handles[0];
        handle.switchReady = false;
        const cancelled = c.switchWorld(alice.id, 2);
        expect(await c.switchWorld(alice.id, 2)).toBe(false);
        c.cancelSlotWorldSwitch(alice.id);
        const switching = c.switchWorld(alice.id, 2);
        handle.switchReady = true;
        expect(await cancelled).toBe(false);
        expect(await switching).toBe(true);
        expect(handle.calls.filter(call => call === 'world:2')).toHaveLength(1);
    });

    test('cancelling a whole-wall switch does not cancel a separate pending slot switch', async () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const alice = c.add()!;
        c.add();
        ops.handles[0].switchReady = false;
        const switching = c.switchWorld(alice.id, 2);
        expect(c.prepareWorldSwitch()).toBe(false);
        ops.handles.forEach(handle => handle.calls = []);
        c.cancelWorldSwitch();
        expect(ops.handles[0].calls).toEqual([]);
        expect(ops.handles[1].calls).toEqual(['cancelSwitch']);
        expect(c.snapshot()[0].switchingWorld).toBe(2);
        c.cancelSlotWorldSwitch(alice.id);
        expect(await switching).toBe(false);
    });

    test('add takes no account: the bot starts empty, with no creds and no auto-login', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const snap = c.add();
        expect(snap?.username).toBe('bot1');
        expect(ops.handles[0].calls).toEqual(['loginCoordination', 'mode:focused']);
    });

    test('auto-labelled bots stay distinct', () => {
        const c = new MultiBoxController(new FakeOps());
        expect(c.add()?.username).toBe('bot1');
        expect(c.add()?.username).toBe('bot2');
        expect(c.snapshot().length).toBe(2);
    });

    test('bots receive distinct FIFO clients backed by one permit budget', () => {
        const ops = new FakeOps();
        const coordinator = new LoginCoordinator({ now: () => 0 });
        const c = new MultiBoxController(ops, coordinator);
        c.add();
        c.add();
        const first = ops.handles[0].loginCoordination!;
        const second = ops.handles[1].loginCoordination!;
        expect(first).not.toBe(second);
        expect(first.requestPermit()).toBe(true);
        expect(second.requestPermit()).toBe(false);
        expect(second.queueStatus()).toEqual({ position: 1, total: 1 });
    });

    test('an explicit account injects creds without forcing title auto-login (#215)', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const snap = c.add({ username: 'alice', password: 'x' });
        expect(snap?.username).toBe('alice');
        // Vault restore / automation loads creds; title auto-login stays off until
        // the Global checkbox or ?autologin=1 arms it (scripts still reconnect).
        expect(ops.handles[0].calls).toEqual(['loginCoordination', 'creds:alice', 'mode:focused']);
        expect(ops.handles[0].calls).not.toContain('autoLogin:true');
    });

    test('a newly added bot becomes the focused one', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        c.add();
        const b = c.add()!;
        expect(c.focusedId).toBe(b.id);
        expect(ops.handles[0].mode).toBe('background');
        expect(ops.handles[1].mode).toBe('focused');
    });

    test('removing the focused bot refocuses a survivor', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const a = c.add()!;
        const b = c.add()!;
        c.focus(a.id);
        c.remove(a.id);
        expect(c.focusedId).toBe(b.id);
        expect(ops.handles[1].mode).toBe('focused');
    });

    test('add rejects an empty username', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        expect(c.add({ username: '', password: 'x' })).toBeNull();
        expect(ops.handles.length).toBe(0);
    });

    test('add rejects a duplicate live username', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        expect(c.add({ username: 'dup', password: 'x' })?.username).toBe('dup');
        expect(c.add({ username: 'dup', password: 'x' })).toBeNull();
        expect(ops.handles.length).toBe(1);
    });

    test('focus sets the target focused and the rest background', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const a = c.add()!;
        c.add();
        c.focus(a.id);
        expect(ops.handles[0].mode).toBe('focused');
        expect(ops.handles[1].mode).toBe('background');
        expect(c.focusedId).toBe(a.id);
    });

    test('focusAdjacent selects exactly one neighbouring bot', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const alice = c.add({ username: 'alice', password: 'a' })!;
        const bob = c.add({ username: 'bob', password: 'b' })!;
        const carol = c.add({ username: 'carol', password: 'c' })!;
        c.focus(bob.id);

        expect(c.focusAdjacent(-1)).toBe(true);
        expect(c.focusedId).toBe(alice.id);
        expect(c.focusAdjacent(-1)).toBe(false);
        expect(c.focusAdjacent(1)).toBe(true);
        expect(c.focusedId).toBe(bob.id);
        expect(c.focusAdjacent(1)).toBe(true);
        expect(c.focusedId).toBe(carol.id);
        expect(ops.handles.filter(handle => handle.mode === 'focused')).toHaveLength(1);
    });

    test('moveFocused reorders one slot and keeps that bot focused', () => {
        const c = new MultiBoxController(new FakeOps());
        c.add({ username: 'alice', password: 'a' })!;
        const bob = c.add({ username: 'bob', password: 'b' })!;
        c.add({ username: 'carol', password: 'c' })!;
        c.focus(bob.id);

        expect(c.moveFocused(-1)).toBe(true);
        expect(c.snapshot().map(slot => slot.username)).toEqual(['bob', 'alice', 'carol']);
        expect(c.focusedId).toBe(bob.id);
        expect(c.moveFocused(-1)).toBe(false);
        expect(c.moveFocused(1)).toBe(true);
        expect(c.snapshot().map(slot => slot.username)).toEqual(['alice', 'bob', 'carol']);
        expect(c.focusedId).toBe(bob.id);
    });

    test('move reorders slots and their handles without changing focus', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        c.add({ username: 'alice', password: 'a' })!;
        const bob = c.add({ username: 'bob', password: 'b' })!;
        const carol = c.add({ username: 'carol', password: 'c' })!;
        c.focus(bob.id);
        const originalHandles = [...ops.handles];

        expect(c.move(carol.id, 0)).toBe(true);
        expect(c.snapshot().map(slot => slot.username)).toEqual(['carol', 'alice', 'bob']);
        expect(ops.handles).toEqual([originalHandles[2], originalHandles[0], originalHandles[1]]);
        expect(c.focusedId).toBe(bob.id);

        expect(c.move(carol.id, 2)).toBe(true);
        expect(c.snapshot().map(slot => slot.username)).toEqual(['alice', 'bob', 'carol']);
    });

    test('move rejects invalid requests and clamps valid destinations', () => {
        const c = new MultiBoxController(new FakeOps());
        const alice = c.add({ username: 'alice', password: 'a' })!;
        c.add({ username: 'bob', password: 'b' })!;

        expect(c.move(999, 0)).toBe(false);
        expect(c.move(alice.id, 0.5)).toBe(false);
        expect(c.move(alice.id, -50)).toBe(false);
        expect(c.move(alice.id, 50)).toBe(true);
        expect(c.snapshot().map(slot => slot.username)).toEqual(['bob', 'alice']);
        expect(c.move(alice.id, 50)).toBe(false);
    });

    test('exactly one bot is focused and the rest background while any exist', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        c.add();
        c.add();
        c.add();
        const modes = ops.handles.map(h => h.mode);
        expect(modes.filter(m => m === 'focused').length).toBe(1);
        expect(modes.filter(m => m === 'background').length).toBe(2);
        expect(c.focusedId).not.toBeNull();
    });

    test('bulk controls act once on every bot without changing focus or render mode', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const alice = c.add({ username: 'alice', password: 'a' })!;
        c.add({ username: 'bob', password: 'b' })!;
        c.focus(alice.id);
        ops.handles.forEach(handle => handle.calls.splice(0));

        c.startAll();
        c.stopAll();
        c.setAllRenderers(false);
        c.setAllRenderers(true);

        expect(ops.handles.map(handle => handle.calls)).toEqual([
            ['start', 'stop', 'renderer:false', 'renderer:true'],
            ['start', 'stop', 'renderer:false', 'renderer:true']
        ]);
        expect(ops.handles.map(handle => handle.mode)).toEqual(['focused', 'background']);
        expect(c.focusedId).toBe(alice.id);
    });

    test('remove destroys the handle and unfocuses when the last bot goes', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        const a = c.add()!;
        c.remove(a.id);
        expect(ops.handles[0].destroyed).toBe(true);
        expect(c.focusedId).toBeNull();
        expect(c.snapshot()).toEqual([]);
    });

    test('remove releases a queued slot from the parent before iframe teardown', () => {
        const ops = new FakeOps();
        const coordinator = new LoginCoordinator({ now: () => 0 });
        const c = new MultiBoxController(ops, coordinator);
        const alice = c.add({ username: 'alice', password: 'a' })!;
        c.add({ username: 'bob', password: 'b' });
        const aliceLogin = ops.handles[0].loginCoordination!;
        const bobLogin = ops.handles[1].loginCoordination!;
        coordinator.holdFor(5000);
        aliceLogin.requestPermit();
        bobLogin.requestPermit();
        expect(bobLogin.queueStatus()).toEqual({ position: 2, total: 2 });

        c.remove(alice.id);

        expect(bobLogin.queueStatus()).toEqual({ position: 1, total: 1 });
    });
});

describe('MultiBoxController tabs', () => {
    test('bots join the active tab and snapshots carry it', () => {
        const c = new MultiBoxController(new FakeOps());
        c.add();
        expect(c.tabs()).toEqual(['Main']);
        expect(c.activeTab()).toBe('Main');
        expect(c.snapshot()[0].tab).toBe('Main');
    });

    test('addTab validates the name and stays on the current tab', () => {
        const c = new MultiBoxController(new FakeOps());
        expect(c.addTab('miners')).toBe(true);
        expect(c.addTab('miners')).toBe(false);
        expect(c.addTab('Main')).toBe(false);
        expect(c.addTab('   ')).toBe(false);
        expect(c.tabs()).toEqual(['Main', 'miners']);
        expect(c.activeTab()).toBe('Main');
    });

    test('a bot added while a custom tab is active joins and focuses there', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('miners');
        c.setActiveTab('miners');
        const snap = c.add()!;
        expect(snap.tab).toBe('miners');
        expect(c.focusedId).toBe(snap.id);
    });

    test('switching to an empty tab blanks focus and stops every bot drawing', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        c.add();
        c.addTab('empty');
        expect(c.setActiveTab('empty')).toBe(true);
        expect(c.setActiveTab('ghost')).toBe(false);
        expect(c.focusedId).toBeNull();
        expect(ops.handles[0].mode).toBe('hidden');
    });

    test('switching back to a tab restores the bot you were last looking at there', () => {
        const c = new MultiBoxController(new FakeOps());
        c.add();
        const b = c.add()!;
        c.focus(b.id);
        c.addTab('empty');
        c.setActiveTab('empty');
        c.setActiveTab('Main');
        expect(c.focusedId).toBe(b.id);
    });

    test('each tab remembers its own bot across repeated switches', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('alts');
        c.add();
        const second = c.add()!;
        const altsFirst = c.add({ username: 'alt1', password: '', tab: 'alts' })!;
        const altsSecond = c.add({ username: 'alt2', password: '', tab: 'alts' })!;
        c.focus(second.id);
        c.setActiveTab('alts');
        expect(c.focusedId).toBe(altsFirst.id);
        c.focus(altsSecond.id);

        c.setActiveTab('Main');
        expect(c.focusedId).toBe(second.id);
        c.setActiveTab('alts');
        expect(c.focusedId).toBe(altsSecond.id);
    });

    test('a tab falls back to its first bot when the remembered one left it', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('alts');
        const first = c.add()!;
        const second = c.add()!;
        c.focus(second.id);
        c.setActiveTab('alts');
        c.setSlotTab(second.id, 'alts');
        c.setActiveTab('Main');
        expect(c.focusedId).toBe(first.id);
    });

    test('a renamed tab keeps remembering its bot', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('alts');
        c.add();
        c.add({ username: 'alt1', password: '', tab: 'alts' });
        const altsSecond = c.add({ username: 'alt2', password: '', tab: 'alts' })!;
        c.focus(altsSecond.id);
        c.setActiveTab('Main');
        expect(c.renameTab('alts', 'mules')).toBe(true);
        c.setActiveTab('mules');
        expect(c.focusedId).toBe(altsSecond.id);
    });

    test('a restored bot spawns into its own tab without stealing focus', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('alts');
        const front = c.add()!;
        const hidden = c.add({ username: 'x', password: '', tab: 'alts' })!;
        expect(hidden.tab).toBe('alts');
        expect(c.focusedId).toBe(front.id);
        expect(c.activeTab()).toBe('Main');
    });

    test('adding to an unknown tab throws instead of mis-filing the bot', () => {
        const c = new MultiBoxController(new FakeOps());
        expect(() => c.add({ username: 'x', password: '', tab: 'ghost' })).toThrow(/ghost/);
    });

    test('focusAdjacent walks only the active tab', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('alts');
        const a = c.add()!;
        c.add({ username: 'mid', password: '', tab: 'alts' });
        const b = c.add()!;
        c.focus(a.id);
        expect(c.focusAdjacent(1)).toBe(true);
        expect(c.focusedId).toBe(b.id);
        expect(c.focusAdjacent(1)).toBe(false);
    });

    test('moveFocused swaps with its same-tab neighbour across hidden bots', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('alts');
        const a = c.add()!;
        c.add({ username: 'mid', password: '', tab: 'alts' });
        c.add();
        c.focus(a.id);
        expect(c.moveFocused(1)).toBe(true);
        expect(c.snapshot().map(s => s.username)).toEqual(['mid', 'bot3', 'bot1']);
        expect(c.focusedId).toBe(a.id);
    });

    test('renameTab renames the tab, its bots, and the active pointer', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('alts');
        c.setActiveTab('alts');
        const s = c.add()!;
        expect(c.renameTab('alts', 'mules')).toBe(true);
        expect(c.tabs()).toEqual(['Main', 'mules']);
        expect(c.activeTab()).toBe('mules');
        expect(c.snapshot().find(x => x.id === s.id)!.tab).toBe('mules');
        expect(c.renameTab('Main', 'x')).toBe(false);
        expect(c.renameTab('mules', 'Main')).toBe(false);
    });

    test('removeTab folds its bots into the prior tab', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('a');
        c.addTab('b');
        c.setActiveTab('b');
        const s = c.add()!;
        expect(c.removeTab('b')).toBe(true);
        expect(c.tabs()).toEqual(['Main', 'a']);
        expect(c.activeTab()).toBe('a');
        expect(c.snapshot().find(x => x.id === s.id)!.tab).toBe('a');
        expect(c.focusedId).toBe(s.id);
        expect(c.removeTab('Main')).toBe(false);
    });

    test('moveTab reorders custom tabs but never displaces Main', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('a');
        c.addTab('b');
        expect(c.moveTab('b', 1)).toBe(true);
        expect(c.tabs()).toEqual(['Main', 'b', 'a']);
        expect(c.moveTab('a', 0)).toBe(true);
        expect(c.tabs()).toEqual(['Main', 'a', 'b']);
        expect(c.moveTab('Main', 2)).toBe(false);
    });

    test('setSlotTab moves a bot and refocuses when it leaves the active tab', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('alts');
        const a = c.add()!;
        const b = c.add()!;
        c.focus(b.id);
        expect(c.setSlotTab(b.id, 'alts')).toBe(true);
        expect(c.snapshot().find(s => s.id === b.id)!.tab).toBe('alts');
        expect(c.focusedId).toBe(a.id);
        expect(c.setSlotTab(a.id, 'ghost')).toBe(false);
        expect(c.setSlotTab(999, 'alts')).toBe(false);
    });

    test('focus on a bot in another tab activates that tab', () => {
        const c = new MultiBoxController(new FakeOps());
        c.addTab('alts');
        const hidden = c.add({ username: 'x', password: '', tab: 'alts' })!;
        c.focus(hidden.id);
        expect(c.activeTab()).toBe('alts');
        expect(c.focusedId).toBe(hidden.id);
    });

    test('bots in a background tab stop drawing and resume on return', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        c.addTab('alts');
        c.add();
        c.add({ username: 'hidden1', password: '', tab: 'alts' });
        // Main is active: its bot draws, the other tab's bot does not
        expect(ops.handles.map(h => h.mode)).toEqual(['focused', 'hidden']);

        c.setActiveTab('alts');
        expect(ops.handles.map(h => h.mode)).toEqual(['hidden', 'focused']);

        c.setActiveTab('Main');
        expect(ops.handles.map(h => h.mode)).toEqual(['focused', 'hidden']);
    });

    test('a second bot in the active tab still renders in the background', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        c.add();
        c.add();
        c.addTab('alts');
        c.add({ username: 'away', password: '', tab: 'alts' });
        expect(ops.handles.map(h => h.mode)).toEqual(['background', 'focused', 'hidden']);
    });

    test('suspending a tab never touches the per-bot renderer switch', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        c.addTab('alts');
        c.add();
        c.add({ username: 'hidden1', password: '', tab: 'alts' });
        ops.handles.forEach(h => h.calls.splice(0));

        c.setActiveTab('alts');
        c.setActiveTab('Main');

        // only render-mode changes; the user's renderer toggle is left alone
        for (const handle of ops.handles) {
            expect(handle.calls.filter(call => call.startsWith('renderer:'))).toEqual([]);
            expect(handle.calls.every(call => call.startsWith('mode:'))).toBe(true);
        }
    });

    test('moving a bot into a background tab stops its drawing', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        c.addTab('alts');
        const a = c.add()!;
        const b = c.add()!;
        expect(ops.handles[1].mode).toBe('focused');

        c.setSlotTab(b.id, 'alts');
        expect(ops.handles[1].mode).toBe('hidden');
        expect(c.focusedId).toBe(a.id);
    });

    test('a deleted tab folds its bots back into a drawing tab', () => {
        const ops = new FakeOps();
        const c = new MultiBoxController(ops);
        c.addTab('alts');
        c.setActiveTab('alts');
        c.add();
        c.setActiveTab('Main');
        expect(ops.handles[0].mode).toBe('hidden');

        c.setActiveTab('alts');
        c.removeTab('alts');
        expect(ops.handles[0].mode).toBe('focused');
    });

    test('setTabState replaces tabs and active for vault hydration', () => {
        const c = new MultiBoxController(new FakeOps());
        c.setTabState(['a', 'b'], 'b');
        expect(c.tabs()).toEqual(['Main', 'a', 'b']);
        expect(c.activeTab()).toBe('b');
        expect(() => c.setTabState(['a'], 'ghost')).toThrow(/ghost/);
    });
});


test('world switching quiesces every slot, waits for all logouts and prevents new bots', () => {
    const ops = new FakeOps();
    const controller = new MultiBoxController(ops);
    controller.add();
    controller.add();
    ops.handles[0].switchReady = false;
    expect(controller.prepareWorldSwitch()).toBe(false);
    expect(ops.handles.every(h => h.calls.includes('switch'))).toBe(true);
    expect(controller.add()).toBeNull();
    controller.remove(controller.snapshot()[0].id);
    expect(controller.snapshot()).toHaveLength(2);
    controller.startAll();
    expect(ops.handles.every(h => !h.calls.includes('start'))).toBe(true);
    ops.handles[0].switchReady = true;
    expect(controller.prepareWorldSwitch()).toBe(true);
});


test('cancelling a wall switch preserves its slots and allows manual additions and starts', () => {
    const ops = new FakeOps();
    const controller = new MultiBoxController(ops);
    controller.add();
    controller.prepareWorldSwitch();
    controller.cancelWorldSwitch();
    expect(ops.handles[0].calls).toContain('cancelSwitch');
    expect(ops.handles[0].calls).not.toContain('start');
    expect(controller.add()).not.toBeNull();
    controller.startAll();
    expect(ops.handles.every(h => h.calls.includes('start'))).toBe(true);
});

test('NextGen allows one player-selected character and no OG world switching', async () => {
    const controller = new MultiBoxController(new FakeOps(), undefined, 1, true);
    const a = controller.add({ username: 'First', password: '' });
    expect(a?.username).toBe('First');
    expect(controller.add({ username: 'Second', password: '' })).toBeNull();
    expect(await controller.switchWorld(a!.id, 2)).toBe(false);
    controller.remove(a!.id);
    expect(controller.add({ username: 'Second', password: '' })?.username).toBe('Second');
});

test('a single-account wall restricts every slot entry point and keeps OG independent', async () => {
    const next = new MultiBoxController(new FakeOps(), undefined, 1, true, 'walltest');
    const og = new MultiBoxController(new FakeOps());
    const account = { username: 'walltest', password: '' };
    const other = { username: 'other', password: '' };
    expect(next.add()).toBeNull();
    expect(next.add(other)).toBeNull();
    next.addGroup([other, account, account]);
    expect(next.snapshot().map(slot => slot.username)).toEqual(['walltest']);
    expect(og.add(account)).not.toBeNull();
    expect(og.add(other)).not.toBeNull();
    expect(await next.switchWorld(next.snapshot()[0].id, 2)).toBe(false);
    expect(next.addTab('Alt')).toBe(false);
    next.remove(next.snapshot()[0].id);
    next.restoreProfiles([other, account], [], 'Main');
    expect(next.snapshot().map(slot => slot.username)).toEqual(['walltest']);
    next.setVisible(false);
    expect(next.snapshot()[0].mode).toBe('hidden');
    expect(og.snapshot()[1].mode).toBe('focused');
    next.setVisible(true);
    expect(next.snapshot()[0].mode).toBe('focused');
});
