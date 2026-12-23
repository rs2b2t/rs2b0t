import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { LQ_ID, LQ_STAGE, LQ_TILE } from '#/bot/api/ai/quests/defs/legends/areas.js';
import * as combat from '#/bot/api/ai/quests/defs/legends/fight.js';
import { hearOut, type Heard } from '#/bot/api/ai/quests/defs/legends/gujuoTalk.js';
import { decide } from '#/bot/api/ai/quests/defs/legends/index.js';
import { summonGujuo, talkGujuoStatus } from '#/bot/api/ai/quests/defs/legends/jungle.js';
import { blessBowl } from '#/bot/api/ai/quests/defs/legends/shaman.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem, Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

describe('hearOut', () => {
    const run = async (heard: Heard[], hunted: boolean): Promise<[string, number]> => {
        let asked = 0;
        const got = await hearOut(() => hunted, async () => heard[Math.min(asked++, heard.length - 1)]!);
        return [got, asked];
    };

    test('a talk that ends by itself is not asked again', async () => {
        expect(await run(['goal'], true)).toEqual(['goal', 1]);
        expect(await run(['nogoal'], true)).toEqual(['nogoal', 1]);
        expect(await run(['nodialog'], true)).toEqual(['nodialog', 1]);
    });

    test('a talk cut twice is heard the third time', async () => {
        expect(await run(['cut', 'cut', 'goal'], true)).toEqual(['goal', 3]);
    });

    // Why: `nogoal` sends the water leg into the caves, and a cut talk says nothing about his menu.
    test('a talk cut every time is one to try again, and not for ever', async () => {
        expect(await run(['cut'], true)).toEqual(['nodialog', 5]);
    });

    test('a talk cut with nothing on the player is asked once more', async () => {
        expect(await run(['cut'], false)).toEqual(['nodialog', 2]);
    });
});

describe('Gujuo with an animal about', () => {
    const SLOT = 5;
    const npc = (index: number, name: string, ops: string[], faceEntity = -1): NpcSnapshot => ({
        index, id: index, anim: -1, name, level: 1, size: 1, tile: LQ_TILE.BULLROARER_SPOT, distance: 1, ops,
        inCombat: false, health: 0, totalHealth: 0, faceEntity
    });
    const GUJUO = npc(1, 'Gujuo', ['Talk-to']);
    const WOLF = npc(2, 'Jungle Wolf', ['Attack'], 32768 + SLOT);
    const item = (id: number): InvItem => new InvItem({ id, slot: 0, count: 1, name: '', comId: 3214, ops: [] });

    let ticks: number;
    let npcs: NpcSnapshot[];
    let pack: InvItem[];
    let pages: string[];
    let menu: string[];
    let events: string[];
    /** What follows each page once it is clicked away. */
    let after: (() => void)[];
    let undo: (() => void)[];

    beforeEach(() => {
        ticks = 0;
        npcs = [GUJUO];
        pack = [];
        pages = [];
        menu = [];
        events = [];
        after = [];
        const wait = async (cond: () => boolean, n: number): Promise<boolean> => {
            for (let i = 0; i < n && !cond(); i++) ticks++;
            return cond();
        };
        const fight = spyOn(combat, 'fight').mockImplementation(async plan => {
            events.push(`fight ${plan.npc}`);
            expect(plan.done()).toBe(false);
            npcs = npcs.filter(n => n.name !== plan.npc);
            return plan.done();
        });
        undo = [
            () => fight.mockRestore(),
            stubProps(performance, { now: () => ticks * 600 }),
            stubProps(Execution, {
                delayTicks: async n => { ticks += n; },
                delayUntil: (cond, ms = 6000) => wait(cond, Math.ceil(ms / 600)),
                delayUntilTicks: wait
            }),
            stubProps(reader, { npcs: () => npcs, selfSlot: () => SLOT }),
            stubProps(Game, { tile: () => LQ_TILE.BULLROARER_SPOT }),
            stubProps(Inventory, { items: () => pack }),
            stubProps(Skills, { effective: () => 50, level: () => 70 }),
            stubProps(Traversal, { walkResilient: async () => true }),
            stubProps(Modals, { isOpen: () => false }),
            stubProps(ChatDialog, {
                isOpen: () => pages.length > 0 || menu.length > 0,
                canContinue: () => pages.length > 0,
                options: () => menu,
                texts: () => pages,
                continue: async () => {
                    pages.shift();
                    after.shift()?.();
                    return true;
                },
                chooseOption: async (option = '') => {
                    events.push(option);
                    menu = [];
                    pages = [option];
                    return true;
                }
            }),
            stubProps(Reach, {
                npcDialog: async () => {
                    events.push('talk');
                    pages = ['Greetings Bwana.'];
                    return 'done';
                }
            })
        ];
    });

    afterEach(() => undo.reverse().forEach(fn => fn()));

    const askWater = (goal: () => boolean) => talkGujuoStatus(['I need some pure water to douse some magic flames.'], goal, 120_000)(() => {});
    const blow = (): void => { npcs = [GUJUO, WOLF]; };

    test('the animal goes before a word is said', async () => {
        npcs = [GUJUO, WOLF];
        let sketch = false;
        after = [() => { sketch = true; }];
        expect(await askWater(() => sketch)).toBe('goal');
        expect(events).toEqual(['fight Jungle Wolf', 'talk']);
    });

    test('a talk shut by a blow ends in seconds and is asked again once the animal is dead', async () => {
        let sketch = false;
        after = [blow, () => { sketch = true; }];
        expect(await askWater(() => sketch)).toBe('goal');
        expect(events).toEqual(['talk', 'fight Jungle Wolf', 'talk']);
        expect(ticks).toBeLessThan(60);
    });

    test('a chain cut short of the answer it needs is asked again', async () => {
        const accept = 'I will release Ungadulu...';
        const offer = (): void => { menu = [accept]; };
        after = [blow, offer, () => { npcs = []; }];
        expect(await talkGujuoStatus([accept], undefined, 150_000, accept)(() => {})).toBe('goal');
        expect(events).toEqual(['talk', 'fight Jungle Wolf', 'talk', accept]);
    });

    // Why: `gujuo_helpme` is what moves the stage, so a recipe talk that never got to it has not happened.
    test('the recipe talk cut short of his help is asked again', async () => {
        const help = 'If I went, could you help me?';
        const ask = decide({
            journal: 'inProgress', stage: LQ_STAGE.POOL_DRIED, tile: LQ_TILE.BULLROARER_SPOT,
            inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0
        });
        after = [blow, () => { menu = ["Ok, I won't go...", help]; }, () => { npcs = []; }];
        expect(ask.kind === 'custom' && await ask.run(() => {})).toBe(true);
        expect(events).toEqual(['talk', 'fight Jungle Wolf', 'talk', help]);
    });

    test('a menu without the topic is not a cut talk', async () => {
        after = [() => { menu = ['Sorry for bothering you.', "I'm not sure what to do."]; }];
        expect(await askWater(() => false)).toBe('nogoal');
        expect(events).toEqual(['talk']);
    });

    // Why: `gujuo_leave` deletes him behind his goodbye, and a blow does not.
    test('a talk he ended himself is not a cut one', async () => {
        after = [() => { npcs = []; }];
        expect(await askWater(() => false)).toBe('nogoal');
        expect(events).toEqual(['talk']);
        expect(ticks).toBeLessThan(60);
    });

    test('an animal called up by the roarer is dead before the next swing', async () => {
        const roarer = item(LQ_ID.BULLROARER);
        pack = [roarer];
        npcs = [];
        undo.push(stubProps(roarer, {
            interact: op => {
                events.push(op);
                npcs = events.length === 1 ? [WOLF] : [GUJUO];
                return true;
            }
        }));
        expect(await summonGujuo(() => {})).toBe(true);
        expect(events).toEqual(['Swing', 'fight Jungle Wolf', 'Swing']);
    });

    test('a swing that brings nobody is followed by the next once the roarer allows it', async () => {
        const roarer = item(LQ_ID.BULLROARER);
        const swings: number[] = [];
        pack = [roarer];
        npcs = [];
        undo.push(stubProps(roarer, {
            interact: () => {
                npcs = swings.push(ticks) === 3 ? [GUJUO] : [];
                return true;
            }
        }));
        expect(await summonGujuo(() => {})).toBe(true);
        expect(swings).toEqual([0, 9, 18]);
    });

    test('the bowl is offered once the animal is dead', async () => {
        const bowl = item(LQ_ID.GOLD_BOWL);
        pack = [bowl];
        npcs = [GUJUO, WOLF];
        undo.push(stubProps(bowl, {
            useOn: () => {
                events.push('offer');
                pack = [item(LQ_ID.GOLD_BOWL_BLESSED)];
                return true;
            }
        }));
        expect(await blessBowl(() => {})).toBe(true);
        expect(events).toEqual(['fight Jungle Wolf', 'offer']);
    });
});
