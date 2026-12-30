import type { Browser, Page } from 'playwright-core';

import type { WorldTile } from '../../src/bot/adapter/ClientAdapter.js';
import type { ScriptContext } from '../../src/bot/runtime/ScriptContext.js';
import { cheatQuiet, clearChatDialogs, mainlandAccount, startScript, teleTo, type BankSeedItem } from '../tutorial/harness.js';
import { fail, logBotConsole } from './harness.js';
import { applyNavPaintSettings } from './navLiveHarness.js';
import type { QuestArgs } from './questArgs.js';

const STATS = [
    'attack', 'strength', 'defence', 'hitpoints', 'ranged', 'magic', 'prayer',
    'cooking', 'woodcutting', 'fletching', 'fishing', 'firemaking', 'crafting',
    'smithing', 'mining', 'herblore', 'agility', 'thieving', 'runecraft'
];

export function questSupplies(lobsters: number): BankSeedItem[] {
    return [
        { debugName: 'coins', displayName: 'Coins', qty: 2_000_000 },
        { debugName: 'lobster', displayName: 'Lobster', qty: lobsters }
    ];
}

export async function setQuestStats(page: Page, level: number): Promise<void> {
    for (const skill of STATS) {
        await cheatQuiet(page, `setstat ${skill} ${level}`);
    }
    await clearChatDialogs(page, 'level-up dialog(s)');
    await page.waitForTimeout(1500);
    await clearChatDialogs(page, 'straggler dialog(s)');
}

interface QuestPage {
    __rs2b0t: {
        reader: { worldTile(): WorldTile | null; modals(): { main: number; chat: number } };
        Quests: { status(name: string): string; points(): number };
    };
    rs2b0t: { runner: { state: string; ctx?: Pick<ScriptContext, 'log'> } };
}

export function questSnapshot(page: Page, quest: string, withModal = false, limit = 80) {
    return page.evaluate(({ name, withModal, limit }) => {
        const { __rs2b0t, rs2b0t } = globalThis as typeof globalThis & QuestPage;
        const ring = rs2b0t.runner.ctx?.log ?? [];
        return {
            pos: __rs2b0t.reader.worldTile(),
            status: __rs2b0t.Quests.status(name),
            qp: __rs2b0t.Quests.points(),
            runner: rs2b0t.runner.state,
            ...(withModal ? { modal: __rs2b0t.reader.modals() } : {}),
            logs: ring.slice(-limit).map(({ time, level, msg }) => ({ time, level, msg }))
        };
    }, { name: quest, withModal, limit });
}

interface QuestLogLine {
    time: number;
    level: string;
    msg: string;
}

export function printQuestLogs(lines: readonly QuestLogLine[], lastLogTime: number, startTime?: number): number {
    let latest = lastLogTime;
    for (const line of lines) {
        if (line.time > lastLogTime) {
            const elapsed = startTime === undefined ? '' : `${((line.time - startTime) / 1000).toFixed(1).padStart(6)}s`;
            console.log(`      ·${elapsed} [${line.level}] ${line.msg}`);
        }
        latest = Math.max(latest, line.time);
    }
    return latest;
}

export async function teleportToQuestStart(page: Page, tile: WorldTile): Promise<void> {
    if (await teleTo(page, tile, 10, 25_000)) return;
    await clearChatDialogs(page, 'pre-tele dialog(s)');
    if (!(await teleTo(page, tile, 10, 25_000))) {
        fail(`tele to ${tile.x},${tile.z} did not arrive`);
    }
}

interface QuestLogin {
    clientPage?: string;
    registration?: { id: string; name: string };
    showSpeed?: boolean;
    logClient?: boolean;
}

export async function openQuestPage(browser: Browser, args: QuestArgs, options: QuestLogin = {}) {
    const { clientPage = '/bot.html', registration } = options;
    const page = await browser.newPage();
    const t0 = Date.now();
    logBotConsole(page, t0);
    await mainlandAccount(page, args.base, args.user, clientPage);
    console.log(`mainland-ready as '${args.user}'${options.logClient ? ' on ' + clientPage : ''}`);

    if (registration) {
        const registered = await page.evaluate(id => {
            const g = globalThis as typeof globalThis & {
                rs2b0t: { registry: { get(n: string): { settingsSchema?: { quests?: { options?: string[] } } } | undefined } };
            };
            return (g.rs2b0t.registry.get('AIOQuester')?.settingsSchema?.quests?.options ?? []).includes(id);
        }, registration.id);
        if (!registered) fail(`the client at ${clientPage} has no ${registration.name} — this run's deploy did not land`);
    }

    await cheatQuiet(page, `speed ${args.tickMs}`);
    const speed = options.showSpeed ? ` (${(600 / args.tickMs).toFixed(1)}x)` : '';
    console.log(`tick rate: ${args.tickMs}ms${speed}`);
    return { page, t0 };
}

export async function startQuest(page: Page, id: string, food?: string): Promise<void> {
    await page.evaluate(({ id, food }) => {
        sessionStorage.setItem('rs2b0t:set:AIOQuester:quests', id);
        if (food !== undefined) sessionStorage.setItem('rs2b0t:set:AIOQuester:food', food);
    }, { id, food });
    await startScript(page, 'AIOQuester');
}

const COMBAT_SKILLS = [
    'attack', 'strength', 'defence', 'hitpoints', 'ranged', 'prayer', 'magic',
    'agility', 'thieving', 'herblore', 'crafting', 'mining', 'smithing',
    'fishing', 'cooking', 'firemaking', 'woodcutting', 'runecraft', 'fletching'
];

export async function setCombatQuestStats(page: Page, level: number): Promise<void> {
    for (const skill of COMBAT_SKILLS) {
        await cheatQuiet(page, `setstat ${skill} ${level}`);
    }
    await clearChatDialogs(page, 'post-setstat dialog(s)');
    console.log(`skills → ${level}`);
}

export async function prepareRuneLoadout(page: Page, lobsters: number, paint: boolean): Promise<void> {
    if (paint) {
        await applyNavPaintSettings(page, {
            paint: true,
            cameraFollow: true,
            sceneExpand: true,
            clientSeg: true,
            clientColor: 'cyan',
            pathColor: 'red',
            teleports: false
        });
        console.log('nav path paint: on');
    }

    await page.evaluate(qty => {
        const g = globalThis as typeof globalThis & { __rs2b0t: { Loadouts: { save(l: unknown[]): void } } };
        g.__rs2b0t.Loadouts.save([{
            name: 'quest',
            worn: {
                righthand: 'Rune scimitar',
                torso: 'Rune chainbody',
                legs: 'Rune platelegs',
                hat: 'Rune full helm',
                lefthand: 'Rune kiteshield'
            },
            carry: [{ item: 'Lobster', qty }]
        }]);
    }, lobsters);
    console.log('seeded the quest loadout');
}
