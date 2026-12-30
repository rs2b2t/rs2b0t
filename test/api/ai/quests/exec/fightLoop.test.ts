import { describe, expect, test } from 'bun:test';
import { fightLoop, type FightEnv, type FightLoopOptions } from '#/bot/api/ai/quests/exec/fight.js';
import type { FightView } from '#/bot/api/ai/quests/fight/decide.js';

const TICK = 600;

/** A scripted fight: `script` runs once a tick and moves the world on. */
class ScriptedFight implements FightEnv {
    t = 0;
    view: FightView = {
        alive: true, npcId: 1, health: 0, total: 0, inCombat: false, hp: 60, maxHp: 60, food: 10, foodHeal: 120, swung: false, otherAttacker: false, unreachable: false
    };
    attacks: number[] = [];
    bites: number[] = [];
    turned = 0;
    resumed = 0;
    hasOther = false;
    serverRefuses = false;
    firstBack = false;
    prayerOn = false;
    canPray = true;
    /** Whether the protection was on at each attack. */
    attackPrayed: boolean[] = [];

    constructor(private readonly script: (env: ScriptedFight) => void) {}

    look(): FightView {
        return { ...this.view };
    }

    attack(): Promise<boolean> {
        this.attacks.push(this.t);
        this.attackPrayed.push(this.prayerOn);
        return Promise.resolve(true);
    }

    upkeep(): Promise<boolean> {
        const bite = 12;
        if (this.view.food > 0 && this.view.hp + bite <= this.view.maxHp) {
            this.view.hp += bite;
            this.view.food--;
            this.view.foodHeal -= bite;
            this.bites.push(this.t);
            return Promise.resolve(true);
        }
        return Promise.resolve(false);
    }

    protect(): Promise<boolean> {
        this.prayerOn = this.canPray;
        return Promise.resolve(this.prayerOn);
    }

    tick(): Promise<boolean> {
        this.t += TICK;
        this.script(this);
        return Promise.resolve(true);
    }

    retarget(): boolean {
        if (!this.hasOther) return false;
        this.turned++;
        this.view = { ...this.view, npcId: 2, health: 0, total: 0, inCombat: false, otherAttacker: false };
        return true;
    }

    refused(): boolean {
        return this.serverRefuses;
    }

    resume(): boolean {
        if (!this.firstBack) return false;
        this.resumed++;
        this.view = { ...this.view, alive: true, npcId: 1 };
        return true;
    }

    now(): number {
        return this.t;
    }
}

const options = (lines: string[] = []): FightLoopOptions => ({ label: 'Brute', peakHit: 6, priced: 14, budgetMs: 180_000, log: m => lines.push(m) });

describe('fightLoop', () => {
    test('a target that leaves the scene for three looks is won', async () => {
        const env = new ScriptedFight(e => {
            if (!e.view.alive) return;
            e.view.inCombat = true;
            e.view.health = e.view.total === 0 ? 30 : Math.max(e.view.health - 3, 0);
            e.view.total = 30;
            if (e.view.health === 0) e.view.alive = false;
        });
        const end = await fightLoop(env, options());
        expect(end.outcome).toBe('won');
        expect(env.attacks.length).toBeGreaterThanOrEqual(1);
    });

    test('sends the attack again after every bite', async () => {
        let ticks = 0;
        const env = new ScriptedFight(e => {
            ticks++;
            e.view.total = 60;
            e.view.inCombat = true;
            e.view.health = Math.max(60 - ticks, 1);
            if (ticks % 12 === 0) e.view.hp -= 13;
            if (ticks === 60) e.view.alive = false;
        });
        await fightLoop(env, options());
        expect(env.bites.length).toBeGreaterThan(0);
        for (const bite of env.bites) {
            expect(env.attacks.some(at => at > bite)).toBe(true);
        }
    });

    test('leaves at the eat line once the food is gone, before the next hit can kill', async () => {
        const env = new ScriptedFight(e => {
            e.view.total = 60;
            e.view.health = 55;
            e.view.inCombat = true;
            e.view.hp = Math.max(e.view.hp - 4, 1);
        });
        env.view.food = 0;
        env.view.foodHeal = 0;
        const end = await fightLoop(env, options());
        expect(end.outcome).toBe('left');
        expect(end.why).toContain('eat line');
        expect(env.view.hp).toBeGreaterThan(10);
    });

    test('an opening burst over the price does not end a fight the account is winning', async () => {
        let ticks = 0;
        const env = new ScriptedFight(e => {
            ticks++;
            e.view.total = 80;
            e.view.inCombat = true;
            e.view.health = Math.max(80 - ticks, 0);
            if (ticks <= 10) e.view.hp -= 3;
            if (e.view.health === 0) e.view.alive = false;
        });
        const end = await fightLoop(env, options());
        expect(end.outcome).toBe('won');
        expect(env.bites.length).toBeGreaterThan(0);
    });

    test('a scripted loss fights on to the end of its budget at any hitpoints', async () => {
        const env = new ScriptedFight(e => {
            e.view.total = 60;
            e.view.health = 60;
            e.view.inCombat = true;
            e.view.hp = Math.max(e.view.hp - 2, 1);
        });
        env.view.npcId = 1293;
        env.view.food = 0;
        env.view.foodHeal = 0;
        const end = await fightLoop(env, { ...options(), peakHit: 0, budgetMs: 30_000 });
        expect(end.outcome).toBe('timeout');
    });

    test('turns to the npc on the account and back to the first target when it is gone', async () => {
        let ticks = 0;
        const env = new ScriptedFight(e => {
            ticks++;
            if (e.view.npcId === 1) {
                e.view.otherAttacker = true;
                if (ticks === 3) e.view.hp -= 5;
                if (e.resumed > 0) {
                    e.view.total = 30;
                    e.view.health = 0;
                    e.view.alive = false;
                }
                return;
            }
            e.view.inCombat = true;
            e.view.health = e.view.total === 0 ? 20 : Math.max(e.view.health - 2, 0);
            e.view.total = 20;
            if (e.view.health === 0) e.view.alive = false;
        });
        env.hasOther = true;
        env.firstBack = true;
        const lines: string[] = [];
        const end = await fightLoop(env, options(lines));
        expect(env.turned).toBe(1);
        expect(env.resumed).toBe(1);
        expect(end.outcome).toBe('won');
        expect(lines.some(line => line.includes('turning to it'))).toBe(true);
    });

    /** Two foes a long walk apart: the first blow lands 14 ticks after a turn, and the foe left behind keeps hitting. */
    const farApart = (): ScriptedFight => {
        const bars = [60, 60];
        let at = 0;
        let turns = 0;
        let sinceTurn = 0;
        const env = new ScriptedFight(e => {
            if (e.turned !== turns) {
                turns = e.turned;
                at = 1 - at;
                sinceTurn = 0;
            }
            sinceTurn++;
            if (sinceTurn % 4 === 0) e.view.hp -= 3;
            e.view.otherAttacker = true;
            if (sinceTurn >= 14 && sinceTurn % 4 === 0) bars[at] = Math.max((bars[at] ?? 0) - 6, 0);
            const bar = bars[at] ?? 0;
            if (bar < 60) {
                e.view.inCombat = true;
                e.view.total = 60;
                e.view.health = bar;
                e.view.alive = bar > 0;
            }
        });
        env.hasOther = true;
        env.view.food = 25;
        return env;
    };

    test('does not turn back to the foe it left before it reaches the new one', async () => {
        const env = farApart();
        const end = await fightLoop(env, options());
        expect(env.turned).toBe(1);
        expect(end.outcome).toBe('won');
    });

    test('turns again when the server refuses the attack on the new foe', async () => {
        const env = farApart();
        env.serverRefuses = true;
        await fightLoop(env, options());
        expect(env.turned).toBeGreaterThan(1);
    });

    test('tops up before the first blow and refuses a fight it would leave at once', async () => {
        const hungry = new ScriptedFight(() => {});
        hungry.view.hp = 20;
        const lines: string[] = [];
        await fightLoop(hungry, { ...options(lines), budgetMs: 1 });
        expect(hungry.bites.length).toBeGreaterThan(0);
        expect(hungry.bites[0]).toBeLessThan(hungry.attacks[0] ?? Infinity);

        const empty = new ScriptedFight(() => {});
        empty.view.hp = 10;
        empty.view.food = 0;
        const end = await fightLoop(empty, options());
        expect(end.outcome).toBe('refused');
        expect(empty.attacks).toEqual([]);
    });

    test('raises and confirms the protection before the first attack at full hitpoints', async () => {
        const env = new ScriptedFight(e => {
            e.view.total = 30;
            e.view.inCombat = true;
            e.view.health = Math.max(e.view.health - 3, 0);
            if (e.view.health === 0) e.view.alive = false;
        });
        env.view.health = 30;
        expect(env.view.hp).toBe(env.view.maxHp);
        await fightLoop(env, options());
        expect(env.attacks[0]).toBe(0);
        expect(env.attackPrayed[0]).toBe(true);

        const lowPrayer = new ScriptedFight(e => {
            e.view.alive = false;
        });
        lowPrayer.canPray = false;
        const lines: string[] = [];
        await fightLoop(lowPrayer, options(lines));
        expect(lowPrayer.attackPrayed).toEqual([false]);
        expect(lines.some(line => line.includes('protection prayer is not up'))).toBe(true);
    });

    test('yields when the bot has to', async () => {
        const env = new ScriptedFight(() => {});
        env.tick = (): Promise<boolean> => Promise.resolve(false);
        expect((await fightLoop(env, options())).outcome).toBe('stopped');
    });
});
