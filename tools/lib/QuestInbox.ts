import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isQuestReport, mergeQuestReport, questReportSignature } from '../../src/bot/runtime/QuestReports';
import type { FailureReport, ReportRevision } from '../../src/bot/runtime/QuestReports';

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
        CREATE TABLE IF NOT EXISTS monitor(id INTEGER PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL);`);
    const find = db.query<{ summary: string; evidence: string }, [string]>('SELECT summary,evidence FROM reports WHERE id=?');
    function get(id: string): FailureReport | undefined {
        const row = find.get(id);
        if (row) return { ...JSON.parse(row.summary), evidence: JSON.parse(row.evidence) };
    }
    const epoch = crypto.randomUUID();
    const version = db.query<{ data_version: number }, []>('PRAGMA data_version');
    const writes = db.query<{ writes: number }, []>('SELECT total_changes() AS writes');
    const save = db.transaction((r: FailureReport) => {
        const first = get(r.occurrence);
        const merged = mergeQuestReport(first, r);
        if (first === merged) return;
        const summary = JSON.stringify({ ...merged, evidence: {} });
        if (first) db.run('UPDATE reports SET summary=?, evidence=? WHERE id=?', [summary, JSON.stringify(merged.evidence), r.occurrence]);
        else db.run('INSERT INTO reports VALUES(?,?,?)', [r.occurrence, summary, JSON.stringify(r.evidence)]);
    });
    const resolve = db.transaction((reports: ReportRevision[]) => {
        const now = new Date().toISOString();
        let count = 0;
        for (const report of reports) {
            count += db.run(`UPDATE reports SET summary=json_set(summary,'$.resolvedAt',?)
                WHERE id=? AND json_extract(summary,'$.updatedAt')=? AND json_extract(summary,'$.status')=?
                AND json_extract(summary,'$.resolvedAt') IS NULL AND json_extract(summary,'$.status') != 'recovered'`,
            [now, report.occurrence, report.updatedAt, report.status]).changes;
        }
        return count;
    });
    return {
        get,
        resolve: (reports: ReportRevision[]) => resolve.immediate(reports),
        revision: () => '"' + [epoch, version.get()!.data_version, writes.get()!.writes].join('.') + '"',
        list: (): FailureReport[] =>
            db
                .query<{ summary: string }, []>('SELECT summary FROM reports ORDER BY rowid DESC')
                .all()
                .map(r => JSON.parse(r.summary)),
        pending: (profile: string, script: string): FailureReport[] => db.query<{ summary: string }, [string, string]>(
            `SELECT summary FROM reports WHERE json_extract(summary,'$.profile')=? AND
            COALESCE(json_extract(summary,'$.script'),'AIOQuester')=? AND json_extract(summary,'$.resolvedAt') IS NULL
            AND json_extract(summary,'$.status') != 'recovered'`).all(profile, script).map(r => JSON.parse(r.summary)),
        save: (r: FailureReport) => save.immediate(r),
        claim: (owner: string, now: number) => db.run('INSERT INTO monitor VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner, expires=excluded.expires WHERE monitor.expires < ?', [owner, now + 2 * 60 * 60_000, now]).changes === 1,
        release: (owner: string) => db.run('DELETE FROM monitor WHERE id=1 AND owner=?', [owner]),
        reviewed: (signature: string) => db.query<{ checkedAt: string; result: string }, [string]>('SELECT checkedAt,result FROM triage WHERE signature=?').get(signature),
        review: (signature: string, result: string) => db.run('INSERT OR REPLACE INTO triage VALUES (?,?,?)', [signature, new Date().toISOString(), result]),
        repair: (signature: string) => db.query<{ source: string; tests: string; verified: number }, [string]>('SELECT source,tests,verified FROM repairs WHERE signature=?').get(signature),
        recordRepair: db.transaction((signature: string, result: string, source: string, tests: string[], verified: boolean) => {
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
        if (url.searchParams.get('action') === 'repairs') {
            const db = inbox();
            const rows = db.pending(url.searchParams.get('profile') ?? '', url.searchParams.get('script') ?? '').flatMap(r => {
                const repair = db.repair(questReportSignature(r));
                return repair?.verified ? [{ occurrence: r.occurrence, updatedAt: r.updatedAt, status: r.status, build: r.build, runtime: r.runtime, source: repair.source }] : [];
            });
            return Response.json(rows, options);
        }
        const id = url.searchParams.get('id');
        if (id === null) {
            const db = inbox();
            const etag = db.revision();
            if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304 });
            return Response.json(db.list(), { headers: { ...options.headers, etag } });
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
    if (url.searchParams.get('action') === 'resolve') {
        if (!Array.isArray(data) || data.length > 128 || !data.every(r => typeof r?.occurrence === 'string' && r.occurrence.length <= 240 &&
            typeof r.updatedAt === 'string' && Number.isFinite(Date.parse(r.updatedAt)) && ['open', 'blocked'].includes(r.status))) return new Response(null, { status: 400 });
        return Response.json(inbox().resolve(data), options);
    }
    if (!isQuestReport(data)) return new Response(null, { status: 400 });
    inbox().save(data);
    return new Response(null, { status: 204 });
}
