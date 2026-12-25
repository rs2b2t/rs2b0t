import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Game } from '../../../api/game/Game.js';
import Tile from '../../../geometry/Tile.js';
import { enterCamp } from '../logic.js';
import type { AxeHutContext } from '../types.js';

/** Walk back after a death, a bank trip or a chase; picks the hut door when it is the blocker. */
export class ReturnToSpot implements Task {
    readonly label = 'Return to spot';
    constructor(private readonly bot: TaskBot & AxeHutContext) {}

    validate(): boolean {
        const here = Game.tile();
        return here !== null && !Game.inCombat() && Tile.from(here).distanceTo(this.bot.spot) > 2;
    }

    async execute(): Promise<void> {
        this.bot.flicker.idle();
        this.bot.setStatus('walking back to the axes');
        await enterCamp(this.bot.spot, this.bot.camp, message => this.bot.log(`  ${message}`));
    }
}
