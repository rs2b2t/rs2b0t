import { expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentReview, QuestReport } from '../../src/bot/runtime/QuestReports';
import { questReportSignature, checkFailureRepairs, listQuestReports, recordQuestReport, getQuestReport } from '../../src/bot/runtime/QuestReports';
import { openQuestInbox, questInboxResponse } from '../../tools/lib/QuestInbox';
import { questInboxCommand } from '../../tools/quest-inbox';

const event: QuestReport = {
    profile: 'Shadowblade',
    build: 'test',
    quest: 'Legends Quest',
    stage: 25,
    step: 'buy a replacement map from Radimus',
    occurrence: 'a',
    reason: 'no preferred option',
    status: 'open',
    firstSeen: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    evidence: { tile: [2723, 3368, 0], options: ['I need another machete.'] }
};

test('two proxy instances share the inbox, list metadata, and preserve the original failure across recovery and replay', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wall-inbox-'));
    const path = join(dir, 'reports.sqlite');
    const a = openQuestInbox(path);
    const b = openQuestInbox(path);
    try {
        const query = (id = '', headers = {}) => questInboxResponse(new Request('http://localhost' + '/__rs2b0t/quest-reports' + id, { headers: { 'x-wall-inbox': '1', ...headers } }), () => b);
        const revision = (await query()).headers.get('etag')!;
        expect((await query('', { 'if-none-match': revision })).status).toBe(304);
        a.save(event);
        const meta = await query('', { 'if-none-match': revision });
        expect(meta.status).toBe(200);
        expect(await meta.json()).toEqual([{ ...event, evidence: {} }]);
        b.save({ ...event, status: 'blocked', evidence: { outcome: 'recovery exhausted', tile: [0, 0, 0] } });
        a.save(event);
        expect(await (await query('?id=a')).json()).toMatchObject({ status: 'blocked', evidence: { ...event.evidence, outcome: 'recovery exhausted' } });
        a.save({ ...event, profile: 'Second', occurrence: 'b' });
        expect(await questInboxCommand([], path)).toMatchObject([{ affectedProfiles: 2, occurrences: 2 }]);
        b.save({ ...event, status: 'recovered' });
        expect(await questInboxCommand([], path)).toMatchObject([{ affectedProfiles: 1, occurrences: 2 }]);
        a.review(JSON.stringify([event.build, event.quest, event.stage, event.step, event.reason]), 'Fixed in the checkout');
        expect(await (await query('?id=a')).json()).toMatchObject({ review: { result: 'Fixed in the checkout' } });
    } finally {
        a.close();
        b.close();
        rmSync(dir, { recursive: true });
    }
});

test('rejects cross-origin, oversized and malformed writes before opening the inbox', async () => {
    const handle = (headers: Record<string, string>) => {
        const request = new Request('http://localhost/__rs2b0t/quest-reports', { method: 'POST', body: '{}' });
        Object.defineProperty(request, 'headers', { value: { get: (k: string) => headers[k] ?? null, has: (k: string) => k in headers } });
        return questInboxResponse(request, () => {
            throw Error('unexpected access');
        });
    };
    const headers = { 'x-wall-inbox': '1', 'content-type': 'application/json', 'content-length': '2' };
    expect((await handle({ ...headers, origin: 'https://remote.example' })).status).toBe(403);
    expect((await handle({ ...headers, 'content-length': '300000' })).status).toBe(413);
    expect((await handle(headers)).status).toBe(400);
});

test('hosted browser saves reports and exports original evidence', async () => {
    const occurrence = 'test-browser';
    try {
        await recordQuestReport({ ...event, occurrence });
        await recordQuestReport({ ...event, occurrence, status: 'recovered', evidence: { outcome: 'journal advanced' } });
        expect(listQuestReports().find(r => r.occurrence === occurrence)?.status).toBe('recovered');
        expect((await getQuestReport(occurrence))?.evidence).toEqual({ ...event.evidence, outcome: 'journal advanced' });
    } finally {
        localStorage.removeItem('rs2b0t:quest-report:' + occurrence);
    }
});

test('monitor skips brief stalls and overlapping checks, retries a failed diagnosis, and reviews matching profiles once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wall-monitor-'));
    const path = join(dir, 'reports.sqlite');
    const db = openQuestInbox(path);
    let calls = 0;
    const diagnose = async () => {
        calls++;
        return { verified: true, result: 'Verified with a fixture', tests: ['test/regression.test.ts'] };
    };
    try {
        db.save({ ...event, firstSeen: new Date().toISOString() });
        expect(await questInboxCommand(['--monitor'], path, diagnose, async () => true, () => 'tested-source')).toEqual([]);
        db.save({ ...event, status: 'blocked' });
        expect(db.claim('other monitor', Date.now())).toBe(true);
        expect(await questInboxCommand(['--monitor'], path, diagnose, async () => true, () => 'tested-source')).toEqual([]);
        db.release('other monitor');
        await expect(
            questInboxCommand(['--monitor'], path, async () => {
                throw Error('offline');
            })
        ).rejects.toThrow('offline');
        await questInboxCommand(['--monitor'], path, diagnose, async () => true, () => 'tested-source');
        db.save({ ...event, status: 'blocked', profile: 'Another', occurrence: 'another' });
        expect(await questInboxCommand(['--monitor'], path, diagnose, async () => true, () => 'tested-source')).toEqual([]);
        const pending = async (profile: string, script: string) => (await questInboxResponse(new Request(
            'http://localhost/__rs2b0t/quest-reports?' + new URLSearchParams({ action: 'repairs', profile, script }),
            { headers: { 'x-wall-inbox': '1' } }), () => db)).json();
        expect(await pending('Another', 'AIOQuester')).toMatchObject([{ occurrence: 'another', source: 'tested-source' }]);
        expect(await pending('Another', 'ClueSolver')).toEqual([]);
        expect(await pending('missing', 'AIOQuester')).toEqual([]);
        expect(calls).toBe(1);
        expect(await questInboxCommand(['--reviews'], path)).toMatchObject([{ result: 'Verified with a fixture' }]);
    } finally {
        db.close();
        rmSync(dir, { recursive: true });
    }
});

test('bulk resolution is durable, ignores changed revisions, and preserves evidence for review', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wall-resolve-'));
    const path = join(dir, 'reports.sqlite');
    const db = openQuestInbox(path);
    try {
        db.save(event);
        db.save({ ...event, occurrence: 'b', status: 'blocked' });
        const body = JSON.stringify(['a', 'b'].map(occurrence => ({ occurrence, updatedAt: event.updatedAt, status: 'open' })));
        const resolve = () => {
            const request = new Request('http://localhost/__rs2b0t/quest-reports?action=resolve', { method: 'POST', body });
            Object.defineProperty(request, 'headers', { value: new Headers({
                'x-wall-inbox': '1', 'content-type': 'application/json', 'content-length': String(body.length)
            }) });
            return questInboxResponse(request, () => db);
        };
        expect(await (await resolve()).json()).toBe(1);
        expect(await (await resolve()).json()).toBe(0);
        db.save({ ...event, status: 'blocked' });
        expect(db.get('a')?.resolvedAt).toBeTruthy();
        expect(db.get('a')?.evidence).toEqual(event.evidence);
        db.save({ ...event, occurrence: 'c' });
        expect(await questInboxCommand([], path)).toMatchObject([{ affectedProfiles: 1, occurrences: 3, report: { occurrence: 'c' } }]);
        expect(db.list().find(r => r.occurrence === 'b')?.resolvedAt).toBeUndefined();
    } finally {
        db.close();
        rmSync(dir, { recursive: true });
    }
});

test('the proxy accepts clue and script incidents and rejects missing source identifiers', async () => {
    const db = openQuestInbox(':memory:');
    const { quest, stage, ...base } = event;
    const post = (fields: Record<string, unknown>) => {
        const body = JSON.stringify({ ...base, ...fields });
        const request = new Request('http://localhost/__rs2b0t/quest-reports', { method: 'POST', body });
        Object.defineProperty(request, 'headers', { value: new Headers({
            'x-wall-inbox': '1', 'content-type': 'application/json', 'content-length': String(new TextEncoder().encode(body).length)
        }) });
        return questInboxResponse(request, () => db);
    };
    try {
        expect((await post({ kind: 'clue', script: 'ClueSolver', clueId: 2713 })).status).toBe(204);
        expect(db.get(base.occurrence)).toMatchObject({ kind: 'clue', clueId: 2713, evidence: base.evidence });
        expect((await post({ kind: 'script', script: 'ShopRunner', occurrence: 'crash' })).status).toBe(204);
        expect((await post({ kind: 'clue', script: 'ClueSolver' })).status).toBe(400);
        expect((await post({ kind: 'script', quest, stage })).status).toBe(400);
    } finally { db.close(); }
});

test('automatic reload acknowledges only a repaired release loaded by the same profile and script', async () => {
    let script = 'AccountLeveler';
    const current = () => ({ profile: 'Kansas', script });
    const release = { source: 'tested', build: 'after', runtime: 'client' };
    const repair = { ...event, source: 'tested', build: 'before' };
    const pending = async () => [
        repair, { ...repair, occurrence: 'wrong-source', source: 'older' }, { ...repair, occurrence: 'same-build', build: release.build },
        { ...repair, occurrence: 'client-update', build: release.build, runtime: 'previous-client' }
    ];
    const resolved: string[][] = [];
    const resolve = async (rows: { occurrence: string }[]) => resolved.push(rows.map(r => r.occurrence));
    await checkFailureRepairs(current, async repairs => {
        expect(repairs).toEqual(await pending());
        return release;
    }, pending, resolve);
    await checkFailureRepairs(current, async () => ({ ...release, source: '' }), pending, resolve);
    await checkFailureRepairs(current, async () => {
        script = 'AIOQuester';
        return release;
    }, pending, resolve);
    expect(resolved).toEqual([['a', 'client-update']]);
});

test('a legacy review or failed regression cannot release a repair', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wall-repair-'));
    const path = join(dir, 'reports.sqlite');
    const db = openQuestInbox(path);
    try {
        const key = JSON.stringify([event.build, event.quest, event.stage, event.step, event.reason]);
        db.save({ ...event, status: 'blocked' });
        db.review(key, 'Fixed in an old checkout');
        const diagnose = async () => ({ result: 'Reproduced with the fixture', tests: ['test/regression.test.ts'], verified: true });
        const check = (source: string, pass: boolean) => questInboxCommand(['--monitor'], path, diagnose, async () => pass, () => source);
        expect(await check('a', false)).toMatchObject([{ verified: false }]);
        expect(db.repair(key)?.verified).toBe(0);
        expect(await check('a', true)).toEqual([]);
        expect(await check('b', true)).toMatchObject([{ verified: true }]);
        expect(db.repair(key)).toMatchObject({ verified: 1, source: 'b' });
        expect(db.get(event.occurrence)?.resolvedAt).toBeUndefined();
    } finally {
        db.close();
        rmSync(dir, { recursive: true });
    }
});

test('shared workflow transitions preserve evidence, reject stale edits, and export only outstanding occurrences', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wall-workflow-'));
    const path = join(dir, 'reports.sqlite');
    const db = openQuestInbox(path);
    const peer = openQuestInbox(path);
    async function move(action: string, row: QuestReport) {
        const body = JSON.stringify([{ occurrence: row.occurrence, updatedAt: row.updatedAt, status: row.status, workflowVersion: row.workflowVersion }]);
        const request = new Request('http://localhost/__rs2b0t/quest-reports?action=' + action, { method: 'POST', body });
        Object.defineProperty(request, 'headers', { value: new Headers({
            'x-wall-inbox': '1', 'content-type': 'application/json', 'content-length': String(body.length)
        }) });
        return (await questInboxResponse(request, () => peer)).json();
    }
    try {
        db.save(event);
        const recovered = { ...event, occurrence: 'recovered', status: 'recovered' as const };
        db.save(recovered);
        expect(await move('archive', event)).toBe(0);
        expect(await move('start', event)).toBe(1);
        expect(await move('resolve', event)).toBe(0);
        expect(await move('archive', recovered)).toBe(1);
        const next = () => db.get(event.occurrence)! as QuestReport;
        const signature = JSON.stringify([event.build, event.quest, event.stage, event.step, event.reason]);
        db.review(signature, 'Verified');
        const exported = await questInboxCommand(['--export-unresolved'], path);
        expect(exported).toEqual([{ ...next(), review: db.reviewed(signature)!, agentReview: { phase: 'reviewed', at: db.reviewed(signature)!.checkedAt } }]);
        const request = new Request('http://localhost/__rs2b0t/quest-reports?action=export-unresolved', { headers: { 'x-wall-inbox': '1' } });
        expect(await (await questInboxResponse(request, () => peer)).json()).toEqual({ reports: exported });
        expect(await move('resolve', next())).toBe(1);
        expect(await move('archive', next())).toBe(1);
        expect(await questInboxCommand(['--export-unresolved'], path)).toEqual([]);
        expect(await move('reopen', db.get('recovered')! as QuestReport)).toBe(1);
        db.save(recovered);
        expect(db.pending(event.profile, 'AIOQuester')).toMatchObject([{ occurrence: 'recovered', workflow: 'active' }]);
        expect(await questInboxCommand(['--export-unresolved'], path)).toMatchObject([{ occurrence: 'recovered', evidence: event.evidence, status: 'recovered' }]);
        expect(next()).toMatchObject({ workflow: 'archived', evidence: event.evidence });
    } finally { peer.close(); db.close(); rmSync(dir, { recursive: true }); }
});

test('WALL publishes the claimed issue during diagnosis and verification, including retries', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wall-pickup-'));
    const path = join(dir, 'reports.sqlite');
    const db = openQuestInbox(path);
    const query = (etag = '') => questInboxResponse(new Request('http://localhost/__rs2b0t/quest-reports', {
        headers: { 'x-wall-inbox': '1', 'if-none-match': etag }
    }), () => db);
    try {
        db.save({ ...event, status: 'blocked' });
        db.save({ ...event, occurrence: 'sibling', profile: 'Second', status: 'blocked' });
        db.save({ ...event, occurrence: 'other', step: 'Another step', firstSeen: new Date().toISOString() });
        const etag = (await query()).headers.get('etag')!;
        const observe = async (phase: AgentReview['phase']) => {
            const res = await query(etag);
            expect(res.status).toBe(200);
            const reports: QuestReport[] = await res.json();
            expect(reports.find(r => r.occurrence === 'other')?.agentReview).toBeUndefined();
            for (const r of reports.filter(r => r.occurrence !== 'other')) {
                expect(r.agentReview?.phase).toBe(phase);
                expect(Date.parse(r.agentReview!.at)).toBeGreaterThan(0);
                expect(r.workflow).toBeUndefined();
            }
            return reports.find(r => r.occurrence === 'a')!.agentReview!.at;
        };
        await expect(questInboxCommand(['--monitor'], path, async () => {
            await observe('reviewing');
            expect(await questInboxCommand(['--monitor'], path)).toEqual([]);
            throw Error('worker stopped');
        })).rejects.toThrow('worker stopped');
        await observe('interrupted');
        let pickup = '';
        await questInboxCommand(['--monitor'], path, async () => {
            pickup = await observe('reviewing');
            return { verified: true, result: 'Checked', tests: ['test/fixture.test.ts'] };
        }, async () => {
            expect(await observe('verifying')).toBe(pickup);
            return true;
        }, () => 'tested');
        await observe('resolved');
    } finally { db.close(); rmSync(dir, { recursive: true }); }
});

test('an abandoned pickup expires even when the database has no further writes', () => {
    const db = openQuestInbox(':memory:');
    const clock = spyOn(Date, 'now');
    let now = Date.now();
    clock.mockImplementation(() => now);
    try {
        db.save(event);
        const key = JSON.stringify([event.build, event.quest, event.stage, event.step, event.reason]);
        expect(db.claim('worker', now)).toBe(true);
        expect(db.startReview('worker', key, 'reviewing')).toBe(true);
        now += 90000;
        db.heartbeat('worker');
        now += 90000;
        expect(db.liveSummaries()[0].agentReview?.phase).toBe('reviewing');
        const etag = db.revision();
        now += 31000;
        expect(db.revision()).not.toBe(etag);
        expect(db.liveSummaries()[0].agentReview?.phase).toBe('interrupted');
    } finally { clock.mockRestore(); db.close(); }
});

test('one export includes every workflow, evidence and Codex verification without closing the repaired occurrence', async () => {
    const db = openQuestInbox(':memory:');
    const url = 'http://localhost/__rs2b0t/quest-reports?action=';
    const query = async (action: string) => (await questInboxResponse(new Request(url + action, { headers: { 'x-wall-inbox': '1' } }), () => db)).json();
    try {
        db.save(event);
        db.save({ ...event, occurrence: 'b', status: 'recovered' });
        db.save({ ...event, occurrence: 'c', workflow: 'archived' });
        db.save({ ...event, occurrence: 'd', workflow: 'in-progress', reason: 'unverified' });
        expect(db.claim('worker', Date.now())).toBe(true);
        for (const id of ['a', 'd']) {
            const key = questReportSignature(db.get(id)!);
            db.startReview('worker', key, 'verifying');
            db.recordRepair(key, 'worker', 'Review ' + id, 'source', ['test/check.test.ts'], id === 'a');
        }
        const pending = () => query('repairs&profile=Shadowblade&script=AIOQuester');
        const repairs = await pending();
        expect(repairs).toHaveLength(1);
        const payload = JSON.stringify(repairs);
        const request = new Request(url + 'loaded', { method: 'POST', body: payload });
        Object.defineProperty(request, 'headers', { value: new Headers({
            'x-wall-inbox': '1', 'content-type': 'application/json', 'content-length': String(payload.length)
        }) });
        expect((await questInboxResponse(request, () => db)).status).toBe(200);
        expect(await pending()).toEqual([]);
        const { reports } = await query('export-all');
        expect(reports).toHaveLength(4);
        const byId = new Map(reports.map((r: QuestReport) => [r.occurrence, r]));
        expect(byId.get('a')).toMatchObject({ workflow: 'active', evidence: event.evidence, agentReview: { phase: 'resolved' }, review: { result: 'Review a' } });
        expect(db.get('a')?.repairLoadedAt).toBeTruthy();
        expect(db.get('a')?.resolvedAt).toBeUndefined();
        expect(byId.get('b')).toMatchObject({ workflow: 'closed', status: 'recovered' });
        expect(byId.get('c')).toMatchObject({ workflow: 'archived', evidence: event.evidence });
        expect(byId.get('d')).toMatchObject({ workflow: 'in-progress', agentReview: { phase: 'reviewed' } });
        expect(db.update('resolve', [db.get('a')!])).toBe(1);
        expect(db.update('reopen', [db.get('a')!])).toBe(1);
        expect(db.liveSummaries().find(r => r.occurrence === 'a')?.agentReview?.phase).not.toBe('resolved');
    } finally { db.close(); }
});

test('clear archive deletes only matching archived revisions and retains shared reviews until the last occurrence is deleted', async () => {
    const db = openQuestInbox(':memory:');
    try {
        db.save(event);
        const key = questReportSignature(event);
        db.review(key, 'shared');
        const archived = { ...event, workflow: 'archived' as const, occurrence: 'b' };
        const stale = { ...archived, occurrence: 'c' };
        db.save(archived);
        db.save(stale);
        db.save({ ...event, workflow: 'closed', occurrence: 'd', reason: 'other issue' });
        db.update('reopen', [stale]);
        db.update('resolve', [db.get('c')!]);
        db.update('archive', [db.get('c')!]);
        expect(db.update('clear-archive', [event, archived, stale, db.get('d')!])).toBe(1);
        expect(db.get('b')).toBeUndefined();
        expect(db.get('c')?.workflow).toBe('archived');
        expect(db.reviewed(key)?.result).toBe('shared');
        db.update('resolve', [event]);
        db.update('archive', [db.get('a')!]);
        expect(db.update('clear-archive', db.list())).toBe(2);
        expect(db.list().map(r => r.occurrence)).toEqual(['d']);
        expect(db.reviewed(key)).toBeNull();
    } finally { db.close(); }
});
