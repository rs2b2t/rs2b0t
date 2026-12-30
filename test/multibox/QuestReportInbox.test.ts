import { afterEach, expect, spyOn, test } from 'bun:test';
import { installQuestReportInbox } from '#/bot/multibox/QuestReportInbox.js';
import type { FailureReport, QuestReport } from '#/bot/runtime/QuestReports.js';

const html = await Bun.file(new URL('../../public-bot/multibox.html', import.meta.url)).text();

function report(occurrence: string, changes: Partial<QuestReport> = {}): QuestReport {
    return {
        profile: '<b>Alice</b>', build: 'abc', quest: 'Prince Ali', stage: 2, step: 'open door',
        reason: 'door locked', occurrence, status: 'open', evidence: { nearby: ['Door'], lastAction: 'Use key' },
        firstSeen: '2026-12-01T11:00:00Z', updatedAt: '2026-12-01T11:05:00Z', ...changes
    };
}

function setup(reports: FailureReport[], get: (id: string) => Promise<FailureReport | undefined> = async id => reports.find(r => r.occurrence === id)) {
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    const trigger = body.querySelector<HTMLButtonElement>('#mbx-reports')!;
    const dialog = body.querySelector<HTMLDialogElement>('#mbx-report-dialog')!;
    document.body.append(trigger, dialog);
    let unlocked = false;
    const panel = installQuestReportInbox(trigger, dialog, () => reports.map(r => ({ ...r, evidence: {} })), get, async () => unlocked, () => unlocked);
    const issues = () => Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-queue] button'));
    return { trigger, dialog, panel, issues, lock: () => { unlocked = false; }, unlock: () => { unlocked = true; } };
}

afterEach(() => document.body.replaceChildren());

test('exposes only aggregate counts until vault unlock and clears the preview on relock', async () => {
    const { dialog, trigger, unlock, lock, panel } = setup([report('1'), report('2', { status: 'recovered' })]);
    expect(trigger.textContent).toBe('Failure reports (2) · 1 unresolved');
    trigger.click();
    await Promise.resolve();
    expect(dialog.open).toBe(false);
    expect(dialog.textContent).not.toContain('Alice');
    unlock();
    trigger.click();
    await Promise.resolve();
    expect(dialog.open).toBe(true);
    await Promise.resolve();
    const details = dialog.querySelector<HTMLDetailsElement>('[data-preview] details')!;
    expect(details.open).toBe(false);
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    await Promise.resolve();
    expect(dialog.textContent).toContain('last action: Use key');
    expect(dialog.querySelector('b')).toBeNull();
    lock();
    panel.refresh();
    expect(dialog.open).toBe(false);
    expect(dialog.textContent).not.toContain('Alice');
});

test('copies all occurrences in one group with individual statuses; isolates reasons, builds, stages, and steps', async () => {
    const reports = [
        report('1'), report('2', { profile: 'Bob', status: 'recovered' }), report('3', { reason: 'no path' }),
        report('4', { build: 'def' }), report('5', { stage: null }), report('6', { step: 'talk' })
    ];
    const { dialog, trigger, unlock, issues, panel } = setup(reports);
    unlock();
    trigger.click();
    await Promise.resolve();
    expect(issues().length).toBe(5);
    expect(dialog.textContent).toContain('Profiles (2): <b>Alice</b>, Bob');
    expect(dialog.textContent).toContain('Bob · recovered');
    const copy = spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    try {
        dialog.querySelector<HTMLButtonElement>('[data-copy]')!.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(JSON.parse(copy.mock.calls[0][0])).toEqual(reports.slice(0, 2));
        issues()[1].click();
        reports[2] = { ...reports[2], status: 'blocked' };
        panel.refresh();
        expect(dialog.textContent).toContain('<b>Alice</b> · blocked');
        dialog.querySelector<HTMLButtonElement>('[data-copy]')!.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(JSON.parse(copy.mock.calls[1][0])).toEqual([reports[2]]);
    } finally {
        copy.mockRestore();
    }
    dialog.querySelector<HTMLButtonElement>('[data-close]')!.click();
    expect(dialog.textContent).not.toContain('Bob');
});

test('keeps large bank snapshots folded until requested and copies them from the header', async () => {
    const bank = Array.from({length: 238}, (_, i) => [1000 + i, 1]);
    const first = report('holywolf', { profile: 'Holywolf', evidence: { bank, attempts: 4 } });
    const { trigger, dialog, unlock } = setup([first]);
    unlock();
    trigger.click();
    await Promise.resolve();
    const occurrence = dialog.querySelector<HTMLDetailsElement>('[data-preview] details')!;
    expect(occurrence.open).toBe(false);
    occurrence.open = true;
    occurrence.dispatchEvent(new Event('toggle'));
    await Promise.resolve();
    const snapshot = occurrence.querySelector('details')!;
    expect(snapshot.open).toBe(false);
    expect(snapshot.textContent).toContain('238 item types');
    expect(snapshot.querySelector('pre')).toBeNull();
    const copy = spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    try {
        dialog.querySelector<HTMLButtonElement>('header [data-copy]')!.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(JSON.parse(copy.mock.calls[0][0])[0].evidence.bank).toEqual(bank);
        dialog.querySelector<HTMLButtonElement>('header [data-close]')!.click();
        expect(dialog.open).toBe(false);
    } finally { copy.mockRestore(); }
});

test('opens an empty inbox with export controls hidden', async () => {
    const { dialog, trigger, unlock } = setup([]);
    unlock();
    trigger.click();
    await Promise.resolve();
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector<HTMLElement>('[data-empty]')!.hidden).toBe(false);
    expect(dialog.querySelector<HTMLElement>('[data-inbox]')!.hidden).toBe(true);
});

test('clear hides seen revisions across reloads and leaves new or updated reports in the inbox', async () => {
    const reports = [report('clear-one'), report('clear-two', { status: 'recovered' })];
    const clipboard = spyOn(navigator.clipboard, 'writeText');
    try {
        const first = setup(reports);
        first.unlock();
        first.trigger.click();
        await Promise.resolve();
        first.dialog.querySelector<HTMLButtonElement>('[data-clear-inbox]')!.click();
        expect(first.issues()).toHaveLength(0);
        expect(first.trigger.textContent).toBe('Failure reports (0)');
        expect(clipboard).not.toHaveBeenCalled();
        expect(reports[0].resolvedAt).toBeUndefined();
        first.panel.close();
        document.body.replaceChildren();

        const next = setup(reports);
        next.unlock();
        next.trigger.click();
        await Promise.resolve();
        expect(next.issues()).toHaveLength(0);
        const history = next.dialog.querySelector<HTMLButtonElement>('[data-cleared]')!;
        expect(history.textContent).toBe('View cleared (2)');
        history.click();
        expect(next.dialog.textContent).toContain('clear-two');
        reports[0] = { ...reports[0], status: 'blocked' };
        reports.push(report('clear-three'));
        next.panel.refresh();
        history.click();
        expect(next.trigger.textContent).toBe('Failure reports (2) · 2 unresolved');
        expect(next.dialog.textContent).toContain('clear-one');
        expect(next.dialog.textContent).toContain('clear-three');
        expect(next.dialog.textContent).not.toContain('clear-two');
    } finally {
        clipboard.mockRestore();
        localStorage.removeItem('rs2b0t:multibox:cleared-quest-reports');
    }
});

test('discarding an export on relock keeps delayed evidence out of the DOM and clipboard', async () => {
    const first = report('1');
    const pending = Promise.withResolvers<QuestReport>();
    const { dialog, trigger, unlock, lock, panel } = setup([first], () => pending.promise);
    const copy = spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    try {
        unlock();
        trigger.click();
        await Promise.resolve();
        dialog.querySelector<HTMLButtonElement>('[data-copy]')!.click();
        lock();
        panel.refresh();
        pending.resolve(first);
        await Promise.resolve();
        expect(dialog.open).toBe(false);
        expect(dialog.textContent).not.toContain('Use key');
        expect(copy).not.toHaveBeenCalled();
    } finally {
        copy.mockRestore();
    }
});

test('failed detail reads leave a visible error and never export a partial group', async () => {
    const first = report('1');
    const { dialog, trigger, unlock } = setup([first, report('2')], async id => id === '1' ? first : undefined);
    const copy = spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    try {
        unlock();
        trigger.click();
        await Promise.resolve();
        dialog.querySelector<HTMLButtonElement>('[data-copy]')!.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(dialog.querySelector('[role=status]')!.textContent).toContain('complete group');
        expect(copy).not.toHaveBeenCalled();
    } finally {
        copy.mockRestore();
    }
});

test('exports complete evidence across groups and resolves only exported occurrences after the copy succeeds', async () => {
    const { listQuestReports, getQuestReport, recordQuestReport } = await import('#/bot/runtime/QuestReports.js');
    const ids = ['bulk-one', 'bulk-two', 'bulk-recovered', 'bulk-new'];
    const list = () => listQuestReports().filter(r => ids.includes(r.occurrence));
    const copy = spyOn(navigator.clipboard, 'writeText');
    try {
        await recordQuestReport(report(ids[0]));
        await recordQuestReport(report(ids[1], { reason: 'missing map', status: 'blocked' }));
        await recordQuestReport(report(ids[2], { status: 'recovered' }));
        const body = new DOMParser().parseFromString(html, 'text/html').body;
        const trigger = body.querySelector<HTMLButtonElement>('#mbx-reports')!;
        const dialog = body.querySelector<HTMLDialogElement>('#mbx-report-dialog')!;
        document.body.append(trigger, dialog);
        installQuestReportInbox(trigger, dialog, list, getQuestReport, async () => true, () => true);
        trigger.click();
        await Promise.resolve();
        const bulk = dialog.querySelector<HTMLButtonElement>('header [data-export-resolve]')!;
        copy.mockRejectedValueOnce(Error('clipboard denied'));
        bulk.click();
        await Bun.sleep(0);
        expect(list().some(r => r.resolvedAt)).toBe(false);
        expect(dialog.querySelector('[role=status]')!.textContent).toContain('Export failed');
        const snapshot = list();
        copy.mockImplementationOnce(async () => { await recordQuestReport(report(ids[3])); });
        bulk.click();
        await Bun.sleep(0);
        expect(JSON.parse(copy.mock.calls[1][0])).toEqual(snapshot);
        expect(list().filter(r => r.resolvedAt).map(r => r.occurrence).sort()).toEqual(ids.slice(0, 2));
        expect(trigger.textContent).toContain('1 unresolved');
        expect(dialog.querySelector('[role=status]')!.textContent).toBe('Copied 3 reports. Resolved 2.');
    } finally {
        copy.mockRestore();
        for (const id of ids) localStorage.removeItem('rs2b0t:quest-report:' + id);
    }
});

test('file export waits for a successful save before resolving reports', async () => {
    const { recordQuestReport, getQuestReport } = await import('#/bot/runtime/QuestReports.js');
    const id = 'bulk-save-picker';
    const original = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
    const saved = Promise.withResolvers<void>();
    const closing = Promise.withResolvers<void>();
    let payload = '';
    try {
        await recordQuestReport(report(id));
        const full = (await getQuestReport(id))!;
        const { trigger, dialog, unlock } = setup([full]);
        unlock();
        trigger.click();
        await Promise.resolve();
        const bulk = dialog.querySelector<HTMLButtonElement>('[data-export-resolve]')!;
        Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async () => { throw new DOMException('Canceled', 'AbortError'); } });
        bulk.click();
        await Bun.sleep(0);
        expect((await getQuestReport(id))?.resolvedAt).toBeUndefined();
        Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async () => ({
            createWritable: async () => ({
                write: async (data: string) => { payload = data; },
                close: () => { closing.resolve(); return saved.promise; }
            })
        }) });
        bulk.click();
        await closing.promise;
        expect(JSON.parse(payload)).toEqual([full]);
        expect((await getQuestReport(id))?.resolvedAt).toBeUndefined();
        saved.resolve();
        await Bun.sleep(0);
        expect((await getQuestReport(id))?.resolvedAt).toBeTruthy();
    } finally {
        if (original) Object.defineProperty(window, 'showSaveFilePicker', original);
        else Reflect.deleteProperty(window, 'showSaveFilePicker');
        localStorage.removeItem('rs2b0t:quest-report:' + id);
    }
});

test('quests, clue legs and script crashes have distinct rows and source labels', async () => {
    const quest = report('quest');
    const { quest: name, stage: _stage, ...common } = quest;
    const { dialog, unlock, trigger } = setup([quest,
        { ...common, kind: 'clue', clueId: 2713, script: name, occurrence: 'clue' },
        { ...common, kind: 'script', script: name, occurrence: 'script' }]);
    unlock();
    trigger.click();
    await Promise.resolve();
    const buttons = dialog.querySelectorAll<HTMLButtonElement>('[data-queue] button');
    expect(buttons).toHaveLength(3);
    expect(buttons[1].textContent).toContain('Clue 2713');
    buttons[2].click();
    expect(dialog.querySelector('[data-preview]')?.textContent).not.toContain('Stage');
});

test('exports all outstanding evidence across views and restores cleared and archived reports to active', async () => {
    const { listQuestReports, recordQuestReport, getQuestReport, reportState } = await import('#/bot/runtime/QuestReports.js');
    const ids = ['flow-open', 'flow-progress', 'flow-recovered'];
    const list = () => listQuestReports().filter(r => ids.includes(r.occurrence));
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    const trigger = body.querySelector<HTMLButtonElement>('#mbx-reports')!;
    const dialog = body.querySelector<HTMLDialogElement>('#mbx-report-dialog')!;
    document.body.append(trigger, dialog);
    const panel = installQuestReportInbox(trigger, dialog, list, getQuestReport, async () => true, () => true);
    const click = async (selector: string) => {
        dialog.querySelector<HTMLButtonElement>(selector)!.click();
        await Bun.sleep(0);
    };
    const action = async (label: string) => {
        Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-group-actions] button')).find(b => b.textContent === label)!.click();
        await Bun.sleep(0);
    };
    const state = async (id: string) => reportState((await getQuestReport(id))!);
    const original = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
    let payload = '';
    try {
        Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async () => ({
            createWritable: async () => ({ write: async (value: string) => { payload = value; }, close: async () => {} })
        }) });
        await recordQuestReport(report(ids[0]));
        trigger.click();
        await Bun.sleep(0);
        await click('[data-clear-inbox]');
        await recordQuestReport(report(ids[1], { status: 'blocked', reason: 'second issue' }));
        await recordQuestReport(report(ids[2], { status: 'recovered' }));
        panel.refresh();
        await click('[data-filter="active"]');
        await action('Start work');
        await click('[data-filter="closed"]');
        await click('[data-archive-closed]');
        expect(await state(ids[2])).toBe('archived');
        await click('[data-export-unresolved]');
        const rows: FailureReport[] = JSON.parse(payload);
        expect(rows.map(r => r.occurrence).sort()).toEqual(ids.slice(0, 2));
        expect(rows.every(r => r.evidence.lastAction === 'Use key')).toBe(true);
        expect(await state(ids[1])).toBe('in-progress');
        await click('[data-cleared]');
        await click('[data-restore-cleared]');
        await click('[data-filter="active"]');
        expect(dialog.querySelector('[data-preview]')!.textContent).toContain(ids[0]);
        await click('[data-filter="in-progress"]');
        await action('Close issue');
        expect(await state(ids[1])).toBe('closed');
        await click('[data-filter="archived"]');
        await action('Return to active');
        expect(await state(ids[2])).toBe('active');
        expect((await getQuestReport(ids[2]))?.status).toBe('recovered');
    } finally {
        panel.close();
        if (original) Object.defineProperty(window, 'showSaveFilePicker', original);
        else Reflect.deleteProperty(window, 'showSaveFilePicker');
        for (const id of ids) localStorage.removeItem('rs2b0t:quest-report:' + id);
        localStorage.removeItem('rs2b0t:multibox:cleared-quest-reports');
    }
});

test('pins the agent pickup and shows its time before evidence is expanded', async () => {
    const manual = report('manual', { workflow: 'in-progress', reason: 'Manual work' });
    const picked = report('picked', { agentReview: { phase: 'reviewing', at: '2026-12-01T11:00:00Z' } });
    const { trigger, unlock, dialog, issues, panel } = setup([manual, picked]);
    expect(trigger.textContent).toContain('Agent working');
    unlock();
    trigger.click();
    await Promise.resolve();
    expect(issues()[0].textContent).toContain('Codex reviewing');
    expect(issues()[1].querySelector('[data-agent-review]')).toBeNull();
    const preview = dialog.querySelector('[data-preview]')!;
    expect(preview.textContent).toContain('Picked up');
    expect(preview.querySelector('time')?.dateTime).toBe(picked.agentReview!.at);
    expect(preview.querySelector('details')?.open).toBe(false);
    picked.agentReview!.phase = 'verifying';
    panel.refresh();
    expect(issues()[0].textContent).toContain('Checking regression tests');
    picked.agentReview!.phase = 'reviewed';
    panel.refresh();
    expect(trigger.textContent).not.toContain('Agent working');
    expect(preview.textContent).toContain('Reviewed by Codex');
});

test('header exports all evidence, closes across views, archives all closed and confirms permanent deletion', async () => {
    const { listQuestReports, getQuestReport, reportState } = await import('#/bot/runtime/QuestReports.js');
    const rows = [
        report('bulk-active', { agentReview: { phase: 'resolved', at: '2026-12-02T11:00:00Z' }, review: { checkedAt: '2026-12-02T11:00:00Z', result: 'Fixed and verified' } }),
        report('bulk-working', { workflow: 'in-progress', reason: 'working' }),
        report('bulk-closed', { status: 'recovered' }),
        report('bulk-archive', { workflow: 'archived' })
    ];
    const list = () => listQuestReports().filter(r => rows.some(other => r.occurrence === other.occurrence));
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    const trigger = body.querySelector<HTMLButtonElement>('#mbx-reports')!;
    const dialog = body.querySelector<HTMLDialogElement>('#mbx-report-dialog')!;
    document.body.append(trigger, dialog);
    const panel = installQuestReportInbox(trigger, dialog, list, getQuestReport, async () => true, () => true);
    const click = async (selector: string) => {
        const button = dialog.querySelector<HTMLButtonElement>(selector)!;
        expect(button.hidden).toBe(false);
        expect(button.disabled).toBe(false);
        button.click();
        await Bun.sleep(0);
    };
    const original = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
    const confirm = spyOn(window, 'confirm').mockReturnValue(false);
    let payload = '';
    try {
        Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async () => ({
            createWritable: async () => ({ write: async (value: string) => { payload = value; }, close: async () => {} })
        }) });
        for (const r of rows) localStorage.setItem('rs2b0t:quest-report:' + r.occurrence, JSON.stringify(r));
        trigger.click();
        await Bun.sleep(0);
        expect(trigger.textContent).toContain('1 unresolved');
        expect(trigger.textContent).toContain('1 ready to close');
        await click('[data-filter="resolved"]');
        expect(dialog.querySelector('[data-queue]')!.textContent).not.toContain('unresolved');
        expect(dialog.querySelector('[data-preview]')!.textContent).toContain('Codex resolved');
        expect(dialog.querySelector('[data-group-actions]')!.textContent).toContain('Close issue');
        await click('[data-filter="inbox"]');
        await click('[data-clear-inbox]');
        await click('header [data-export-all]');
        const exported: FailureReport[] = JSON.parse(payload);
        expect(exported.map(r => r.occurrence).sort()).toEqual(rows.map(r => r.occurrence).sort());
        expect(exported.find(r => r.occurrence === 'bulk-active')).toMatchObject({ workflow: 'active', evidence: rows[0].evidence, review: rows[0].review });
        expect(list().filter(r => reportState(r) === 'closed')).toHaveLength(1);
        await click('header [data-close-all]');
        expect(list().filter(r => reportState(r) === 'closed')).toHaveLength(3);
        await click('header [data-archive-closed]');
        expect(list().filter(r => reportState(r) === 'archived')).toHaveLength(4);
        await click('header [data-clear-archive]');
        expect(list()).toHaveLength(4);
        confirm.mockReturnValue(true);
        await click('header [data-clear-archive]');
        expect(list()).toHaveLength(0);
    } finally {
        panel.close();
        confirm.mockRestore();
        if (original) Object.defineProperty(window, 'showSaveFilePicker', original);
        else Reflect.deleteProperty(window, 'showSaveFilePicker');
        for (const r of rows) localStorage.removeItem('rs2b0t:quest-report:' + r.occurrence);
        localStorage.removeItem('rs2b0t:multibox:cleared-quest-reports');
    }
});
