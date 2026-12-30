import { foodCount } from '../../../../combat/food.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import type { Npc } from '../../../../model/Npc.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { SV_ITEM, SV_LOC, SV_NPC, SV_TILE, inDolmenRoom, type ShiloArea } from './areas.js';
import { findSceneTarget, driveChoice, heldId, here, locNear, promptLoc, settleScene, useOnLoc } from './scene.js';
import { foodNames } from './supplies.js';

/** The doors hide themselves again about 50 ticks after the trees are searched. */
function carvedDoors(): ReturnType<typeof locNear> {
    return locNear(SV_LOC.CARVED_DOORS, 'Search', 10) ?? locNear(SV_LOC.CARVED_DOORS, 'Open', 10);
}

function hillsideEntrance(): ReturnType<typeof locNear> {
    return locNear(SV_LOC.HILLSIDE_ENTRANCE, 'Enter', 10);
}

async function revealDoors(log: (m: string) => void): Promise<boolean> {
    if (carvedDoors() || hillsideEntrance()) {
        return true;
    }
    return promptLoc(
        {
            name: SV_LOC.PALM_TREE,
            op: 'Search',
            near: SV_TILE.PALM_TREES,
            expect: () => carvedDoors() !== null || hillsideEntrance() !== null,
            expectMs: 10_000
        },
        log
    );
}

export type HillDoorMove = 'ready' | 'showTrees' | 'shutOpen' | 'waitOpen';

// Why: the carved doors are shared by every player, and another player's bone key leaves the entrance open until a hide queue or an Enter below stage 10 (`enter_rash_tomb`) shuts it.

/** What the hill's doors want before their Search or the bone key: `closed` is a carved door in view, `open` the entrance. */
export function hillDoorMove(closed: boolean, open: boolean, belowKeyStage: boolean): HillDoorMove {
    if (closed) return 'ready';
    if (open) return belowKeyStage ? 'shutOpen' : 'waitOpen';
    return 'showTrees';
}

const DOOR_TRIES = 4;

function closedDoors(): ReturnType<typeof locNear> {
    return locNear(SV_LOC.CARVED_DOORS, 'Search', 10);
}

/** Bring the hill's doors to their closed state below stage 10, where the Search and the bone key both want them. */
async function closeHillDoors(log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < DOOR_TRIES; attempt++) {
        const move = hillDoorMove(closedDoors() !== null, hillsideEntrance() !== null, true);
        if (move === 'ready') {
            return true;
        }
        if (move === 'shutOpen') {
            log("the hillside entrance stands open from another player's key; entering it hides the doors again");
            const entrance = hillsideEntrance();
            if (entrance && (await entrance.interact('Enter'))) {
                await Execution.delayUntil(() => hillsideEntrance() === null, 6000);
            }
            continue;
        }
        await promptLoc(
            {
                name: SV_LOC.PALM_TREE,
                op: 'Search',
                near: SV_TILE.PALM_TREES,
                expect: () => closedDoors() !== null || hillsideEntrance() !== null,
                expectMs: 10_000
            },
            log
        );
    }
    return closedDoors() !== null;
}

// Why: searching the doors teaches the bone lock, and the engine only records it at stage `entered_tomb_bervirius`, so this runs after the Bervirius dolmen and before the key is cut.

/** Search the carved doors to learn the bone lock. */
export async function searchCarvedDoors(log: (m: string) => void): Promise<boolean> {
    if (!(await closeHillDoors(log))) {
        log('the carved doors never showed closed');
        return false;
    }
    if (!(await Traversal.walkResilient(SV_TILE.CARVED_DOORS, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    const doors = await findSceneTarget(() => locNear(SV_LOC.CARVED_DOORS, 'Search', 10));
    if (!doors) {
        log('the carved doors closed again before they could be searched');
        return false;
    }
    if (!(await doors.interact('Search'))) {
        return false;
    }
    // The bit lands with the message box and nothing else changes, so the next journal read confirms it.
    if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 8000))) {
        return false;
    }
    return driveChoice([], log);
}

// Why: below stage 10 an open entrance is another player's key, and only the key used on the closed doors moves this account's stage.

/** Use the bone key on the closed carved doors. */
export async function unlockCarvedDoors(log: (m: string) => void): Promise<boolean> {
    if (!(await closeHillDoors(log))) {
        log('the carved doors never showed closed');
        return false;
    }
    return useOnLoc(
        SV_ITEM.BONE_KEY.id,
        { name: SV_LOC.CARVED_DOORS, near: SV_TILE.CARVED_DOORS },
        [],
        () => hillsideEntrance() !== null,
        log
    );
}

/** Bites the way back out of the tomb wants, checked again at the door. */
const TOMB_DOOR_BITES = 3;

function foodBitesHeld(): number {
    const food = new Set(foodNames().map(name => name.toLowerCase()));
    return Inventory.items().filter(item => item.name !== null && food.has(item.name.toLowerCase())).reduce((n, item) => n + item.count, 0);
}

export async function enterRashTomb(log: (m: string) => void): Promise<boolean> {
    if (here() !== 'karamja') {
        return true;
    }
    const bites = foodBitesHeld();
    if (bites < TOMB_DOOR_BITES) {
        log(`not entering Rashiliyia's tomb with ${bites} bites of food (${TOMB_DOOR_BITES} wanted for the way back out)`);
        return false;
    }
    if (!(await revealDoors(log))) {
        return false;
    }
    // Why: After using the bone key, the doors switch to plain Open but may be shut again after restart.
    if (!hillsideEntrance()) {
        const shut = locNear(SV_LOC.CARVED_DOORS, 'Open', 10);
        if (shut && (await shut.interact('Open'))) {
            await Execution.delayUntil(() => hillsideEntrance() !== null, 10_000);
        }
    }
    const ok = await promptLoc(
        {
            name: SV_LOC.HILLSIDE_ENTRANCE,
            op: 'Enter',
            near: SV_TILE.CARVED_DOORS,
            expect: () => here() === 'rashEntry'
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

/** `zq_open_tombexit` refuses anyone carrying the bone key; the key has to be used on the door instead. */
export async function leaveRashTomb(log: (m: string) => void): Promise<boolean> {
    if (here() !== 'rashEntry') {
        return true;
    }
    if (heldId(SV_ITEM.BONE_KEY.id) === 0) {
        const ok = await promptLoc(
            {
                name: SV_LOC.TOMB_EXIT,
                op: 'Open',
                near: SV_TILE.TOMB_EXIT,
                expect: () => here() !== 'rashEntry'
            },
            log
        );
        if (ok) {
            await settleScene();
        }
        return ok;
    }
    const ok = await useOnLoc(
        SV_ITEM.BONE_KEY.id,
        { name: SV_LOC.TOMB_EXIT, near: SV_TILE.TOMB_EXIT },
        [],
        () => here() !== 'rashEntry',
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

// Why: the gate teleports across itself in either direction, so both crossings are the same click; southbound it summons Rashiliyia for anyone without the Beads of the Dead worn.

/** Cross the tomb gate in the named direction. */
export async function passGate(dir: 'in' | 'out', log: (m: string) => void): Promise<boolean> {
    const want: ShiloArea = dir === 'in' ? 'rashLedge' : 'rashEntry';
    const finished = () => {
        const area = here();
        return area === want || (dir === 'out' && area === 'rashInner');
    };
    if (finished()) return here() === want;
    if (dir === 'in' && !Equipment.contains(SV_ITEM.DEAD_BEADS.name)) {
        log('the Beads of the Dead are not worn — the gate would summon Rashiliyia');
        return false;
    }
    const gate = locNear(SV_LOC.ANCIENT_GATE, 'Open', 12);
    const ok = gate
        ? await gate.interact('Open') && await Execution.delayUntil(finished, 15_000)
        : await promptLoc({ name: SV_LOC.ANCIENT_GATE, op: 'Open', near: SV_TILE.ANCIENT_GATE, expect: finished }, log);
    if (!ok || here() !== want) return false;
    await settleScene();
    return true;
}

/** The rocks are clicked from wherever the gate dropped us; the ledge is unwalkable in the baked pack. */
export async function climbRashRocks(dir: 'down' | 'up', log: (m: string) => void): Promise<boolean> {
    const want: ShiloArea = dir === 'down' ? 'rashInner' : 'rashLedge';
    if (here() === want) {
        return true;
    }
    for (let attempt = 0; attempt < ROCK_TRIES; attempt++) {
        if (attempt > 0 && !climbAgain(Skills.effective('hitpoints'), Skills.level('hitpoints'))) {
            log(`the rocks threw us off ${attempt} times; not climbing again at ${Skills.effective('hitpoints')} hitpoints`);
            return false;
        }
        const rocks = locNear(SV_LOC.RASH_ROCKS, 'Climb', 8);
        if (!rocks) {
            log(`no climbable rocks in range going ${dir}`);
            return false;
        }
        if (!(await rocks.interact('Climb'))) {
            return false;
        }
        if (await Execution.delayUntil(() => here() === want, 20_000)) {
            await settleScene();
            return true;
        }
        log(`the rocks did not take us ${dir} (try ${attempt + 1} of ${ROCK_TRIES})`);
    }
    return false;
}

// Why: the rocks roll Agility and a fall costs hitpoints, so one fall is not the end of the way out while over a third of them are left.
const ROCK_TRIES = 4;

/** Whether another climb is worth its fall. */
export function climbAgain(hp: number, maxHp: number): boolean {
    return maxHp > 0 && hp * 3 > maxHp;
}

/** 3 plain bones, one recess at a time; the third opens the doors and pushes you through. */
export async function placeBone(log: (m: string) => void): Promise<boolean> {
    if (heldId(SV_ITEM.BONES.id) === 0) {
        log('no bones left for the door recesses');
        return false;
    }
    const before = heldId(SV_ITEM.BONES.id);
    return useOnLoc(
        SV_ITEM.BONES.id,
        { name: SV_LOC.TOMB_DOORS, near: SV_TILE.TOMB_DOORS },
        [],
        () => heldId(SV_ITEM.BONES.id) < before,
        log
    );
}

// Why: the skeletal doors revert to closed 3 ticks after a crossing and are excluded from the door bake, so every trip through is another `Open`, which teleports.

/** Cross the skeletal doors in the named direction. */
async function crossTombDoors(dir: 'north' | 'south', log: (m: string) => void): Promise<boolean> {
    const want = dir === 'north';
    const there = (): boolean => inDolmenRoom(Game.tile()) === want;
    if (there()) {
        return true;
    }
    const stand = want ? SV_TILE.TOMB_DOORS : SV_TILE.TOMB_DOORS_INSIDE;
    if (!(await Traversal.walkResilient(stand, { radius: 2, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    const doors = await findSceneTarget(() => locNear(SV_LOC.TOMB_DOORS, 'Open', 8));
    if (!doors) {
        log(`no skeletal doors in range to cross ${dir}`);
        return false;
    }
    if (!(await doors.interact('Open'))) {
        return false;
    }
    const ok = await Execution.delayUntil(there, 15_000);
    if (ok) {
        await settleScene();
    }
    return ok;
}

// Why: nothing but the skeletal doors connects the dolmen room to the rest of the tomb, so leaving is doors, east to the climbing rocks, then up.

/** Walk out of the dolmen chamber. */
export async function leaveTombChamber(log: (m: string) => void): Promise<boolean> {
    if (here() !== 'rashInner') {
        return true;
    }
    if (!(await crossTombDoors('south', log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(SV_TILE.RASH_ROCKS_BOTTOM, { radius: 2, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    return climbRashRocks('up', log);
}

const FIGHT_MS = 240_000;
export const TOMB_LOW_HP = 0.6;

// Why: searching the dolmen summons the next Nazastarool or, once all 3 are down, yields the remains; one step covers both since the journal can claim kills the engine has reset.

/** Search the dolmen, fighting whatever it summons. */
export async function workTheDolmen(log: (m: string) => void): Promise<boolean> {
    if (heldId(SV_ITEM.RASH_CORPSE.id) > 0) {
        return true;
    }
    const boss = ownNazastarool;
    if (boss()) {
        return fightNazastarool(log);
    }
    if (!(await crossTombDoors('north', log))) {
        return false;
    }
    const searched = await promptLoc(
        {
            name: SV_LOC.RASH_DOLMEN,
            op: 'Search',
            near: SV_TILE.RASH_DOLMEN,
            expect: () => heldId(SV_ITEM.RASH_CORPSE.id) > 0 || boss() !== null,
            // The summon is delayed 5 to 8 ticks.
            expectMs: 20_000
        },
        log
    );
    if (!searched) {
        return false;
    }
    if (heldId(SV_ITEM.RASH_CORPSE.id) > 0) {
        return true;
    }
    return fightNazastarool(log);
}

function needsRetreat(): boolean {
    const items = Inventory.items();
    return !foodNames().some(name => foodCount(items, name) > 0);
}

export interface NazaView {
    index: number;
    targetsMe: boolean;
}

// Why: each dolmen search adds a form for that player alone (`summon_nazastarool`: playerface), and the tomb is single-way, so another player's form only refuses the attack.

/** The form this account summoned: one facing it that has not refused it; null means search the dolmen for our own. */
export function pickOwnNazastarool(forms: readonly NazaView[], refused: ReadonlySet<number>): number | null {
    return forms.find(form => form.targetsMe && !refused.has(form.index))?.index ?? null;
}

const REFUSED_HOLD_MS = 60_000;
const refusedForms = new Map<number, number>();
const TAKEN = /someone else is fighting that/i;

function refusedNow(): Set<number> {
    const now = performance.now();
    for (const [index, until] of refusedForms) {
        if (until <= now) refusedForms.delete(index);
    }
    return new Set(refusedForms.keys());
}

function ownNazastarool(): Npc | null {
    const forms = Npcs.query().name(SV_NPC.NAZASTAROOL).action('Attack').within(14).results();
    const pick = pickOwnNazastarool(forms.map(n => ({ index: n.index, targetsMe: n.targetsMe() })), refusedNow());
    return forms.find(n => n.index === pick) ?? null;
}

async function fightNazastarool(log: (m: string) => void): Promise<boolean> {
    const deadline = performance.now() + FIGHT_MS;
    while (performance.now() < deadline) {
        const target = ownNazastarool();
        if (!target) {
            return true;
        }
        await Sustain.run();
        if (needsRetreat()) {
            log('leaving Nazastarool to restock food');
            if (Game.autoRetaliateOn()) Game.setAutoRetaliate(false);
            await leaveTombChamber(log);
            return false;
        }
        if (!Game.inCombat()) {
            const mark = GameMessages.mark();
            await target.interact('Attack');
            await Execution.delayUntil(() => Game.inCombat() || GameMessages.sawSince(mark, TAKEN), 5000);
            if (GameMessages.sawSince(mark, TAKEN)) {
                log("another player's Nazastarool refused the attack; leaving it to them");
                refusedForms.set(target.index, performance.now() + REFUSED_HOLD_MS);
                return false;
            }
        }
        await Execution.delayTicks(2);
    }
    log('Nazastarool outlasted the fight budget');
    return false;
}
