import { Bank } from '../../api/bank/Bank.js';
import { dragonArmourTrip } from '../../runtime/WorldSwitch.js';
import { ScriptAborted } from '../../runtime/ScriptContext.js';
import { huntArmourChoices, prepareHuntArmour } from './huntArmour.js';
import { hasBankedSuperantipoison, shopKbdAntipoison, shopRedArmour } from './redArmourShop.js';

interface Hunt {
    parked: boolean;
    foodName(): string;
    log(message: string): void;
    parkFor(reason: string): void;
    style(): string;
}

async function buy(hunt: Hunt): Promise<string | undefined> {
    const log = (message: string) => hunt.log(message);
    if (hunt.style() === 'melee') {
        const groups = await huntArmourChoices();
        const result = await shopRedArmour(groups.map(group => group.candidates), log);
        if (result.status === 'failed') return result.reason;
    }
    const potion = await shopKbdAntipoison(log);
    return potion.status === 'failed' ? potion.reason : undefined;
}

export async function resumeKbdShopping(hunt: Hunt): Promise<void> {
    const phase = dragonArmourTrip.status();
    if (phase === 'shopping') {
        const reason = await buy(hunt);
        if (!dragonArmourTrip.returnHome(!reason, reason)) hunt.parkFor('Could not return home from the KBD supply trip.');
    } else if (phase === 'failed') {
        const reason = dragonArmourTrip.failureReason();
        dragonArmourTrip.clearFailure();
        hunt.parkFor(reason ?? 'Could not complete the KBD supply trip.');
    } else if (phase === 'return-pending' && !dragonArmourTrip.returnHome(false)) {
        hunt.parkFor('Could not resume the return from World 1.');
    }
}

export async function prepareKbdSupplies(hunt: Hunt): Promise<boolean> {
    const log = (message: string) => hunt.log(message);
    if (hunt.parked || !await Bank.backpackReady(undefined, log)) return false;
    const armour = hunt.style() === 'melee' ? await prepareHuntArmour(hunt.foodName(), log) : undefined;
    if (armour?.status === 'failed') {
        if (armour.reason) hunt.parkFor(armour.reason);
        return false;
    }
    try {
        if (await hasBankedSuperantipoison() && armour?.status !== 'missing') return true;
    } catch (error) {
        if (error instanceof ScriptAborted) throw error;
        hunt.parkFor(String(error));
        return false;
    }
    log('Restocking KBD supplies at Seers Market on World 1.');
    if (dragonArmourTrip.world() === 1) {
        const reason = await buy(hunt);
        if (reason) hunt.parkFor(reason);
    } else if (!dragonArmourTrip.world() || !dragonArmourTrip.visit()) {
        hunt.parkFor('Could not switch to World 1 for KBD supplies.');
    }
    return false;
}
