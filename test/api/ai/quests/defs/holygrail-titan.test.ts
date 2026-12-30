import { describe, expect, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { GRAIL_TILE } from '#/bot/api/ai/quests/defs/holygrail/areas.js';
import { PROTECT_LEVEL, realmLeg, shouldProtect } from '#/bot/api/ai/quests/defs/holygrail/legs.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

test.each([0, 1, 8])('the Titan crossing uses the last food and whistles out before a lethal hit (%i lobsters)', async count => {
    let tile = GRAIL_TILE.TITAN_STAND;
    let tick = 0;
    let hp = 50;
    let fighting = false;
    const whistle = new InvItem({ id: 16, name: 'Magic whistle', count: 1, slot: 0, comId: 3214, ops: ['Blow'] });
    const pack = [whistle, ...Array.from({ length: count }, (_, i) =>
        new InvItem({ id: 379, name: 'Lobster', count: 1, slot: i + 1, comId: 3214, ops: ['Eat'] }))];
    const restores = [
        stubProps(reader, { npcs: () => [{
            index: 1, id: 221, name: 'Black Knight Titan', level: 120, tile: { x: 2791, z: 4722, level: 0 },
            distance: 1, size: 1, ops: ['Attack'], anim: -1, inCombat: fighting, health: 142, totalHealth: 142, faceEntity: -1
        }] }),
        stubProps(Input, { interactNpc: () => { fighting = true; return true; } }),
        stubProps(Game, {
            tile: () => tile, tick: () => tick, inCombat: () => fighting,
            setAutoRetaliate: () => true, setCombatStyle: () => true
        }),
        stubProps(Equipment, { contains: name => name === 'Excalibur' }),
        stubProps(Inventory, { items: () => pack }),
        stubProps(whistle, { interact: op => {
            expect(op).toBe('Blow');
            tile = GRAIL_TILE.SIX_HEADS;
            fighting = false;
            return true;
        } }),
        stubProps(Skills, { level: () => 50, effective: () => hp }),
        stubProps(Prayer, { points: () => 0, active: () => false }),
        stubProps(Sustain, { hook: async () => {
            if (Inventory.contains('Lobster')) {
                pack.pop();
                hp += 12;
            }
        } }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false }),
        stubProps(Modals, { closeIfOpen: async () => {} }),
        stubProps(EventSignal, { pending: () => hp <= 0 }),
        stubProps(Execution, {
            delayUntil: async condition => condition(),
            delayTicks: async () => {
                if (++tick % 7 === 0 && Game.inCombat()) hp = Math.max(0, hp - 13);
            }
        })
    ];
    try {
        expect(await realmLeg(() => {})).toBe(false);
        expect(pack).toEqual([whistle]);
        expect(hp).toBeGreaterThan(15);
        expect(tile).toBe(GRAIL_TILE.SIX_HEADS);
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});

describe('shouldProtect', () => {
    test('arms melee protection at the prayer level that unlocks it', () => {
        expect(shouldProtect(PROTECT_LEVEL, 43, false)).toBe(true);
    });

    test('a character below the level never arms it', () => {
        expect(shouldProtect(PROTECT_LEVEL - 1, 42, false)).toBe(false);
    });

    test('an empty prayer bar spends no tick on the button', () => {
        expect(shouldProtect(70, 0, false)).toBe(false);
    });

    test('a prayer already up is left alone', () => {
        expect(shouldProtect(70, 70, true)).toBe(false);
    });

    test('a character with no prayer levels never arms it', () => {
        expect(shouldProtect(0, 0, false)).toBe(false);
    });
});
