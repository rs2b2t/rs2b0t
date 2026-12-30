import { expect, test } from 'bun:test';
import { RG_ITEM } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { mixBomb } from '#/bot/api/ai/quests/defs/regicide/bomb.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { stubProps } from '../../../lib/stubSingletons.js';

const LID = RG_ITEM.BARREL_LID.id;

/** Runs the mix over a pack of ids, each powder turning the barrel the way the server does. */
async function mix(ids: number[]): Promise<{ done: boolean; pack: number[] }> {
    let pack = [...ids];
    const item = (id: number) => ({
        id,
        count: 1,
        useOn: async (barrel: { id: number }) => {
            const first = id === RG_ITEM.QUICKLIME_DUST.id ? RG_ITEM.MIX_QUICKLIME.id : RG_ITEM.MIX_SULPHUR.id;
            pack = [...pack.filter(held => held !== id && held !== barrel.id), barrel.id === RG_ITEM.BARREL_NAPHTHA.id ? first : LID];
            return true;
        }
    });
    const restores = [
        stubProps(Inventory, { items: (() => pack.map(item)) as never }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async (condition: () => boolean) => condition() })
    ];
    try {
        return { done: await mixBomb(() => {}), pack };
    } finally {
        for (const restore of restores.reverse()) restore();
    }
}

test('both powders seal a fresh barrel', async () => {
    expect(await mix([RG_ITEM.BARREL_NAPHTHA.id, RG_ITEM.QUICKLIME_DUST.id, RG_ITEM.SULPHUR_DUST.id])).toEqual({ done: true, pack: [LID] });
});

test('a barrel left half mixed takes only the powder it lacks', async () => {
    expect(await mix([RG_ITEM.MIX_QUICKLIME.id, RG_ITEM.SULPHUR_DUST.id])).toEqual({ done: true, pack: [LID] });
    expect(await mix([RG_ITEM.MIX_SULPHUR.id, RG_ITEM.QUICKLIME_DUST.id])).toEqual({ done: true, pack: [LID] });
});

test('a half mixed barrel without the other powder is not a bomb', async () => {
    expect((await mix([RG_ITEM.MIX_QUICKLIME.id])).done).toBe(false);
});
