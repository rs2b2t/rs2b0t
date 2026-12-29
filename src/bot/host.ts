import './panel/desktopStorage.js';
import { LOGIN_REVISION, NEXTGEN_WALL, TARGET, supportsWorldRouting } from '../client/config/target.js';
import { resolveNodeId, hostedWorld } from '../client/config/worlds.js';
import { worldSelector } from './panel/WorldSelector.js';
import { ClientProt } from '../client/io/ClientProt.js';
import { actions, reader } from './adapter/ClientAdapter.js';
import BotClient from './runtime/BotClient.js';
import { BotHost } from './runtime/BotHost.js';
import { ClueExecutor, TRACE_STORAGE_KEY } from './api/ai/clues/ClueExecutor.js';
import { readTraceRing } from './api/ai/clues/ClueTrace.js';
import { BotDiag } from './runtime/diag/BotDiag.js';
import { Input } from './input/Input.js';
import { Navigator } from './event/webwalk/Navigator.js';
import type { NavPoolHost } from './event/webwalk/NavWorkerClient.js';
import { setNavPackHost } from './event/webwalk/navPack.js';
import { installAbi } from './runtime/abi.js';
import { AutoRelogin } from './runtime/AutoRelogin.js';
import type { LoginCoordination } from './runtime/LoginCoordination.js';
import { RenderGate, type RenderMode } from './runtime/RenderGate.js';
import { RunManager } from './runtime/RunManager.js';
import { bindArmourTrip, type ArmourTrip } from './runtime/WorldSwitch.js';
import { WelcomeDismisser } from './runtime/WelcomeScreen.js';
import { Scheduler } from './runtime/Scheduler.js';
import { ScriptRegistry, type ScriptMeta } from './runtime/ScriptRegistry.js';
import { ScriptRunner } from './runtime/ScriptRunner.js';
import { SettingsStore } from './runtime/Settings.js';
import { StallGuard } from './runtime/StallGuard.js';
import { RandomEventGuardian } from './runtime/RandomEventGuardian.js';
import BotPanel from './panel/BotPanel.js';
import { createRosterClient } from './panel/RosterClient.js';
import Overlay from './panel/Overlay.js';
import { installPaintInput } from './panel/PaintInput.js';
import { paintState } from './paint/paintLogic.js';
import { BUILD_INFO, formatBuildInfo } from './runtime/buildInfo.js';
import { boxId } from './runtime/box.js';
import { watchFailureRepairs } from './runtime/QuestReports.js';
import { ScriptUpdates, type ClientRelease } from './runtime/ScriptUpdates.js';

export { BotClient, BotHost };

export function startWall(builtins: ScriptMeta[], file: string, runtime: string): void {
    ScriptRegistry.installBuiltins(builtins, file);
    ScriptRegistry.runtime = runtime;
    if (typeof document === 'undefined' || !document.getElementById('canvas')) return;
    const scriptUpdates = new ScriptUpdates(file, runtime, import.meta.url);
    const navHost = (NEXTGEN_WALL ? window.parent : window.top ?? window) as Window & NavPoolHost;
    setNavPackHost(navHost);
    Navigator.useWorkerPool(navHost);

    const params = new URLSearchParams(window.location.search);
    const world = TARGET.world ?? hostedWorld(TARGET.wsHost)?.number ?? null;
    const identity = new URLSearchParams(params);
    if (!supportsWorldRouting()) identity.delete('world');
    const nodeid = resolveNodeId(TARGET.wsHost, identity);
    const lowmem = params.get('lowmem') !== '0';
    const members = params.get('members') !== '0';

    const client = new BotClient(nodeid, lowmem, members, () => {
        window.frameElement?.dispatchEvent(new Event('mbx-client-initialized'));
    });
    const frame = window.frameElement as (Element & { armourTrip?: ArmourTrip; loginCoordination?: LoginCoordination | null }) | null;
    bindArmourTrip(() => client.ingame ? world : null, frame?.armourTrip);
    const update = history.state?.wallUpdate;
    if (update) {
        const { wallUpdate, ...rest } = history.state;
        history.replaceState(rest, '');
        RenderGate.setMode(wallUpdate.renderMode);
        RenderGate.backgroundIntervalMs = wallUpdate.backgroundIntervalMs;
        AutoRelogin.setLoginCoordination(frame?.loginCoordination ?? null);
    }
    let reconnectAfterSwitch = false;
    const prepareWorldSwitch = (): boolean => {
        reconnectAfterSwitch ||= client.ingame;
        if (client.ingame) {
            const credentials = actions.loginCredentials();
            AutoRelogin.setCredentials(credentials.username, credentials.password);
        }
        panel?.setWorldSwitchPending(true);
        AutoRelogin.shutdown();
        ScriptRunner.stop('World switch');
        if (['running', 'paused', 'stopping'].includes(ScriptRunner.state)) return false;
        return client.prepareWorldSwitch();
    };

    const cancelWorldSwitch = (): void => {
        ScriptRunner.stop('World switch cancelled');
        client.cancelWorldSwitch();
        AutoRelogin.cancelWorldSwitch();
        panel?.setWorldSwitchPending(false);
        reconnectAfterSwitch = false;
    };

    const panelRoot = document.getElementById('bot-panel');
    let panel: BotPanel | null = null;
    const saveProfile = (ingame: boolean, name: string | undefined, state: string, release: ClientRelease) => {
        history.replaceState({ ...history.state, wallUpdate: {
            release, name, state, autoLogin: AutoRelogin.isAutoLogin(), ingame,
            renderMode: RenderGate.mode, backgroundIntervalMs: RenderGate.backgroundIntervalMs
        } }, '');
        AutoRelogin.shutdown();
    };
    client.onGameCacheUpdate = login => {
        const state = AutoRelogin.isPausedForReconnect() ? 'running' : ScriptRunner.state;
        const name = state === 'running' || state === 'paused' ? ScriptRunner.meta?.name : panel?.selectedScriptName();
        saveProfile(login, name, state, scriptUpdates.currentRelease);
    };
    if (panelRoot) {
        panel = new BotPanel(panelRoot, BotHost, {
            enabled: () => RenderGate.enabled,
            setEnabled: enabled => {
                RenderGate.setEnabled(enabled);
                document.body.classList.toggle('rs2b0t-renderer-off', !enabled);
            }
        }, ScriptRunner, scriptUpdates, (release, name, state) => {
            saveProfile(client.ingame, name, state, release);
            window.location.reload();
        });
    }

    if (panelRoot) {
        if (window.top === window.self && supportsWorldRouting()) {
            panelRoot.querySelector('.rs2b0t-meta')?.after(worldSelector({
                mode: 'single', location: new URL(window.location.href), prepare: prepareWorldSwitch, cancel: cancelWorldSwitch,
                navigate: url => {
                    const destination = new URL(url);
                    if (reconnectAfterSwitch) destination.searchParams.set('autologin', '1');
                    window.location.assign(destination.href);
                }
            }));
        }
    }

    const overlayCanvas = document.getElementById('overlay');
    if (overlayCanvas instanceof HTMLCanvasElement) {
        new Overlay(overlayCanvas);
    }

    const gameCanvas = document.getElementById('canvas');
    if (gameCanvas) {
        installPaintInput(gameCanvas);
    }

    installAbi();

    if (params.get('autorelogin') !== '0') {
        AutoRelogin.enable(update?.autoLogin ?? (params.get('autologin') === '1'), update?.ingame === true);
    }

    if (update?.name && panel && ScriptRegistry.ownsBuiltin(update.name)) {
        panel.assignScript(update.name);
        if (update.state === 'running' || update.state === 'paused') {
            ScriptRunner.start(ScriptRegistry.get(update.name)!, update.state === 'paused');
        }
    }

    if (panel) {
        const controls = panel;
        watchFailureRepairs(() => {
            const script = ['running', 'paused'].includes(ScriptRunner.state) ? ScriptRunner.meta?.name : controls.selectedScriptName();
            return script && ScriptRegistry.ownsBuiltin(script) ? { profile: boxId() || reader.localPlayerName() || 'standalone', script } : null;
        }, async repairs => {
            await controls.reloadScript(repairs);
            return { source: scriptUpdates.installedSource, build: scriptUpdates.build, runtime };
        });
    }

    StallGuard.enable();

    WelcomeDismisser.enable();

    // Solve randoms whenever the scene is live, even with no script looping.
    if (params.get('randomevents') !== '0') {
        RandomEventGuardian.enable();
    }

    if (params.get('run') !== '0') {
        RunManager.enable();
    }

    if (typeof document !== 'undefined' && window.top === window.self) {
        document.addEventListener('visibilitychange', () => {
            RenderGate.setMode(document.hidden ? 'background' : 'focused');
        });
    }

    console.log(`[rs2b0t] build ${formatBuildInfo()}`);

    (globalThis as Record<string, unknown>).rs2b0t = {
        prepareWorldSwitch, cancelWorldSwitch, world,
        roster: panel ? createRosterClient(panel) : null,
        client, host: BotHost, runner: ScriptRunner, registry: ScriptRegistry,
        reader, actions, navigator: Navigator, runManager: RunManager,
        input: Input, scheduler: Scheduler,
        renderGate: RenderGate,
        build: BUILD_INFO,
        // Why: the harnesses send cheats as raw packets, and CLIENT_CHEAT moved from 224 to 34 at revision 289, so the number comes off the bundle rather than being copied into every harness.
        protocol: { version: LOGIN_REVISION, clientCheat: ClientProt.CLIENT_CHEAT },
        diag: () => BotDiag.drain(),
        setRenderMode: (mode: RenderMode) => RenderGate.setMode(mode),
        setCredentials: (u: string, p: string) => AutoRelogin.setCredentials(u, p),
        setAutoLogin: (on: boolean) => AutoRelogin.setAutoLogin(on),
        isAutoLogin: () => AutoRelogin.isAutoLogin(),
        setLoginCoordination: (coordination: LoginCoordination | null) => {
            if (frame) frame.loginCoordination = coordination;
            AutoRelogin.setLoginCoordination(coordination);
        },
        startSelectedScript: () => panel?.startSelectedScript(),
        stopScript: () => panel?.stopScript(),
        setRendererEnabled: (enabled: boolean) => panel?.setRendererEnabled(enabled),
        clueProgress: () => ClueExecutor.current,
        paint: paintState,
        clueTraces: () => readTraceRing(localStorage, TRACE_STORAGE_KEY),
        settings: {
            save: (name: string, key: string, raw: string) => SettingsStore.save(name, key, raw),
            saved: (name: string, key: string) => SettingsStore.saved(name, key)
        }
    };
}
