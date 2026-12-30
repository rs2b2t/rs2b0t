import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { armFireArrow, restorePushedOff } from '#/bot/api/ai/quests/defs/upass/bridge.js';

const item = (id: number, name: string, slot: number): InvItemSnapshot => ({ id, name, slot, count: 1, comId: 1, ops: ['Wield'] });
afterEach(() => mock.restore());

// Why: the two-handed shortbow pushes the weapon and the shield into the pack, so after a missed shot the next damp cloth and wrapped arrow found one free slot of the two.
test('the weapon and shield the bow pushed off go back on after a miss', async () => {
    let worn = [item(1333, 'Rune scimitar', 3), item(1189, 'Bronze kiteshield', 5), item(1129, 'Leather body', 4)];
    let pack = [item(841, 'Shortbow', 0), item(942, 'Lit arrows', 1)];
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(Equipment, 'equipById').mockImplementation(async id => {
        if (!pack.some(i => i.id === id)) return false;
        if (id === 942) {
            pack = pack.filter(i => i.id !== 942);
            worn.push(item(942, 'Lit arrows', 13));
            return true;
        }
        pack = [...worn.filter(i => i.slot === 3 || i.slot === 5), item(942, 'Lit arrows', 2)];
        worn = [item(841, 'Shortbow', 3), item(1129, 'Leather body', 4)];
        return true;
    });
    spyOn(Equipment, 'equip').mockImplementation(async name => {
        const back = pack.find(i => i.name === name)!;
        pack = pack.filter(i => i.name !== name);
        if (back.slot === 3) pack.push(item(841, 'Shortbow', 0));
        worn = [...worn.filter(i => i.slot !== back.slot), back];
        return true;
    });

    expect(await armFireArrow(() => {})).toBe(true);
    expect(pack.map(i => i.name).sort()).toEqual(['Bronze kiteshield', 'Rune scimitar']);
    expect(await restorePushedOff(() => {})).toBe(true);
    expect(worn.map(i => i.name).sort()).toEqual(['Bronze kiteshield', 'Leather body', 'Lit arrows', 'Rune scimitar']);
    expect(pack.map(i => i.name)).toEqual(['Shortbow']);
});
