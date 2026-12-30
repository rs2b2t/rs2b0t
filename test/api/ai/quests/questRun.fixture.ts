import { reader } from '#/bot/adapter/ClientAdapter.js';
import { defById } from '#/bot/api/ai/quests/defs/index.js';
import { QuestLoadout } from '#/bot/api/ai/quests/gear.js';
import { QuestEngine } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestModule, QuestProgress } from '#/bot/api/ai/quests/engine/types.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { stubProps } from '../../../lib/stubSingletons.js';
import type { FightWorld } from './fightWorld.fixture.js';

export interface QuestRunOptions {
    id: string;
    /** What the journal reads right now. */
    progress: () => QuestProgress;
    worn?: { id: number; name: string }[];
    bank?: { id: number; name: string; count: number }[];
    decide?: QuestModule['decide'];
}

/** One quest on the real engine in a FightWorld; the journal, the worn gear and the bank are stand-ins. */
export class QuestRun {
    readonly logs: string[] = [];
    /** Every recovery and park, and the block or stop that ended the run. */
    readonly troubles: string[] = [];
    readonly bank: { id: number; name: string; count: number }[];
    bankTrips = 0;

    private readonly engine: QuestEngine;
    private bankOpen = false;
    private over = false;
    private deathsSeen = 0;

    constructor(private readonly world: FightWorld, private readonly options: QuestRunOptions) {
        this.bank = options.bank ?? [];
        this.engine = new QuestEngine({
            log: line => {
                this.logs.push(line);
                if (/ recovery \(\d|^parking /.test(line)) this.troubles.push(line);
            },
            verbose: () => false,
            foodItem: () => 'Lobster',
            pickedIds: () => new Set([options.id]),
            skipPending: () => false,
            consumeSkip: () => false,
            consumeDeath: () => {
                const died = world.deaths > this.deathsSeen;
                this.deathsSeen = world.deaths;
                return died;
            },
            noteState: () => {},
            finish: reason => {
                this.troubles.push(`run ended: ${reason}`);
                this.over = true;
            },
            automaticRecovery: () => true
        });
        this.engine['runningId'] = options.id;
        for (const step of ['prepared', 'provisioned', 'deposited', 'freshened'] as const) this.engine[step].add(options.id);
        this.engine['bankKnown'] = true;
        for (const item of this.bank) this.engine['lastBankCounts'].set(item.name.toLowerCase(), item.count);
    }

    /** Call after the world's own install; the returned function puts the singletons back. */
    install(): () => void {
        const { world, options } = this;
        const module = defById(options.id)!;
        const level = Skills.level;
        const { onTick, event } = world;
        // A death counts as a pending event until the engine has taken note of it.
        world.event = () => world.deaths > this.deathsSeen || event();
        // The server gives back one hitpoint a minute.
        world.onTick = w => {
            if (w.now % 100 === 0 && w.hp < w.maxHp) w.hp++;
            onTick(w);
        };
        const shut = async (): Promise<boolean> => { this.bankOpen = false; return true; };
        const undo = [
            stubProps(Date, { now: () => 1_000_000_000 + world.now * 600 }),
            // Why: some suites leave the shared loadout set, and its gear would be this run's first errand.
            stubProps(QuestLoadout, { current: null }),
            stubProps(module, { readProgress: async () => options.progress(), ...(options.decide ? { decide: options.decide } : {}) }),
            stubProps(Quests, {
                status: name => name === module.record.name ? 'inProgress' : 'complete',
                points: () => 300,
                journal: async () => []
            }),
            stubProps(Skills, { level: name => name === 'hitpoints' || name === 'prayer' ? level(name) : 99 }),
            stubProps(reader, {
                modals: () => ({ main: -1, side: -1, chat: -1 }),
                combatLevel: () => 60,
                inventorySnapshotReady: () => true,
                bankSideSnapshotReady: () => true,
                equipment: () => (options.worn ?? []).map((item, slot) => ({ ...item, slot, count: 1, comId: 1688, ops: [] }))
            }),
            stubProps(Modals, { isOpen: () => false, close: shut, closeIfOpen: async () => { await shut(); } }),
            stubProps(Banking, {
                open: async opts => {
                    if (opts?.stand) await Traversal.walkResilient(opts.stand, { radius: 1 });
                    this.bankTrips++;
                    this.bankOpen = true;
                    return true;
                }
            }),
            stubProps(Bank, {
                isOpen: () => this.bankOpen,
                loaded: () => true,
                ready: () => this.bankOpen,
                waitReady: async () => this.bankOpen,
                backpackReady: async () => this.bankOpen,
                items: () => this.bank.filter(item => item.count > 0).map((item, slot) => ({ ...item, slot, comId: 5382, ops: [] })),
                withdrawX: async (name, count) => this.draw(item => item.name.toLowerCase() === String(name).toLowerCase(), count),
                withdrawXById: async (id, count) => this.draw(item => item.id === id, count)
            })
        ];
        return () => {
            for (const restore of undo.reverse()) restore();
            world.onTick = onTick;
            world.event = event;
        };
    }

    private async draw(match: (item: { id: number; name: string }) => boolean, count: number): Promise<boolean> {
        const item = this.bank.find(match);
        await Execution.delayTicks(1);
        if (!item) return false;
        // As at the game's bank: what fits lands, and the client calls it done once the pack is full.
        const drawn = Math.min(count, item.count, 28 - this.world.pack.length);
        item.count -= drawn;
        this.world.carry(item.name, item.id, drawn);
        return drawn > 0;
    }

    /** Run the engine until `done`, or until it gives the quest or the whole run up. */
    async until(done: () => boolean): Promise<void> {
        const { id } = this.options;
        while (!done() && !this.over) {
            // The host eats to full before it gives the engine a turn.
            for (let hp = -1; hp !== this.world.hp;) {
                hp = this.world.hp;
                await Sustain.run();
            }
            await this.engine.execute();
            const blocked = this.engine['blocked'].get(id);
            if (blocked) {
                this.troubles.push(`blocked: ${blocked.join('; ')}`);
                this.over = true;
            }
            await Execution.delayTicks(1);
        }
    }
}
