import { reader } from '#/bot/adapter/ClientAdapter.js';
import { forgetUnansweredCasts } from '#/bot/api/ai/quests/exec/fishing.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../lib/stubSingletons.js';

const TICK_MS = 600;

interface Spot { index: number; id: number; tile: Tile; ops: (string | null)[] }

/** A pack, some fishing spots and a clock that only runs while the code under test waits. */
export class FishingWorld {
    tick = 0;
    here = new Tile(0, 0, 0);
    spots: Spot[] = [];
    pack: { id: number; name: string }[] = [];
    capacity = 28;
    pending = false;
    dialog = false;
    accepts = true;
    readonly clicks: { index: number; tick: number }[] = [];
    readonly logs: string[] = [];
    /** What the server does with a click; the player is beside the spot by then. */
    onClick: (spot: Spot) => void = () => {};
    private due: { tick: number; run: () => void }[] = [];
    private readonly undo: (() => void)[];

    constructor() {
        GameMessages.reset();
        forgetUnansweredCasts();
        const items = () => this.pack.map((item, slot) => new InvItem({ ...item, slot, count: 1, comId: 3214, ops: [null, null, null, null, 'Drop'] }));
        this.undo = [
            stubProps(performance, { now: () => this.tick * TICK_MS }),
            stubProps(reader, {
                npcs: () => this.spots.map(spot => ({
                    ...spot, name: 'Fishing spot', anim: -1, level: 0, size: 1, networkTile: spot.tile, distance: this.here.distanceTo(spot.tile),
                    inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
                }))
            }),
            stubProps(Input, {
                interactNpc: index => {
                    if (!this.accepts) return false;
                    this.clicks.push({ index, tick: this.tick });
                    this.onClick(this.spots.find(spot => spot.index === index)!);
                    return true;
                },
                heldOp: (_id, slot) => { this.pack.splice(slot, 1); return true; }
            }),
            stubProps(Inventory, {
                items, first: name => items().find(item => item.name === name) ?? null, free: () => this.capacity - this.pack.length,
                count: name => items().filter(item => item.name === name).length, countById: id => items().filter(item => item.id === id).length
            }),
            stubProps(Game, { tick: () => this.tick, tile: () => this.here }),
            stubProps(EventSignal, { pending: () => this.pending }),
            stubProps(ChatDialog, { canContinue: () => this.dialog }),
            stubProps(Sustain, { run: async () => {} }),
            stubProps(Traversal, { walkResilient: async tile => { this.here = Tile.from(tile); return true; } }),
            stubProps(Execution, {
                delayTicks: async ticks => { for (let i = 0; i < ticks; i++) this.step(); },
                delayUntil: async (condition, ms = 6000) => {
                    const end = this.tick + Math.ceil(ms / TICK_MS);
                    while (!condition()) {
                        if (this.tick >= end) return false;
                        this.step();
                    }
                    return true;
                }
            })
        ];
    }

    /** Run `run` that many ticks from now. */
    after(ticks: number, run: () => void): void {
        this.due.push({ tick: this.tick + ticks, run });
    }

    says(line: string, ticks = 1): void {
        this.after(ticks, () => GameMessages.record(line));
    }

    catches(id: number, name: string, ticks: number): void {
        this.after(ticks, () => { this.pack.push({ id, name }); });
    }

    readonly log = (message: string): void => { this.logs.push(message); };

    restore(): void {
        for (const undo of this.undo.reverse()) undo();
        GameMessages.reset();
        forgetUnansweredCasts();
    }

    private step(): void {
        this.tick++;
        const now = this.due.filter(event => event.tick <= this.tick);
        this.due = this.due.filter(event => event.tick > this.tick);
        for (const event of now) event.run();
    }
}
