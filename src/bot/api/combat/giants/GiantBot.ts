import { Paint, type PaintFrame } from '../../../paint/Paint.js';
import { fmtDuration } from '../../../paint/paintLogic.js';
import { Autocast } from '../../magic/Autocast.js';
import { Skills } from '../../skills/Skills.js';
import { HuntingBot } from '../hunting/HuntingBot.js';
import type { GiantKit } from './GiantKit.js';

export type GiantHost = Pick<GiantBot, 'setStatus' | 'log' | 'noteBankEmpty' | 'noteSupplyEmpty' | 'countBurial' | 'countLoot'>;

export abstract class GiantBot extends HuntingBot {
    private buriedTotal = 0;

    kills(): number {
        return this.killsTotal;
    }

    countBurial(): void {
        this.buriedTotal++;
    }

    noteSupplyEmpty(empty: boolean): void {
        this.supplyEmpty = empty;
    }

    noteBankEmpty(empty: boolean): void {
        this.bankEmpty = empty;
    }

    protected paintGiant(ctx: CanvasRenderingContext2D, kit: GiantKit, options: {
        name: string; tabId: string; accent: string; ammoLabel: string;
    }): PaintFrame {
        const { name, tabId, accent, ammoLabel } = options;
        const p = Paint.begin(ctx, { dock: 'chatbox', accent });
        p.title(`${name} — ${this.status}`);
        if (this.parked) p.text(this.parkReason, '#e0705a');

        const tab = p.tabs(tabId, ['Overview', 'Loot']);
        if (tab === 'Overview') {
            const mins = (Date.now() - this.startedAt) / 60_000;
            const xpGained = this.xp.progress().reduce((n, s) => n + s.gained, 0);
            const xph = mins > 0.5 ? `${((xpGained / mins) * 60 / 1000).toFixed(1)}k` : '—';
            p.row(`Runtime: ${fmtDuration(mins)}`, `Kills: ${this.killsTotal}`, `XP/hr: ${xph}`);
            const supplies = kit.style === 'mage' ? `Casts: ${kit.castsLeft()}${Autocast.armed() ? '' : ' (OFF)'}`
                : kit.style === 'range' ? `${ammoLabel}: ${kit.ammoLeft()}` : `Food: ${kit.foodCount()}`;
            p.row(`Style: ${kit.style}`, supplies, `Bank trips: ${this.bankTrips}`);
            p.bar('HP', Skills.hpFraction());
        } else {
            p.row(`Looted: ${this.looted}`, ...(kit.buryBones ? [`Buried: ${this.buriedTotal}`] : []), `Bank trips: ${this.bankTrips}`);
            const top = [...this.lootCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
            if (top.length === 0) {
                p.text('nothing yet', '#8a919a');
            }
            for (let i = 0; i < top.length; i += 2) {
                p.row(...top.slice(i, i + 2).map(([name, n]) => `${name} × ${n}`));
            }
        }

        p.gap();
        return p;
    }
}
