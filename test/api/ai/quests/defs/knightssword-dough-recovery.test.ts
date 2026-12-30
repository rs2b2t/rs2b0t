import { expect, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { decideAt, knightssword } from '#/bot/api/ai/quests/defs/knightssword/index.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { itemName } from '#/bot/data/itemName.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { knightsSwordSnapshot } from './knightssword-snapshot.fixture.js';

test.each(['pending', 'settled', 'tick in flight'])('stage 2 mixes pastry dough with the journal close %s', async close => {
    const invIds = new Map([[995, 985], [1891, 8], [2313, 1], [1929, 1], [1933, 1], [1951, 1]]);
    const snap = knightsSwordSnapshot({ journal: 'inProgress', defaultCoins: 985, tile: { x: 3012, z: 3206, level: 0 } });
    const options = ['Bread dough.', 'Pastry dough.', 'Pizza dough.', 'Pitta dough.'].map((text, i) => ({ text, comId: 2482 + i }));
    let now = 0;
    let main = 1;
    let chat = -1;
    let closeQueued = false;
    let mixQueued = false;
    const tick = () => {
        if (close === 'tick in flight' && now === 0) {
            now += 60;
            return;
        }
        now += 600;
        if (mixQueued) chat = 2480;
        if (closeQueued) chat = -1;
        mixQueued = false;
        closeQueued = false;
    };
    const restores = [
        stubProps(performance, { now: () => now }),
        stubProps(Quests, {
            status: () => 'inProgress',
            journal: async () => ["Reldo couldn't give me much information about the Imcando"]
        }),
        stubProps(reader, {
            bankComId: () => -1,
            inventory: () => [...invIds].map(([id, count], slot) => ({ id, count, slot, name: itemName(id), comId: 3214, ops: [] })),
            modals: () => ({ main, side: -1, chat }),
            chatContinueComId: () => -1,
            chatOptions: () => chat === 2480 ? options : []
        }),
        stubProps(actions, {
            closeModal: () => {
                main = -1;
                closeQueued = true;
                return true;
            },
            ifButton: id => {
                if (chat !== 2480 || id !== 2483) return false;
                chat = -1;
                invIds.delete(1933);
                invIds.delete(1929);
                invIds.set(1953, 1);
                return true;
            }
        }),
        stubProps(Input, {
            useItemOnItem: (from, _slot, _com, to) => {
                mixQueued = from === 1933 && to === 1929;
                return mixQueued;
            }
        }),
        stubProps(Execution, {
            delayUntil: async check => { if (!check()) tick(); return check(); },
            delayTicks: async n => { for (let i = 0; i < n; i++) tick(); }
        })
    ];
    try {
        const progress = await knightssword.readProgress?.();
        if (close === 'settled') tick();
        const decide = () => decideAt({ ...snap, progress, invIds }, 10, 1);
        const step = decide();
        if (step.kind !== 'custom') throw new Error('expected dough step');
        const mixed = await step.run(() => {});
        expect(mixed, `mix after ${now} ms`).toBe(true);
        expect(decide()).toMatchObject({ kind: 'useOn', product: 'Pie shell' });
    } finally {
        restores.reverse().forEach(restore => restore());
    }
});
