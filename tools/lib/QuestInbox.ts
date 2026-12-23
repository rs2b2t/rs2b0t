import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isQuestReport, matchesRevision, mergeQuestReport, questReportSignature, reportRevision, reportState, transitionReport, unresolved } from '../../src/bot/runtime/QuestReports';
import type { AgentReview, FailureReport, ReportAction, ReportRevision } from '../../src/bot/runtime/QuestReports';

export function questInboxPath() {
    const root = process.env.B0T_PROFILE_DIR || join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'rs2b0t');
    return join(root, 'quest-inbox', 'reports.sqlite');
}

export function openQuestInbox(path = questInboxPath(), readonly = false) {
    if (!readonly && path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const db = new Database(path, { readonly, create: !readonly });
    db.exec('PRAGMA busy_timeout=5000');
    if (!readonly)
        db.exec(`PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY, summary TEXT NOT NULL, evidence TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS triage(signature TEXT PRIMARY KEY, checkedAt TEXT NOT NULL, result TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS repairs(signature TEXT PRIMARY KEY, source TEXT NOT NULL, tests TEXT NOT NULL, verified INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS agent_reviews(signature TEXT PRIMARY KEY, owner TEXT NOT NULL, phase TEXT NOT NULL, startedAt TEXT NOT NULL, heartbeat INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS monitor(id INTEGER PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL);`);
    const find = db.query<{ summary: string; evidence: string }, [string]>('SELECT summary,evidence FROM reports WHERE id=?');
    function get(id: string): FailureReport | undefined {
        const row = find.get(id);
        if (row) return { ...JSON.parse(row.summary), evidence: JSON.parse(row.evidence) };
    }
    const summaries = db.query<{ summary: string }, []>('SELECT summary FROM reports ORDER BY rowid DESC');
    const list = (): FailureReport[] => summaries.all().map(row => JSON.parse(row.summary));
    const reviewed = (signature: string) => db.query<{ checkedAt: string; result: string }, [string]>(
        'SELECT checkedAt,result FROM triage WHERE signature=?').get(signature);
    const epoch = crypto.randomUUID();
    const version = db.query<{ data_version: number }, []>('PRAGMA data_version');
    const writes = db.query<{ writes: number }, []>('SELECT total_changes() AS writes');
    const liveReview = 'EXISTS (SELECT 1 FROM monitor m WHERE m.owner=a.owner AND m.expires > ?1) AND a.heartbeat > ?1 - 120000';
    function liveSummaries(): FailureReport[] {
        const activity = db.query<AgentReview & { signature: string }, [number]>(`
            SELECT signature, CASE WHEN verified=1 THEN 'resolved' ELSE 'reviewed' END AS phase, checkedAt AS at
            FROM triage LEFT JOIN repairs USING(signature)
            UNION ALL
            SELECT signature, CASE WHEN ${liveReview} THEN phase ELSE 'interrupted' END, startedAt FROM agent_reviews a
        `).all(Date.now());
        const bySignature = new Map<string, AgentReview>();
        for (const { signature, phase, at } of activity) bySignature.set(signature, { phase, at });
        return list().map(report => {
            const agentReview = bySignature.get(questReportSignature(report));
            if (!agentReview || (report.reopenedAt && agentReview.at <= report.reopenedAt)) return report;
            return { ...report, agentReview };
        });
    }
    const exportReports = db.transaction((all: boolean) => liveSummaries().filter(row => all || unresolved(row)).map(row => {
        const review = reviewed(questReportSignature(row));
        return { ...row, evidence: get(row.occurrence)!.evidence, ...(all && { workflow: reportState(row) }), ...(review && { review }) };
    }));
    const save = db.transaction((r: FailureReport) => {
        const first = get(r.occurrence);
        const merged = mergeQuestReport(first, r);
        if (first === merged) return;
        const summary = JSON.stringify({ ...merged, agentReview: undefined, evidence: {} });
        if (first) db.run('UPDATE reports SET summary=?, evidence=? WHERE id=?', [summary, JSON.stringify(merged.evidence), r.occurrence]);
        else db.run('INSERT INTO reports VALUES(?,?,?)', [r.occurrence, summary, JSON.stringify(r.evidence)]);
    });
    const summaryById = db.query<{ summary: string }, [string]>('SELECT summary FROM reports WHERE id=?');
    const update = db.transaction((action: ReportAction, reports: ReportRevision[]) => {
        const now = new Date().toISOString();
        let count = 0;
        const removed = new Set<string>();
        for (const revision of reports) {
            const row = summaryById.get(revision.occurrence);
            if (!row) continue;
            const current: FailureReport = JSON.parse(row.summary);
            if (action === 'clear-archive') {
                if (reportState(current) !== 'archived' || !matchesRevision(current, revision)) continue;
                db.run('DELETE FROM reports WHERE id=?', [revision.occurrence]);
                removed.add(questReportSignature(current));
                count++;
                continue;
            }
            const next = transitionReport(current, revision, action, now);
            if (!next) continue;
            db.run('UPDATE reports SET summary=? WHERE id=?', [JSON.stringify(next), revision.occurrence]);
            count++;
        }
        if (removed.size) {
            for (const row of list()) removed.delete(questReportSignature(row));
            for (const signature of removed) {
                db.run('DELETE FROM triage WHERE signature=?', [signature]);
                db.run('DELETE FROM repairs WHERE signature=?', [signature]);
                db.run('DELETE FROM agent_reviews WHERE signature=?', [signature]);
            }
        }
        return count;
    });
    return {
        get,
        update: (action: ReportAction, reports: ReportRevision[]) => update.immediate(action, reports),
        revision: () => {
            const live = db.query<{ live: number }, [number]>(`SELECT EXISTS(SELECT 1 FROM agent_reviews a WHERE ${liveReview}) AS live`).get(Date.now())!.live;
            return '"' + [epoch, version.get()!.data_version, writes.get()!.writes, live].join('.') + '"';
        },
        liveSummaries,
        list,
        reviewed,
        exportAll: () => exportReports(true),
        exportUnresolved: () => exportReports(false),
        pending: (profile: string, script: string): FailureReport[] => db.query<{ summary: string }, [string, string]>(
            `SELECT summary FROM reports WHERE json_extract(summary,'$.profile')=? AND
            COALESCE(json_extract(summary,'$.script'),'AIOQuester')=?`).all(profile, script).map(r => JSON.parse(r.summary)).filter(r => unresolved(r) && !r.repairLoadedAt),
        save: (r: FailureReport) => save.immediate(r),
        claim: (owner: string, now: number) => db.run('INSERT INTO monitor VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner, expires=excluded.expires WHERE monitor.expires < ?', [owner, now + 2 * 60 * 60_000, now]).changes === 1,
        release: (owner: string) => db.run('DELETE FROM monitor WHERE id=1 AND owner=?', [owner]),
        review: (signature: string, result: string) => db.run('INSERT OR REPLACE INTO triage VALUES (?,?,?)', [signature, new Date().toISOString(), result]),
        repair: (signature: string) => db.query<{ source: string; tests: string; verified: number }, [string]>('SELECT source,tests,verified FROM repairs WHERE signature=?').get(signature),
        startReview: (owner: string, signature: string, phase: 'reviewing' | 'verifying') => db.run(
            'INSERT OR REPLACE INTO agent_reviews SELECT ?, owner, ?, ?, ? FROM monitor WHERE owner=? AND expires>?',
            [signature, phase, new Date().toISOString(), Date.now(), owner, Date.now()]).changes === 1,
        heartbeat: (owner: string) => db.run('UPDATE agent_reviews SET heartbeat=? WHERE owner=?', [Date.now(), owner]),
        verifying: (signature: string, owner: string) => db.run("UPDATE agent_reviews SET phase='verifying' WHERE signature=? AND owner=?", [signature, owner]),
        recordRepair: db.transaction((signature: string, owner: string, result: string, source: string, tests: string[], verified: boolean) => {
            if (!db.run('DELETE FROM agent_reviews WHERE signature=? AND owner=? AND EXISTS(SELECT 1 FROM monitor WHERE owner=? AND expires>?)',
                [signature, owner, owner, Date.now()]).changes) throw Error('Review lease expired');
            db.run('INSERT OR REPLACE INTO triage VALUES (?,?,?)', [signature, new Date().toISOString(), result]);
            db.run('INSERT OR REPLACE INTO repairs VALUES (?,?,?,?)', [signature, source, JSON.stringify(tests), Number(verified)]);
        }),
        close: () => db.close()
    };
}

export async function questInboxResponse(req: Request, inbox: () => ReturnType<typeof openQuestInbox>): Promise<Response> {
    const url = new URL(req.url);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || req.headers.get('x-wall-inbox') !== '1' || (req.headers.has('origin') && req.headers.get('origin') !== url.origin)) return new Response(null, { status: 403 });
    const options = { headers: { 'cache-control': 'no-store' } };
    if (req.method === 'GET') {
        if (url.searchParams.get('action') === 'export-all') return Response.json({ reports: inbox().exportAll() }, options);
        if (url.searchParams.get('action') === 'export-unresolved') return Response.json({ reports: inbox().exportUnresolved() }, options);
        if (url.searchParams.get('action') === 'repairs') {
            const db = inbox();
            const rows = db.pending(url.searchParams.get('profile') ?? '', url.searchParams.get('script') ?? '').flatMap(r => {
                const repair = db.repair(questReportSignature(r));
                const reviewed = r.reopenedAt && db.reviewed(questReportSignature(r));
                return repair?.verified && (!r.reopenedAt || reviewed && reviewed.checkedAt > r.reopenedAt) ? [{ ...reportRevision(r), build: r.build, runtime: r.runtime, source: repair.source }] : [];
            });
            return Response.json(rows, options);
        }
        const id = url.searchParams.get('id');
        if (id === null) {
            const db = inbox();
            const etag = db.revision();
            if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304 });
            return Response.json(db.liveSummaries(), { headers: { ...options.headers, etag } });
        }
        const db = inbox();
        const report = db.get(id);
        if (!report) return new Response(null, { status: 404 });
        const review = db.reviewed(questReportSignature(report));
        return Response.json(review ? { ...report, review } : report, options);
    }
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null, { status: 415 });
    const max = 256 * 1024;
    const size = Number(req.headers.get('content-length') ?? NaN);
    if (!Number.isSafeInteger(size) || size < 0 || size > max) return new Response(null, { status: 413 });
    const data = await req.json().catch(() => null);
    const action = url.searchParams.get('action');
    if (action !== null) {
        if (action !== 'start' && action !== 'resolve' && action !== 'archive' && action !== 'reopen' && action !== 'loaded' && action !== 'clear-archive') return new Response(null, { status: 400 });
        if (!Array.isArray(data) || data.length > 128 || !data.every(r => typeof r?.occurrence === 'string' && r.occurrence.length <= 240 &&
            typeof r.updatedAt === 'string' && Number.isFinite(Date.parse(r.updatedAt)) && ['open', 'blocked', 'recovered'].includes(r.status) &&
            (r.workflowVersion === undefined || Number.isSafeInteger(r.workflowVersion) && r.workflowVersion >= 0))) return new Response(null, { status: 400 });
        return Response.json(inbox().update(action, data), options);
    }
    if (!isQuestReport(data)) return new Response(null, { status: 400 });
    inbox().save(data);
    return new Response(null, { status: 204 });
}
