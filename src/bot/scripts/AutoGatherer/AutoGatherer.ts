import type { SettingsSchema } from '../../runtime/Settings.js';
import { dragonArmourTrip as trip } from '../../runtime/WorldSwitch.js';
import AccountLeveler, { SETTINGS as levelerSettings } from '../AccountLeveler/AccountLeveler.js';
import { readySupplierSaleItems } from '../AccountLeveler/planner.js';
import type { LevelerSnapshot, SessionMemory } from '../AccountLeveler/types.js';

export const SETTINGS: SettingsSchema = {
    sellSurplus: { type: 'boolean', default: false, label: 'Sell at Seers Market', help: 'Sell eligible banked lots on World 1. WALL returns to the gathering world after selling.' },
    wilderness: { ...levelerSettings.wilderness, help: 'Allow Wilderness gathering and hunting.' }
};

export default class AutoGatherer extends AccountLeveler {
    protected override readonly gatherer = true;
    private nextMarketTrip = 0;

    protected override gathererMarketTrip(s: LevelerSnapshot, memory: SessionMemory): boolean {
        const phase = trip.status();
        if (phase === 'switching') return true;
        if (phase === 'failed') {
            this.log(trip.failureReason() ?? 'Seers market trip failed');
            trip.clearFailure();
            this.nextMarketTrip = s.now + 5 * 60_000;
        }
        if (phase === 'return-pending') {
            trip.returnHome(false);
            return true;
        }
        if (!s.bankReady) return phase === 'shopping';
        const ready = s.sellSurplus && readySupplierSaleItems(s, memory).length > 0;
        if (phase === 'shopping' && !ready) {
            trip.returnHome(true);
            return true;
        }
        if (phase === 'home' && !s.seersWorld && ready && s.now >= this.nextMarketTrip) {
            if (trip.visit()) return true;
            this.nextMarketTrip = s.now + 5 * 60_000;
        }
        return false;
    }
}
