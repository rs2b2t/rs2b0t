import type { ActivityFailure } from '../api/events/EventBus.js';
import { storeKeys } from './desktopStorage.js';

import type { QuestIncident } from '../api/ai/quests/engine/types.js';

export type FailureIncident = (QuestIncident & { kind?: 'quest' }) | (ActivityFailure &
    Pick<QuestIncident, 'occurrence' | 'status'> & { script: string });
type ReportIdentity = { profile: string; build: string; runtime?: string };
export type ReportState = 'active' | 'in-progress' | 'closed' | 'archived';
export type ReportAction = 'start' | 'resolve' | 'archive' | 'reopen' | 'loaded' | 'clear-archive';
export type AgentReview = { phase: 'reviewing' | 'verifying' | 'reviewed' | 'resolved' | 'interrupted'; at: string };
type ReportDates = { repairLoadedAt?: string; agentReview?: AgentReview; workflow?: ReportState; workflowVersion?: number; reopenedAt?: string; firstSeen: string; updatedAt: string; resolvedAt?: string; review?: { checkedAt: string; result: string } };
export type QuestReport = QuestIncident & ReportIdentity & ReportDates;
export type FailureReport = FailureIncident & ReportIdentity & ReportDates;
export type ReportRevision = Pick<FailureReport, 'occurrence' | 'updatedAt' | 'status' | 'workflowVersion'>;

export function reportOccurrence(): string {
    return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
}

export function reportState(report: FailureReport): ReportState {
    return report.workflow ?? (report.resolvedAt || report.status === 'recovered' ? 'closed' : 'active');
}

export function unresolved(report: FailureReport): boolean {
    const state = reportState(report);
    return state === 'active' || state === 'in-progress';
}

export function reportRevision({ occurrence, updatedAt, status, workflowVersion }: FailureReport): ReportRevision {
    return { occurrence, updatedAt, status, workflowVersion };
}

export function matchesRevision(current: FailureReport, revision: ReportRevision): boolean {
    return current.occurrence === revision.occurrence && current.updatedAt === revision.updatedAt && current.status === revision.status &&
        (current.workflowVersion ?? 0) === (revision.workflowVersion ?? 0);
}

export function transitionReport(current: FailureReport, revision: ReportRevision, action: ReportAction, now: string): FailureReport | undefined {
    if (!matchesRevision(current, revision)) return;
    const state = reportState(current);
    const next = { ...current, workflowVersion: (current.workflowVersion ?? 0) + 1 };
    switch (action) {
        case 'start':
            if (state === 'active') return { ...next, workflow: 'in-progress' };
            break;
        case 'loaded':
            if (unresolved(current) && !current.repairLoadedAt) return { ...next, repairLoadedAt: now };
            break;
        case 'resolve':
            if (unresolved(current)) return { ...next, workflow: 'closed', resolvedAt: now };
            break;
        case 'archive':
            if (state === 'closed') return { ...next, workflow: 'archived' };
            break;
        case 'reopen':
            if (state !== 'active') return { ...next, workflow: 'active', resolvedAt: undefined, repairLoadedAt: undefined, agentReview: undefined, reopenedAt: now };
    }
}

export function questReportSignature(report: FailureReport): string {
    if (report.kind === 'script' || report.kind === 'clue') {
        return JSON.stringify([report.kind, report.build, report.script, report.kind === 'clue' ? report.clueId : null, report.step, report.reason, ...(report.runtime ? [report.runtime] : [])]);
    }
    return JSON.stringify([report.build, report.quest, report.stage, report.step, report.reason, ...(report.runtime ? [report.runtime] : [])]);
}
export const reportPath = '/__rs2b0t/quest-reports';
const prefix = 'rs2b0t:quest-report:';
function usesProxy() {
    return (process.env.RS2B0T_TARGET === 'proxy' || !!process.env.RS2B0T_NEXTGEN_WALL) && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
}
const headers = { 'x-wall-inbox': '1' };
const listeners = new Set<() => void>();
let summaries: FailureReport[] = [];
let refresh: Promise<void> | undefined;
let writable = true;
let revision = '';
let timer: ReturnType<typeof setInterval> | undefined;

export function isQuestReport(value: unknown): value is FailureReport {
    if (!value || typeof value !== 'object') return false;
    const r = value as FailureReport;
    const text = (s: unknown) => typeof s === 'string' && s.length > 0 && s.length <= 4096;
    const subject = r.kind === 'script' || r.kind === 'clue'
        ? text(r.script) && (r.kind === 'script' || r.clueId === null || Number.isSafeInteger(r.clueId))
        : (r.kind === undefined || r.kind === 'quest') && text(r.quest) && (r.stage === null || Number.isSafeInteger(r.stage));
    return (
        subject && [r.profile, r.build, r.step, r.reason, r.occurrence].every(s => typeof s === 'string' && s.length <= 4096) &&
        (r.runtime === undefined || text(r.runtime)) &&
        (r.workflow === undefined || ['active', 'in-progress', 'closed', 'archived'].includes(r.workflow)) &&
        (r.workflowVersion === undefined || (Number.isSafeInteger(r.workflowVersion) && r.workflowVersion >= 0)) &&
        !!r.occurrence &&
        r.occurrence.length <= 240 &&
        ['open', 'recovered', 'blocked'].includes(r.status) &&
        (r.resolvedAt === undefined || (typeof r.resolvedAt === 'string' && Number.isFinite(Date.parse(r.resolvedAt)))) &&
        typeof r.firstSeen === 'string' &&
        typeof r.updatedAt === 'string' &&
        Number.isFinite(Date.parse(r.firstSeen)) &&
        Number.isFinite(Date.parse(r.updatedAt)) &&
        !!r.evidence &&
        typeof r.evidence === 'object' &&
        !Array.isArray(r.evidence)
    );
}

function localReport(id: string): FailureReport | undefined {
    const raw = localStorage.getItem(prefix + id);
    if (!raw) return;
    try {
        const report = JSON.parse(raw);
        if (isQuestReport(report)) return report;
    } catch {
        /* skip an incomplete entry */
    }
}

function localReports(): FailureReport[] {
    return storeKeys(localStorage)
        .filter(k => k.startsWith(prefix))
        .flatMap(k => localReport(k.slice(prefix.length)) ?? []);
}

export function mergeQuestReport(first: FailureReport | undefined, next: FailureReport): FailureReport {
    if (!first) return next;
    if (next.status === 'open' || (first.status !== 'open' && next.updatedAt < first.updatedAt)) return first;
    const outcome = next.evidence.outcome;
    const evidence = typeof outcome === 'string' ? { ...first.evidence, outcome } : first.evidence;
    const recovered = next.status === 'recovered' && first.status !== 'recovered' && unresolved(first) && first.workflow;
    return { ...first, ...(recovered ? { workflow: 'closed' as const, resolvedAt: next.updatedAt } : {}), status: next.status, updatedAt: next.updatedAt, evidence };
}

function notify() {
    for (const fn of listeners) fn();
}

async function post(report: FailureReport) {
    const res = await fetch(reportPath, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(report) });
    if (!res.ok) throw Error('Failure inbox returned HTTP ' + res.status);
}

const writes = new Map<string, Promise<void>>();
export function recordQuestReport(event: FailureIncident & ReportIdentity): Promise<void> {
    const now = new Date().toISOString();
    const report = { ...event, firstSeen: now, updatedAt: now };
    function saveLocal() {
        const key = prefix + event.occurrence;
        localStorage.setItem(key, JSON.stringify(mergeQuestReport(localReport(event.occurrence), report)));
        notify();
    }
    const pending = (writes.get(event.occurrence) ?? Promise.resolve())
        .then(async () => {
            if (usesProxy()) {
                try {
                    await post(mergeQuestReport(localReport(event.occurrence), report));
                    if (listeners.size) void refreshReports();
                    return;
                } catch {
                    /* keep a local copy until the proxy is available */
                }
            }
            saveLocal();
        })
        .catch(error => console.error('Could not save failure report', error));
    writes.set(event.occurrence, pending);
    return pending.finally(() => {
        if (writes.get(event.occurrence) === pending) writes.delete(event.occurrence);
    });
}

function refreshReports(): Promise<void> {
    if (!usesProxy()) return Promise.resolve();
    return (refresh ??= (async () => {
        try {
            const saved = localReports();
            for (const report of saved) {
                try {
                    await post(report);
                } catch {
                    break;
                }
                const key = prefix + report.occurrence;
                if (localStorage.getItem(key) === JSON.stringify(report)) localStorage.removeItem(key);
            }
            const res = await fetch(reportPath, { headers: { ...headers, 'if-none-match': revision }, cache: 'no-store' });
            if (res.status === 304) {
                if (!writable) { writable = true; notify(); }
                return;
            }
            if (!res.ok) throw Error(String(res.status));
            const next = ((await res.json()) as unknown[]).filter(isQuestReport);
            const changed = !writable || next.length !== summaries.length || next.some((r, i) => r.occurrence !== summaries[i].occurrence || r.updatedAt !== summaries[i].updatedAt || r.status !== summaries[i].status || r.resolvedAt !== summaries[i].resolvedAt || r.workflowVersion !== summaries[i].workflowVersion
                || r.agentReview?.phase !== summaries[i].agentReview?.phase || r.agentReview?.at !== summaries[i].agentReview?.at);
            revision = res.headers.get('etag') ?? '';
            writable = true;
            summaries = next;
            if (changed) notify();
        } catch {
            if (writable) {
                writable = false;
                notify();
            }
        }
    })().finally(() => {
        refresh = undefined;
    }));
}

export function listQuestReports(): FailureReport[] {
    if (!usesProxy()) return localReports();
    const rows = new Map(summaries.map(r => [r.occurrence, r]));
    for (const report of localReports()) rows.set(report.occurrence, mergeQuestReport(rows.get(report.occurrence), report));
    return [...rows.values()];
}

export async function getQuestReport(id: string): Promise<FailureReport | undefined> {
    const local = localReport(id);
    if (!usesProxy() || local) return local;
    const res = await fetch(reportPath + '?id=' + encodeURIComponent(id), { headers, cache: 'no-store' });
    if (res.status === 404) return undefined;
    if (!res.ok) throw Error('Could not read failure report');
    const report = await res.json();
    if (isQuestReport(report)) return report;
}

async function syncQuestReports(): Promise<void> {
    if (usesProxy()) {
        await refreshReports();
        if (!writable || localReports().length) throw Error('Failure inbox unavailable');
    }
}

export async function exportAllReports(): Promise<FailureReport[]> {
    if (!usesProxy()) return localReports().map(r => ({ ...r, workflow: reportState(r) }));
    return fetchExport('export-all');
}

export async function exportUnresolvedReports(): Promise<FailureReport[]> {
    if (!usesProxy()) return localReports().filter(unresolved);
    return fetchExport('export-unresolved');
}

async function fetchExport(action: 'export-all' | 'export-unresolved'): Promise<FailureReport[]> {
    await syncQuestReports();
    const res = await fetch(reportPath + '?action=' + action, { headers, cache: 'no-store' });
    if (!res.ok) throw Error('Could not export failure reports');
    const { reports } = await res.json();
    if (!Array.isArray(reports) || !reports.every(r => isQuestReport(r) && (action === 'export-all' || unresolved(r)))) throw Error('Incomplete failure export');
    return reports;
}

export function resolveQuestReports(reports: ReportRevision[]): Promise<number> {
    return updateQuestReports('resolve', reports);
}

export async function updateQuestReports(action: ReportAction, reports: ReportRevision[]): Promise<number> {
    let count = 0;
    if (usesProxy()) {
        await syncQuestReports();
        try {
            for (let i = 0; i < reports.length; i += 128) {
                const res = await fetch(reportPath + '?action=' + action, {
                    method: 'POST',
                    headers: { ...headers, 'content-type': 'application/json' },
                    body: JSON.stringify(reports.slice(i, i + 128))
                });
                if (!res.ok) throw Error('Could not update reports');
                count += Number(await res.json());
            }
        } finally {
            await refreshReports();
        }
    } else {
        const now = new Date().toISOString();
        try {
            for (const revision of reports) {
                const current = localReport(revision.occurrence);
                if (action === 'clear-archive') {
                    if (current && reportState(current) === 'archived' && matchesRevision(current, revision)) {
                        localStorage.removeItem(prefix + current.occurrence);
                        count++;
                    }
                    continue;
                }
                const next = current && transitionReport(current, revision, action, now);
                if (!next) continue;
                localStorage.setItem(prefix + next.occurrence, JSON.stringify(next));
                count++;
            }
        } finally {
            notify();
        }
    }
    return count;
}

function storageChanged(event: StorageEvent) {
    if (event.key === null || event.key.startsWith(prefix)) notify();
}

export function subscribeQuestReports(callback: () => void): () => void {
    listeners.add(callback);
    if (listeners.size === 1) {
        addEventListener('storage', storageChanged);
        if (usesProxy()) {
            void refreshReports();
            timer = setInterval(() => void refreshReports(), 10_000);
        }
    }
    return () => {
        listeners.delete(callback);
        if (!listeners.size) {
            removeEventListener('storage', storageChanged);
            clearInterval(timer);
            timer = undefined;
        }
    };
}

type RepairTarget = { profile: string; script: string };
type PendingRepair = ReportRevision & { source: string; build: string; runtime?: string };
type ReloadRepair = (repairs: readonly PendingRepair[]) => Promise<{ source: string; build: string; runtime: string }>;

export async function checkFailureRepairs(current: () => RepairTarget | null, reload: ReloadRepair,
    pending: (target: RepairTarget) => Promise<PendingRepair[]>, acknowledge: (reports: ReportRevision[]) => Promise<number>): Promise<void> {
    const target = current();
    if (!target) return;
    const repairs = await pending(target);
    const matches = () => {
        const next = current();
        return next?.profile === target.profile && next?.script === target.script;
    };
    if (!repairs.length || !matches()) return;
    const installed = await reload(repairs);
    const loaded = repairs.filter(r => installed.source && r.source === installed.source &&
        (r.build !== installed.build || (r.runtime && r.runtime !== installed.runtime)));
    if (loaded.length && matches()) await acknowledge(loaded);
}

export function watchFailureRepairs(current: () => RepairTarget | null, reload: ReloadRepair): void {
    if (!usesProxy()) return;
    async function pending(target: RepairTarget): Promise<PendingRepair[]> {
        const query = new URLSearchParams({ action: 'repairs', ...target });
        const response = await fetch(reportPath + '?' + query, { headers, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
        return response.ok ? response.json() : [];
    }
    async function check() {
        try {
            await checkFailureRepairs(current, reload, pending, reports => updateQuestReports('loaded', reports));
        } catch (error) {
            console.warn('Automatic failure reload will retry', error);
        } finally {
            setTimeout(check, 60_000);
        }
    }
    setTimeout(check, 15_000);
}
