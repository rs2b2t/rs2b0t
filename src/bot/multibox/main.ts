import { installGameTabs } from './GameTabs.js';
import type { LoginCoordinationRegistry } from '../runtime/LoginCoordination.js';
import '../panel/desktopStorage.js';
import { resolveWorldNumber, type WorldNumber } from '../../client/config/worlds.js';
import { installVisibilityTableCache } from '../../client/dash3d/VisibilityTable.js';
import { NEXTGEN, NEXTGEN_ACCOUNT, NEXTGEN_WALL, supportsWorldRouting } from '../../client/config/target.js';
import { BUILD_INFO, formatBuildInfo } from '../runtime/buildInfo.js';
import { installNavWorkerPool, type NavPoolHost } from '../event/webwalk/NavWorkerClient.js';
import { installWorkerClockHub } from '../runtime/WorkerClock.js';
import { installDiagnostics } from './installDiagnostics.js';
import { TrafficCollector } from '../adapter/TrafficAdapter.js';
import { DomSlotOps, orderedSlotElements } from './DomSlotOps.js';
import { indexByUsername, MultiBoxController, normalizeUsername } from './MultiBoxController.js';
import { ProfileChooser } from './ProfileChooser.js';
import { vault, type Profile, type TabReplacement } from './ProfileVault.js';
import { renderRailTile, slotIsRunning } from './RailTile.js';
import { getQuestReport, listQuestReports, subscribeQuestReports } from '../runtime/QuestReports.js';
import { installQuestReportInbox } from './QuestReportInbox.js';
import { ResourcePanel } from './ResourcePanel.js';
import { SettingsPanel } from './SettingsPanel.js';
import { RosterActions, type RosterProfile } from './RosterActions.js';
import { RosterPanel } from './RosterPanel.js';
import { TabBar } from './TabBar.js';
import { BotTabMenu } from './BotTabMenu.js';
import { VaultPrompt } from './VaultPrompt.js';
import { applyBoxStorage, collectBoxStorage } from './ProfileTransfer.js';
import type { Account, SlotSnapshot } from './types.js';

type DesktopWall = Window & { rs2b0tLoginCoordinator?: LoginCoordinationRegistry & { parallelism: number } };

if (typeof window !== 'undefined') {
    installVisibilityTableCache(window);
    installWorkerClockHub(window);
    installNavWorkerPool(window as Window & NavPoolHost, (window as DesktopWall).rs2b0tLoginCoordinator?.parallelism);
}

function boot(): void {
    console.log(`[rs2b0t] multibox build ${formatBuildInfo()}`);
    const buildEl = document.getElementById('mbx-build');
    if (buildEl) {
        buildEl.textContent = BUILD_INFO.label;
        buildEl.title = `commit ${BUILD_INFO.commit}${BUILD_INFO.dirty ? ' (dirty tree)' : ''}\nbuilt ${BUILD_INFO.builtAt || '—'}`;
    }

    const rail = document.getElementById('mbx-rail')!;
    const tabStrip = document.getElementById('mbx-tabs')!;
    const addTile = document.getElementById('mbx-add')!;

    const worldRouting = supportsWorldRouting();
    const sharedLogin = (window as DesktopWall).rs2b0tLoginCoordinator;
    const ops = new DomSlotOps(rail, addTile, worldRouting, sharedLogin?.parallelism);
    const defaultWorld = worldRouting ? resolveWorldNumber(window.location.host, new URLSearchParams(window.location.search)) : 1;
    const controller = new MultiBoxController(ops, sharedLogin, defaultWorld, NEXTGEN, NEXTGEN_ACCOUNT);
    if (NEXTGEN && !NEXTGEN_ACCOUNT) {
        document.title = 'rs2b0t | NextGen WALL';
        addTile.textContent = '+ add NextGen character';
        addTile.title = 'One NextGen character at a time. Remove the current slot to change characters.';
    }
    let roster: RosterPanel | null = null;
    const worldWrites = new Set<string>();
    const startAll = document.getElementById('mbx-start-all') as HTMLButtonElement;
    const stopAll = document.getElementById('mbx-stop-all') as HTMLButtonElement;
    const renderersOff = document.getElementById('mbx-renderers-off') as HTMLButtonElement;
    const renderersOn = document.getElementById('mbx-renderers-on') as HTMLButtonElement;
    startAll.addEventListener('click', () => controller.startAll());
    stopAll.addEventListener('click', () => controller.stopAll());
    renderersOff.addEventListener('click', () => controller.setAllRenderers(false));
    renderersOn.addEventListener('click', () => controller.setAllRenderers(true));
    const traffic = new TrafficCollector({ wall: document });
    const resources = new ResourcePanel(
        {
            botCount: document.getElementById('mbx-resource-bots')!,
            cpu: document.getElementById('mbx-resource-cpu')!,
            memory: document.getElementById('mbx-resource-memory')!,
            traffic: document.getElementById('mbx-resource-traffic')!,
            cpuRow: document.getElementById('mbx-resource-cpu-row')!,
            memoryRow: document.getElementById('mbx-resource-memory-row')!
        },
        { getTrafficSnapshot: () => traffic.snapshot() }
    );

    let draggingId: number | null = null;
    let suppressClick = false;
    let orderWrite = Promise.resolve();
    const pendingTabEdits: (() => Promise<void>)[] = [];
    const tabSaveError = document.createElement('div');
    tabSaveError.setAttribute('role', 'alert');
    const retryTabSave = document.createElement('button');
    retryTabSave.type = 'button';
    retryTabSave.textContent = 'Retry';
    retryTabSave.addEventListener('click', () => queueTabEdit());
    let restoringTabs: Promise<void> | null = null;
    let wallOnlyTabs = new Set<string>();

    function afterTabRestore<T>(action: () => T): T | Promise<T> {
        return restoringTabs ? restoringTabs.then(action) : action();
    }

    function updateSavedTabs(update: () => Promise<void>): Promise<void> {
        const start = () => {
            const write = orderWrite.then(update);
            orderWrite = write.catch(() => {});
            return write;
        };
        const write = restoringTabs ? restoringTabs.then(start) : start();
        const ready = write.catch(() => {});
        restoringTabs = ready;
        return write.finally(() => {
            if (restoringTabs === ready) restoringTabs = null;
        });
    }

    function railTiles(): HTMLElement[] {
        return orderedSlotElements(rail);
    }

    function clearDropMarker(): void {
        for (const tile of Array.from(rail.querySelectorAll('.mbx-drop-before, .mbx-drop-after'))) {
            tile.classList.remove('mbx-drop-before', 'mbx-drop-after');
        }
    }

    function persistSlotOrder(): void {
        if (vault.status() !== 'unlocked') {
            return;
        }
        const usernames = controller.snapshot().map(slot => slot.username);
        orderWrite = orderWrite.then(() => vault.reorder(usernames)).catch(err => console.error('[rs2b0t] failed to save bot order', err));
    }

    async function flushTabEdits(): Promise<void> {
        while (pendingTabEdits.length) {
            await pendingTabEdits[0]();
            pendingTabEdits.shift();
        }
        tabSaveError.remove();
    }

    function queueTabEdit(save?: () => Promise<void>): void {
        orderWrite = orderWrite.then(() => {
            if (save) pendingTabEdits.push(save);
            return flushTabEdits();
        }).catch(err => {
            tabSaveError.replaceChildren('Tab edits could not be saved. ', retryTabSave);
            tabStrip.after(tabSaveError);
            console.error('[rs2b0t] failed to save tab state', err);
        });
    }

    function persistActiveTab(tab: string): void {
        if (vault.status() !== 'unlocked' || controller.activeTab() !== tab) return;
        queueTabEdit(() => vault.saveActiveTab(tab));
    }

    function persistTabState(previousTabs: string[], selected?: string, moved: SlotSnapshot[] = [], replaced?: TabReplacement): void {
        if (vault.status() !== 'unlocked') {
            return;
        }
        const customTabs = controller.tabs().slice(1);
        const tabByUser = new Map(moved.map(slot => [slot.username, slot.tab]));
        const activeTab = selected === controller.activeTab() ? selected : undefined;
        queueTabEdit(() => vault.saveTabState(customTabs, tabByUser, activeTab, replaced, previousTabs));
    }

    function mutateTabs(action: () => boolean, movedIds?: () => number[], replaced?: TabReplacement) {
        return afterTabRestore(() => {
            let previousTabs = controller.tabs().slice(1);
            const previousActive = controller.activeTab();
            const ids = new Set(movedIds?.());
            const changed = action();
            if (changed) {
                const active = controller.activeTab();
                if (active !== previousActive && wallOnlyTabs.delete(active)) {
                    previousTabs = previousTabs.filter(tab => tab !== active);
                }
                if (replaced && wallOnlyTabs.delete(replaced.from) && replaced.to !== undefined) {
                    wallOnlyTabs.add(replaced.to);
                }
                const slots = controller.snapshot();
                renderRail(slots);
                const moved = ids.size ? slots.filter(slot => ids.has(slot.id)) : [];
                persistTabState(previousTabs, active !== previousActive ? active : undefined, moved, replaced);
            }
            return changed;
        });
    }

    function renameTab(from: string, to: string) {
        return mutateTabs(() => controller.renameTab(from, to), undefined, { from, to: to.trim() });
    }

    function removeTab(from: string) {
        const members = () => controller.snapshot().filter(slot => slot.tab === from).map(slot => slot.id);
        return mutateTabs(() => controller.removeTab(from), members, { from });
    }

    function setSlotTab(id: number, tab: string) {
        return mutateTabs(() => controller.setSlotTab(id, tab), () => [id]);
    }

    function focusSlot(id: number) {
        return mutateTabs(() => {
            const previousActive = controller.activeTab();
            controller.focus(id);
            if (controller.activeTab() !== previousActive) return true;
            renderRail();
            return false;
        });
    }

    const tabBar = new TabBar(tabStrip, {
        onSelect: name => void mutateTabs(() => controller.setActiveTab(name)),
        onAdd: name => mutateTabs(() => controller.addTab(name)),
        onRename: renameTab,
        onRemove: removeTab,
        onMove: (name, toIndex) => void mutateTabs(() => controller.moveTab(name, toIndex)),
        onDropBot: setSlotTab
    });
    const botTabMenu = new BotTabMenu(setSlotTab);
    rail.addEventListener('contextmenu', ev => {
        if (NEXTGEN_ACCOUNT) return;
        const tile = (ev.target as HTMLElement).closest<HTMLElement>('.mbx-slot');
        if (!tile) return;
        const slot = controller.snapshot()[railTiles().indexOf(tile)];
        if (!slot) return;
        ev.preventDefault();
        botTabMenu.open(slot, controller.tabs(), ev.clientX, ev.clientY, rail);
    });

    function moveSlot(id: number, toIndex: number): boolean {
        if (!controller.move(id, toIndex)) {
            return false;
        }
        renderRail();
        persistSlotOrder();
        return true;
    }

    function revealFocusedTile(): void {
        const index = controller.snapshot().findIndex(slot => slot.focused);
        railTiles()[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    // Why: the iframe would otherwise swallow the click, so tiles carry a click-catching overlay (.mbx-hit) and the rail can still switch bots.
    rail.addEventListener('click', ev => {
        if (suppressClick) {
            return;
        }
        const tile = (ev.target as HTMLElement).closest('.mbx-slot');
        if (!tile) return;
        const idx = railTiles().indexOf(tile as HTMLElement);
        const snap = controller.snapshot()[idx];
        if (!snap) return;
        const target = ev.target as HTMLElement;
        if (target.closest('.mbx-world-select')) return;
        if (target.closest('.mbx-world-switch')) {
            const selected = (tile.querySelector('.mbx-world-select') as HTMLSelectElement).value;
            void changeSlotWorld(snap.id, Number(selected) as WorldNumber);
            return;
        }
        if (target.closest('.mbx-world-cancel')) {
            controller.cancelSlotWorldSwitch(snap.id);
            renderRail();
            return;
        }
        if ((ev.target as HTMLElement).closest('.mbx-close')) {
            controller.remove(snap.id);
        } else {
            controller.focus(snap.id);
        }
        rail.focus({ preventScroll: true });
        renderRail();
    });

    rail.addEventListener('keydown', ev => {
        if (ev.target !== rail || ev.altKey || ev.ctrlKey || ev.metaKey) {
            return;
        }
        const direction = ev.key === 'ArrowUp' ? -1 : ev.key === 'ArrowDown' ? 1 : null;
        if (direction === null) {
            return;
        }
        ev.preventDefault();
        const changed = ev.shiftKey
            ? controller.moveFocused(direction)
            : controller.focusAdjacent(direction);
        if (!changed) {
            return;
        }
        renderRail();
        if (ev.shiftKey) {
            persistSlotOrder();
        }
        revealFocusedTile();
    });

    rail.addEventListener('dragstart', ev => {
        const target = ev.target as HTMLElement;
        if (target.closest('#mbx-tabs')) {
            // chip drags belong to the TabBar
            return;
        }
        const tile = target.closest('.mbx-slot');
        if (!tile || target.closest('button, select, input')) {
            ev.preventDefault();
            return;
        }
        const index = railTiles().indexOf(tile as HTMLElement);
        const slot = controller.snapshot()[index];
        if (!slot) {
            ev.preventDefault();
            return;
        }
        draggingId = slot.id;
        tile.classList.add('is-dragging');
        if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData('text/plain', String(slot.id));
        }
    });

    rail.addEventListener('dragover', ev => {
        if (draggingId === null) {
            return;
        }
        const tile = (ev.target as HTMLElement).closest('.mbx-slot');
        if (!tile) {
            return;
        }
        const index = railTiles().indexOf(tile as HTMLElement);
        const slot = controller.snapshot()[index];
        if (!slot || slot.id === draggingId) {
            clearDropMarker();
            return;
        }
        ev.preventDefault();
        if (ev.dataTransfer) {
            ev.dataTransfer.dropEffect = 'move';
        }
        clearDropMarker();
        const rect = tile.getBoundingClientRect();
        tile.classList.add(ev.clientY < rect.top + rect.height / 2 ? 'mbx-drop-before' : 'mbx-drop-after');
    });

    rail.addEventListener('drop', ev => {
        if (draggingId === null) {
            return;
        }
        const tile = (ev.target as HTMLElement).closest('.mbx-slot');
        if (!tile) {
            return;
        }
        ev.preventDefault();
        const slots = controller.snapshot();
        const fromIndex = slots.findIndex(slot => slot.id === draggingId);
        const targetIndex = railTiles().indexOf(tile as HTMLElement);
        if (fromIndex < 0 || targetIndex < 0) {
            return;
        }
        const rect = tile.getBoundingClientRect();
        let destination = targetIndex + (ev.clientY >= rect.top + rect.height / 2 ? 1 : 0);
        if (fromIndex < destination) {
            destination--;
        }
        if (moveSlot(draggingId, destination)) {
            suppressClick = true;
            window.setTimeout(() => {
                suppressClick = false;
            }, 0);
        }
        clearDropMarker();
    });

    rail.addEventListener('dragend', () => {
        draggingId = null;
        clearDropMarker();
        for (const tile of Array.from(rail.querySelectorAll('.is-dragging'))) {
            tile.classList.remove('is-dragging');
        }
    });

    const chooser = new ProfileChooser((p, focus) => {
        const previousActive = controller.activeTab();
        const added = controller.add(p);
        const slot = added ?? controller.snapshot().find(s => normalizeUsername(s.username) === normalizeUsername(p.username));
        if (focus && slot) controller.focus(slot.id);
        const selected = controller.activeTab();
        renderRail();
        afterTabRestore(() => {
            if (p.tab === undefined && slot && vault.status() === 'unlocked') {
                const saved = vault.list().find(profile => profile.username === p.username);
                const current = controller.snapshot().find(s => s.id === slot.id);
                if (saved && current && current.tab !== saved.tab) {
                    persistTabState(controller.tabs().slice(1), selected !== previousActive ? selected : undefined, [current]);
                    return;
                }
            }
            if (selected !== previousActive) persistActiveTab(selected);
        });
    }, {
        defaultWorld, worldRouting, onWorldChange: worldRouting ? changeProfileWorld : undefined,
        onLoadGroup: (profiles, tab) => {
            mergeSavedTabs(vault.tabState().tabs);
            const selected = tab && controller.setActiveTab(tab);
            controller.addGroup(profiles);
            renderRail();
            if (selected) afterTabRestore(() => persistActiveTab(tab));
        }
    });
    document.body.appendChild(chooser.el);

    function savedNextgenLogin() {
        return vault.status() === 'unlocked' ? vault.list().find(p => p.username === NEXTGEN_ACCOUNT) : undefined;
    }

    const prompt = new VaultPrompt(vault);
    document.body.appendChild(prompt.el);
    const canManage = () => vault.status() === 'unlocked' || (!!NEXTGEN_ACCOUNT && vault.status() === 'empty');
    const unlockManagement = async () => canManage() || ensureUnlocked();
    const reportButton = document.querySelector<HTMLButtonElement>('#mbx-reports');
    const reportDialog = document.querySelector<HTMLDialogElement>('#mbx-report-dialog');
    const reports = reportButton && reportDialog
        ? installQuestReportInbox(reportButton, reportDialog, listQuestReports, getQuestReport, unlockManagement, canManage)
        : null;
    const unsubscribeReports = reports && subscribeQuestReports(reports.refresh);
    window.addEventListener('storage', event => {
        if (event.key === 'rs2b0t:multibox:profiles') {
            const pendingWrites = orderWrite;
            void pendingWrites.then(() => vault.refresh()).then(() => {
                if (pendingWrites !== orderWrite) return;
                if (pendingTabEdits.length) {
                    pendingTabEdits.length = 0;
                    tabSaveError.textContent = 'Tab edits could not be saved. Check the groups and retry your edit.';
                }
                if (vault.status() !== 'unlocked') {
                    chooser.close();
                    roster?.close();
                    reports?.close();
                    return;
                }
                if (tabsHydrated) syncSavedGroups();
                else hydrateTabState();
                if (!chooser.el.hidden) chooser.open();
                roster?.refresh();
            }).catch(error => console.error('[rs2b0t] failed to refresh saved accounts', error));
        }
    });

    let tabsHydrated = false;
    function hydrateTabState(): void {
        if (tabsHydrated) {
            return;
        }
        tabsHydrated = true;
        const { tabs, activeTab } = vault.tabState();
        controller.setTabState(tabs, activeTab);
        renderRail();
    }

    async function ensureUnlocked(): Promise<boolean> {
        const ok = await prompt.ensureUnlocked();
        if (ok) {
            hydrateTabState();
        }
        return ok;
    }

    async function changeProfileWorld(profile: Profile, world: WorldNumber): Promise<boolean> {
        if (!worldRouting) return false;
        const identity = normalizeUsername(profile.username);
        if (worldWrites.has(identity)) return false;
        worldWrites.add(identity);
        try {
            const slot = controller.snapshot().find(candidate => normalizeUsername(candidate.username) === identity);
            if (slot && (slot.targetWorld !== world || slot.switchingWorld !== null)) {
                if (!await controller.switchWorld(slot.id, world)) {
                    return false;
                }
            }
            await vault.setWorld(profile.username, world);
            return true;
        } finally {
            worldWrites.delete(identity);
            renderRail();
        }
    }

    async function changeSlotWorld(id: number, world: WorldNumber): Promise<boolean> {
        if (!worldRouting || (world !== 1 && world !== 2 && world !== 3)) return false;
        const slot = controller.snapshot().find(candidate => candidate.id === id);
        if (!slot || !(await ensureUnlocked())) return false;
        const profile = vault.list().find(candidate => normalizeUsername(candidate.username) === normalizeUsername(slot.username));
        try {
            if (profile) return await changeProfileWorld(profile, world);
            const changed = await controller.switchWorld(id, world);
            renderRail();
            return changed;
        } catch {
            return false;
        }
    }

    function mergeSavedTabs(tabs: string[]): void {
        let changed = false;
        for (const tab of tabs) {
            if (controller.addTab(tab)) changed = true;
        }
        if (changed) renderRail();
    }

    function syncSavedGroups(): void {
        const { tabs, assignments } = vault.adoptGroupState();
        mergeSavedTabs(tabs);
        const groups = indexByUsername(assignments);
        const liveTabs = new Set(tabs);
        for (const slot of controller.snapshot()) {
            const tab = groups.get(slot.username);
            if (tab) controller.setSlotTab(slot.id, tab);
            else if (slot.tab !== 'Main') liveTabs.add(slot.tab);
        }
        for (const tab of controller.tabs().slice(1)) {
            if (!liveTabs.has(tab)) controller.removeTab(tab);
        }
        wallOnlyTabs = new Set(controller.tabs().slice(1).filter(tab => !tabs.includes(tab)));
        controller.setTabState([...tabs, ...wallOnlyTabs], controller.activeTab());
        renderRail();
    }

    const confirmLegacy = (suffix: string, user: string) =>
        window.confirm(`Older versions shared "${suffix}" between standalone settings and profile "${user}". Does this setting belong to that profile?`);
    const settings = new SettingsPanel({
        askEveryTime: () => prompt.askEveryTime(),
        confirmLegacy,
        ensureUnlocked: () => ensureUnlocked(),
        snapshot: () => ({
            ...vault.snapshot(),
            storage: collectBoxStorage(vault.list().map(p => p.username), confirmLegacy)
        }),
        replaceAll: data => updateSavedTabs(async () => {
            const previous = vault.list().map(p => p.username);
            await vault.replaceAll(data);
            pendingTabEdits.length = 0;
            tabSaveError.remove();
            let settingsApplied = false;
            try {
                applyBoxStorage(data.storage, [...previous, ...data.profiles.map(p => p.username)]);
                settingsApplied = true;
            } finally {
                vault.adoptGroupState();
                try {
                    controller.restoreProfiles(vault.list(), data.tabs, data.activeTab, settingsApplied);
                } finally {
                    wallOnlyTabs = new Set(controller.tabs().slice(1).filter(tab => !data.tabs.includes(tab)));
                    renderRail();
                }
            }
        }),
        beforeExport: async () => {
            await afterTabRestore(() => orderWrite);
            if (pendingTabEdits.length) throw new Error('Tab edits could not be saved. Retry the save before exporting.');
        }
    });
    document.body.appendChild(settings.el);
    document.getElementById('mbx-settings')!.addEventListener('click', () => settings.open());

    function rosterProfiles(): RosterProfile[] {
        const profiles = new Map<string, RosterProfile>();
        for (const profile of vault.status() === 'unlocked' ? vault.list() : []) {
            if (NEXTGEN_ACCOUNT && profile.username !== NEXTGEN_ACCOUNT) continue;
            profiles.set(normalizeUsername(profile.username), {
                username: profile.username, tab: profile.tab ?? 'Main', world: profile.world ?? defaultWorld
            });
        }
        for (const slot of controller.snapshot()) {
            profiles.set(normalizeUsername(slot.username), {
                username: slot.username, tab: slot.tab, world: slot.targetWorld, slot
            });
        }
        return [...profiles.values()];
    }

    const rosterActions = new RosterActions({
        profiles: rosterProfiles,
        client: profile => profile.slot ? controller.rosterClient(profile.slot.id) : null,
        load: profile => {
            const saved = vault.list().find(p => p.username === profile.username);
            return saved ? controller.add({ ...saved, tab: profile.tab }) : null;
        },
        setWorld: async (profile, world) => {
            const saved = vault.list().find(p => normalizeUsername(p.username) === normalizeUsername(profile.username));
            if (saved) return changeProfileWorld(saved, world);
            return profile.slot ? changeSlotWorld(profile.slot.id, world) : false;
        }
    });
    roster = new RosterPanel(rosterActions, {
        tabs: () => controller.tabs(),
        activeTab: () => controller.activeTab(),
        worldRouting,
        assignGroup: NEXTGEN_ACCOUNT ? undefined : (usernames, name) => updateSavedTabs(async () => {
            await flushTabEdits();
            await vault.assignGroup(usernames, name);
            syncSavedGroups();
        }),
        edit: async profile => {
            const current = rosterProfiles().find(p => p.username === profile.username);
            const client = current?.slot ? controller.rosterClient(current.slot.id) : null;
            if (!current?.slot || !client) throw new Error('Load this profile and wait for its client before editing.');
            await focusSlot(current.slot.id);
            await rosterActions.edit(current);
        }
    });
    document.body.appendChild(roster.el);
    const manage = document.getElementById('mbx-manage');
    manage?.addEventListener('click', () => {
        void unlockManagement().then(ok => { if (ok) roster?.open(manage); });
    });

    addTile.addEventListener('click', () => {
        void ensureUnlocked().then(ok => {
            if (ok) {
                if (NEXTGEN_ACCOUNT) {
                    const account = savedNextgenLogin();
                    if (account) controller.loadCredentials(account);
                    addTile.hidden = true;
                } else chooser.open();
            }
        });
    });

    window.addEventListener('message', ev => {
        if (ev.origin !== location.origin) return;
        const d = ev.data as { type?: string; username?: string; password?: string };
        if (d?.type !== 'rs2b0t:profile-save' || typeof d.username !== 'string' || d.username.length === 0 || typeof d.password !== 'string') return;
        const { username, password } = d;
        const source = document.querySelector<HTMLIFrameElement>('iframe.mbx-frame')?.contentWindow;
        if (NEXTGEN_WALL && ((NEXTGEN_ACCOUNT && username !== NEXTGEN_ACCOUNT) || ev.source !== source || !password)) return;
        const saved = (ok: boolean) => {
            if (NEXTGEN_WALL) source?.postMessage({ type: 'rs2b0t:profile-saved', ok }, location.origin);
        };
        void ensureUnlocked().then(ok => {
            if (!ok) return saved(false);
            return updateSavedTabs(async () => {
                const identity = normalizeUsername(username);
                const slot = controller.snapshot().find(s => normalizeUsername(s.username) === identity);
                await vault.upsert({ username, password }, slot?.tab);
                if (NEXTGEN_ACCOUNT) addTile.hidden = true;
                if (slot && vault.tabState().tabs.includes(slot.tab)) wallOnlyTabs.delete(slot.tab);
            }).then(() => saved(true));
        }).catch(error => {
            saved(false);
            console.error('[rs2b0t] failed to save profile', error);
        });
    });

    const app = document.getElementById('mbx-app')!;
    const drawer = document.getElementById('mbx-drawer')!;
    const RAIL_HIDDEN_KEY = 'rs2b0t:multibox:railHidden';
    function setRailHidden(hidden: boolean): void {
        app.classList.toggle('mbx-rail-hidden', hidden);
        drawer.textContent = hidden ? '◀' : '▶';
        localStorage.setItem(RAIL_HIDDEN_KEY, hidden ? '1' : '0');
        // the focused slot re-fits the widened/narrowed main pane via its resize listener
        window.dispatchEvent(new Event('resize'));
    }
    drawer.addEventListener('click', () => setRailHidden(!app.classList.contains('mbx-rail-hidden')));
    if (localStorage.getItem(RAIL_HIDDEN_KEY) === '1') {
        setRailHidden(true);
    }

    // Bind live status (name + running dot) onto the rail tiles, which DomSlotOps keeps in slot order, so snapshot[i] is tile[i].
    // Why: tabs filter by visibility only, hidden tiles stay in the DOM, keeping that mapping intact.
    function renderRail(snaps = controller.snapshot()): void {
        tabBar.render(controller.tabs(), controller.activeTab());
        resources.setBotCount(snaps.length, snaps.filter(slotIsRunning).length);
        const empty = snaps.length === 0;
        startAll.disabled = empty;
        stopAll.disabled = empty;
        renderersOff.disabled = empty;
        renderersOn.disabled = empty;
        const tiles = railTiles();
        if (NEXTGEN && !NEXTGEN_ACCOUNT) addTile.style.display = tiles.length ? 'none' : '';
        if (tiles.length !== snaps.length) {
            throw new Error(`rail desync: ${tiles.length} tiles vs ${snaps.length} slots`);
        }
        const activeTab = controller.activeTab();
        snaps.forEach((s, i) => {
            renderRailTile(tiles[i], s);
            tiles[i].classList.toggle('mbx-tab-hidden', s.tab !== activeTab);
        });
        roster?.refresh();
    }

    window.setInterval(renderRail, 1000);
    resources.start();
    window.addEventListener(
        'pagehide',
        () => {
            botTabMenu.close();
            roster?.close();
            reports?.close();
            unsubscribeReports?.();
            resources.stop();
            traffic.close();
        },
        { once: true }
    );
    if (NEXTGEN_ACCOUNT) {
        controller.add({ username: NEXTGEN_ACCOUNT, password: savedNextgenLogin()?.password ?? '' });
        addTile.textContent = 'Unlock saved login';
        addTile.hidden = vault.status() === 'empty' || vault.status() === 'unlocked';
    } else if (NEXTGEN_WALL && vault.status() === 'unlocked') {
        const profiles = vault.list();
        if (profiles.length === 1) controller.add(profiles[0]);
    }
    renderRail();
    installGameTabs(rail, app, visible => controller.setVisible(visible));

    const diagnostics = installDiagnostics(window, () => Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe.mbx-frame')));

    (globalThis as Record<string, unknown>).multibox = {
        build: BUILD_INFO,
        controller,
        diagnostics: () => diagnostics.dump(),
        diagCompare: (agoMs: number) => diagnostics.compare(agoMs),
        diagDownload: () => diagnostics.download(),
        add: (a?: Account) => {
            const slot = controller.add(a);
            renderRail();
            return slot;
        },
        focus: (id: number) => void focusSlot(id),
        move: (id: number, toIndex: number) => moveSlot(id, toIndex),
        slots: () => controller.snapshot(),
        setWorld: (id: number, world: WorldNumber) => changeSlotWorld(id, world),
        cancelWorldSwitch: (id: number) => {
            controller.cancelSlotWorldSwitch(id);
            renderRail();
        },
        tabs: () => controller.tabs(),
        activeTab: () => controller.activeTab(),
        addTab: (name: string) => mutateTabs(() => controller.addTab(name)),
        renameTab,
        removeTab,
        moveTab: (name: string, toIndex: number) => mutateTabs(() => controller.moveTab(name, toIndex)),
        setActiveTab: (name: string) => mutateTabs(() => controller.setActiveTab(name)),
        setSlotTab,
        importProfiles: async (json: string | Profile[]): Promise<number> => {
            if (!(await prompt.ensureUnlocked())) {
                return 0;
            }
            const arr = typeof json === 'string' ? (JSON.parse(json) as Profile[]) : json;
            let n = 0;
            for (const p of Array.isArray(arr) ? arr : []) {
                if (NEXTGEN_ACCOUNT && p?.username !== NEXTGEN_ACCOUNT) continue;
                if (p && typeof p.username === 'string' && p.username.length > 0 && typeof p.password === 'string') {
                    await vault.upsert(p);
                    n++;
                }
            }
            return n;
        },
        profiles: (): string[] => vault.list().map(p => p.username)
    };
}

function startWall(): void {
    if (!NEXTGEN_WALL) return boot();
    void navigator.locks.request('nextgen-wall', { ifAvailable: true }, async lock => {
        if (!lock) return parent.postMessage('wall:busy', new URL(document.referrer).origin);
        if (vault.status() === 'locked' && !vault.askEveryTime) {
            await vault.openOnDevice().catch(() => false);
        }
        boot();
        await new Promise<void>(resolve => window.addEventListener('pagehide', () => resolve(), { once: true }));
    });
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startWall);
    } else {
        startWall();
    }
}
