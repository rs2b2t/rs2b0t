import { reader, type GroundItemSnapshot, type InvItemSnapshot, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { foodHealAmount } from '#/bot/api/combat/food.js';
import { holdProtection, prayerUpkeep, setQuestPrayer } from '#/bot/api/ai/quests/prayer.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { selectSustainConsumable } from '#/bot/scripts/AIOQuester/AIOQuesterLogic.js';
import { Input } from '#/bot/input/Input.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../lib/stubSingletons.js';

const SELF = 1;
const MELEE = 'protect from melee';
const DOSES = [2434, 139, 141, 143];

export interface Foe {
    index: number;
    id: number;
    name: string;
    hp: number;
    /** Damage of every hit it lands, one each `rate` ticks. */
    hit: number;
    rate?: number;
    tile?: Tile;
    /** The server drops every attack on it. */
    refuses?: boolean;
    /** Hits the account without being hit first. */
    aggressive?: boolean;
    onDeath?: (world: FightWorld) => void;
}

type LiveFoe = Foe & { max: number; onUs: boolean; since: number };

export interface Scenery {
    id: number;
    name: string;
    op: string;
    tile: Tile;
    /** What the server does with a click on it, or with the item used on it. */
    use: (world: FightWorld, itemId?: number) => void;
}

/** A few npcs that hit back, the host's eating hook, and a server that runs one op a tick. */
// Why: the loops under test send one op a tick on purpose, so the world drops a second one and keeps count of it.
export class FightWorld {
    now = 0;
    tile = new Tile(3000, 3000, 0);
    hp = 40;
    maxHp = 40;
    xp = 1000;
    /** Damage the account deals on each swing, one each 4 ticks; a number, or the damage at a tick. */
    ours: number | ((tick: number) => number) = 3;
    prayerLevel = 1;
    points = 0;
    retaliates = true;
    pack: { id: number; name: string; count?: number; noted?: boolean }[] = [];
    ground: { id: number; name: string; tile: Tile }[] = [];
    locs: Scenery[] = [];
    foods: string[] = ['Lobster', 'Shark'];
    event: () => boolean = () => false;
    /** Where a death puts the account, on full hitpoints with an empty pack; without one a death throws. */
    respawn: Tile | null = null;
    deaths = 0;
    onTick: (world: FightWorld) => void = () => {};

    readonly sent: { tick: number; op: string }[] = [];
    readonly dropped: string[] = [];
    readonly walks: { tick: number; to: Tile }[] = [];

    private foes: LiveFoe[] = [];
    private target = -1;
    private nextSwing = 0;
    private lastHurt = -100;
    private queued: (() => void) | null = null;
    private readonly active = new Set<string>();

    add(foe: Foe): void {
        this.foes.push({ ...foe, max: foe.hp, onUs: foe.aggressive === true, since: this.now });
    }

    foe(id: number): Foe | undefined {
        return this.foes.find(foe => foe.id === id);
    }

    ops(prefix: string): { tick: number; op: string }[] {
        return this.sent.filter(op => op.op.startsWith(prefix));
    }

    /** Free of any foe: nothing is hitting the account. */
    safe(): boolean {
        return !this.foes.some(foe => foe.onUs && this.reached(foe));
    }

    private reached(foe: Foe): boolean {
        return (foe.tile ?? this.tile).distanceTo(this.tile) <= 12;
    }

    carry(name: string, id: number, count: number): void {
        for (let i = 0; i < count; i++) this.pack.push({ id, name });
    }

    held(name: string): number {
        return this.pack.filter(item => item.name === name).length;
    }

    private send(op: string, run: () => void): boolean {
        this.sent.push({ tick: this.now, op });
        if (this.queued) {
            this.dropped.push(`${op} at ${this.now}`);
        } else {
            this.queued = run;
        }
        return true;
    }

    private step(): void {
        this.now++;
        if (this.now > 6000) throw new Error('still fighting after 6000 ticks');
        const run = this.queued;
        this.queued = null;
        run?.();
        const target = this.foes.find(foe => foe.index === this.target);
        if (!target) this.target = -1;
        if (target && this.now >= this.nextSwing) {
            this.nextSwing = this.now + 4;
            const damage = Math.min(target.hp, typeof this.ours === 'number' ? this.ours : this.ours(this.now));
            target.hp -= damage;
            this.xp += damage * 4;
            target.onUs = true;
            if (target.hp <= 0) {
                this.foes = this.foes.filter(foe => foe !== target);
                this.target = -1;
                target.onDeath?.(this);
            }
        }
        for (const foe of this.foes) {
            if (!foe.onUs || !this.reached(foe) || (this.now - foe.since) % (foe.rate ?? 4) !== 0) continue;
            this.lastHurt = this.now;
            if (!this.active.has(MELEE)) this.hp -= foe.hit;
            if (this.target === -1 && this.retaliates && !foe.refuses) this.target = foe.index;
        }
        if (this.active.size > 0 && this.now % 5 === 0 && --this.points <= 0) {
            this.points = 0;
            this.active.clear();
        }
        if (this.hp <= 0) this.die();
        this.onTick(this);
    }

    private die(): void {
        if (!this.respawn) throw new Error(`the account died at tick ${this.now} with ${this.pack.length} item(s) in the pack`);
        this.deaths++;
        this.hp = this.maxHp;
        this.pack = [];
        this.tile = this.respawn;
        this.target = -1;
        this.active.clear();
    }

    private async until(cond: () => boolean, ticks: number): Promise<boolean> {
        for (let i = 0; i < ticks && !cond(); i++) this.step();
        return cond();
    }

    private snapshots(): NpcSnapshot[] {
        return this.foes.map(foe => {
            const tile = foe.tile ?? this.tile;
            return {
                index: foe.index, id: foe.id, name: foe.name, anim: -1, level: 1, size: 1, tile, distance: tile.distanceTo(this.tile),
                ops: ['Attack'], inCombat: foe.hp < foe.max, health: foe.hp < foe.max ? foe.hp : 0, totalHealth: foe.hp < foe.max ? foe.max : 0,
                faceEntity: foe.onUs ? 32768 + SELF : -1
            };
        });
    }

    private use(slot: number, op: number): boolean {
        const item = this.pack[slot];
        if (!item) return false;
        if (op === 5) return this.send(`drop ${item.name}`, () => { this.pack.splice(this.pack.indexOf(item), 1); });
        return this.send(`${DOSES.includes(item.id) ? 'drink' : 'eat'} ${item.name}`, () => {
            this.pack.splice(this.pack.indexOf(item), 1);
            this.target = -1;
            if (DOSES.includes(item.id)) this.points = Math.min(this.prayerLevel, this.points + 20);
            else this.hp = Math.min(this.maxHp, this.hp + foodHealAmount(item.name));
        });
    }

    /** Point the game's singletons at this world; the returned function puts them back. */
    install(): () => void {
        const stat = (name: string, hitpoints: number, prayer: number): number => name === 'hitpoints' ? hitpoints : name === 'prayer' ? prayer : 1;
        const undo = [
            stubProps(performance, { now: () => this.now * 600 }),
            stubProps(reader, {
                bankComId: () => -1,
                inventorySize: () => 28,
                inventory: (): InvItemSnapshot[] => this.pack.map((item, slot) => ({
                    slot, id: item.id, name: item.name, count: item.count ?? 1, noted: item.noted, comId: 3214,
                    ops: [DOSES.includes(item.id) ? 'Drink' : !item.noted && foodHealAmount(item.name) > 0 && this.foods.includes(item.name) ? 'Eat' : null, null, null, null, 'Drop']
                })),
                npcs: () => this.snapshots(),
                locs: () => this.locs.map((loc, typecode) => ({
                    id: loc.id, typecode, name: loc.name, ops: [loc.op], tile: loc.tile, distance: loc.tile.distanceTo(this.tile)
                })),
                groundItems: (): GroundItemSnapshot[] => this.ground.map(item => ({
                    id: item.id, name: item.name, count: 1, ops: [null, null, 'Take'], tile: item.tile, distance: item.tile.distanceTo(this.tile)
                })),
                toLocal: () => ({ lx: 1, lz: 1 }),
                selfSlot: () => SELF,
                selfFaceEntity: () => this.target,
                inCombat: () => this.now - this.lastHurt <= 10
            }),
            stubProps(Game, { tick: () => this.now, tile: () => this.tile, setAutoRetaliate: on => { this.retaliates = on; return true; }, autoRetaliateOn: () => this.retaliates }),
            stubProps(Skills, {
                level: name => stat(name, this.maxHp, this.prayerLevel),
                effective: name => stat(name, this.hp, this.points),
                xp: name => name === 'hitpoints' ? this.xp : 0,
                hpFraction: () => this.hp / this.maxHp
            }),
            stubProps(Prayer, {
                active: name => this.active.has(name.toLowerCase()),
                set: async (name, on) => {
                    if (this.active.has(name.toLowerCase()) === on) return true;
                    if (on && !Prayer.available(name)) return false;
                    this.send(`${on ? 'raise' : 'drop'} ${name.toLowerCase()}`, () => {
                        if (on) this.active.add(name.toLowerCase());
                        else this.active.delete(name.toLowerCase());
                    });
                    return this.until(() => this.active.has(name.toLowerCase()) === on, 4);
                }
            }),
            stubProps(EventSignal, { pending: () => this.event() }),
            stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, options: () => [], texts: () => [] }),
            stubProps(Execution, {
                delay: async () => this.step(),
                delayTicks: async n => { for (let i = 0; i < n; i++) this.step(); },
                delayUntil: async (cond, ms = 6000) => this.until(cond, Math.ceil(ms / 600)),
                delayUntilTicks: async (cond, ticks) => this.until(cond, ticks)
            }),
            stubProps(Traversal, {
                walkResilient: async dest => {
                    const to = Tile.from(dest);
                    if (to.distanceTo(this.tile) > 0) {
                        this.walks.push({ tick: this.now, to });
                        this.target = -1;
                        this.step();
                        this.tile = to;
                    }
                    return true;
                }
            }),
            stubProps(Input, {
                heldOp: (_id, slot, _com, op) => this.use(slot, op),
                interactNpc: index => {
                    const foe = this.foes.find(f => f.index === index);
                    return !!foe && this.send(`attack ${foe.name}`, () => { if (!foe.refuses) this.target = index; });
                },
                interactLoc: (_lx, _lz, typecode) => {
                    const loc = this.locs[typecode];
                    return !!loc && this.send(`${loc.op} ${loc.name}`, () => loc.use(this));
                },
                useItemOnLoc: (id, _slot, _com, _lx, _lz, typecode) => {
                    const loc = this.locs[typecode];
                    return !!loc && this.send(`use ${id} on ${loc.name}`, () => loc.use(this, id));
                },
                takeObj: (_lx, _lz, id) => {
                    const item = this.ground.find(drop => drop.id === id);
                    return !!item && this.send(`take ${item.name}`, () => {
                        this.ground.splice(this.ground.indexOf(item), 1);
                        this.pack.push({ id: item.id, name: item.name });
                    });
                }
            })
        ];
        const host = Sustain.hook;
        // The host's own hook: food first, prayer only when nothing was eaten.
        Sustain.set(async () => {
            const pick = selectSustainConsumable(Inventory.items(), this.foods, this.hp, this.maxHp);
            if (!pick) {
                await prayerUpkeep();
                return;
            }
            const before = this.hp;
            if (await pick.item.interact(pick.action)) await Execution.delayUntil(() => this.hp > before, 3000);
        });
        return () => {
            Sustain.set(host);
            holdProtection(null);
            setQuestPrayer(null, null);
            for (const restore of undo.reverse()) restore();
        };
    }
}
