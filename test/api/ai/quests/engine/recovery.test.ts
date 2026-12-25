import { describe, expect, test } from 'bun:test';
import { tbwt } from '#/bot/api/ai/quests/defs/tbwt/index.js';
import { upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { QuestBankReset, type QuestBankResetPort, type RecoveryItem } from '#/bot/api/ai/quests/engine/recovery.js';
import type { QuestModule, QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const item = (id: number, name: string | null, count = 1): RecoveryItem => ({ id, name, count });
const moduleFor = (extra: Partial<QuestModule> = {}): QuestModule => ({
    record: { id: 'imp', name: 'Imp Catcher', questPoints: 1, requirements: {}, items: [] },
    decide: () => ({ kind: 'done' }), ...extra
});
const snapshot = (): QuestSnapshot => ({
    journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0,
    tile: { x: 3200, z: 3200, level: 0 }
});

class World implements QuestBankResetPort {
    pack: RecoveryItem[] = [item(779, 'Crest part'), item(780, 'Crest part'), item(605, 'Bone key'), item(1436, 'Rune essence', 20)];
    worn: RecoveryItem[] = [item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)];
    bank: RecoveryItem[] = [];
    open = false;
    visits = 0;
    deposits = 0;
    travel = 0;
    refuseDeposit = false;
    refuseWithdraw = false;
    refuseUnequip = false;
    sideReady = true;
    combat = false;
    position = { x: 3200, z: 3200, level: 0 };
    inventory = () => this.pack;
    equipment = () => this.worn;
    tile = () => this.position;
    inCombat = () => this.combat;
    async openBank() { this.travel++; if (!this.open) this.visits++; this.open = true; return true; }
    async closeBank() { this.open = false; return true; }
    async bankInventory() { return this.open && this.sideReady ? this.pack : null; }
    async depositAll() {
        this.deposits++;
        if (this.refuseDeposit) return;
        for (const item of this.pack) this.add(this.bank, item);
        this.pack = [];
    }
    async unequip(id: number) {
        if (this.refuseUnequip) return false;
        const found = this.worn.find(item => item.id === id);
        if (found) this.add(this.pack, found);
        this.worn = this.worn.filter(item => item.id !== id);
        return true;
    }
    async withdraw(id: number, qty: number) {
        if (this.refuseWithdraw) return false;
        const found = this.bank.find(item => item.id === id);
        if (!found || found.count < qty) return false;
        this.add(this.pack, { ...found, count: qty });
        found.count -= qty;
        return true;
    }
    async equip(id: number) {
        const found = this.pack.find(item => item.id === id);
        if (!found) return false;
        this.add(this.worn, found);
        this.pack = this.pack.filter(item => item.id !== id);
        return true;
    }
    async runStep() { this.position = { x: 3201, z: 3200, level: 0 }; return true; }
    private add(items: RecoveryItem[], item: RecoveryItem) {
        const found = items.find(candidate => candidate.id === item.id);
        if (found) found.count += item.count;
        else items.push({ ...item });
    }
}
const log = () => {};

describe('QuestBankReset', () => {
    test('Underground Pass restores the spade without a toad that disappeared before banking', async () => {
        const world = new World();
        world.position = { x: 2655, z: 3283, level: 0 };
        world.pack = [item(2875, 'Bloated toad'), item(952, 'Spade')];
        world.worn = [];
        const open = world.openBank.bind(world);
        world.openBank = async () => {
            world.pack = world.pack.filter(entry => entry.id !== 2875);
            return open();
        };
        const reset = new QuestBankReset(null, world);
        const snap = { ...snapshot(), tile: world.position, stage: 0, progress: { stage: 0, flags: new Set(['started']) } };
        expect(await reset.prepare(upass, snap, log)).toBe(true);
        const supplies = reset.supplies;
        const restored = await reset.restore(log);
        expect(restored, reset.reason).toBe(true);
        expect(supplies).toEqual([{ item: 'Spade', id: 952, count: 1 }]);
        expect(world.pack).toEqual([item(952, 'Spade')]);
    });

    test('banks the entire loadout and restores exact quest IDs and equipped stack quantities', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        expect(world.pack).toEqual([]);
        expect(world.worn).toEqual([]);
        expect(world.bank.map(item => item.id)).toEqual([779, 780, 605, 1436, 1333, 882]);
        expect(await reset.restore(log)).toBe(true);
        expect(world.pack).toEqual([item(779, 'Crest part'), item(780, 'Crest part'), item(605, 'Bone key')]);
        expect(world.worn).toEqual([item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)]);
        expect(reset.pending).toBe(false);
    });

    test('restores Boots of lightness through their bank and worn forms', async () => {
        const world = new World();
        world.worn = [item(89, 'Boots of lightness')];
        const unequip = world.unequip.bind(world);
        world.unequip = async id => {
            if (!(await unequip(id))) return false;
            world.pack.find(row => row.id === 89)!.id = 88;
            return true;
        };
        const equip = world.equip.bind(world);
        world.equip = async id => {
            if (!(await equip(id))) return false;
            world.worn.find(row => row.id === 88)!.id = 89;
            return true;
        };
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        expect(reset.supplies).toContainEqual({ item: 'Boots of lightness', id: 88, count: 1 });
        expect(await reset.restore(log)).toBe(true);
        expect(world.worn).toEqual([item(89, 'Boots of lightness')]);
    });

    test('restores worn items in one batch and captures stock before closing the bank', async () => {
        const world = new World();
        world.worn.push(item(1189, 'Bronze kiteshield'), item(1129, 'Leather body'));
        const reset = new QuestBankReset(null, world);
        let observed = false;
        expect(await reset.tick(moduleFor(), snapshot(), log, () => { observed = world.open; })).toBe(true);
        expect(observed).toBe(true);
        expect(world.visits).toBe(3);
        expect(world.worn).toHaveLength(4);
    });

    test('retries a partial equipment batch without withdrawing the first item again', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        const original = world.withdraw.bind(world);
        let refuseArrows = true;
        const drawn: number[] = [];
        world.withdraw = async (id, qty) => {
            if (id === 882 && refuseArrows) return false;
            drawn.push(id);
            return original(id, qty);
        };
        expect(await reset.restore(log)).toBe(false);
        refuseArrows = false;
        expect(await reset.restore(log)).toBe(true);
        expect(drawn.filter(id => id === 1333)).toEqual([1333]);
        expect(world.worn).toEqual([item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)]);
    });

    test('retries a shield from the backpack before reopening the bank for supplies', async () => {
        const world = new World();
        world.worn.push(item(1197, 'Mithril kiteshield'));
        const reset = new QuestBankReset(null, world);
        const equip = world.equip.bind(world);
        const visits: number[] = [];
        world.equip = async id => {
            if (id === 1197) {
                visits.push(world.visits);
                if (visits.length === 1) return false;
            }
            return equip(id);
        };
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(false);
        expect(world.pack).toContainEqual(item(1197, 'Mithril kiteshield'));
        expect(await reset.restore(log)).toBe(true);
        expect(visits).toEqual([2, 2]);
        expect(world.worn).toContainEqual(item(1197, 'Mithril kiteshield'));
    });

    test('Trio reset restores the current recipe and six mixed food portions', async () => {
        const world = new World();
        world.pack = [item(946, 'Knife'), item(303, 'Small fishing net'), item(3166, 'Monkey corpse'),
            item(401, 'Seaweed'), item(1891, 'Cake', 4), item(1893, '2/3 cake', 4)];
        const snap = { ...snapshot(), progress: { stage: 3, flags: new Set(['lubufu:31', 'tiadeche:4', 'tamayu:4', 'tinsay:4']) } };
        const reset = new QuestBankReset('Cake', world);
        expect(await reset.tick(tbwt, snap, log)).toBe(true);
        expect(world.pack).toEqual([item(3166, 'Monkey corpse'), item(401, 'Seaweed'), item(1891, 'Cake', 4), item(1893, '2/3 cake', 2)]);
        expect(world.worn).toEqual([item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)]);
        expect(world.bank.find(item => item.id === 946)?.count).toBe(1);
    });

    test('reports original exact-ID supplies across backpack and worn stacks for replenishment', async () => {
        const world = new World();
        world.pack.push(item(882, 'Bronze arrow', 50), item(995, 'Coins', 50000), item(99999, null));
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        expect(reset.supplies).toEqual([
            { item: 'Crest part', id: 779, count: 1 }, { item: 'Crest part', id: 780, count: 1 },
            { item: 'Bone key', id: 605, count: 1 }, { item: 'Bronze arrow', id: 882, count: 150 },
            { item: '#99999', id: 99999, count: 1 }, { item: 'Rune scimitar', id: 1333, count: 1 }
        ]);
    });

    test('does not require training expenses to be returned to the original coin stack', async () => {
        const world = new World();
        world.pack.push(item(995, 'Coins', 50000));
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        world.bank.find(item => item.id === 995)!.count = 1000;
        expect(await reset.restore(log)).toBe(true);
        expect(world.pack.some(item => item.id === 995)).toBe(false);
        expect(reset.pending).toBe(false);
        expect(reset.supplies).toEqual([]);
    });

    test('keeps the original snapshot across a partial deposit and a failed restore', async () => {
        const world = new World();
        world.refuseUnequip = true;
        const reset = new QuestBankReset(null, world);
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.pending).toBe(true);
        expect(world.pack).toEqual([]);
        world.refuseUnequip = false;
        world.refuseWithdraw = true;
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(false);
        world.refuseWithdraw = false;
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(true);
        expect(world.pack.map(item => item.id)).toEqual([779, 780, 605]);
        expect(world.worn).toEqual([item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)]);
    });

    test('banks child equipment and inventory before restoring the quest loadout', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        world.pack = [item(1436, 'Rune essence', 28)];
        world.worn = [item(1265, 'Bronze pickaxe')];
        expect(await reset.restore(log)).toBe(true);
        expect(world.worn.map(item => item.id)).toEqual([1333, 882]);
        expect(world.pack.map(item => item.id)).toEqual([779, 780, 605]);
    });

    test('does not report a successful deposit when the bank backpack still holds items', async () => {
        const world = new World();
        world.refuseDeposit = true;
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.banked).toBe(false);
        expect(world.worn.length).toBe(2);
    });

    test('requires a ready bank backpack before removing equipment', async () => {
        const world = new World();
        world.sideReady = false;
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(world.deposits).toBe(0);
        expect(world.worn.length).toBe(2);
    });

    test.each([431, 723, 724, 725, 726])('refuses travel with fragile quest object %i', async id => {
        const world = new World();
        world.pack.push(item(id, 'Quest object'));
        const reset = new QuestBankReset(null, world);
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.reason).toMatch(/rum|bowl/i);
        expect(world.travel).toBe(0);
        expect(reset.pending).toBe(false);
    });

    test('refuses a bank walk out of a quest pocket without a safe exit', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.tick(moduleFor({ resumeAt: () => true }), snapshot(), log)).toBe(false);
        expect(reset.reason).toMatch(/exit/i);
        expect(world.travel).toBe(0);
    });

    test('does not treat a successful recovery action as proof that the quest pocket was exited', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ resumeAt: () => true, recover: () => ({ kind: 'custom', name: 'rescue', run: async () => true }) });
        expect(await reset.tick(module, snapshot(), log)).toBe(false);
        expect(world.travel).toBe(0);
    });

    test('runs an explicit exit before attempting any bank travel', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ resumeAt: tile => tile.x === 3200, exit: async () => { world.position.x = 3201; return true; } });
        expect(await reset.tick(module, snapshot(), log)).toBe(true);
        expect(world.position.x).toBe(3201);
    });

    test('does not run an end-of-quest exit when preparing an unstarted quest in the open', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ exit: async () => { throw new Error('end-of-quest exit'); } });
        expect(await reset.prepare(module, { ...snapshot(), journal: 'notStarted' }, log)).toBe(true);
    });

    test('does not run an end-of-quest exit for an in-progress quest on the surface', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ exit: async () => { throw new Error('end-of-quest exit'); } });
        expect(await reset.prepare(module, snapshot(), log)).toBe(true);
    });

    test('verifies an exit actually left the protected quest area', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor({ resumeAt: () => true, exit: async () => true }), snapshot(), log)).toBe(false);
        expect(world.travel).toBe(0);
        expect(reset.pending).toBe(false);
    });

    test('does not repeat quest exits after a partial bank reset', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        world.position.z = 9600;
        let exits = 0;
        const module = moduleFor({ exit: async () => ++exits === 1 });
        world.refuseUnequip = true;
        expect(await reset.prepare(module, snapshot(), log)).toBe(false);
        world.refuseUnequip = false;
        expect(await reset.tick(module, snapshot(), log)).toBe(true);
        expect(world.pack.map(item => item.id)).toEqual([779, 780, 605]);
    });

    test('marks combat, a missing snapshot and a missing tile as refusals that clear, and a permanent one as not', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        world.combat = true;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.refusal).toBe('combat');
        world.combat = false;
        world.inventory = (() => null) as unknown as typeof world.inventory;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.refusal).toBe('snapshot');
        world.inventory = () => world.pack;
        world.tile = (() => null) as unknown as typeof world.tile;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.refusal).toBe('tile');
        world.tile = () => world.position;
        world.pack.push(item(431, 'Karamja rum'));
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.refusal).toBeNull();
        world.pack.pop();
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        world.combat = true;
        expect(await reset.restore(log)).toBe(false);
        expect(reset.refusal).toBe('combat');
        world.combat = false;
        expect(await reset.restore(log)).toBe(true);
        expect(reset.refusal).toBeNull();
    });

    test('a retreat in combat walks to the bank once and leaves it closed, so the account can still eat', async () => {
        const world = new World();
        world.combat = true;
        const reset = new QuestBankReset(null, world);
        for (let i = 0; i < 3; i++) {
            expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
            expect(await reset.retreat(moduleFor(), log)).toBe('bank');
        }
        expect(world.travel).toBe(1);
        expect(world.open).toBe(false);
        expect(world.deposits).toBe(0);
        world.position = { x: 3300, z: 3200, level: 0 };
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(await reset.retreat(moduleFor(), log)).toBe('bank');
        expect(world.travel).toBe(2);
    });

    test('a bank left open on arrival is closed once the attacker catches up', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.retreat(moduleFor(), log)).toBe('bank');
        expect(world.open).toBe(true);
        world.combat = true;
        expect(await reset.retreat(moduleFor(), log)).toBe('bank');
        expect(world.open).toBe(false);
        expect(world.travel).toBe(1);
    });

    test('has unpacked the account from its first deposit until the loadout is back', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const open = world.openBank.bind(world);
        world.openBank = async () => false;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.pending).toBe(true);
        expect(reset.unpacked).toBe(false);
        world.openBank = open;
        world.refuseUnequip = true;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.banked).toBe(false);
        expect(reset.unpacked).toBe(true);
        world.refuseUnequip = false;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        expect(reset.unpacked).toBe(true);
        expect(await reset.restore(log)).toBe(true);
        expect(reset.unpacked).toBe(false);
    });

    test('a retreat in combat takes the declared exit, and never walks to a bank out of an area without one', async () => {
        const world = new World();
        world.combat = true;
        const inside = (tile: { x: number }): boolean => tile.x === 3200;
        const reset = new QuestBankReset(null, world);
        expect(await reset.retreat(moduleFor({ resumeAt: inside }), log)).toBe('blocked');
        expect(reset.reason).toContain('explicit safe exit');
        expect(reset.refusal).toBeNull();
        expect(world.travel).toBe(0);
        expect(await reset.retreat(moduleFor({ resumeAt: inside, exit: async () => true }), log)).toBe('blocked');
        expect(world.travel).toBe(0);
        expect(await reset.retreat(moduleFor({ resumeAt: inside, exit: async () => { world.position.x = 3201; return true; } }), log)).toBe('bank');
        expect(world.position.x).toBe(3201);
        expect(world.travel).toBe(1);
    });

    test('a retreat in combat carries no fragile quest object off', async () => {
        const world = new World();
        world.combat = true;
        world.pack.push(item(431, 'Karamja rum'));
        const reset = new QuestBankReset(null, world);
        expect(await reset.retreat(moduleFor(), log)).toBe('blocked');
        expect(reset.reason).toContain('Karamja rum');
        expect(world.travel).toBe(0);
    });

    test('a retreat through areas left one at a time is under way until the last of them', async () => {
        const world = new World();
        world.combat = true;
        world.position.z = 3202;
        const module = moduleFor({
            resumeAt: tile => tile.z > 3200,
            recover: tile => tile.z > 3200 ? { kind: 'custom', name: 'leave this area', run: async () => true } : null
        });
        world.runStep = async () => { world.position = { ...world.position, z: world.position.z - 1 }; return true; };
        const reset = new QuestBankReset(null, world);
        expect(await reset.retreat(module, log)).toBe('underway');
        expect(world.travel).toBe(0);
        expect(await reset.retreat(module, log)).toBe('bank');
        expect(world.travel).toBe(1);
    });

    test('a retreat says when the walk to the bank or the way out failed, and waits for a pack not read yet', async () => {
        const world = new World();
        world.combat = true;
        const reset = new QuestBankReset(null, world);
        world.openBank = async () => { world.travel++; return false; };
        expect(await reset.retreat(moduleFor(), log)).toBe('walkFailed');
        expect(world.travel).toBe(1);
        expect(await reset.retreat(moduleFor({ resumeAt: () => true, exit: async () => false }), log)).toBe('exitFailed');
        world.runStep = async () => false;
        expect(await reset.retreat(moduleFor({ recover: () => ({ kind: 'custom', name: 'climb out', run: async () => false }) }), log)).toBe('exitFailed');
        world.inventory = (() => null) as unknown as typeof world.inventory;
        expect(await reset.retreat(moduleFor(), log)).toBe('underway');
        expect(world.travel).toBe(1);
    });

    test('a retreat while the loadout is banked goes straight to the bank, not out by the quest exit', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ exit: async () => { throw new Error('end-of-quest exit'); } });
        expect(await reset.prepare(module, snapshot(), log)).toBe(true);
        world.combat = true;
        world.position = { x: 3200, z: 9600, level: 0 };
        const before = world.travel;
        expect(await reset.retreat(module, log)).toBe('bank');
        expect(world.travel).toBe(before + 1);
    });

    test('propagates cancellation and retains restoration state', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const abort = new Error('Aborted');
        world.depositAll = async () => { throw abort; };
        await expect(reset.prepare(moduleFor(), snapshot(), log)).rejects.toBe(abort);
        expect(reset.pending).toBe(true);
    });
});
