import { reader } from '../../adapter/ClientAdapter.js';
import { gotoNpc, talkStrict } from '../../api/ai/quests/exec/primitives.js';
import { NULODION } from '../../api/ai/quests/defs/dwarfcannon/areas.js';
import { Bank } from '../../api/bank/Bank.js';
import { bodyOrigin } from '../../api/combat/hunting/logic.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Loc } from '../../api/model/Loc.js';
import { DirectNavigator } from '../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../event/webwalk/geometry/Reachability.js';
import Tile from '../../geometry/Tile.js';
import { desktopStorage } from '../../runtime/desktopStorage.js';
import { liveReds } from './redDragons.js';

export const cannonParts = ['Cannon base', 'Cannon stand', 'Cannon barrels', 'Cannon furnace'];
export const cannonAmmo = 'Cannonball';
const locStages = [7, 8, 9, 6];
interface Site { x: number; z: number; world: number; stage: number; decayed: boolean; basesBeforeSetup?: number }

export class RedCannon {
    private site: Site | null;
    private readonly store = desktopStorage ?? localStorage;
    private readonly key: string;
    private setupTile: Tile | null = null;
    private rejected = new Set<string>();
    private next = 0;
    private absentSince = 0;
    private fireNext = false;
    private loaded = false;
    private afterClaim = false;
    private failedClaims = 0;
    private missedParts = 0;
    private approachAttempts = 0;
    private setupBlocked = false;

    constructor(private anchor: Tile, private world: number, private log: (s: string) => void) {
        const name = Game.myName();
        if (!name) throw new Error('Cannot identify the cannon owner.');
        this.key = 'rs2b0t:red-cannon:' + name.toLowerCase();
        const raw = this.store.getItem(this.key);
        this.site = raw ? JSON.parse(raw) : null;
        if (this.site && (!Number.isInteger(this.site.x) || !Number.isInteger(this.site.z) || !Number.isInteger(this.site.stage)
            || this.site.stage < 0 || this.site.stage > 4 || anchor.distanceTo(new Tile(this.site.x, this.site.z)) > 24)) throw new Error('Invalid saved red dragon cannon location.');
        if (this.site && this.site.world !== world && !this.site.decayed) throw new Error(`Your deployed cannon is on world ${this.site.world}. Resume there.`);
    }

    private save(site: Site | null): void {
        this.site = site;
        if (site) this.store.setItem(this.key, JSON.stringify(site));
        else this.store.removeItem(this.key);
    }

    partsNeeded(): string[] {
        return cannonParts.slice(this.site ? Math.max(1, this.site.stage) : 0);
    }

    needsReclaim(): boolean { return this.site?.decayed === true; }
    groupCombat(): boolean { return this.site?.stage === 4 && !this.site.decayed; }
    private locAtSite() {
        const site = this.site;
        return site && reader.locs().find(l => l.tile.level === 0 && l.tile.x === site.x && l.tile.z === site.z && locStages.includes(l.id));
    }

    private pendingBase(): boolean {
        return this.site?.stage === 0 && Inventory.count(cannonParts[0]) >= (this.site.basesBeforeSetup ?? 1);
    }

    private observeStage(stage: number): void {
        if (this.site && this.site.stage !== stage) {
            this.save({ ...this.site, stage });
            this.missedParts = 0;
        }
    }

    needsBank(): boolean {
        const here = Game.tile();
        if (this.site && !this.site.decayed && this.site.stage < 4 && here && this.anchor.distanceTo(here) <= 22) {
            const obj = this.locAtSite();
            if (obj && !this.pendingBase()) this.observeStage(locStages.indexOf(obj.id) + 1);
        }
        return this.afterClaim || this.needsReclaim() || (!this.loaded && Inventory.count(cannonAmmo) === 0)
            || this.partsNeeded().some(name => Inventory.count(name) === 0);
    }

    due(): boolean { return Date.now() >= this.next; }

    needsService(): boolean {
        const here = Game.tile();
        return !!here && this.anchor.distanceTo(here) <= 22 && !this.needsBank() && (this.due() || !this.groupCombat() || this.fireNext);
    }

    message(text: string): void {
        if (text === 'Your cannon has decayed!' && this.site) {
            this.save({ ...this.site, decayed: true });
            this.log('Cannon decayed. Reclaiming from Nulodion on the bank trip.');
        } else if (text === 'You place the cannon base on the ground.' && this.site?.stage === 0) {
            this.observeStage(1);
        } else if (text === 'You cannot construct more than one Cannon at a time.') {
            this.setupBlocked = true;
        } else if (/^You load the cannon with \d+ cannonballs\.$/.test(text) || text === 'The cannon is already full of ammo.') {
            this.loaded = true;
            this.fireNext = true;
            this.next = 0;
        } else if (text === 'Your cannon is out of ammo!') {
            this.loaded = false;
            this.fireNext = false;
            this.next = 0;
        } else if ((text === 'That isn\'t your cannon!' || text === 'This is not your cannon.') && this.site) {
            this.save({ ...this.site, decayed: true });
        }
    }

    async stock(target: number, withdraw: (name: string, count: number) => Promise<number>): Promise<boolean> {
        const missing = this.partsNeeded().filter(name => !Inventory.contains(name) && Bank.count(name) < 1);
        if (this.needsReclaim() || (!this.site && missing.length > 0 && !this.afterClaim)) {
            if (28 - Inventory.used() < 4) await Bank.depositInventory();
            if (28 - Inventory.used() < 4) throw new Error('Need four free slots to reclaim cannon parts.');
            await Bank.close();
            if (!await gotoNpc(NULODION, [], this.log)) {
                if (++this.failedClaims >= 3) throw new Error('Could not reach Nulodion for cannon reclaim.');
                return false;
            }
            const before = cannonParts.map(name => Inventory.count(name));
            await talkStrict(NULODION.npc, ["I've lost my cannon."], this.log);
            if (!cannonParts.some((name, i) => Inventory.count(name) > before[i])) {
                if (++this.failedClaims >= 2) throw new Error('Nulodion did not return any parts. Check cannon ownership and the bank.');
                return false;
            }
            this.failedClaims = 0;
            this.setupTile = null;
            this.approachAttempts = 0;
            this.rejected.clear();
            this.loaded = false;
            this.fireNext = false;
            this.save(null);
            this.afterClaim = true;
            this.log('Nulodion returned cannon parts. Restocking for the red dragon field.');
            return false;
        }
        if (missing.length) throw new Error('Missing cannon supplies: ' + missing.join(', '));
        for (const part of this.partsNeeded()) {
            if (!Inventory.contains(part)) await withdraw(part, 1);
            if (!Inventory.contains(part)) throw new Error('Could not pack ' + part);
        }
        if (Inventory.count(cannonAmmo) < target && Bank.count(cannonAmmo)) await withdraw(cannonAmmo, target);
        if (!Inventory.count(cannonAmmo)) throw new Error('Out of cannonballs at the bank.');
        this.afterClaim = false;
        return true;
    }

    private chooseTile(here: Tile): Tile | null {
        const reds = liveReds().filter(n => this.anchor.distanceTo(n.networkTile()) <= 22);
        const occupied = reader.locs().filter(loc => locStages.includes(loc.id)).map(loc => Tile.from(loc.tile).translate(1, 1));
        let best: Tile | null = null;
        let bestScore = -Infinity;
        for (let dx = -6; dx <= 6; dx += 2) for (let dz = -6; dz <= 6; dz += 2) {
            const tile = this.anchor.translate(dx, dz);
            if (this.rejected.has(tile.toString()) || occupied.some(center => tile.distanceTo(center) <= 2)) continue;
            const clear = [-1, 0, 1].every(x => [-1, 0, 1].every(z => Reachability.walkable(tile.translate(x, z))));
            if (!clear) continue;
            const visible = reds.filter(n => {
                const corner = bodyOrigin(n.networkTile(), n.size);
                return tile.distanceTo(n.networkTile()) <= 14 && Reachability.lineOfSight(tile, { ...corner, level: tile.level }, n.size);
            }).length;
            const score = visible * 100 - tile.distanceTo(here);
            if (score > bestScore && Reachability.canReach(tile)) { best = tile; bestScore = score; }
        }
        return best;
    }

    async service(): Promise<void> {
        const position = Game.tile();
        if (!position || this.needsReclaim()) return;
        const here = Tile.from(position);
        if (this.setupBlocked && this.site?.stage === 0) {
            this.setupBlocked = false;
            this.save({ ...this.site, decayed: true });
            this.log('The server reports an existing cannon. Checking reclaim with Nulodion.');
            return;
        }
        this.next = Date.now() + 1800;
        if (!this.site) {
            if (this.rejected.size >= 6) throw new Error('The red dragon field refused six cannon placements.');
            const center = this.setupTile ?? this.chooseTile(here);
            if (!center) throw new Error('No clear cannon placement at the red dragon field.');
            this.setupTile = center;
            if (!here.equals(center)) {
                if (++this.approachAttempts > 8) { this.rejected.add(center.toString()); this.setupTile = null; this.approachAttempts = 0; }
                else await DirectNavigator.walk(center);
                return;
            }
            const base = Inventory.first(cannonParts[0]);
            if (!base) return;
            this.save({ x: center.x - 1, z: center.z - 1, stage: 0, world: this.world, decayed: false, basesBeforeSetup: Inventory.count(cannonParts[0]) });
            this.absentSince = Date.now();
            await base.interact('Set-up');
            this.next = Date.now() + 3000;
            return;
        }
        const origin = new Tile(this.site.x, this.site.z);
        const center = origin.translate(1, 1);
        const obj = this.locAtSite();
        if (!obj || this.pendingBase()) {
            if (here.distanceTo(center) > 5) {
                this.absentSince = 0;
                await DirectNavigator.walk(center);
                return;
            }
            if (!Game.sceneReady()) return;
            if (!this.absentSince) this.absentSince = Date.now();
            if (Date.now() - this.absentSince < 6000) return;
            if (this.pendingBase()) {
                this.rejected.add(center.toString());
                this.setupTile = null;
                this.approachAttempts = 0;
                this.save(null);
            } else {
                this.save({ ...this.site, decayed: true });
                this.log('Deployed cannon is gone from its tile. Checking with Nulodion.');
            }
            return;
        }
        this.absentSince = 0;
        const stage = locStages.indexOf(obj.id) + 1;
        this.observeStage(stage);
        if (here.distanceTo(center) > 3) {
            await DirectNavigator.walk(center);
            return;
        }
        const loc = new Loc(obj);
        if (stage < 4) {
            if (++this.missedParts > 6) throw new Error('Cannon assembly did not advance at ' + origin);
            const part = cannonParts[stage];
            const before = Inventory.count(part);
            if (await Inventory.first(part)?.useOn(loc) && Inventory.count(part) < before) this.observeStage(stage + 1);
            return;
        }
        if (this.fireNext) {
            const sent = await loc.interact('Fire');
            this.fireNext = !sent;
            this.next = Date.now() + (sent ? 12000 : 1800);
        } else {
            const balls = Inventory.first(cannonAmmo);
            const before = Inventory.count(cannonAmmo);
            if (balls && await balls.useOn(loc) && Inventory.count(cannonAmmo) < before) this.loaded = true;
            this.fireNext = this.loaded;
            this.next = Date.now() + (this.loaded ? 600 : 1800);
        }
    }
}
