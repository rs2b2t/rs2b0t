import { exportAllReports, exportUnresolvedReports, questReportSignature, reportRevision, reportState, resolveQuestReports, unresolved, updateQuestReports, type AgentReview, type FailureReport, type ReportAction, type ReportState } from '../runtime/QuestReports.js';

function subject(report: FailureReport): string {
    if (report.kind === 'clue') return `Clue ${report.clueId ?? 'unknown'} · ${report.script}`;
    if (report.kind === 'script') return report.script;
    return `${report.quest} · Stage ${report.stage ?? '?'}`;
}

const reviewLabels: Record<AgentReview['phase'], string> = {
    reviewing: 'Codex reviewing', verifying: 'Checking regression tests', reviewed: 'Reviewed by Codex', resolved: 'Codex resolved', interrupted: 'Review interrupted'
};

function underReview(report: FailureReport): boolean {
    return report.agentReview?.phase === 'reviewing' || report.agentReview?.phase === 'verifying';
}

function reviewBadge(review: AgentReview): HTMLElement {
    const badge = node('span', reviewLabels[review.phase]);
    badge.dataset.agentReview = review.phase;
    return badge;
}

const clearedKey = 'rs2b0t:multibox:cleared-quest-reports';
function revision(report: FailureReport): string {
    return JSON.stringify([report.occurrence, report.updatedAt, report.status, ...(report.workflowVersion ? [report.workflowVersion] : [])]);
}

function clearedRevisions(): Set<string> {
    try {
        return new Set(JSON.parse(localStorage.getItem(clearedKey) ?? '[]'));
    } catch {
        return new Set();
    }
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text: string): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
}

export function installQuestReportInbox(
    trigger: HTMLButtonElement,
    dialog: HTMLDialogElement,
    list: () => FailureReport[],
    get: (occurrence: string) => Promise<FailureReport | undefined>,
    unlock: () => Promise<boolean>,
    unlocked: () => boolean,
    loadOutstanding: () => Promise<FailureReport[]> = exportUnresolvedReports
): { refresh(): void; close(): void } {
    const queue = dialog.querySelector<HTMLElement>('[data-queue]')!;
    const exportButtons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-copy], [data-download]'));
    const bulk = dialog.querySelector<HTMLButtonElement>('[data-export-resolve]')!;
    const dismiss = dialog.querySelector<HTMLButtonElement>('[data-clear-inbox]')!;
    const history = dialog.querySelector<HTMLButtonElement>('[data-cleared]')!;
    const filters = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-filter]'));
    const outstanding = dialog.querySelector<HTMLButtonElement>('[data-export-unresolved]')!;
    const restoreCleared = dialog.querySelector<HTMLButtonElement>('[data-restore-cleared]')!;
    const exportAllButton = dialog.querySelector<HTMLButtonElement>('[data-export-all]')!;
    const closeAll = dialog.querySelector<HTMLButtonElement>('[data-close-all]')!;
    const closeResolved = dialog.querySelector<HTMLButtonElement>('[data-close-resolved]')!;
    const clearArchive = dialog.querySelector<HTMLButtonElement>('[data-clear-archive]')!;
    const archiveClosed = dialog.querySelector<HTMLButtonElement>('[data-archive-closed]')!;
    let filter: 'inbox' | 'cleared' | 'resolved' | ReportState = 'inbox';
    let exporting = false;
    let session = 0;
    let selectedKey = '';
    const preview = dialog.querySelector<HTMLElement>('[data-preview]')!;
    const status = dialog.querySelector<HTMLElement>('[role=status]')!;
    const empty = dialog.querySelector<HTMLElement>('[data-empty]')!;
    const inbox = dialog.querySelector<HTMLElement>('[data-inbox]')!;
    const groups = new Map<string, FailureReport[]>();

    const resolvedByCodex = (r: FailureReport) => unresolved(r) && r.agentReview?.phase === 'resolved';
    const needsWork = (r: FailureReport) => unresolved(r) && !resolvedByCodex(r);
    const viewState = (r: FailureReport) => resolvedByCodex(r) ? 'resolved' : reportState(r);
    let view = 0;

    function clear(): void {
        groups.clear();
        queue.replaceChildren();
        selectedKey = '';
        preview.replaceChildren();
        status.textContent = '';
    }

    function close(): void {
        session++;
        view++;
        clear();
        if (dialog.open) dialog.close();
    }

    function selected(): FailureReport[] {
        if (!dialog.open || !unlocked()) {
            close();
            return [];
        }
        return groups.get(selectedKey) ?? [];
    }

    async function change(action: ReportAction, rows: FailureReport[], restoreCleared = false): Promise<void> {
        if (exporting || !dialog.open || !unlocked() || !rows.length) return;
        const started = session;
        exporting = true;
        refresh();
        let message: string;
        try {
            const alreadyActive = restoreCleared ? rows.filter(r => reportState(r) === 'active') : [];
            const revisions = rows.filter(r => !restoreCleared || reportState(r) !== 'active').map(reportRevision);
            const count = revisions.length ? await updateQuestReports(action, revisions) : 0;
            if (restoreCleared) {
                const cleared = clearedRevisions();
                for (const report of alreadyActive) cleared.delete(revision(report));
                localStorage.setItem(clearedKey, JSON.stringify([...cleared]));
            }
            const changed = count + alreadyActive.length;
            const verb = action === 'clear-archive' ? 'Deleted' : action === 'resolve' ? 'Closed' : action === 'archive' ? 'Archived' : 'Updated';
            message = `${verb} ${changed} of ${rows.length} reports.`;
        } catch {
            message = 'Could not finish updating reports. Refresh and try again.';
        } finally {
            exporting = false;
            refresh();
        }
        if (started === session && dialog.open && unlocked()) status.textContent = message;
    }

    function actions(rows: FailureReport[]): HTMLElement {
        const bar = document.createElement('div');
        bar.dataset.groupActions = '';
        function add(label: string, action: ReportAction, eligible: FailureReport[], restore = false) {
            if (!eligible.length) return;
            const button = node('button', label);
            button.type = 'button';
            button.disabled = exporting;
            button.onclick = () => void change(action, eligible, restore);
            bar.append(button);
        }
        if (filter === 'cleared') add('Restore to active', 'reopen', rows, true);
        else {
            add('Start work', 'start', rows.filter(r => viewState(r) === 'active'));
            add('Close issue', 'resolve', rows.filter(unresolved));
            add('Archive', 'archive', rows.filter(r => reportState(r) === 'closed'));
            add('Return to active', 'reopen', rows.filter(r => reportState(r) !== 'active'));
        }
        return bar;
    }

    function renderGroup(expanded?: Set<string>): void {
        const reports = selected();
        preview.replaceChildren();
        status.textContent = '';
        if (!reports.length) return;
        const report = reports.find(needsWork) ?? reports.find(unresolved) ?? reports[0];
        preview.append(node('h3', report.reason), node('p', `${subject(report)} · ${report.step} · Build ${report.build}`));
        if (report.agentReview) {
            const line = node('p', '');
            const when = new Date(report.agentReview.at);
            const time = node('time', when.toLocaleString());
            time.dateTime = report.agentReview.at;
            line.append(reviewBadge(report.agentReview), ['reviewed', 'resolved'].includes(report.agentReview.phase) ? ' · Completed ' : ' · Picked up ', time);
            preview.append(line);
            if (resolvedByCodex(report)) {
                const resolved = reports.filter(resolvedByCodex);
                const loaded = resolved.filter(item => item.repairLoadedAt).length;
                preview.append(node('p', `Regression tests passed. Fix loaded for ${loaded} of ${resolved.length} reports awaiting closure.`));
            }
        }
        const profiles = [...new Set(reports.map(item => item.profile))];
        preview.append(node('p', `Profiles (${profiles.length}): ${profiles.join(', ')}`));
        preview.append(actions(reports));
        for (const item of reports) {
            const details = document.createElement('details');
            details.dataset.occurrence = JSON.stringify([item.profile, item.occurrence]);
            details.open = expanded?.has(details.dataset.occurrence) ?? false;
            details.append(node('summary', `${item.profile} · ${resolvedByCodex(item) ? 'ready to close' : item.workflow ?? (item.resolvedAt ? 'resolved' : item.status)} · ${item.updatedAt} · Evidence`));
            details.append(node('p', `First seen ${item.firstSeen} · Occurrence ${item.occurrence}`));
            if (item.repairLoadedAt) details.append(node('p', 'Fix loaded ' + new Date(item.repairLoadedAt).toLocaleString()));
            if (reports.length > 1) details.append(actions([item]));
            const evidence = node('pre', 'Loading evidence...');
            details.append(evidence);
            preview.append(details);
            let loading = false;
            async function load(): Promise<void> {
                if (!details.open || loading || !unlocked()) return;
                loading = true;
                try {
                    const full = await get(item.occurrence);
                    if (!details.isConnected || !dialog.open || !unlocked()) return;
                    if (!full) throw new Error();
                    const fields = Object.entries(full.evidence).filter(([key]) => key !== 'bank').map(([key, value]) => {
                        const label = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
                        return `${label}: ${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`;
                    });
                    if (full.review) fields.unshift('Codex review (' + full.review.checkedAt + ')\n' + full.review.result);
                    evidence.textContent = fields.join('\n') || 'No additional evidence recorded.';
                    const bank = full.evidence.bank;
                    if (Array.isArray(bank)) {
                        const bankDetails = document.createElement('details');
                        bankDetails.dataset.occurrence = details.dataset.occurrence + ':bank';
                        bankDetails.open = expanded?.has(bankDetails.dataset.occurrence) ?? false;
                        bankDetails.append(node('summary', `Bank snapshot (${bank.length} item types)`));
                        bankDetails.addEventListener('toggle', () => {
                            if (bankDetails.open && !bankDetails.querySelector('pre')) bankDetails.append(node('pre', bank.map(item => JSON.stringify(item)).join('\n')));
                        });
                        details.append(bankDetails);
                    }
                } catch {
                    loading = false;
                    evidence.textContent = 'Could not load evidence. Close and expand to retry.';
                }
            }
            details.addEventListener('toggle', () => void load());
            if (details.open) void load();
        }
    }

    function refresh(): void {
        const all = list();
        const cleared = clearedRevisions();
        const visible = all.filter(r => reportState(r) !== 'archived' && !cleared.has(revision(r)));
        const active = visible.filter(needsWork).length;
        const ready = visible.filter(resolvedByCodex).length;
        trigger.textContent = `Failure reports (${visible.length})${active ? ` · ${active} unresolved` : ''}${ready ? ` · ${ready} ready to close` : ''}${visible.some(underReview) ? ' · Agent working' : ''}`;
        trigger.toggleAttribute('data-attention', active > 0);
        if (!dialog.open) return;
        if (!unlocked()) return close();
        const clearedRows = all.filter(r => cleared.has(revision(r)));
        const archived = all.filter(r => reportState(r) === 'archived');
        const views = { inbox: visible, cleared: clearedRows, archived, resolved: visible.filter(resolvedByCodex), active: visible.filter(r => viewState(r) === 'active'),
            'in-progress': visible.filter(r => viewState(r) === 'in-progress'), closed: visible.filter(r => reportState(r) === 'closed') };
        const labels = { inbox: 'Inbox', resolved: 'Codex resolved', active: 'Active', 'in-progress': 'In progress', closed: 'Closed', archived: 'Archived' };
        for (const button of filters) {
            const key = button.dataset.filter as keyof typeof labels;
            button.textContent = `${labels[key]} (${views[key].length})`;
            button.setAttribute('aria-pressed', String(filter === key));
            button.disabled = exporting;
        }
        const reports = views[filter];
        history.hidden = filter !== 'cleared' && !clearedRows.length;
        history.textContent = filter === 'cleared' ? 'Back to inbox' : `View cleared (${clearedRows.length})`;
        history.setAttribute('aria-pressed', String(filter === 'cleared'));
        history.disabled = exporting;
        dismiss.hidden = filter !== 'inbox' || !visible.length;
        dismiss.disabled = exporting;
        const openCount = all.filter(unresolved).length;
        exportAllButton.textContent = `Export all JSON (${all.length})`;
        exportAllButton.disabled = exporting || !all.length;
        outstanding.disabled = exporting || !openCount;
        closeAll.textContent = `Close all (${openCount})`;
        closeAll.disabled = exporting || !openCount;
        closeResolved.hidden = filter !== 'resolved' || !views.resolved.length;
        closeResolved.disabled = exporting;
        clearArchive.textContent = `Clear archive (${archived.length})`;
        clearArchive.disabled = exporting || !archived.length;
        const closedCount = all.filter(r => reportState(r) === 'closed').length;
        archiveClosed.textContent = `Archive all closed (${closedCount})`;
        archiveClosed.disabled = exporting || !closedCount;
        restoreCleared.hidden = filter !== 'cleared';
        restoreCleared.disabled = exporting || !clearedRows.length;
        empty.textContent = filter === 'inbox' ? 'No reports in the inbox.' : filter === 'resolved' ? 'No Codex resolutions waiting for you to close.' : `No ${filter.replace('-', ' ')} reports.`;
        const previous = selectedKey;
        const focusedKey = queue.contains(document.activeElement) ? (document.activeElement as HTMLButtonElement).value : undefined;
        const scroll = preview.scrollTop;
        const queueScroll = queue.scrollTop;
        const expanded = new Set(Array.from(preview.querySelectorAll<HTMLDetailsElement>('details[open]'), detail => detail.dataset.occurrence!));
        clear();
        for (const report of reports.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
            const key = questReportSignature(report);
            const group = groups.get(key);
            if (group) group.push(report);
            else groups.set(key, [report]);
        }
        const ordered = [...groups].sort(([,a], [,b]) => Number(b.some(underReview)) - Number(a.some(underReview)) || Number(b.some(needsWork)) - Number(a.some(needsWork)) || Number(b.some(unresolved)) - Number(a.some(unresolved)));
        selectedKey = groups.has(previous) ? previous : ordered[0]?.[0] ?? '';
        for (const [key, group] of ordered) {
            const report = group.find(needsWork) ?? group.find(unresolved) ?? group[0];
            const issue = node('button', subject(report));
            issue.type = 'button';
            issue.value = key;
            if (report.agentReview) issue.append(reviewBadge(report.agentReview));
            issue.append(node('small', report.step), node('small', report.reason));
            const open = group.filter(needsWork).length;
            const states = [...new Set(group.map(viewState))].map(state => state === 'resolved' ? 'Ready to close' : labels[state]);
            issue.append(node('small', [states.join(', '), ...(open ? [open + ' unresolved'] : []), report.build].join(' · ')));
            issue.setAttribute('aria-current', String(key === selectedKey));
            issue.onclick = () => {
                if (selectedKey === key) return;
                selectedKey = key;
                view++;
                for (const peer of Array.from(queue.querySelectorAll('button'))) peer.setAttribute('aria-current', String(peer === issue));
                renderGroup();
                preview.scrollTop = 0;
            };
            queue.append(issue);
            if (key === focusedKey) issue.focus({preventScroll: true});
        }
        queue.scrollTop = queueScroll;
        empty.hidden = reports.length > 0;
        inbox.hidden = !empty.hidden;
        for (const button of exportButtons) button.hidden = inbox.hidden;
        bulk.hidden = inbox.hidden || filter !== 'inbox';
        bulk.disabled = exporting || active + ready === 0;
        renderGroup(previous === selectedKey ? expanded : undefined);
        preview.scrollTop = previous === selectedKey ? scroll : 0;
    }

    trigger.addEventListener('click', async () => {
        if (!await unlock() || !unlocked()) return;
        filter = 'inbox';
        session++;
        dialog.querySelector<HTMLDetailsElement>('[data-more]')!.open = false;
        dialog.showModal();
        refresh();
    });
    dialog.addEventListener('close', () => {
        if (!dialog.open) {
            view++;
            clear();
            trigger.focus();
        }
    });
    dialog.querySelector('[data-close]')!.addEventListener('click', close);
    dismiss.addEventListener('click', () => {
        if (exporting || filter !== 'inbox' || !dialog.open || !unlocked()) return;
        const cleared = clearedRevisions();
        for (const group of groups.values()) for (const report of group) cleared.add(revision(report));
        try {
            localStorage.setItem(clearedKey, JSON.stringify([...cleared]));
        } catch {
            status.textContent = 'Could not save cleared reports in this browser.';
            return;
        }
        view++;
        refresh();
        history.focus();
    });
    for (const button of filters) button.onclick = () => {
        if (exporting || !dialog.open || !unlocked()) return;
        filter = button.dataset.filter as typeof filter;
        view++;
        refresh();
    };
    restoreCleared.onclick = () => {
        const cleared = clearedRevisions();
        void change('reopen', list().filter(r => cleared.has(revision(r))), true);
    };
    closeResolved.onclick = () => {
        if (filter === 'resolved') void change('resolve', [...groups.values()].flat().filter(resolvedByCodex));
    };
    closeAll.onclick = () => void change('resolve', list().filter(unresolved));
    clearArchive.onclick = () => {
        if (exporting || !dialog.open || !unlocked()) return;
        const archived = list().filter(r => reportState(r) === 'archived');
        const count = archived.length;
        if (count && window.confirm(`Permanently delete ${count} archived ${count === 1 ? 'report' : 'reports'} and the associated evidence? This cannot be undone.`)) {
            void change('clear-archive', archived);
        }
    };
    archiveClosed.onclick = () => void change('archive', list().filter(r => reportState(r) === 'closed'));
    history.addEventListener('click', () => {
        if (exporting || !dialog.open || !unlocked()) return;
        filter = filter === 'cleared' ? 'inbox' : 'cleared';
        view++;
        refresh();
    });
    window.addEventListener('storage', event => {
        if (event.key === clearedKey || event.key === null) refresh();
    });
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    });

    function download(payload: string, filename: string): void {
        const link = document.createElement('a');
        link.download = filename;
        link.href = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }

    async function exportGroup(copy: boolean): Promise<void> {
        const reports = selected();
        if (!reports.length) return;
        const version = ++view;
        const key = selectedKey;
        const current = () => version === view && dialog.open && unlocked() && selectedKey === key;
        status.textContent = 'Preparing export...';
        let payload: string;
        try {
            const full = [];
            for (const report of reports) {
                const item = await get(report.occurrence);
                if (!current()) return;
                if (!item) throw new Error();
                full.push(item);
            }
            payload = JSON.stringify(full, null, 2);
        } catch {
            if (current()) status.textContent = 'Could not load the complete group. Try again.';
            return;
        }
        if (copy) {
            try {
                await navigator.clipboard.writeText(payload);
                if (current()) status.textContent = 'Copied.';
            } catch {
                if (current()) status.textContent = 'Clipboard unavailable. Use Download group JSON.';
            }
            return;
        }
        download(payload, 'failure-reports.json');
        status.textContent = 'Download started.';
    }
    async function exportReports(scope: 'all' | 'unresolved' | 'resolve'): Promise<void> {
        const resolve = scope === 'resolve';
        if (exporting || !dialog.open || !unlocked()) return;
        const started = session;
        const current = () => started === session && dialog.open && unlocked();
        exporting = true;
        refresh();
        status.textContent = 'Preparing inbox export...';
        let exported = false;
        let message = '';
        try {
            const browser = window as Window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle> };
            const filename = scope === 'unresolved' ? 'unresolved-failure-reports.json' : 'failure-reports-all.json';
            const handle = await browser.showSaveFilePicker?.({ suggestedName: filename });
            if (!current()) return;
            let full: FailureReport[];
            if (resolve) {
                full = [];
                const cleared = clearedRevisions();
                for (const report of list().filter(r => reportState(r) !== 'archived' && !cleared.has(revision(r)))) {
                    const item = await get(report.occurrence);
                    if (!current()) return;
                    if (!item || revision(item) !== revision(report) || reportState(item) !== reportState(report)) throw Error('Report changed');
                    full.push(item);
                }
            } else {
                full = await (scope === 'all' ? exportAllReports() : loadOutstanding());
                if (!current()) return;
                if (!full.length) { message = 'No reports to export.'; return; }
            }
            const payload = scope === 'all' ? JSON.stringify(full) : JSON.stringify(full, null, 2);
            if (handle) {
                const stream = await handle.createWritable();
                if (!current()) {
                    await stream.abort();
                    return;
                }
                await stream.write(payload);
                if (!current()) { await stream.abort(); return; }
                await stream.close();
            } else if (resolve) {
                await navigator.clipboard.writeText(payload);
            } else {
                download(payload, filename);
            }
            exported = true;
            if (!current()) return;
            if (resolve) {
                const count = await resolveQuestReports(full.filter(unresolved).map(reportRevision));
                message = `${handle ? 'Saved' : 'Copied'} ${full.length} reports. Resolved ${count}.`;
            } else message = `${handle ? 'Saved' : 'Started download of'} ${full.length} ${scope === 'unresolved' ? 'unresolved ' : ''}reports.`;
        } catch (error) {
            message = exported ? 'Export complete. Could not finish resolving reports. Try again.' :
                error instanceof Error && error.name === 'AbortError' ? 'Export canceled.' : 'Export failed. Reports remain open.';
        } finally {
            exporting = false;
            refresh();
            if (current()) status.textContent = message;
        }
    }
    exportAllButton.onclick = () => void exportReports('all');
    bulk.onclick = () => void exportReports('resolve');
    outstanding.onclick = () => void exportReports('unresolved');
    dialog.querySelector('[data-copy]')!.addEventListener('click', () => void exportGroup(true));
    dialog.querySelector('[data-download]')!.addEventListener('click', () => void exportGroup(false));
    refresh();
    return { refresh, close };
}
