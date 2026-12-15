import { describe, expect, test } from 'bun:test';
import { CRAFT_TRIES, craftBoneBeads, craftFailure, craftVerdict } from '#/bot/api/ai/quests/defs/shilo/cairn.js';
import { SV_ITEM } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

describe('Shilo craft verdict', () => {
    const base = { made: false, refused: false, targetHeld: true, tries: 1 };

    test('a use that came to nothing is sent again, up to the cap', () => {
        expect(craftVerdict(base)).toBe('retry');
        expect(craftVerdict({ ...base, tries: CRAFT_TRIES - 1 })).toBe('retry');
        expect(craftVerdict({ ...base, tries: CRAFT_TRIES })).toBe('stop');
    });

    test('made wins, and a refusal or a lost item stops at once', () => {
        expect(craftVerdict({ ...base, made: true, tries: CRAFT_TRIES })).toBe('made');
        expect(craftVerdict({ ...base, refused: true })).toBe('stop');
        expect(craftVerdict({ ...base, targetHeld: false })).toBe('stop');
    });

    test('the failure names the pages, the lines, the level against the gate and the item', () => {
        const why = craftFailure({
            what: 'the pommel did not become beads', tries: 1,
            pages: ['You need a Crafting level of at least 15 to complete this task.'], said: [],
            level: 12, gate: 15, target: 'Sword pommel', targetHeld: true
        });
        expect(why).toContain('after 1 use(s)');
        expect(why).toContain('at least 15');
        expect(why).toContain('Crafting 12 (the content wants 15)');
        expect(why).toContain('Sword pommel still held');
        expect(craftFailure({
            what: 'x', tries: 3, pages: [], said: [], level: 50, gate: 15, target: 'Sword pommel', targetHeld: false
        })).toContain('no page came up; game lines none');
    });
});

// Why: `smithing_anvil` adds the wire then `p_delay(2)`s, and a use sent while the player is delayed is dropped without a word.
test('a craft use dropped by a delay is sent again and makes the beads', async () => {
    let pommel = true;
    let beads = false;
    let uses = 0;
    let tick = 0;
    const chisel = new InvItem({ id: SV_ITEM.CHISEL.id, name: 'Chisel', count: 1, slot: 0, comId: 3214, ops: [] });
    const target = new InvItem({ id: SV_ITEM.SWORD_POMMEL.id, name: 'Sword pommel', count: 1, slot: 1, comId: 3214, ops: [] });
    const restores = [
        stubProps(Inventory, {
            items: () => [chisel, ...(pommel ? [target] : []), ...(beads ? [new InvItem({ id: SV_ITEM.BONE_BEADS.id, name: 'Bone beads', count: 1, slot: 1, comId: 3214, ops: [] })] : [])]
        }),
        stubProps(chisel, {
            useOn: async () => {
                // The first use lands during the anvil's delay.
                if (++uses > 1) {
                    pommel = false;
                    beads = true;
                }
                return true;
            }
        }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, texts: () => [] }),
        stubProps(Execution, {
            delayUntilTicks: async (cond: () => boolean, ticks: number) => {
                tick += ticks;
                return cond();
            }
        }),
        stubProps(Skills, { effective: () => 50 }),
        stubProps(GameMessages, { mark: () => 0, sawSince: () => false, since: () => [] })
    ];
    const logs: string[] = [];
    try {
        expect(await craftBoneBeads(m => logs.push(m))).toBe(true);
        expect(uses).toBe(2);
        expect(tick).toBeGreaterThan(0);
        expect(logs).toEqual([]);
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});

test('a refused craft stops at once and says why', async () => {
    let uses = 0;
    const chisel = new InvItem({ id: SV_ITEM.CHISEL.id, name: 'Chisel', count: 1, slot: 0, comId: 3214, ops: [] });
    const target = new InvItem({ id: SV_ITEM.SWORD_POMMEL.id, name: 'Sword pommel', count: 1, slot: 1, comId: 3214, ops: [] });
    const restores = [
        stubProps(Inventory, { items: () => [chisel, target] }),
        stubProps(chisel, { useOn: async () => { uses++; return true; } }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, texts: () => [] }),
        stubProps(Execution, { delayUntilTicks: async (cond: () => boolean) => cond() }),
        stubProps(Skills, { effective: () => 12 }),
        stubProps(GameMessages, {
            mark: () => 0,
            sawSince: (_mark: number, pattern: RegExp) => pattern.test('You need a Crafting level of at least 15 to complete this task.'),
            since: () => [{ seq: 1, text: 'You need a Crafting level of at least 15 to complete this task.' }]
        })
    ];
    const logs: string[] = [];
    try {
        expect(await craftBoneBeads(m => logs.push(m))).toBe(false);
        expect(uses).toBe(1);
        expect(logs.join(' ')).toContain('Crafting 12 (the content wants 15)');
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});
