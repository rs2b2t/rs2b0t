import { customStep } from '../../api/ai/quests/engine/questSteps.js';
import { TB_SPEARS } from '../../api/ai/quests/defs/tbwt/areas.js';
import { Bank } from '../../api/bank/Bank.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { dragonArmourTrip as trip } from '../../runtime/WorldSwitch.js';
import { SEERS_MARKET_STAND } from '../AccountLeveler/market.js';
import { pickOwnedArmour, shopHuntSupply } from '../JiveDragons/redArmourShop.js';

const choices = TB_SPEARS.flatMap(s => [{ name: s.kpName, id: s.kpId }, { name: s.name, id: s.id }]);

export class TamayuSpearMarket {
    readonly label = 'Seers Market spear for Tamayu';
    private tried = false;

    constructor(private readonly log: (message: string) => void) {}

    offer() {
        const world = trip.world();
        if (!world || this.tried) return null;
        return customStep('buy a spear for Tamayu at W1 Seers Market', async () => {
            this.tried = true;
            if (world === 1) return this.buy();
            if (trip.visit()) return true;
            this.log('World 1 is unavailable. Hunting Jogres for the spear.');
            return false;
        });
    }

    validate() { return trip.status() !== 'home'; }

    async execute() {
        const phase = trip.status();
        if (phase === 'shopping') {
            const bought = await this.buy();
            trip.returnHome(bought, 'Could not collect a spear at Seers Market');
        } else if (phase === 'return-pending') {
            trip.returnHome(false);
        } else if (phase === 'failed') {
            this.tried = true;
            this.log(trip.failureReason() ?? 'Seers Market unavailable. Hunting Jogres for the spear.');
            trip.clearFailure();
        }
    }

    private async buy(): Promise<boolean> {
        if (!await Bank.close() || !await Traversal.walkResilient(SEERS_MARKET_STAND, { radius: 3, attempts: 3, timeoutMs: 120_000, log: this.log })) return false;
        const result = await shopHuntSupply({
            name: 'spear for Tamayu',
            choices: [...TB_SPEARS],
            quantity: 1,
            stocked: async () => {
                const spear = await pickOwnedArmour(choices);
                if (!spear) return false;
                if (Inventory.countById(spear.id) || Equipment.contains(spear.name)) return true;
                await Bank.setNoteMode(false);
                if (!await Bank.withdrawXById(spear.id, 1)) throw Error('Could not withdraw the unnoted ' + spear.name);
                return true;
            }
        }, this.log);
        if (result.status === 'ready') return true;
        this.log(result.reason);
        return false;
    }
}
