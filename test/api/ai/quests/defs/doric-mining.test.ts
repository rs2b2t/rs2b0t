import { afterEach, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decideForMiningLevel, DORIC_ITEM } from '#/bot/api/ai/quests/defs/doric.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

test('eight clay rocks lost in a row to another player stay one step', async () => {
    const pickaxe = DORIC_ITEM.BRONZE_PICKAXE.id;
    let clicks = 0;
    let clay = 0;
    let clickedAt = 0;
    const rock = { id: 2108, typecode: 1, name: 'Rocks', ops: ['Mine'], tile: { x: 2986, z: 3239, level: 0 }, distance: 1 };
    let ticks = 0;
    restores.push(
        stubProps(reader, { locs: () => [{ ...rock }] }),
        stubProps(Reachability, { canReach: () => true }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(ChatDialog, { canContinue: () => false }),
        stubProps(Game, { inCombat: () => false }),
        stubProps(Skills, { effective: () => 1 }),
        stubProps(Inventory, { isFull: () => false, countById: id => id === pickaxe ? 1 : clay }),
        stubProps(performance, { now: () => ticks * 600 }),
        stubProps(Loc.prototype, { interact: () => { clicks++; clickedAt = ticks; return true; } }),
        stubProps(Execution, {
            delayUntil: async (cond: () => boolean, timeoutMs = 6000) => {
                for (const end = ticks + timeoutMs / 600; ticks < end; ticks++) {
                    // Lost two ticks after the click and back six later; the ninth click is paid.
                    if (clicks > 0 && ticks === clickedAt + 2) {
                        if (clicks > 8) clay = 1;
                        rock.id = 450;
                    }
                    if (ticks === clickedAt + 8) rock.id = 2108;
                    if (cond()) return true;
                }
                return cond();
            }
        })
    );
    const step = decideForMiningLevel({
        journal: 'inProgress', stage: 10, inv: new Map([['bronze pickaxe', 1]]), invIds: new Map([[pickaxe, 1]]),
        worn: new Set(), wornIds: new Set(), noProgress: 0, bankCoins: 0, bank: new Map(), bankIds: new Map(), bankKnown: true, freeSlots: 27
    }, 1);
    expect(step).toMatchObject({ kind: 'custom', name: 'mine Clay 0/6' });
    expect(step.kind === 'custom' && await step.run(() => {})).toBe(true);
    expect(clicks).toBe(9);
    expect(ticks).toBeLessThan(100);
});
