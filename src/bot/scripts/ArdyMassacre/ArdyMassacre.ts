import { reader, type WorldTile } from '../../adapter/ClientAdapter.js';
import { paintClueProgress } from '../../api/ai/clues/cluePaint.js';
import { inCaves, leavePothole } from '../../api/ai/quests/defs/junglepotion.js';
import { Bank } from '../../api/bank/Bank.js';
import { Banking } from '../../api/bank/Banking.js';
import { BANK_LOCATIONS } from '../../api/bank/BankLocations.js';
import type { Task } from '../../api/bot/Bot.js';
import { COMBAT_STYLE_OPTIONS } from '../../api/combat/CombatStyle.js';
import { huntFood } from '../../api/combat/hunting/food.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Npc, Npcs } from '../../api/npcs/Npcs.js';
import { Prayer } from '../../api/prayer/Prayer.js';
import { Skills } from '../../api/skills/Skills.js';
import { targetSpot } from '../../api/thieving/targets.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Quests } from '../../api/ui/questlog/Quests.js';
import { Reach } from '../../api/walking/Reach.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { ITEM_BONUS_DB } from '../../data/itembonusdb.js';
import { DirectNavigator } from '../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../event/webwalk/geometry/Reachability.js';
import Tile from '../../geometry/Tile.js';
import { paintLevels, scriptFrame, XpTracker } from '../../paint/jive.js';
import { fmtDuration, fmtXpHr } from '../../paint/paintLogic.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import { SettingsBag, type SettingsSchema } from '../../runtime/Settings.js';
import { levelerTravelZones } from '../AccountLeveler/travel.js';
import AutoFighter, { SETTINGS as FIGHTER } from '../AutoFighter/AutoFighter.js';
import { CUSTOM_COORDINATES } from '../AutoFighter/AutoFighterData.js';
import { bestFood, selectKit } from './kit.js';
import { PrayerFlick } from './prayer.js';

const PICKPOCKET_ANIMATION = 881;
const maxBottles = 10;
const potionHelp = 'Carry this many bottles, including partials. Refill after the last dose fades to 10% above base or less.';
const knight = 'Knight of Ardougne';
const targets = [knight, 'Paladin', 'Hero'];
const searchRadius = 15;
const steps = [[6, 0], [0, 6], [-6, 0], [0, -6]];
const market = targetSpot(knight);
const stations = new Map([
    ['West Hero', { tile: new Tile(2647, 3306), target: 'Hero' }],
    ['Northeast Hero', { tile: new Tile(2667, 3316), target: 'Hero' }],
    ['Northwest Paladin', { tile: new Tile(2653, 3315), target: 'Paladin' }],
    ['Market Paladin', { tile: new Tile(2657, 3307), target: 'Paladin' }],
    ['Northwest Knight', { tile: new Tile(2652, 3318), target: knight }],
    ['Southwest Knight', { tile: new Tile(2653, 3300), target: knight }],
    ['Southeast Knight', { tile: new Tile(2669, 3298), target: knight }],
    ['East Knight', { tile: new Tile(2671, 3313), target: knight }],
    ['West Guard', { tile: new Tile(2651, 3307), target: 'Guard' }],
    ['Central Guard', { tile: new Tile(2660, 3309), target: 'Guard' }],
    ['North Guard', { tile: new Tile(2664, 3318), target: 'Guard' }],
    ['South Guard', { tile: new Tile(2663, 3301), target: 'Guard' }]
]);
const westEdge = market.anchor.x - market.leash;
const altar = new Tile(2617, 3309);
const rare = ['Clue scroll', 'Half of a key', 'Shield left half', 'Dragon spear', 'Rune spear', 'Uncut diamond', 'Rune javelin', 'Nature talisman'];
const drops = [...rare, 'Uncut ruby', 'Uncut emerald', 'Uncut sapphire', 'Herb', 'Steel sword', 'Steel longsword',
    'Steel full helm', 'Iron bar', 'Steel bar', 'Mithril bar', 'Water rune', 'Blood rune', 'Air rune', 'Earth rune',
    'Fire rune', 'Chaos rune', 'Nature rune', 'Iron dagger', 'Body talisman', 'Grain', 'Iron ore', 'Steel arrow',
    'Bronze arrow', 'Coins', 'Bones'];

export const SETTINGS: SettingsSchema = {
    station: { type: 'string', default: 'Roam', label: 'Market assignment', options: ['Roam', ...stations.keys()] },
    meleeStyle: { type: 'string', default: 'minimum', label: 'Train', options: COMBAT_STYLE_OPTIONS },
    foodWithdraw: { type: 'number', default: 4, min: 1, max: 20, label: 'Best food per trip', help: 'Food is capped so potions and food take at most 24 slots.' },
    useSuperAttack: { type: 'boolean', default: true, label: 'Use super attack when stocked' },
    superAttackCount: { ...FIGHTER.superAttackCount, default: 5, max: maxBottles, help: potionHelp },
    useSuperStrength: { type: 'boolean', default: true, label: 'Use super strength when stocked' },
    superStrengthCount: { ...FIGHTER.superStrengthCount, default: 5, max: maxBottles, help: potionHelp },
    solveClues: FIGHTER.solveClues,
    loot: { type: 'string[]', default: rare, options: drops, label: 'Market drops to pick up', help: 'Half of a key includes both the loop and tooth halves.' }
};

async function trimSupplies(names: readonly string[], keep: number): Promise<boolean> {
    const held = Inventory.items().filter(i => !i.noted && names.includes(i.name ?? ''));
    if (held.length <= keep) return true;
    held.sort((a, b) => names.indexOf(a.name!) - names.indexOf(b.name!));
    const surplus = new Map<number, number>();
    for (const item of held.slice(keep)) surplus.set(item.id, (surplus.get(item.id) ?? 0) + 1);
    for (const [id, count] of surplus) {
        if (EventSignal.pending() || !await Bank.depositXById(id, count)) return false;
    }
    return true;
}

export default class ArdyMassacre extends AutoFighter {
    override bankForBoosts = true;
    override travelZones = levelerTravelZones();
    protected override requireDamageForKill = true;
    private readonly xp = new XpTracker(['attack', 'strength', 'defence', 'hitpoints'], Skills);
    private readonly refused = new Set<string>();
    private post?: Tile;
    private prey = targets;
    private contested?: Pick<Npc, 'index' | 'id'>;
    private skippedContest?: Pick<Npc, 'index' | 'id'>;
    private idleTicks = 0;
    private lastIdle?: number;
    private searchUntil = -1;
    private direction = 0;
    private lastKill?: WorldTile;
    private food = '';
    private weapon = '';
    private weaponTicks = 5;
    private readonly flick = new PrayerFlick();
    private paused = false;
    private verifyAt = -1;
    private approachAt = -1;
    private retryAltarAt = 0;

    override async onStart(): Promise<void> {
        const station = stations.get(this.settings.str('station'));
        this.post = station?.tile;
        this.prey = station ? [station.target] : targets;
        this.returnRadius = station ? 1 : 3;
        const supplies = new SettingsBag({
            ...Object.fromEntries(Object.entries(SETTINGS).map(([key, def]) => [key, def.default])),
            ...this.settings.raw()
        });
        const bottles = (key: string) => Math.min(maxBottles, Math.max(1, Math.floor(supplies.num(key))));
        const superAttackCount = bottles('superAttackCount');
        const superStrengthCount = bottles('superStrengthCount');
        const reserved = (supplies.bool('useSuperAttack') ? superAttackCount : 0) + (supplies.bool('useSuperStrength') ? superStrengthCount : 0);
        this.settings = new SettingsBag({
            ...supplies.raw(), superAttackCount, superStrengthCount,
            foodWithdraw: Math.min(Math.max(1, Math.floor(supplies.num('foodWithdraw'))), 24 - reserved),
            target: this.prey.join(', '), spot: CUSTOM_COORDINATES,
            coordinates: this.post ?? market.anchor, leashRadius: this.post ? searchRadius : market.leash, combatStyle: 'melee',
            food: bestFood(Inventory.items().flatMap(i => i.name && !i.noted ? [i.name] : [])) ?? 'Shark',
            panicHp: 35, bankAtLootSlots: 8
        });
        this.needsKit = true;
        await super.onStart();
        if (this.post) this.add({ label: 'Watch spawn', validate: () => true, execute: () => this.watchSpawn() });
        if (station && station.target !== 'Guard') {
            this.on('chat.message', e => {
                if (e.type === 0 && e.text === 'Someone else is fighting that.' && this.activeTaskName === 'Fight' && this.opponent) {
                    this.contested = this.opponent;
                }
            });
        }
        this.xp.begin();
        this.on('tick', ({ tick }) => this.prayerTick(tick));
    }

    override beginFight(npc?: Npc): void {
        this.lastIdle = undefined;
        this.searchUntil = -1;
        const previous = this.opponent;
        super.beginFight(npc);
        if (previous === this.opponent) return;
        this.verifyAt = this.approachAt = -1;
        if (npc && !npc.inCombat && npc.distance() <= 1 && this.inCamp(npc)) {
            const tick = Game.tick();
            this.flick.open(tick, this.weaponTicks);
            this.verifyAt = tick + 1;
        }
    }

    private combatTarget(): Npc | null {
        const target = this.opponent;
        if (this.needsKit || this.activeTaskName === 'Panic retreat' || (!target && !Game.inCombat())) return null;
        const npcs = reader.npcs();
        const snap = target && npcs.find(n => n.index === target.index && n.id === target.id);
        const selected = snap ? new Npc(snap) : null;
        if (selected?.targetsMe()) return selected;
        const self = reader.selfSlot();
        const attacker = self < 0 ? undefined : npcs.find(n => n.faceEntity === 32768 + self && n.inCombat
            && n.distance <= 1 && (n.health > 0 || !n.totalHealth) && this.inCamp(new Npc(n)));
        if (!attacker || this.clueInProgress()) return selected;
        const npc = new Npc(attacker);
        this.beginFight(npc);
        return npc;
    }

    private prayerTick(tick: number): void {
        if (this.paused || !Game.sceneReady()) return;
        if (EventSignal.pending() || ChatDialog.isOpen() || Bank.isOpen() || this.died) {
            this.flick.stop();
            return;
        }
        const npc = this.combatTarget();
        if (npc && this.post && this.prey[0] !== 'Guard' && this.activeTaskName === 'Fight' && npc.inCombat && npc.targetsAnotherPlayer() && this.inCamp(npc)) {
            this.contested = npc;
            this.resumeAttack = true;
        }
        if (!npc || !this.inCamp(npc) || this.claimedByOther(npc) || (npc.health === 0 && npc.snap.totalHealth > 0)
            || (!npc.targetsMe() && this.activeTaskName !== 'Fight')) {
            this.flick.tick(tick, false);
            this.verifyAt = -1;
            return;
        }
        const lost = reader.selfFaceEntity() !== npc.index;
        if (npc.distance() > (this.flick.active ? 2 : 1) || !Prayer.points()) {
            const interrupted = this.flick.active;
            this.flick.tick(tick, false);
            this.verifyAt = -1;
            if (interrupted || (npc.targetsMe() && lost && tick >= this.approachAt)) {
                void npc.interact('Attack');
                this.approachAt = tick + this.weaponTicks;
            }
            return;
        }
        if (this.flick.tick(tick, true, this.weaponTicks)) {
            void npc.interact('Attack');
            this.verifyAt = tick + 1;
        } else if (tick === this.verifyAt) {
            this.verifyAt = -1;
            if (lost && npc.targetsMe() && reader.selfAnim() === -1) void npc.interact('Attack');
        }
    }

    override onPause(): void { this.paused = true; this.contested = undefined; this.lastIdle = undefined; this.searchUntil = -1; this.flick.stop(); }
    override onResume(): void { this.paused = false; }
    override onStop(): void { this.flick.stop(); }

    protected override beforeCombat(): Task[] {
        return [{
            label: 'Recharge prayer',
            validate: () => Prayer.max() > 2 && Prayer.points() <= 2 && !this.combatActive() && Date.now() >= this.retryAltarAt,
            execute: async () => {
                this.setStatus('Recharging at Ardougne church');
                const log = (message: string) => this.log(message);
                if (!await Traversal.walkResilient(altar, { radius: 2, log }) || EventSignal.pending() || this.died) return;
                const result = await Reach.locOp({ name: 'Altar', near: altar, op: 'Pray-at', expect: () => Prayer.full(), log });
                if (EventSignal.pending() || this.died) return;
                if (result !== 'done' || !Prayer.full()) {
                    this.retryAltarAt = Date.now() + 30_000;
                    this.log('Altar recharge unconfirmed, retrying in 30s');
                    return;
                }
                this.log('Prayer restored to ' + Prayer.points());
                this.setStatus('Returning to market from church');
                const home = this.post ?? market.anchor;
                if (!await Traversal.walkResilient(home, { radius: this.returnRadius, log })) return;
                const here = Game.tile();
                if (here && home.distanceTo(here) <= this.returnRadius) Execution.noteProgress();
            }
        }, {
            label: 'Contest spawn',
            validate: () => this.findContested() !== null,
            execute: async () => {
                const npc = this.findContested();
                if (!npc) return;
                const tick = Game.tick();
                if (tick >= this.searchUntil && this.searchDue(tick)) return this.search(tick);
                this.resumeAttack = true;
                this.setStatus('Contesting ' + npc.name + ' at ' + npc.tile());
                await npc.interact('Attack');
            }
        }];
    }

    private contesting(npc: Npc): boolean {
        return this.contested?.index === npc.index && this.contested.id === npc.id;
    }

    private findContested(): Npc | null {
        if (!this.post || this.prey[0] === 'Guard') return null;
        const here = Game.tile();
        if (!here || this.post.distanceTo(here) > searchRadius || this.needsKit || this.died || this.paused
            || !Game.sceneReady() || EventSignal.pending() || ChatDialog.isOpen() || Bank.isOpen() || this.clueInProgress()) {
            this.contested = undefined;
            return null;
        }
        const npcs = Npcs.query().name(this.prey[0]).action('Attack')
            .where(n => (n.health > 0 || !n.snap.totalHealth) && this.inCamp(n)).results();
        const attacker = npcs.find(n => n.targetsMe());
        if (attacker || Game.inCombat()) {
            if (attacker && this.contesting(attacker)) {
                this.beginFight(attacker);
                this.resumeAttack = true;
            }
            this.contested = undefined;
            return null;
        }
        const skip = Game.tick() < this.searchUntil ? this.skippedContest : undefined;
        const npc = npcs.find(n => this.contesting(n)) ?? npcs.find(n =>
            (n.inCombat || n.targetsAnotherPlayer()) && (n.index !== skip?.index || n.id !== skip.id));
        this.contested = npc;
        return npc ?? null;
    }

    private async watchSpawn(): Promise<void> {
        const here = Game.tile();
        const tick = Game.tick();
        if (!this.post || !here || this.needsKit || this.died || this.paused || EventSignal.pending() || Bank.isOpen()
            || ChatDialog.isOpen() || Game.inCombat() || this.clueInProgress()) {
            this.lastIdle = undefined;
            this.searchUntil = -1;
            return;
        }
        if (tick < this.searchUntil) {
            this.setStatus('Searching for ' + this.prey[0]);
            return;
        }
        if (this.post.distanceTo(here) > this.returnRadius) return;
        this.lastKill = undefined;
        if (this.searchDue(tick)) await this.search(tick);
    }

    private searchDue(tick: number): boolean {
        const respawnTicks = this.prey[0] === knight ? 50 : 100;
        if (this.lastIdle === undefined || tick - this.lastIdle >= respawnTicks) this.idleTicks = 0;
        else this.idleTicks += Math.min(2, tick - this.lastIdle);
        this.lastIdle = tick;
        return this.idleTicks >= 2 * respawnTicks;
    }

    private async search(tick: number): Promise<void> {
        if (!this.post) return;
        this.log('Searching for ' + this.prey[0] + ' after ' + this.idleTicks + ' idle ticks');
        this.lastIdle = undefined;
        this.skippedContest = this.contested;
        this.contested = undefined;
        this.searchUntil = tick + 16;
        if (!this.waitingForTarget()) return;
        for (let i = 0; i < steps.length; i++) {
            const [dx, dz] = steps[this.direction++ % steps.length];
            const step = this.post.translate(dx, dz);
            if (this.searchArea(step) && Reachability.canReach(step, { maxSteps: 512 })) {
                await DirectNavigator.walk(step);
                return;
            }
        }
    }

    private searchArea(tile: Tile): boolean {
        const { anchor, leash } = targetSpot(this.prey[0]);
        if (!this.post || tile.x < westEdge || anchor.distanceTo(tile) > leash || this.post.distanceTo(tile) > searchRadius) return false;
        for (const station of stations.values()) {
            if (station.target === this.prey[0] && station.tile !== this.post && station.tile.distanceTo(tile) <= 4) return false;
        }
        return true;
    }

    override claimedByOther(npc: Npc): boolean {
        if (this.contesting(npc) && !npc.targetsMe()) return true;
        return npc.targetsAnotherPlayer() && (npc.inCombat || this.opponent?.index !== npc.index || this.opponent.id !== npc.id);
    }

    override inCamp(npc: Npc): boolean {
        if (!npc.name || !this.prey.includes(npc.name)) return false;
        const { anchor, leash } = targetSpot(npc.name);
        const engaged = this.opponent?.index === npc.index && this.opponent.id === npc.id && (this.activeTaskName === 'Fight' || npc.targetsMe());
        return [npc.tile(), npc.networkTile()].every(tile => tile.x >= westEdge && anchor.distanceTo(tile) <= leash
            && (!this.post || this.post.distanceTo(tile) <= 4 || (engaged || this.contesting(npc) || Game.tick() < this.searchUntil) && this.searchArea(tile)));
    }

    override countKill(): void {
        if (this.opponent) this.lastKill = Game.tile() ?? undefined;
        super.countKill();
    }

    override canLoot(id: number, tile: Tile): boolean {
        return tile.x >= westEdge && market.anchor.distanceTo(tile) <= market.leash
            && (!this.post || this.post.distanceTo(tile) <= 5 || !!this.lastKill && tile.distanceTo(this.lastKill) <= 2 && this.searchArea(tile))
            && super.canLoot(id, tile);
    }

    override returnWhenIdle(here: WorldTile): boolean {
        return this.post ? this.post.distanceTo(here) > this.returnRadius && Game.tick() >= this.searchUntil : market.anchor.distanceTo(here) > 12;
    }

    override attackWaitMs(target: Npc): number {
        return Math.min(40_000, 8000 + target.distance() * 750);
    }

    override pickClueFood(target: number): string {
        this.food = huntFood(new SettingsBag({}), this.food || 'Shark', target);
        return this.food;
    }

    override async bankForTrip(here: WorldTile | null) {
        if (inCaves(here)) {
            this.setStatus('Climbing out of the Pothole Dungeon');
            if (!await leavePothole(message => this.log(message)) || EventSignal.pending() || this.died) return null;
            return super.bankForTrip(Game.tile());
        }
        if (here && market.anchor.distanceTo(here) <= market.leash + 6) {
            return BANK_LOCATIONS.find(b => b.name === 'Ardougne East') ?? null;
        }
        return super.bankForTrip(here);
    }

    override chooseTarget(targets: Npc[], reachable: (npc: Npc) => boolean): Npc | null {
        if (!targets.length) return null;
        const priority = new Set(targets.filter(n => n.snap.chatMessage === "What do you think you're doing?"));
        for (const player of reader.players()) {
            if (player.anim !== PICKPOCKET_ANIMATION || player.index === reader.selfSlot()) continue;
            const adjacent = targets.filter(n => n.tile().distanceTo(player.tile) <= 1);
            const victim = player.faceEntity === -1 && adjacent.length === 1 ? adjacent[0] : adjacent.find(n => n.index === player.faceEntity);
            if (victim) priority.add(victim);
        }
        for (const pool of [[...priority], targets.filter(n => !priority.has(n))]) {
            while (pool.length) {
                const [npc] = pool.splice(Math.floor(Math.random() * pool.length), 1);
                if (reachable(npc)) return npc;
            }
        }
        return null;
    }

    override async prepareKit() {
        if (!await Bank.waitReady() || !await Bank.backpackReady() || EventSignal.pending()) return null;
        const items = [...Equipment.items(), ...Inventory.items(), ...Bank.items()]
            .flatMap(i => i.name && !i.noted && !this.refused.has(i.name) ? [i.name] : []);
        const quests = Quests.all().filter(q => q.status === 'complete').map(q => q.name);
        const { weapon, gear, food } = selectKit(items, Skills.level('attack'), Skills.level('defence'), quests);
        if (!weapon || !food) {
            await Bank.close();
            this.requestFinish(weapon ? 'No food available at the bank' : 'No usable melee weapon available');
            return null;
        }
        this.setStatus('Preparing ' + weapon + ' and ' + food);
        const keep = new Set([...gear, ...this.potions.keepNames(), food]);
        await Bank.depositAllMatching(name => !keep.has(name) && !/clue|casket|^(spade|sextant|watch|chart)$/i.test(name));
        if (!await trimSupplies([food], this.settings.num('foodWithdraw'))) return null;
        for (const plan of this.potions.plans) {
            if (!await trimSupplies(plan.potion.doses, plan.want)) return null;
        }
        const missing = gear.filter(name => !Equipment.contains(name));
        if (missing.length) {
            await Bank.setNoteMode(false);
            for (const name of missing) {
                if (EventSignal.pending() || !Bank.isOpen()) return null;
                if (!Inventory.first(name, 'unnoted') && !await Bank.withdrawX(name, 1)) return null;
            }
            if (!await Bank.close()) return null;
            for (const name of missing) {
                if (EventSignal.pending()) return null;
                if (await Equipment.equip(name)) continue;
                if (EventSignal.pending() || !Inventory.first(name, 'unnoted')) return null;
                if (!await Equipment.equip(name) && !EventSignal.pending()) {
                    this.refused.add(name);
                    this.log('Could not equip ' + name + ', checking alternatives');
                    return null;
                }
            }
            if (!await Banking.open({ log: message => this.log(message) }) || !await Bank.waitReady() || !await Bank.backpackReady()) return null;
        }
        this.food = food;
        this.weapon = weapon;
        const wielded = Equipment.items().find(i => i.name === weapon);
        this.weaponTicks = wielded && ITEM_BONUS_DB[wielded.id]?.attackRate || 5;
        this.log('Equipped ' + gear.join(', ') + '. Food: ' + food);
        return { gear, food };
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const { frame: p, page, section } = scriptFrame(ctx, {
            script: 'ArdyMassacre', status: this.status, pages: ['Statistics', 'Clues'],
            sections: ['Overview', 'Levels', 'Supplies'], accent: '#e9a356', byline: this.post ? this.settings.str('station') : 'East Ardougne Market'
        });
        const mins = (Date.now() - this.startedAt) / 60000;
        const gains = this.xp.gains();
        const total = gains.reduce((sum, g) => sum + g.gained, 0);
        if (page === 'Clues') {
            p.row('Solved: ' + this.cluesSolved, this.solveClue?.clueStatus() ?? 'idle');
            paintClueProgress(p, 'Watching for medium clues');
        } else if (section === 'Levels') {
            paintLevels(p, gains, mins, 1);
        } else if (section === 'Supplies') {
            p.row(this.weapon || 'Gearing up', this.food ? this.food + ' x' + Inventory.count(this.food) : 'Checking food');
            p.row('Trips: ' + this.trips, 'Eaten: ' + this.eats, 'Deaths: ' + this.deaths);
            p.row('Looted: ' + this.looted, 'Solved: ' + this.cluesSolved);
            p.row('Prayer: ' + Prayer.points() + '/' + Prayer.max(), 'Flicks: ' + this.flick.cycles);
            p.bar('HP', Skills.hpFraction());
        } else {
            p.row(fmtDuration(mins), 'Kills: ' + this.kills, 'Kills/hr: ' + (mins > 0.5 ? Math.round(this.kills * 60 / mins) : '...'));
            p.row('XP: ' + total.toLocaleString(), 'XP/hr: ' + fmtXpHr(total, mins), 'Clues: ' + this.cluesSolved);
            paintLevels(p, gains.slice(0, 1), mins, 0, 'Waiting for combat XP');
        }
        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }
}
