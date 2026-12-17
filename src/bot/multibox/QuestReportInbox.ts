import { questReportSignature, resolveQuestReports, unresolved, type FailureReport } from '../runtime/QuestReports.js';

function subject(report: FailureReport): string {
    if (report.kind === 'clue') return `Clue ${report.clueId ?? 'unknown'} · ${report.script}`;
    if (report.kind === 'script') return report.script;
    return `${report.quest} · Stage ${report.stage ?? '?'}`;
}

const clearedKey = 'rs2b0t:multibox:cleared-quest-reports';
function revision(report: FailureReport): string {
    return JSON.stringify([report.occurrence, report.updatedAt, report.status]);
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
    unlocked: () => boolean
): { refresh(): void; close(): void } {
    const queue = dialog.querySelector<HTMLElement>('[data-queue]')!;
    const exportButtons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-copy], [data-download]'));
    const bulk = dialog.querySelector<HTMLButtonElement>('[data-export-resolve]')!;
    const dismiss = dialog.querySelector<HTMLButtonElement>('[data-clear-inbox]')!;
    const history = dialog.querySelector<HTMLButtonElement>('[data-cleared]')!;
    let showingCleared = false;
    let exporting = false;
    let session = 0;
    let selectedKey = '';
    const preview = dialog.querySelector<HTMLElement>('[data-preview]')!;
    const status = dialog.querySelector<HTMLElement>('[role=status]')!;
    const empty = dialog.querySelector<HTMLElement>('[data-empty]')!;
    const inbox = dialog.querySelector<HTMLElement>('[data-inbox]')!;
    const groups = new Map<string, FailureReport[]>();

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

    function renderGroup(expanded?: Set<string>): void {
        const reports = selected();
        preview.replaceChildren();
        status.textContent = '';
        if (!reports.length) return;
        const [report] = reports;
        preview.append(node('h3', report.reason), node('p', `${subject(report)} · ${report.step} · Build ${report.build}`));
        const profiles = [...new Set(reports.map(item => item.profile))];
        preview.append(node('p', `Profiles (${profiles.length}): ${profiles.join(', ')}`));
        for (const item of reports) {
            const details = document.createElement('details');
            details.dataset.occurrence = JSON.stringify([item.profile, item.occurrence]);
            details.open = expanded?.has(details.dataset.occurrence) ?? false;
            details.append(node('summary', `${item.profile} · ${item.resolvedAt ? 'resolved' : item.status} · ${item.updatedAt} · Evidence`));
            details.append(node('p', `First seen ${item.firstSeen} · Occurrence ${item.occurrence}`));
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
        const visible = all.filter(r => !cleared.has(revision(r)));
        const active = visible.filter(unresolved).length;
        trigger.textContent = `Failure reports (${visible.length})${active ? ` · ${active} unresolved` : ''}`;
        trigger.toggleAttribute('data-attention', active > 0);
        if (!dialog.open) return;
        if (!unlocked()) return close();
        const reports = showingCleared ? all.filter(r => cleared.has(revision(r))) : visible;
        const clearedCount = all.length - visible.length;
        history.hidden = !showingCleared && !clearedCount;
        history.textContent = showingCleared ? 'Back to inbox' : `View cleared (${clearedCount})`;
        history.disabled = exporting;
        dismiss.hidden = showingCleared || !visible.length;
        dismiss.disabled = exporting;
        empty.textContent = showingCleared ? 'No cleared reports.' : 'No reports in the inbox.';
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
        const ordered = [...groups].sort(([,a], [,b]) => Number(b.some(unresolved)) - Number(a.some(unresolved)));
        selectedKey = groups.has(previous) ? previous : ordered[0]?.[0] ?? '';
        for (const [key, group] of ordered) {
            const [report] = group;
            const issue = node('button', subject(report));
            issue.type = 'button';
            issue.value = key;
            issue.append(node('small', report.step), node('small', report.reason));
            const open = group.filter(unresolved).length;
            issue.append(node('small', [open ? open + ' unresolved' : group.some(r => r.resolvedAt) ? 'Resolved' : 'Recovered', report.build].join(' · ')));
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
        bulk.hidden = inbox.hidden || showingCleared;
        bulk.disabled = exporting || active === 0;
        renderGroup(previous === selectedKey ? expanded : undefined);
        preview.scrollTop = previous === selectedKey ? scroll : 0;
    }

    trigger.addEventListener('click', async () => {
        if (!await unlock() || !unlocked()) return;
        showingCleared = false;
        session++;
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
        if (exporting || showingCleared || !dialog.open || !unlocked()) return;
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
    history.addEventListener('click', () => {
        if (exporting || !dialog.open || !unlocked()) return;
        showingCleared = !showingCleared;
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
        const link = document.createElement('a');
        link.download = 'failure-reports.json';
        link.href = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        status.textContent = 'Download started.';
    }
    bulk.addEventListener('click', async () => {
        if (exporting || showingCleared || !dialog.open || !unlocked()) return;
        const cleared = clearedRevisions();
        const snapshot = list().filter(r => !cleared.has(revision(r)));
        if (!snapshot.some(unresolved)) return;
        const started = session;
        const current = () => started === session && dialog.open && unlocked();
        exporting = true;
        bulk.disabled = true;
        dismiss.disabled = true;
        history.disabled = true;
        status.textContent = 'Preparing inbox export...';
        let exported = false;
        let message = '';
        try {
            const browser = window as Window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle> };
            const handle = await browser.showSaveFilePicker?.({ suggestedName: 'failure-reports-all.json' });
            const full: FailureReport[] = [];
            for (const report of snapshot) {
                if (!current()) return;
                const item = await get(report.occurrence);
                if (!item) throw Error('Missing evidence');
                full.push(item);
            }
            if (!current()) return;
            const payload = JSON.stringify(full, null, 2);
            if (handle) {
                const stream = await handle.createWritable();
                if (!current()) {
                    await stream.abort();
                    return;
                }
                await stream.write(payload);
                await stream.close();
            } else {
                await navigator.clipboard.writeText(payload);
            }
            exported = true;
            if (!current()) return;
            const count = await resolveQuestReports(full.filter(unresolved).map(({ occurrence, updatedAt, status }) => ({ occurrence, updatedAt, status })));
            message = `${handle ? 'Saved' : 'Copied'} ${full.length} reports. Resolved ${count}.`;
        } catch (error) {
            message = exported ? 'Export complete. Could not finish resolving reports. Try again.' :
                error instanceof Error && error.name === 'AbortError' ? 'Export canceled.' : 'Export failed. Reports remain open.';
        } finally {
            exporting = false;
            refresh();
            if (current()) status.textContent = message;
        }
    });
    dialog.querySelector('[data-copy]')!.addEventListener('click', () => void exportGroup(true));
    dialog.querySelector('[data-download]')!.addEventListener('click', () => void exportGroup(false));
    refresh();
    return { refresh, close };
}
