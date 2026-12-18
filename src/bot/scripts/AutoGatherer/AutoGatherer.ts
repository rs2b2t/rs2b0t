import type { SettingsSchema } from '../../runtime/Settings.js';
import AccountLeveler, { SETTINGS as levelerSettings } from '../AccountLeveler/AccountLeveler.js';
import { readySupplierSaleItems } from '../AccountLeveler/planner.js';
import type { LevelerSnapshot, SessionMemory } from '../AccountLeveler/types.js';

export const SETTINGS: SettingsSchema = {
    sellSurplus: { type: 'boolean', default: false, label: 'Sell at Seers Market', help: 'Sell eligible banked lots on World 1. WALL returns to the gathering world after selling.' },
    wilderness: { ...levelerSettings.wilderness, help: 'Allow Wilderness gathering and hunting.' }
};

export default class AutoGatherer extends AccountLeveler {
    protected override readonly gatherer = true;
    protected override gathererMarketTrip(s: LevelerSnapshot, memory: SessionMemory): boolean {
        return this.routeMarketTrip(s, !!s.sellSurplus && readySupplierSaleItems(s, memory).length > 0);
    }
}
