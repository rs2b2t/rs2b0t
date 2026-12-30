import { Bank } from '../../api/bank/Bank.js';
import { LoopingBot } from '../../api/bot/Bot.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import Tile from '../../geometry/Tile.js';
import { Paint } from '../../paint/Paint.js';
import { ScriptAborted } from '../../runtime/ScriptContext.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import { isJunkNote, junkPile, sellBankJunk } from '../AccountLeveler/generalStore.js';
import { gameSupplyPort } from '../AccountLeveler/supplies.js';

const saleReturn = (id: number) => id === 995 || isJunkNote(id);

export default class GeneralStoreJunkSeller extends LoopingBot {
    private readonly supplies = gameSupplyPort(message => this.log(message));
    private status = 'Checking bank';
    private returning = false;
    private incomplete = false;
    private failures = 0;

    private retry(reason: string): void {
        if (EventSignal.pending()) return;
        this.status = reason;
        if (++this.failures >= 3) ScriptRunner.fail(reason);
    }

    override async loop(): Promise<void> {
        if (!Game.sceneReady() || Game.inCombat() || EventSignal.pending()) return;
        if (!await this.supplies.bank() || !await Bank.backpackReady()) return this.retry('Could not open the bank');

        if (this.returning) {
            await Bank.depositAllMatching((_, id) => saleReturn(id), this.supplies.log, 5, { stopOnStall: true });
            if (!Bank.ready() || !await Bank.backpackReady() || Inventory.items().some(i => i.count && saleReturn(i.id))) {
                return this.retry('Could not bank the proceeds or unsold notes');
            }
        }

        if (this.incomplete || !junkPile([]).length) {
            if (!await Bank.close()) return this.retry('Could not close the bank');
            this.requestFinish(this.incomplete ? 'Sale incomplete. Banked proceeds and unsold notes.'
                : this.returning ? 'Finished selling junk. Proceeds banked.' : 'No eligible junk in the bank.');
            return;
        }

        const here = Game.tile();
        if (!here) return;
        this.failures = 0;
        this.status = 'Selling unstrung bows and plain gold jewellery';
        this.returning = true;
        try {
            this.incomplete = !await sellBankJunk(this.supplies, Tile.from(here), []);
        } catch (error) {
            if (error instanceof ScriptAborted) throw error;
            this.log(String(error));
            this.incomplete = true;
        }
        this.status = 'Banking proceeds and unsold notes';
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const paint = Paint.begin(ctx, { dock: 'chatbox', accent: '#d4af37' });
        paint.title('General Store Junk Seller');
        paint.row(this.status);
        ScriptRunner.paintControls(paint);
        paint.end();
    }
}
