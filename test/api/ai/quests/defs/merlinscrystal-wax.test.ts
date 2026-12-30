import { expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/merlinscrystal.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { ContinueDialog } from '#/bot/api/tasks/ContinueDialog.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const ids: Record<string, number> = { 'bat bones': 530, bucket: 1925, 'insect repellent': 28, 'bucket of wax': 30 };

for (const delay of [1, 3]) {
    test(`Merlin advances the wax dialogue with a ${delay}-tick repellent delay`, async () => {
        const snap: QuestSnapshot = {
            journal: 'inProgress', stage: 4, tile: { x: 2758, z: 3441, level: 0 }, noProgress: 4,
            inv: new Map([['bat bones', 1], ['bucket', 1], ['insect repellent', 1]]),
            worn: new Set(), bankCoins: 0, bankKnown: true, bank: new Map()
        };
        let pending = 0;
        let repelled = false;
        let pages: string[] = [];
        function tick() {
            if (pending && --pending === 0) {
                repelled = true;
                pages = ['bees leave'];
            }
        }
        const restores = [
            stubProps(Traversal, { walkResilient: async () => true }),
            stubProps(reader, {
                inventory: () => [...snap.inv.keys()].map((name, slot) => ({
                    name, slot, count: 1, comId: 3214, ops: [], id: ids[name]
                })),
                locs: () => [{ id: 68, typecode: 1, name: 'Beehive', ops: ['Take-from'], distance: 1, tile: { x: 2758, z: 3440, level: 0 } }],
                toLocal: (x, z) => ({ lx: x - 2720, lz: z - 3392 })
            }),
            stubProps(Input, { useItemOnLoc: id => {
                pending = id === ids['insect repellent'] ? delay : 0;
                pages = id === ids.bucket && repelled ? ['try', 'wax', 'bees return'] : [];
                return true;
            } }),
            stubProps(ChatDialog, {
                isOpen: () => pages.length > 0,
                canContinue: () => pages.length > 0,
                continue: async () => {
                    if (pages.shift() === 'try') {
                        snap.inv.delete('bucket');
                        snap.inv.set('bucket of wax', 1);
                    }
                    return true;
                }
            }),
            stubProps(Execution, {
                delayTicks: async n => { for (let i = 0; i < n; i++) tick(); },
                delayUntil: async check => {
                    for (let i = 0; i < 10 && !check(); i++) tick();
                    return check();
                }
            })
        ];
        try {
            const dialogue = new ContinueDialog();
            let completed = false;
            for (let attempt = 0; attempt < 4; attempt++) {
                const step = decide(snap);
                if (step.kind !== 'custom') break;
                completed = await step.run(() => {});
                if (completed) break;
                while (dialogue.validate()) await dialogue.execute();
            }
            expect(decide(snap)).toMatchObject({ kind: 'talk', stop: { npc: 'Candle maker' } });
            expect(completed).toBe(true);
            expect(pages).toEqual([]);
        } finally {
            for (const restore of restores.reverse()) restore();
        }
    });
}
