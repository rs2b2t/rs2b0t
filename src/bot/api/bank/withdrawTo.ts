import { Bank } from './Bank.js';
import { Inventory } from '../inventory/Inventory.js';
import { Execution } from '../execution/Execution.js';

export async function withdrawTo(name: string | number, target: number): Promise<number> {
    const start = Inventory.count(name, 'unnoted');
    if (typeof name === 'number') {
        if (target > start && !Inventory.isFull()) await Bank.withdrawX(name, target - start);
        return Inventory.count(name, 'unnoted') - start;
    }
    for (let guard = 0; guard < 40 && Inventory.count(name, 'unnoted') < target && !Inventory.isFull(); guard++) {
        const before = Inventory.count(name, 'unnoted');
        const need = target - before;
        if (need > 10 && (await Bank.withdrawX(name, need))) {
            if (Inventory.count(name, 'unnoted') > before) {
                continue;
            }
            break;
        }
        await Bank.withdraw(name, need >= 10 ? 'Withdraw-10' : need >= 5 ? 'Withdraw-5' : 'Withdraw-1');
        if (!(await Execution.delayUntil(() => Inventory.count(name, 'unnoted') > before, 2500))) {
            break;
        }
    }
    return Inventory.count(name, 'unnoted') - start;
}
