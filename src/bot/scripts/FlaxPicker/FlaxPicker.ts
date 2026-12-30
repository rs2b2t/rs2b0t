import { atField, boxedByFlax, carveOut, EscapeFlaxTrap, GoToFieldTask, nearestFlax, PickTask } from '../../api/acquisition/flaxTasks.js';
import { nearestStand, travelTo } from '../../api/acquisition/flaxTravel.js';
import { flaxAt } from '../../api/acquisition/flaxPocket.js';
import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { waitForPlayerTile } from '../../api/game/Game.js';
import Tile from '../../geometry/Tile.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Bank } from '../../api/bank/Bank.js';
import { Paint } from '../../paint/Paint.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import type { Loc } from '../../api/locs/Locs.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { fmtDuration } from '../../paint/paintLogic.js';

const DEFAULT_FIELD = new Tile(2741, 3444, 0);      // centre of the flax field
const DEFAULT_FIELD_GATE = new Tile(2736, 3443, 0); // the opening on the west side
const DEFAULT_BANK_ENTRANCE = new Tile(2726, 3487, 0); // doorway into the Seers bank
const DEFAULT_BANK_STAND = new Tile(2725, 3493, 0); // middle of the booth-stand row (2721..2729, z3493)
const BANK_STAND_SPAN = 4; // booth stands run bankStand.x ± this along the same z
const BOOTH = { op: 'Use-quickly' };
const FIELD_SCOPE = 12;
const FIELD_ARRIVE = 3; // arrival radius when walking to the field centre

export const SETTINGS: SettingsSchema = {
    flaxName: { type: 'string', default: 'Flax', label: 'Flax loc name' },
    pickOp: { type: 'string', default: 'Pick', label: 'Interact op' },
    fieldTile: { type: 'tile', default: DEFAULT_FIELD, label: 'Field centre tile (x,z)', help: 'centre of the flax field' },
    fieldGate: { type: 'tile', default: DEFAULT_FIELD_GATE, label: 'Field gate/opening (x,z)', help: 'the opening on the west side — run out here before banking' },
    bankEntrance: { type: 'tile', default: DEFAULT_BANK_ENTRANCE, label: 'Bank entrance tile (x,z)', help: 'doorway into the bank, walked to on the way in and out' },
    bankStand: { type: 'tile', default: DEFAULT_BANK_STAND, label: 'Bank stand tile (x,z)', help: 'a booth-adjacent tile; the bot uses the nearest reachable one along this row' },
    bankBooth: { type: 'string', default: 'Bank booth', label: 'Bank booth loc name' }
};

export default class FlaxPicker extends TaskBot {
    override loopDelay = 600;

    private picked = 0;
    private trips = 0;
    private status = 'starting';
    private startedAt = Date.now();

    private nameOfFlax = 'Flax';
    private pickOp = 'Pick';
    private fieldTile = DEFAULT_FIELD;
    private gate = DEFAULT_FIELD_GATE;
    private bankEntrance = DEFAULT_BANK_ENTRANCE;
    private bankStand = DEFAULT_BANK_STAND;
    private boothName = 'Bank booth';

    startupPending = true;

    override async onStart(): Promise<void> {
        await waitForPlayerTile();

        this.startedAt = Date.now();
        this.nameOfFlax = this.settings.str('flaxName', 'Flax');
        this.pickOp = this.settings.str('pickOp', 'Pick');
        this.fieldTile = this.settings.tile('fieldTile', DEFAULT_FIELD);
        this.gate = this.settings.tile('fieldGate', DEFAULT_FIELD_GATE);
        this.bankEntrance = this.settings.tile('bankEntrance', DEFAULT_BANK_ENTRANCE);
        this.bankStand = this.settings.tile('bankStand', DEFAULT_BANK_STAND);
        this.boothName = this.settings.str('bankBooth', 'Bank booth');

        this.log(`FlaxPicker picking '${this.nameOfFlax}' (${this.pickOp}) at ${this.fieldTile} — gate ${this.gate}, bank entrance ${this.bankEntrance}, stand ${this.bankStand}`);

        this.on('inventory.changed', e => {
            if (e.id !== -1 && this.isFlax(e.name)) {
                this.picked++;
            }
        });

        this.add(new ContinueDialog(), new EscapeFlaxTrap(this), new StartupReset(this), new BankTrip(this), new PickTask(this), new GoToFieldTask(this));
    }

    override recoveryAnchor(): Tile | null {
        return this.fieldTile;
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#9be05b' });
        p.title(`FlaxPicker — ${this.status}`);

        const size = Inventory.isFull() ? 0 : Math.max(0, 28 - Inventory.used());
        const mins = (Date.now() - this.startedAt) / 60_000;
        p.row(`Runtime: ${fmtDuration(mins)}`, `${this.nameOfFlax} picked: ${this.picked}`, `Trips: ${this.trips}`);
        p.row(`Free slots: ${size}`, `Held: ${this.flaxCount()}`);

        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }

    setStatus(s: string): void { this.status = s; }
    countTrip(): void { this.trips++; }
    flaxLocName(): string { return this.nameOfFlax; }
    pickOpName(): string { return this.pickOp; }
    fieldCentre(): Tile { return this.fieldTile; }
    flaxCount(): number { return Inventory.count(this.nameOfFlax); }

    isFlax(name: string | null | undefined): boolean {
        return (name ?? '').toLowerCase().includes(this.nameOfFlax.toLowerCase());
    }

    readonly picking = true;
    flaxName(): string { return this.flaxLocName(); }
    fieldGate(): Tile { return this.gate; }
    fieldScope(): number { return FIELD_SCOPE; }
    fieldArrive(): number { return FIELD_ARRIVE; }

    atField(): boolean { return atField(this); }
    nearestFlax(): Loc | null { return nearestFlax(this); }
    boxedByFlax(): boolean { return boxedByFlax(this); }
    carveOut(): Promise<void> { return carveOut(this); }
    travelTo(dest: Tile, radius: number): Promise<boolean> { return travelTo(this, dest, radius); }

    flaxLocAt(x: number, z: number, level: number): Loc | null {
        return flaxAt(this.flaxName(), this.pickOp, x, z, level);
    }

    flaxStillAt(tile: Tile): boolean {
        return this.flaxLocAt(tile.x, tile.z, tile.level) !== null;
    }

    async bankRun(): Promise<boolean> {
        const log = (m: string): void => this.log(`  ${m}`);
        const had = this.flaxCount();
        if (this.atField()) {
            this.setStatus('leaving the field via the gate');
            await this.travelTo(this.gate, 0);
        }
        this.setStatus('walking to the bank entrance');
        if (!(await this.travelTo(this.bankEntrance, 1))) {
            this.log('could not reach the bank entrance — will retry');
            return false;
        }
        const stand = nearestStand(this.bankStand, BANK_STAND_SPAN);
        this.setStatus('stepping to the bank counter');
        await this.travelTo(stand, 0);
        const opened = (await Bank.openBooth(stand, this.boothName, BOOTH.op, log))
            || (await Bank.openNearest(this.boothName, BOOTH.op, log));
        if (!opened) {
            this.log('could not open the bank — will retry');
            return false;
        }
        await Bank.depositInventory();
        this.countTrip();
        this.log(`banked ${had} ${this.nameOfFlax} (+ any junk)`);
        this.setStatus('returning to the field');
        await this.travelTo(this.bankEntrance, 1);
        await this.travelTo(this.gate, 0);
        await this.travelTo(this.fieldTile, FIELD_ARRIVE);
        return true;
    }
}

class StartupReset implements Task {
    constructor(private bot: FlaxPicker) {}
    validate(): boolean { return this.bot.startupPending; }
    async execute(): Promise<void> {
        this.bot.startupPending = false;
        if (Inventory.used() === 0) { return; } // already clean, go straight to the field
        this.bot.log('startup: emptying the pack at the bank before picking');
        await this.bot.bankRun();
    }
}

class BankTrip implements Task {
    constructor(private bot: FlaxPicker) {}
    validate(): boolean { return Inventory.isFull(); }
    async execute(): Promise<void> { await this.bot.bankRun(); }
}
