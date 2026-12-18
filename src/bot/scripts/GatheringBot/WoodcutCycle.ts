import { reader } from '../../adapter/ClientAdapter.js';
import { Bank } from '../../api/bank/Bank.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Skills } from '../../api/skills/Skills.js';
import { Sustain } from '../../api/sustain/Sustain.js';
import { shouldSoftHomeFromGatherMiss } from '../../api/tasks/Anchor.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { findChopTree, inChopReach, observeWoodcutTicks, sendWoodcutBatch } from '../TickWoodcutter/chopping.js';
import { usableCarrierNames } from '../TickWoodcutter/carrier.js';
import { TickManipController } from '../TickWoodcutter/tickmanipcontroller.js';
import type { Observation } from '../TickWoodcutter/types.js';
import type GatheringBot from './GatheringBot.js';

export class WoodcutCycle {
    private observation: Observation | null = null;
    private readonly controller: TickManipController;
    private nextCarrierAttempt = 0;
    readonly stop: () => void;

    constructor(private readonly bot: GatheringBot) {
        const name = bot.targetName();
        this.controller = new TickManipController({
            woodcuttingXp: () => Skills.xp('woodcutting'),
            nowMs: () => performance.now(),
            findTree: current => findChopTree(name, bot.getAnchor(), bot.leashRadius(), current),
            inReach: tree => inChopReach(name, tree),
            clickTree: tree => { void tree.interact('Chop down'); },
            sendBatch: tree => sendWoodcutBatch(tree, this.carrier()),
            log: message => bot.log(message),
            setStatus: message => bot.setStatus(message)
        });
        this.stop = observeWoodcutTicks(obs => {
            this.observation = obs;
            this.controller.ackFromTick(obs);
        });
    }

    private names(): string[] {
        return usableCarrierNames(this.bot.targetName(), Skills.level('fletching'));
    }

    stallDetails(): string {
        return JSON.stringify({ observation: this.observation, carrier: this.carrier()?.name, ...this.controller.debug() });
    }

    carrier() {
        const pack = Inventory.items();
        for (const name of this.names()) {
            const wanted = name.toLowerCase();
            const item = pack.find(candidate => !candidate.noted && candidate.name?.toLowerCase() === wanted);
            if (item) return item;
        }
        return null;
    }

    async withdrawCarrier(): Promise<void> {
        if (this.carrier()) return;
        const name = this.names().find(candidate => Bank.count(candidate) > 0);
        if (name) await Bank.withdrawX(name, 1);
    }

    async chop(): Promise<boolean> {
        if (Bank.isOpen()) {
            await Bank.close();
            return true;
        }
        if (ChatDialog.isOpen() || reader.modals().main !== -1) return true;
        if (this.carrier()) {
            await Sustain.run();
            this.controller.tick(this.observation);
            if (this.observation && !this.controller.hasTarget) {
                const here = Game.tile();
                if (here && shouldSoftHomeFromGatherMiss(this.bot.getAnchor().distanceTo(here), this.bot.leashRadius())) {
                    await this.bot.walkHomeIfNeeded();
                }
            }
            return true;
        }
        if (this.names()[0] === 'Logs' && this.bot.targetName() !== 'Tree' && Game.tick() >= this.nextCarrierAttempt) {
            this.nextCarrierAttempt = Game.tick() + 30;
            return this.bot.chopThreeTickLog(message => this.bot.log(message));
        }
        return false;
    }
}
