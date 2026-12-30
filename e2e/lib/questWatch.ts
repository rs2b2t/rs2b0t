import type { Page } from 'playwright-core';

import { getServerVarQuiet } from '../tutorial/harness.js';
import { fail } from './harness.js';
import type { QuestArgs } from './questArgs.js';
import { printQuestLogs, questSnapshot } from './questHarness.js';

type QueueError = (message: string) => string;

export function questQueue(quest: string, mismatch?: QueueError) {
    let checked = false;
    return (logs: readonly { msg: string }[]): string | null => {
        if (checked) return null;
        const line = logs.find(l => l.msg.startsWith('AIOQuester — queue:'));
        if (!line) return null;
        if (!line.msg.includes(quest)) {
            fail(mismatch?.(line.msg) ?? `the loaded bundle has no ${quest} — another session redeployed over it (${line.msg})`);
        }
        checked = true;
        return line.msg;
    };
}

export function questReached(until: number, complete: number, stage: number, status: string): boolean {
    return until >= complete ? status === 'complete' : stage >= until;
}

interface Progress {
    stage: number;
    summary?: string;
    progress?: string;
    stopped?: string;
}

interface QuestWatch {
    quest: string;
    counter: string;
    complete: number;
    initial?: number;
    modal?: boolean;
    timestamps?: boolean;
    queue?: true | QueueError;
    read?(): Promise<Progress>;
    timeout?(reached: number): string;
}

export async function watchQuest(page: Page, args: QuestArgs, t0: number, watch: QuestWatch): Promise<never> {
    const { quest, counter, complete, queue } = watch;
    const checkQueue = queue && questQueue(quest, queue === true ? undefined : queue);
    const deadline = Date.now() + args.minutes * 60_000;
    let lastLogTime = 0;
    let reached = watch.initial ?? 0;
    while (Date.now() < deadline) {
        const last = await questSnapshot(page, quest, watch.modal);
        checkQueue?.(last.logs);
        const current = watch.read ? await watch.read() : { stage: (await getServerVarQuiet(page, counter)) ?? -1 };
        const { stage, summary = `${counter}=${current.stage}` } = current;
        reached = Math.max(reached, stage);
        const t = Math.round((Date.now() - t0) / 1000);
        const pos = last.pos ? `${last.pos.x},${last.pos.z},${last.pos.level}` : '?';
        const modal = last.modal && last.modal.main !== -1 ? ` MAIN-MODAL=${last.modal.main}` : '';
        console.log(`  t=${t}s pos=${pos} ${current.progress ?? summary} journal=${last.status} qp=${last.qp} runner=${last.runner}${modal}`);
        lastLogTime = printQuestLogs(last.logs, lastLogTime, watch.timestamps ? t0 : undefined);

        if (questReached(args.until, complete, stage, last.status)) {
            console.log(`PASS (${summary}, journal=${last.status}, QP=${last.qp}, ${Math.round(t / 60)}min)`);
            process.exit(0);
        }
        if (last.runner === 'stopped') {
            fail(`script stopped ${current.stopped ?? 'at ' + summary} (journal=${last.status})`);
        }
        await page.waitForTimeout(10_000);
    }
    fail(watch.timeout?.(reached) ?? `${counter} reached ${reached}, wanted ${args.until}, within ${args.minutes}min`);
}
