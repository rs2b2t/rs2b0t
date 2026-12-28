import { BUILD_INFO } from '../runtime/buildInfo.js';
import { LOGIN_REVISION, NEXTGEN, NEXTGEN_ACCOUNT, NEXTGEN_WALL, TARGET, supportsWorldRouting } from '../../client/config/target.js';
import { hostedWorld } from '../../client/config/worlds.js';
import { reader } from '../adapter/ClientAdapter.js';
import type { BotHostImpl } from '../runtime/BotHost.js';
import type { LogLine, ScriptContext } from '../runtime/ScriptContext.js';
import { AutoRelogin } from '../runtime/AutoRelogin.js';
import { boxId, boxKey, boxKeyTail, profileStorageKeys, wallLinkHref } from '../runtime/box.js';
import { Credentials } from '../runtime/Credentials.js';
import { ScriptRegistry, type ScriptMeta } from '../runtime/ScriptRegistry.js';
import { resolveDestination } from '../api/map/WalkDestinations.js';
import type { ClientRelease, ScriptUpdates } from '../runtime/ScriptUpdates.js';
import { ScriptRunner } from '../runtime/ScriptRunner.js';
import { GLOBAL_SETTINGS_CORE, NAV_SETTINGS, SettingsStore } from '../runtime/Settings.js';
import ScriptLibrary from './ScriptLibrary.js';
import ParamsModal from './ParamsModal.js';
import { PriceBookPanel } from './PriceBookPanel.js';
import { LoadoutPanel } from './LoadoutPanel.js';
import { isVisible, summarize } from './paramControls.js';
import { el } from './dom.js';
import { readProfileScript } from '../multibox/RosterStorage.js';

// Why: boxId() reads the live URL, so freezing this at module load pins the key to whatever box was current when BotPanel was first imported.
const selectedScriptKey = (): string => boxKey('selectedScript');
const rendererEnabledKey = (): string => boxKey('rendererEnabled');
const VISIBLE_LOG_LINES = 200;

interface RendererControl {
    enabled(): boolean;
    setEnabled(enabled: boolean): void;
}

export type PanelRunner = Pick<typeof ScriptRunner, 'state' | 'ctx' | 'meta' | 'start' | 'stop' | 'pause' | 'resume' | 'onChange'>;

export default class BotPanel {
    private host: BotHostImpl;

    private library!: ScriptLibrary;
    private selectedScript = '';
    private scriptName!: HTMLElement;
    private browseBtn!: HTMLButtonElement;
    private startBtn: HTMLButtonElement;
    private pauseBtn: HTMLButtonElement;
    private stopBtn: HTMLButtonElement;
    private scriptStatus: HTMLElement;
    private logBox: HTMLElement;
    private logContext: ScriptContext | null = null;
    private logScroll: { requested: number; actual: number } | null = null;
    private unsubLog: (() => void) | null = null;
    private settingsBox: HTMLElement;
    private paramsModal!: ParamsModal;
    private readonly loadoutPanel = new LoadoutPanel();
    private readonly priceBookPanel = new PriceBookPanel();
    private rendererControl?: RendererControl;
    private rendererToggle?: HTMLInputElement;

    private banner: HTMLElement;
    private stateCell: HTMLElement;
    private worldCell: HTMLElement;
    private readonly nextgenLabel = NEXTGEN_WALL ? 'NextGen' : '';
    private readonly world = TARGET.world ?? hostedWorld(TARGET.wsHost)?.number ?? null;
    private playerCell: HTMLElement;
    private tileCell: HTMLElement;
    private modalsCell: HTMLElement;

    private lastRender = 0;
    private worldSwitchPending = false;
    private scriptChangePending = false;
    private scriptControlVersion = 0;

    private checkingUpdate = false;

    constructor(root: HTMLElement, host: BotHostImpl, renderer?: RendererControl, private runner: PanelRunner = ScriptRunner,
        private readonly updates?: Pick<ScriptUpdates, 'prepare'>,
        private readonly reloadProfile?: (release: ClientRelease, name: string, state: 'running' | 'paused' | 'idle') => void) {
        this.host = host;

        root.replaceChildren();

        const title = el('div', 'rs2b0t-title');
        title.textContent = NEXTGEN ? 'rs2b0t · NextGen ' + LOGIN_REVISION : 'rs2b0t';
        const location = new URL(window.location.href);
        if (!supportsWorldRouting()) location.searchParams.delete('world');
        const wallHref = wallLinkHref(boxId(), location);
        if (wallHref && !this.nextgenLabel) {
            const wall = document.createElement('a');
            wall.className = 'rs2b0t-wall-link';
            wall.href = wallHref;
            wall.textContent = 'MultiBox';
            wall.title = 'Run several accounts in one tab';
            title.appendChild(wall);
        }
        root.appendChild(title);

        const buildLine = el('div', 'rs2b0t-build');
        buildLine.textContent = BUILD_INFO.label;
        buildLine.title = `commit ${BUILD_INFO.commit}${BUILD_INFO.dirty ? ' (dirty tree)' : ''}\nbuilt ${BUILD_INFO.builtAt || '—'}`;
        const meta = el('div', 'rs2b0t-meta');
        this.playerCell = el('span', 'rs2b0t-player');
        meta.append(buildLine, this.playerCell);
        root.appendChild(meta);

        this.banner = el('div', 'rs2b0t-banner');
        root.appendChild(this.banner);

        const script = el('div', 'rs2b0t-section');
        script.appendChild(sectionTitle('script'));

        this.library = new ScriptLibrary(name => this.selectScript(name));
        const remembered = readProfileScript(boxId()) || (NEXTGEN_ACCOUNT ? 'AccountLeveler' : '');
        this.selectedScript = (remembered ? ScriptRegistry.get(remembered)?.name : undefined) ?? ScriptRegistry.list()[0]?.name ?? '';

        const pick = el('div', 'rs2b0t-buttons');
        this.scriptName = el('span', 'rs2b0t-current-script');
        pick.appendChild(this.scriptName);
        this.browseBtn = button(pick, 'Browse…', () => this.library.open());
        script.appendChild(pick);

        const buttons = el('div', 'rs2b0t-buttons');
        this.startBtn = button(buttons, 'Start', () => this.startSelectedScript());
        this.pauseBtn = button(buttons, 'Pause', () => this.handlePause());
        this.stopBtn = button(buttons, 'Stop', () => this.stopScript());
        script.appendChild(buttons);
        if (updates) {
            const status = el('small', 'rs2b0t-script-update');
            status.setAttribute('role', 'status');
            const reload = button(title, 'Reload script', async () => {
                reload.disabled = true;
                status.textContent = 'Checking for a script update…';
                try { status.textContent = await this.reloadScript(); }
                catch (err) { status.textContent = err instanceof Error ? err.message : String(err); }
                finally { reload.disabled = false; }
            });
            script.appendChild(status);
        }

        this.scriptStatus = row(script, 'status');
        root.appendChild(script);

        const settings = el('div', 'rs2b0t-section');
        settings.appendChild(sectionTitle('parameters'));
        this.settingsBox = el('div', 'rs2b0t-settings');
        settings.appendChild(this.settingsBox);

        const settingsBtns = el('div', 'rs2b0t-settings-btns');
        const credentials = this.buildCredentials();
        const globalBtn = document.createElement('button');
        globalBtn.className = 'rs2b0t-button rs2b0t-param-edit';
        globalBtn.textContent = 'Global settings';
        globalBtn.title =
            'Account and bot-wide options (lamp skill, run, bank junk). Script params still override when set.';
        globalBtn.addEventListener('click', () =>
            this.paramsModal.open('Global', GLOBAL_SETTINGS_CORE, {
                title: 'Global settings',
                showGlobalExtra: true,
                onClose: credentials.hidePassword
            })
        );
        const navBtn = document.createElement('button');
        navBtn.className = 'rs2b0t-button rs2b0t-param-edit';
        navBtn.textContent = 'Nav settings';
        navBtn.title =
            'World-walk routing, path stickiness, and path paint. Stored under Global (same keys as before).';
        navBtn.addEventListener('click', () =>
            this.paramsModal.open('Global', NAV_SETTINGS, {
                title: 'Nav settings',
                showGlobalExtra: false,
                intro:
                    'These settings are intended for script authors. Defaults are known-safe. Changing them without '
                    + 'understanding the effect can break scripts that assume those defaults.'
            })
        );
        const loadoutBtn = document.createElement('button');
        loadoutBtn.className = 'rs2b0t-button rs2b0t-param-edit';
        loadoutBtn.textContent = 'Loadouts';
        loadoutBtn.title = 'Gear and supplies you have declared, for scripts to wear.';
        loadoutBtn.addEventListener('click', () => this.loadoutPanel.open());

        const priceBookBtn = document.createElement('button');
        priceBookBtn.className = 'rs2b0t-button rs2b0t-param-edit';
        priceBookBtn.textContent = 'Order books';
        priceBookBtn.title = 'Buy and sell prices for the shop bots.';
        priceBookBtn.addEventListener('click', () => this.priceBookPanel.open());

        settingsBtns.appendChild(globalBtn);
        settingsBtns.appendChild(navBtn);
        settingsBtns.appendChild(loadoutBtn);
        settingsBtns.appendChild(priceBookBtn);
        settings.appendChild(settingsBtns);

        root.appendChild(settings);

        this.paramsModal = new ParamsModal(
            () => isActiveState(this.runner.state),
            () => this.renderSettings()
        );
        this.paramsModal.onEditPriceBook = name => this.priceBookPanel.open(name);
        document.body.appendChild(this.loadoutPanel.root);
        document.body.appendChild(this.priceBookPanel.root);
        this.paramsModal.setGlobalExtra(credentials.section);

        ScriptRegistry.onChange(() => {
            this.ensureSelection();
            this.renderSettings();
        });

        const status = el('div', 'rs2b0t-section');
        status.appendChild(sectionTitle('status'));
        this.stateCell = row(status, 'state');
        this.worldCell = row(status, 'world');
        this.worldCell.dataset.status = 'world';
        this.tileCell = row(status, 'tile');
        this.modalsCell = row(status, 'modals');
        root.appendChild(status);

        const logSection = el('div', 'rs2b0t-section');
        logSection.appendChild(sectionTitle('log'));
        this.logBox = el('div', 'rs2b0t-log');
        logSection.appendChild(this.logBox);
        root.appendChild(logSection);

        if (renderer) {
            root.appendChild(this.buildRendererControls(renderer));
        }

        this.runner.onChange(() => {
            this.renderScriptControls();
            this.bindLog();
            this.renderSettings();
        });

        host.addDrawListener(() => this.maybeRender(200));
        if (renderer) {
            // Renderer-off clients emit no draw events, so their panel updates at 1 Hz from the logical frame loop instead.
            host.addFrameListener(() => {
                if (!renderer.enabled()) {
                    this.maybeRender(1000);
                }
            });
        }
        this.render();
        this.bindLog();
        this.ensureSelection();
        this.renderScriptControls();
        this.renderSettings();
    }

    startSelectedScript(): void {
        if (this.worldSwitchPending || this.scriptChangePending || isActiveState(this.runner.state)) {
            return;
        }
        this.handleStart();
    }

    setWorldSwitchPending(pending: boolean): void {
        this.worldSwitchPending = pending;
        if (pending) {
            this.scriptControlVersion++;
            this.paramsModal.close();
        }
        this.renderScriptControls();
        this.renderSettings();
    }

    stopScript(): void {
        this.scriptControlVersion++;
        if (this.runner.ctx) this.runner.ctx.restartOnRepair = undefined;
        this.runner.stop('Stop button (bot panel)');
    }

    selectedScriptName(): string {
        return this.selectedScript;
    }

    assignScript(name: string): void {
        this.assertScriptIdle();
        this.selectScript(this.requireScript(name).name);
        this.library.cancelPendingSelection();
    }

    copyScriptSettings(name: string, values: Record<string, string>): void {
        this.assertScriptIdle();
        const { name: script, keys } = this.validateSettings(name, values);
        name = script;
        this.paramsModal.close();
        for (const key of keys) SettingsStore.clear(name, key);
        for (const [key, value] of Object.entries(values)) SettingsStore.save(name, key, value);
        this.renderSettings();
    }

    private validateSettings(name: string, values: Record<string, string>): { name: string; keys: Set<string> } {
        const meta = this.requireScript(name);
        name = meta.name;
        const schema = meta.settingsSchema ?? {};
        for (const [key, value] of Object.entries(values)) {
            if (!Object.hasOwn(schema, key) || typeof value !== 'string') throw new Error(`Invalid setting: ${name}.${key}`);
        }
        const keys = new Set(Object.keys(schema));
        const box = boxId();
        const prefixes = (name === 'JiveRC' ? ['NatureCrafter', name] : [name]).map(script => `set:${script}:`);
        const savedKeys = [localStorage, sessionStorage].flatMap(store => profileStorageKeys(store, box));
        for (const key of savedKeys) {
            for (const prefix of prefixes) {
                const setting = boxKeyTail(key, prefix, box);
                if (setting !== null) keys.add(setting);
            }
        }
        this.assertNoUrlOverrides(name, keys);
        return { name, keys };
    }

    async configureScript(name: string, values: Record<string, string> | null, start: boolean): Promise<void> {
        this.requireScript(name);
        if (values) this.validateSettings(name, values);
        await this.changeScript(() => {
            if (values) this.copyScriptSettings(name, values);
            if (!values || start) this.assignScript(name);
            if (start) this.startRosterScript();
        });
    }

    editRosterSettings(): Promise<void> {
        this.requireScript(this.selectedScript);
        return this.changeScript(() => this.editScriptSettings());
    }

    startRosterScript(): void {
        this.assertScriptIdle();
        this.requireScript(this.selectedScript);
        this.handleStart(true);
    }

    editScriptSettings(): void {
        this.assertScriptIdle();
        const meta = this.requireScript(this.selectedScript);
        this.paramsModal.open(meta.name, meta.settingsSchema ?? {}, { onStart: () => this.startRosterScript() });
    }

    async travelTo(destination: string): Promise<void> {
        if (this.worldSwitchPending || this.scriptChangePending) throw new Error('Script controls are busy');
        if (!reader.ingame()) throw new Error('Log in before travelling');
        const target = resolveDestination(destination);
        if (!target) throw new Error(`Unknown destination: ${destination}`);
        this.requireScript('WalkTo');
        this.assertNoUrlOverrides('WalkTo', ['destination', 'customTile']);
        await this.changeScript(() => {
            if (!reader.ingame()) throw new Error('Log in before travelling');
            this.requireScript('WalkTo');
            this.assertNoUrlOverrides('WalkTo', ['destination', 'customTile']);
            SettingsStore.save('WalkTo', 'destination', target.name);
            SettingsStore.save('WalkTo', 'customTile', '0,0,0');
            this.assignScript('WalkTo');
            this.handleStart(true);
        });
    }

    async reloadScript(repairs?: readonly { occurrence: string; source: string }[]): Promise<string> {
        if (!this.updates) throw new Error('Reload this profile to enable script updates.');
        if (this.checkingUpdate || this.worldSwitchPending || this.scriptChangePending || this.runner.state === 'stopping') {
            throw new Error('Script controls are busy.');
        }
        this.checkingUpdate = true;
        const version = this.scriptControlVersion;
        const ctx = this.runner.ctx;
        const active = isActiveState(this.runner.state);
        const name = active ? this.runner.meta!.name : this.selectedScript;
        const selected = this.selectedScript;
        try {
            const matching = repairs?.filter(r => ctx?.restartOnRepair?.has(r.occurrence)) ?? [];
            const restart = !active && this.runner.meta?.name === name && matching.length > 0;
            const sources = repairs && new Set((restart ? matching : repairs).map(r => r.source));
            const install = await this.updates.prepare(name, sources);
            if (version !== this.scriptControlVersion || this.runner.ctx !== ctx || selected !== this.selectedScript ||
                this.scriptChangePending || this.worldSwitchPending || active !== isActiveState(this.runner.state) ||
                this.runner.ctx?.state === 'stopping' || (restart && !ctx?.restartOnRepair) ||
                !ScriptRegistry.ownsBuiltin(name)) throw new Error('Script changed while checking for updates. Try again.');
            if (!install) {
                if (!restart || this.runner.meta === ScriptRegistry.get(name)) return 'Scripts are up to date.';
                this.runner.start(this.requireScript(name));
                return 'Running the updated script.';
            }
            if (typeof install !== 'function') {
                const reload = this.reloadProfile;
                if (!reload) throw new Error('Client reload is unavailable.');
                const state = active || restart ? this.runner.state === 'paused' ? 'paused' : 'running' : 'idle';
                await this.changeScript(() => reload(install, name, state), 'Reload client');
                return 'Reloading this profile with the updated client.';
            }
            if (!active && !restart) {
                install();
                return 'Updated scripts for the next start.';
            }
            const paused = this.runner.state === 'paused';
            await this.changeScript(() => {
                install();
                this.runner.start(this.requireScript(name), paused);
            }, 'Reload script');
            return paused ? 'Updated script. Still paused.' : 'Running the updated script.';
        } finally {
            this.checkingUpdate = false;
        }
    }

    private async changeScript(apply: () => void, reason = 'MultiBox configuration change'): Promise<void> {
        if (this.worldSwitchPending || this.scriptChangePending) throw new Error('Script controls are busy');
        const version = this.scriptControlVersion;
        this.scriptChangePending = true;
        this.paramsModal.close();
        this.renderScriptControls();
        this.renderSettings();
        try {
            if (isActiveState(this.runner.state)) this.runner.stop(reason);
            const deadline = Date.now() + 10_000;
            while (this.runner.state === 'stopping') {
                if (version !== this.scriptControlVersion || this.worldSwitchPending) throw new Error('Script change cancelled');
                if (Date.now() >= deadline) throw new Error('Timed out waiting for the script to stop');
                await new Promise(resolve => setTimeout(resolve, 25));
            }
            if (version !== this.scriptControlVersion) throw new Error('Script change cancelled');
            this.assertScriptIdle(true);
            this.scriptChangePending = false;
            apply();
        } finally {
            this.scriptChangePending = false;
            this.renderScriptControls();
            this.renderSettings();
        }
    }

    private assertScriptIdle(changing = false): void {
        if (this.worldSwitchPending || (!changing && this.scriptChangePending) || isActiveState(this.runner.state)) {
            throw new Error('Stop the script before changing its controls');
        }
    }

    private requireScript(name: string): ScriptMeta {
        const meta = name === 'Global' ? undefined : ScriptRegistry.get(name);
        if (!meta) throw new Error(`Unknown script: ${name}`);
        return meta;
    }

    private assertNoUrlOverrides(name: string, keys: Iterable<string>): void {
        for (const key of keys) {
            if (SettingsStore.isUrlOverride(name, key)) throw new Error(`URL override prevents changing ${name}.${key}`);
        }
    }

    setRendererEnabled(enabled: boolean): void {
        if (!this.rendererControl || !this.rendererToggle) {
            return;
        }
        this.rendererToggle.checked = enabled;
        localStorage.setItem(rendererEnabledKey(), enabled ? '1' : '0');
        this.rendererControl.setEnabled(enabled);
    }

    private selectScript(name: string): void {
        if (this.worldSwitchPending || this.scriptChangePending || isActiveState(this.runner.state)) return;
        this.applyScriptSelection(name);
    }

    private applyScriptSelection(name: string): void {
        if (!ScriptRegistry.get(name)) {
            return;
        }
        if (name !== this.selectedScript && this.runner.ctx) this.runner.ctx.restartOnRepair = undefined;
        this.selectedScript = name;
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(selectedScriptKey(), name);
        }
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(selectedScriptKey(), name);
        }
        this.scriptName.textContent = name;
        this.renderSettings();
        this.renderScriptControls();
    }

    private ensureSelection(): void {
        if (!ScriptRegistry.get(this.selectedScript)) {
            this.selectScript(ScriptRegistry.list()[0]?.name ?? '');
        } else {
            this.scriptName.textContent = this.selectedScript;
        }
    }

    private renderSettings(): void {
        this.settingsBox.replaceChildren();
        const meta = ScriptRegistry.get(this.selectedScript);
        const schema = meta?.settingsSchema;
        if (!meta || !schema || Object.keys(schema).length === 0) {
            const none = el('div', 'rs2b0t-dim');
            none.textContent = '(no parameters)';
            this.settingsBox.appendChild(none);
            return;
        }

        const active = this.worldSwitchPending || this.scriptChangePending || isActiveState(this.runner.state);

        const summary = el('div', 'rs2b0t-param-summary');
        const valueOf = (key: string): string => (schema[key] ? SettingsStore.displayString(meta.name, key, schema[key]) : '');
        for (const [key, def] of Object.entries(schema)) {
            if (!isVisible(def, valueOf)) {
                continue;
            }
            const item = el('span', 'rs2b0t-param-sitem');
            const k = el('span', 'rs2b0t-param-skey');
            k.textContent = key;
            const v = el('span', 'rs2b0t-param-sval');
            v.textContent = summarize(def, SettingsStore.displayString(meta.name, key, def), valueOf);
            item.appendChild(k);
            item.appendChild(v);
            summary.appendChild(item);
        }
        this.settingsBox.appendChild(summary);

        const edit = document.createElement('button');
        edit.className = 'rs2b0t-button rs2b0t-param-edit';
        edit.textContent = '✎ Edit parameters';
        edit.disabled = active;
        edit.title = active
            ? 'Stop the script to edit its parameters. Global settings stay editable while it runs.'
            : 'Open script parameters';
        edit.addEventListener('click', () => {
            if (!this.worldSwitchPending && !this.scriptChangePending && !isActiveState(this.runner.state)) this.editScriptSettings();
        });
        this.settingsBox.appendChild(edit);
    }

    private buildCredentials(): { section: HTMLElement; hidePassword: () => void } {
        const sec = el('div', 'rs2b0t-section');
        sec.appendChild(sectionTitle('credentials'));
        const saved = Credentials.get();

        const userInput = document.createElement('input');
        userInput.className = 'rs2b0t-input';
        userInput.type = 'text';
        userInput.placeholder = 'username';
        userInput.value = NEXTGEN_ACCOUNT || saved?.username || '';
        userInput.readOnly = !!NEXTGEN_ACCOUNT;
        sec.appendChild(labeled('user', userInput));

        const passInput = document.createElement('input');
        passInput.className = 'rs2b0t-input';
        passInput.placeholder = 'password';
        passInput.type = 'password';
        passInput.value = saved?.password ?? '';
        const field = el('div', 'rs2b0t-password');
        field.appendChild(passInput);
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">'
            + '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="m3 3 18 18"/></svg>';
        const setVisible = (visible: boolean): void => {
            passInput.type = visible ? 'text' : 'password';
            toggle.title = visible ? 'Hide password' : 'Show password';
            toggle.setAttribute('aria-label', toggle.title);
        };
        const hidePassword = (): void => setVisible(false);
        hidePassword();
        toggle.addEventListener('click', () => setVisible(passInput.type === 'password'));
        field.appendChild(toggle);
        sec.appendChild(labeled('pass', field));

        Credentials.onChange(creds => {
            hidePassword();
            userInput.value = NEXTGEN_ACCOUNT || creds?.username || '';
            passInput.value = creds?.password ?? '';
        });

        const status = el('div', 'rs2b0t-load-status');

        const buttons = el('div', 'rs2b0t-buttons');
        if (NEXTGEN_WALL) window.addEventListener('message', event => {
            if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== 'rs2b0t:profile-saved') return;
            status.textContent = event.data.ok ? 'Saved to the NextGen vault.' : 'Login was not saved.';
        });
        button(buttons, 'Save', () => {
            if (NEXTGEN_WALL && !passInput.value) {
                status.textContent = 'Enter your game password to save.';
                return;
            }
            AutoRelogin.setCredentials(userInput.value.trim(), passInput.value);
            if (boxId() !== '' && window.parent !== window) {
                window.parent.postMessage({ type: 'rs2b0t:profile-save', username: userInput.value.trim(), password: passInput.value }, window.location.origin);
            }
            status.textContent = NEXTGEN_WALL ? 'Saving to the NextGen vault…' : 'saved locally (plaintext)';
            status.className = 'rs2b0t-load-status rs2b0t-load-ok';
        });
        button(buttons, 'Log in', () => {
            // Why: reading only the last Saved account makes a freshly typed login do nothing, or log in as the wrong bot, until Save is pressed first.
            AutoRelogin.setCredentials(userInput.value.trim(), passInput.value);
            const ok = AutoRelogin.loginNow();
            status.textContent = ok ? 'logging in…' : 'enter a username / already ingame';
            status.className = `rs2b0t-load-status ${ok ? 'rs2b0t-load-ok' : 'rs2b0t-load-error'}`;
        });
        button(buttons, 'Clear', () => {
            AutoRelogin.setCredentials('', '');
            status.textContent = 'cleared';
            status.className = 'rs2b0t-load-status';
        });
        sec.appendChild(buttons);

        const autoRow = el('div', 'rs2b0t-setting rs2b0t-setting-bool');
        const auto = document.createElement('input');
        auto.type = 'checkbox';
        // Mirror runtime state (?autologin=1 / Multibox); enable() may run after the panel is built, so listen for changes (#215).
        auto.checked = AutoRelogin.isAutoLogin();
        auto.addEventListener('change', () => AutoRelogin.setAutoLogin(auto.checked));
        AutoRelogin.onAutoLoginChange(on => {
            auto.checked = on;
        });
        const autoLabel = el('span', 'rs2b0t-setting-label');
        autoLabel.textContent = 'auto-login on title screen';
        autoLabel.title =
            'Unattended: log in by itself whenever sitting on the title screen with saved creds. Off = stay on the title screen until you press Log in (or start a script — a running script still reconnects after a disconnect).';
        autoRow.appendChild(auto);
        autoRow.appendChild(autoLabel);
        sec.appendChild(autoRow);

        sec.appendChild(status);
        return { section: sec, hidePassword };
    }

    private handleStart(rethrow = false): void {
        const meta = ScriptRegistry.get(this.selectedScript);
        if (!meta) {
            return;
        }

        this.paramsModal.close();
        try {
            this.runner.start(meta);
        } catch (err) {
            if (rethrow) throw err;
            console.error('[rs2b0t] start failed', err);
        }
    }

    private handlePause(): void {
        if (this.worldSwitchPending) return;
        if (this.runner.state === 'paused') {
            this.runner.resume();
        } else {
            this.runner.pause();
        }
    }

    private renderScriptControls(): void {
        const state = this.runner.state;
        const active = state === 'running' || state === 'paused' || state === 'stopping';

        this.startBtn.disabled = this.worldSwitchPending || this.scriptChangePending || active;
        this.pauseBtn.disabled = this.worldSwitchPending || !(state === 'running' || state === 'paused');
        this.pauseBtn.textContent = state === 'paused' ? 'Resume' : 'Pause';
        this.stopBtn.disabled = !active || state === 'stopping';
        this.browseBtn.disabled = this.worldSwitchPending || this.scriptChangePending || active;

        const ctx = this.runner.ctx;
        if (!ctx) {
            this.scriptStatus.textContent = 'idle';
        } else {
            const name = this.runner.meta?.name ?? '?';
            const extra = state === 'crashed' && ctx.crashError ? ` — ${ctx.crashError.message}` : ` — ${ctx.loopCount} loops`;
            const text = `${name}: ${state}${extra}`;
            this.scriptStatus.textContent = ctx.activeEvent ? `⚡ ${ctx.activeEvent}` : text;
        }
        this.scriptStatus.className = `rs2b0t-value rs2b0t-state-${state}`;
    }

    private bindLog(): void {
        const ctx = this.runner.ctx;
        if (ctx === this.logContext) return;
        this.unsubLog?.();
        this.logContext = ctx;
        this.logScroll = null;
        this.logBox.replaceChildren();
        if (ctx) {
            for (const line of ctx.log.slice(-VISIBLE_LOG_LINES)) this.appendLogRow(line);
            this.logBox.scrollTop = this.logBox.scrollHeight;
        }
        this.unsubLog = ctx?.onLog(line => this.appendLog(line)) ?? null;
    }

    private appendLog(line: LogLine): void {
        const box = this.logBox;
        const top = box.scrollTop;
        const atBottom = top + box.clientHeight >= box.scrollHeight - 4;
        const oldest = box.childElementCount === VISIBLE_LOG_LINES ? box.firstElementChild : null;
        const removedHeight = !atBottom && oldest ? oldest.getBoundingClientRect().height : 0;
        oldest?.remove();
        this.appendLogRow(line);
        if (atBottom) {
            this.logScroll = null;
            box.scrollTop = box.scrollHeight;
        } else if (oldest) {
            const previous = this.logScroll;
            const start = previous?.actual === top ? previous.requested : top;
            const requested = Math.max(0, start - removedHeight);
            box.scrollTop = requested;
            this.logScroll = { requested, actual: box.scrollTop };
        }
    }

    private appendLogRow(line: LogLine): void {
        const div = el('div', `rs2b0t-log-line rs2b0t-log-${line.level}`);
        const time = new Date(line.time).toTimeString().slice(0, 8);
        div.textContent = `${time} ${line.msg}`;
        this.logBox.appendChild(div);
    }

    private buildRendererControls(renderer: RendererControl): HTMLElement {
        this.rendererControl = renderer;
        const rendering = el('div', 'rs2b0t-section');
        rendering.appendChild(sectionTitle('rendering'));

        const rendererRow = el('label', 'rs2b0t-setting rs2b0t-setting-bool');
        const rendererToggle = document.createElement('input');
        this.rendererToggle = rendererToggle;
        rendererToggle.type = 'checkbox';
        const savedEnabled = localStorage.getItem(rendererEnabledKey());
        rendererToggle.checked = savedEnabled === null ? renderer.enabled() : savedEnabled !== '0';
        const rendererLabel = el('span', 'rs2b0t-setting-label');
        rendererLabel.textContent = 'game renderer';
        rendererLabel.title = 'Stop drawing while the bot, script, connection, and complete scene keep running';
        rendererRow.append(rendererToggle, rendererLabel);
        rendering.appendChild(rendererRow);

        const note = el('div', 'rs2b0t-dim rs2b0t-render-note');
        note.textContent = 'Rail previews stay at 1 FPS. Rendering never pauses the bot.';
        rendering.appendChild(note);

        rendererToggle.addEventListener('change', () => {
            this.setRendererEnabled(rendererToggle.checked);
        });

        renderer.setEnabled(rendererToggle.checked);
        return rendering;
    }

    private maybeRender(minimumIntervalMs: number): void {
        const now = performance.now();
        if (now - this.lastRender < minimumIntervalMs) {
            return;
        }

        this.lastRender = now;
        this.render();
    }

    private render(): void {
        const missing = this.host.selfTestMissing;
        if (!reader.attached()) {
            this.banner.hidden = false;
            this.banner.className = 'rs2b0t-banner rs2b0t-banner-warn';
            this.banner.textContent = 'adapter: not attached';
        } else if (missing.length > 0) {
            this.banner.hidden = false;
            this.banner.className = 'rs2b0t-banner rs2b0t-banner-error';
            this.banner.textContent = `adapter self-test FAILED — missing: ${missing.join(', ')}`;
        } else {
            this.banner.hidden = true;
            this.banner.textContent = '';
        }

        const ingame = reader.ingame();
        this.worldCell.textContent = this.nextgenLabel || (NEXTGEN ? ingame ? 'NextGen' : 'logged out (NextGen)'
            : this.world === null ? ingame ? 'Local engine' : 'logged out (local engine)'
                : ingame ? `World ${this.world}` : `logged out (target World ${this.world})`);
        const scene = reader.sceneState();
        // Ready means logged in with the scene fully built (2); showing a partial scene keeps "ingame" from reading as "safe to inject" (#445).
        this.stateCell.textContent = !ingame
            ? 'title screen'
            : scene === 2
                ? 'ready (scene 2)'
                : `ingame · scene ${scene} (wait)`;

        this.playerCell.textContent = 'player: ' + (reader.localPlayerName() ?? '-');

        const tile = reader.worldTile();
        this.tileCell.textContent = tile ? `${tile.x}, ${tile.z}, ${tile.level}` : '-';

        const modals = reader.modals();
        this.modalsCell.textContent = `main ${modals.main} / side ${modals.side} / chat ${modals.chat}`;

        this.renderScriptControls();
    }
}

function sectionTitle(text: string): HTMLElement {
    const node = el('div', 'rs2b0t-section-title');
    node.textContent = text;
    return node;
}

function row(parent: HTMLElement, label: string): HTMLElement {
    const line = el('div', 'rs2b0t-row');
    const key = el('span', 'rs2b0t-key');
    key.textContent = label;
    const value = el('span', 'rs2b0t-value');
    value.textContent = '-';
    line.appendChild(key);
    line.appendChild(value);
    parent.appendChild(line);
    return value;
}

function button(parent: HTMLElement, label: string, onClick: () => void): HTMLButtonElement {
    const node = document.createElement('button');
    node.className = 'rs2b0t-button';
    node.textContent = label;
    node.addEventListener('click', onClick);
    parent.appendChild(node);
    return node;
}

function labeled(label: string, input: HTMLElement): HTMLElement {
    const rowEl = el('div', 'rs2b0t-setting');
    const key = el('span', 'rs2b0t-setting-label');
    key.textContent = label;
    rowEl.appendChild(key);
    rowEl.appendChild(input);
    return rowEl;
}

function isActiveState(state: string): boolean {
    return state === 'running' || state === 'paused' || state === 'stopping';
}
