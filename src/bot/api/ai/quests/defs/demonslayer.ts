import { customStep, journalStep, talkTo, waitStep } from '../engine/questSteps.js';
import { fightFromCover } from '../coverFight.js';
import { findSceneTarget } from '../exec/prompts.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { COVERS } from '../fight/covers.js';
import { stillShooting } from '../fight/style.js';
import { STRIKE_RUNES, strikesFor } from '../strike.js';
import type { DangerZoneRect } from '../../../../event/webwalk/data/dangerZones.js';
import { Execution } from '../../../execution/Execution.js';
import { GameMessages } from '../../../chatbox/gameMessages.js';
import { Game } from '../../../game/Game.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { GroundItems, type GroundItem } from '../../../grounditems/GroundItems.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs, type Npc } from '../../../npcs/Npcs.js';
import { Reach } from '../../../walking/Reach.js';
import { Traversal } from '../../../walking/Traversal.js';
import Tile from '../../../../geometry/Tile.js';
import { afterDialogueAction, gotoNpc, isUnderground, talkThrough, type NpcStop } from '../exec/primitives.js';
import { executeStep } from '../exec/steps.js';
import { buyOrWait } from '../engine/provisioning.js';
import { bankedId, hasName as has, wornName as worn } from '../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../engine/types.js';
import { questRecord } from '../data/quests.js';

const TRAIBORN_KEY_ID = 2399;
const ROVIN_KEY_ID = 2400;
const DRAIN_KEY_ID = 2401;
const BUCKET_ID = 1925;

const GYPSY: NpcStop = { npc: 'Gypsy', anchor: new Tile(3203, 3424, 0), leash: 6, prefer: [
    'Ok, here you go.',
    'Very interesting. What does that Aaargh bit mean?',
    "Who's Delrith?",
    "Okay, where is he? I'll kill him for you!",
    'Where can I find Silverlight?',
    "Okay, thanks. I'll do my best to stop the demon."
] };
const PRYSIN: NpcStop = { npc: 'Sir Prysin', anchor: new Tile(3205, 3473, 0), leash: 6, prefer: [
    'Gypsy Aris said I should come and talk to you.',
    'I need to find Silverlight.',
    "He's back and unfortunately I've got to deal with him.",
    'So give me the keys!',
    'Where does the wizard live?',
    "Well I'd better go key hunting.",
    "I'm still looking."
] };
const ROVIN: NpcStop = { npc: 'Captain Rovin', anchor: new Tile(3204, 3496, 2), leash: 6, prefer: ['Yes I know, but this is important.', "There's a demon who wants to invade this city."] };
const TRAIBORN: NpcStop = { npc: 'Traiborn', anchor: new Tile(3112, 3162, 1), leash: 2, prefer: ['I need to get a key given to you by Sir Prysin.', 'have you got any keys knocking around', "I'll get the bones for you"] };
const WIZ_INSIDE_STAND = new Tile(3105, 3160, 0);

const DRAIN_TILE = new Tile(3225, 3495, 0);
const SINK_TILE = new Tile(3224, 3494, 0);
const MANHOLE_TILE = new Tile(3237, 3458, 0);
const SEWER_LAND = new Tile(3237, 9858, 0);
const SEWER_KEY = new Tile(3225, 9897, 0);
const DELRITH_TILE = new Tile(3229, 3369, 0);
const GOBLIN_ANCHOR = new Tile(3144, 3231, 0);
const WIZ_L1_STAND = new Tile(3105, 3160, 1);
const VARROCK_GENERAL = { npc: 'Shop keeper', anchor: new Tile(3218, 3414, 0) };

const INCANTATION = 'Aber Camerinthum Purchai Gabindo';

// Why: the stone circle is single-way combat and both bearded dark wizards (level 20) hunt combat 40 and under from every tile beside Delrith; while one casts, `player_in_combat_check` refuses the attack.
// Why: 42 leaves a point for a combat level read one off the server's.
const BESIDE_MIN_COMBAT = 42;
// Why: the young dark wizards (level 7) hunt combat 14 and under, and they wander over the ground north-east of the circle that the bearded ones do not see.
const DEMON_MIN_COMBAT = 16;
const UNDER_ATTACK = /I'm already under attack/i;
const UNDER_ATTACK_LIMIT = 2;

const DELRITH_SHOT = [{ npc: COVERS.delrith.ids[0], castTicks: 6 }];
const SHOT_GUARD_TICKS = 900;
const AROUND = { attempts: 3, timeoutMs: 180_000 } as const;
const WIZARD_WANDER = 3;
const WIZARD_HUNT = 5;
/** Every tile a bearded dark wizard may see an account on, round each one's spawn. */
export const WIZARD_SIGHT: readonly DangerZoneRect[] = [new Tile(3225, 3374, 0), new Tile(3230, 3365, 0)].map(({ x, z, level }) => {
    const reach = WIZARD_WANDER + WIZARD_HUNT;
    return { minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach, level };
});
/** Past the ten tiles from its spawn over which a dark wizard keeps casting. */
export const LET_GO = new Tile(3242, 3377, 0);
/** Ticks after an npc's last blow until single combat lets another be attacked. */
const COMBAT_LOCK = 8;

const BONES_NEEDED = 25;
const BONES_ID = 526;
const GOBLIN_ID = 100;
const GOBLIN_RADIUS = 20;

const heldId = (id: number): boolean => Inventory.items().some(i => i.id === id);

function fillBucket(snap: QuestSnapshot): QuestStep {
    if (has(snap, 'bucket')) {
        return { kind: 'useOn', item: 'Bucket', targetKind: 'loc', target: 'Sink', anchor: SINK_TILE, product: 'Bucket of water' };
    }
    return buyOrWait(snap, { kind: 'buy', item: 'Bucket', qty: 1, shop: VARROCK_GENERAL, estGp: 15 });
}

function nearbyBones(): GroundItem | null {
    return GroundItems.query()
        .name('Bones')
        .where(item => item.id === BONES_ID)
        .within(GOBLIN_RADIUS)
        .nearest();
}

function idleGoblin(): Npc | null {
    return Npcs.query()
        .name('Goblin')
        .action('Attack')
        .where(n => n.id === GOBLIN_ID && !n.inCombat && !n.targetsAnotherPlayer())
        .within(GOBLIN_RADIUS)
        .nearest();
}

async function grindGoblins(log: (m: string) => void): Promise<boolean> {
    if (Inventory.count('Bones') >= BONES_NEEDED) {
        return true;
    }
    if (Game.inCombat()) {
        await Execution.delayTicks(2);
        return false;
    }
    const drop = nearbyBones();
    if (drop) {
        const before = Inventory.count('Bones');
        if (!(await drop.interact('Take'))) {
            return false;
        }
        await Execution.delayUntil(() => Inventory.count('Bones') > before, 6000);
        return false;
    }
    const goblin = idleGoblin();
    if (!goblin) {
        if (await Traversal.walkResilient(GOBLIN_ANCHOR, { radius: 3, attempts: 3, timeoutMs: 90_000, log })) {
            await Execution.delayUntilTicks(() => EventSignal.pending() || Game.inCombat() || nearbyBones() !== null || idleGoblin() !== null, 10);
        }
        return false;
    }
    if (!(await goblin.interact('Attack'))) {
        return false;
    }
    await Execution.delayUntil(() => Game.inCombat() || !goblin.valid(), 5000);
    await Execution.delayUntil(() => !goblin.valid(), 30_000);
    return false;
}

async function drainLeg(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here === null) {
        return false;
    }

    if (isUnderground(here)) {
        if (!heldId(DRAIN_KEY_ID)) {
            if (!(await Traversal.walkResilient(SEWER_KEY, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
                return false;
            }
            const key = GroundItems.query().name('Key').where(g => g.id === DRAIN_KEY_ID).within(10).nearest()
                ?? GroundItems.query().name('Key').within(10).nearest();
            if (key) {
                await key.interact('Take');
                await Execution.delayUntil(() => heldId(DRAIN_KEY_ID), 6000);
            } else {
                log('drainLeg: no "Key" on the sewer floor — despawned? climbing out to re-pour');
            }
        }
        if (!(await Traversal.walkResilient(SEWER_LAND, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
            return false;
        }
        const up = Locs.query().action('Climb-up').within(8).nearest()
            ?? Locs.query().action('Climb up').within(8).nearest()
            ?? Locs.query().name('Manhole').within(8).nearest();
        if (!up) {
            log('drainLeg: LIVE-VERIFY — no Climb-up/Manhole at the sewer landing (3237,9858); confirm the Varrock-sewer exit');
            return false;
        }
        const op = up.actions().find(a => /climb.?up/i.test(a)) ?? up.actions()[0];
        if (op) { await up.interact(op); }
        await Execution.delayUntil(() => { const t = Game.tile(); return t !== null && !isUnderground(t); }, 12_000);
        return false;
    }

    if (heldId(DRAIN_KEY_ID)) {
        return true;
    }
    if (Inventory.contains('Bucket of water')) {
        if (!(await Traversal.walkResilient(DRAIN_TILE, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
            return false;
        }
        const drain = Locs.query().name('Drain').within(8).nearest();
        const bucket = Inventory.first('Bucket of water');
        if (drain && bucket) {
            await bucket.useOn(drain);
            await Execution.delayUntil(() => !Inventory.contains('Bucket of water'), 6000);
        }
        if (!(await Traversal.walkResilient(MANHOLE_TILE, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
            return false;
        }
        const closed = Locs.query().name('Manhole').action('Open').within(6).nearest();
        if (closed) {
            await closed.interact('Open');
        }
        const open = await findSceneTarget(() => Locs.query().name('Manhole').action('Climb down').within(6).nearest(), closed ? 2 : 0);
        if (open) {
            await open.interact('Climb down');
            await Execution.delayUntil(() => { const t = Game.tile(); return t !== null && isUnderground(t); }, 12_000);
        } else {
            log('drainLeg: no open Manhole to Climb down — retrying the Open next pass');
        }
        return false;
    }
    if (Inventory.contains('Bucket')) {
        if (!(await Traversal.walkResilient(SINK_TILE, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
            return false;
        }
        const sink = Locs.query().name('Sink').within(8).nearest();
        const bucket = Inventory.first('Bucket');
        if (sink && bucket) {
            await bucket.useOn(sink);
            await Execution.delayUntil(() => Inventory.contains('Bucket of water'), 6000);
        }
        return false;
    }
    await executeStep({ kind: 'buy', item: 'Bucket', qty: 1, shop: VARROCK_GENERAL, estGp: 15 }, [], log);
    return false;
}

async function keyHunt(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here === null) {
        return false;
    }
    if (isUnderground(here)) {
        return drainLeg(log);
    }

    const hasRovin = heldId(ROVIN_KEY_ID);
    const hasTraiborn = heldId(TRAIBORN_KEY_ID);
    const hasDrain = heldId(DRAIN_KEY_ID);

    if (hasRovin && hasTraiborn && hasDrain) {
        if (!(await gotoNpc(PRYSIN, [], log))) { return false; }
        await talkThrough('Sir Prysin', PRYSIN.prefer, log);
        return Execution.delayUntil(() => Inventory.contains('Silverlight'), 6000);
    }

    if (!hasRovin && !hasTraiborn && !hasDrain) {
        if (!(await gotoNpc(PRYSIN, [], log))) { return false; }
        await talkThrough('Sir Prysin', PRYSIN.prefer, log);
    }

    if (!hasRovin) {
        if (!(await gotoNpc(ROVIN, [], log))) { return false; }
        await talkThrough('Captain Rovin', ROVIN.prefer, log);
        return Execution.delayUntil(() => heldId(ROVIN_KEY_ID), 6000);
    }

    if (!hasTraiborn) {
        const level = Game.tile()?.level ?? 0;
        const bones = Inventory.count('Bones');

        if (bones < BONES_NEEDED && !(bones > 0 && Inventory.isFull())) {
            if (level === 1) {
                await Reach.locOp({
                    name: 'Staircase', op: 'Climb-down', near: WIZ_L1_STAND,
                    expect: () => (Game.tile()?.level ?? 0) === 0, log
                });
                return false;
            }
            return grindGoblins(log);
        }

        if (level !== 1) {
            const climbed = await Reach.locOp({
                name: 'Staircase',
                op: 'Climb-up',
                near: WIZ_INSIDE_STAND,
                expect: () => (Game.tile()?.level ?? 0) >= 1,
                log
            });
            if (climbed === 'unreachable') {
                log('demon: tower staircase unreachable — re-entering to re-plan');
            }
            return false;
        }
        if ((await Reach.npcDialog({ name: 'Traiborn', near: TRAIBORN.anchor, log })) !== 'done') {
            return false;
        }
        const beforeHand = Inventory.count('Bones');
        await talkThrough('Traiborn', TRAIBORN.prefer, log);
        if (await Execution.delayUntilTicks(() => Inventory.count('Bones') < beforeHand || ChatDialog.isOpen(), 2)) {
            let lastBones = Inventory.count('Bones');
            let settled = 0;
            for (let i = 0; i < 60 && !heldId(TRAIBORN_KEY_ID); i++) {
                if (ChatDialog.canContinue()) { await ChatDialog.continue(); }
                await Execution.delayTicks(1);
                const now = Inventory.count('Bones');
                settled = (!ChatDialog.isOpen() && now === lastBones) ? settled + 1 : 0;
                lastBones = now;
                if (settled >= 8) { break; }
            }
        }
        return false;
    }

    if (!hasDrain) {
        return drainLeg(log);
    }
    return false;
}

/** Why the dark wizards would keep this account from Delrith; null when they skip it or the level is unread. */
export function demonHuntShortfall(snap: QuestSnapshot): string | null {
    const level = snap.combatLevel ?? 0;
    return level > 0 && level < DEMON_MIN_COMBAT
        ? `combat ${level} is under ${DEMON_MIN_COMBAT}: the stone circle's young dark wizards hunt 14 and under, and single combat refuses Delrith while one casts`
        : null;
}

/** Whether the account shoots Delrith from out of the bearded dark wizards' sight; up to 40 they hunt it beside him. */
const shootsDelrith = (snap: QuestSnapshot): boolean => (snap.combatLevel ?? 0) > 0 && snap.combatLevel! < BESIDE_MIN_COMBAT;

const talking = (): boolean => ChatDialog.canContinue() || ChatDialog.options().length > 0;

async function shootDelrith(log: (m: string) => void): Promise<boolean> {
    const mark = GameMessages.mark();
    if (!talking()) {
        const cover = COVERS.delrith;
        if (!(await Traversal.walkResilient(cover.stands[0], { radius: 0, avoidZones: WIZARD_SIGHT, ...AROUND, log }))) return false;
        const hunted = (): boolean => GameMessages.sawSince(mark, UNDER_ATTACK);
        const down = await fightFromCover({ what: 'Delrith', cover, guard: SHOT_GUARD_TICKS, stop: hunted, log });
        if (hunted()) {
            log('shootDelrith: a dark wizard holds the single-combat lock, stepping out of its reach');
            await Traversal.walkResilient(LET_GO, { radius: 1, avoidZones: WIZARD_SIGHT, ...AROUND, log });
            await Execution.delayTicks(COMBAT_LOCK);
        }
        if (!down) return false;
    }
    return driveIncantation(log, mark, false);
}

async function fightDelrith(log: (m: string) => void): Promise<boolean> {
    if (!Equipment.contains('Silverlight')) {
        if (Inventory.contains('Silverlight')) { await Equipment.equip('Silverlight'); }
        return false;
    }
    const mark = GameMessages.mark();
    if (!talking()) {
        if (!(await Traversal.walkResilient(DELRITH_TILE, { radius: 4, attempts: 3, timeoutMs: 90_000, log }))) {
            return false;
        }
        const delrith = Npcs.query().name('Delrith').action('Attack').within(12).nearest();
        if (delrith) {
            await delrith.interact('Attack');
        } else if (Npcs.query().name('Weakened Delrith').within(12).nearest() === null) {
            log('fightDelrith: no Delrith at the stone circle (3229,3369) — LIVE-VERIFY the spawn');
            return false;
        }
    }
    return driveIncantation(log, mark, true);
}

async function driveIncantation(log: (m: string) => void, since: number, beside: boolean): Promise<boolean> {
    const deadline = performance.now() + 60_000;
    let mark = since;
    let refused = 0;
    while (performance.now() < deadline) {
        if (GameMessages.sawSince(mark, UNDER_ATTACK)) {
            mark = GameMessages.mark();
            if (++refused >= UNDER_ATTACK_LIMIT) {
                log('fightDelrith: refused twice as already under attack; another monster holds the single-combat lock, leaving the circle');
                return false;
            }
        }
        if (Quests.status('Demon Slayer') === 'complete') {
            return true;
        }
        const opts = ChatDialog.options();
        if (opts.length > 0) {
            const inc = opts.find(o => o.toLowerCase().includes(INCANTATION.toLowerCase()));
            await afterDialogueAction(await ChatDialog.chooseOption(inc ?? opts[opts.length - 1]), 1);
            continue;
        }
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        if (beside && !Game.inCombat()) {
            const d = Npcs.query().name('Delrith').action('Attack').within(12).nearest();
            if (d) {
                await d.interact('Attack');
                await Execution.delayUntil(() => Game.inCombat() || ChatDialog.canContinue() || ChatDialog.options().length > 0, 5000);
                continue;
            }
        }
        await Execution.delayTicks(2);
    }
    return Quests.status('Demon Slayer') === 'complete';
}

const TOOLS = ['key', 'silverlight', 'bucket', 'bones', 'coins', ...STRIKE_RUNES];

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    const hunted = demonHuntShortfall(snap);
    const underground = snap.tile && isUnderground(snap.tile);
    if (hunted && !underground) { return { ...waitStep(hunted), minCombat: DEMON_MIN_COMBAT }; }
    if (snap.journal === 'notStarted') { return talkTo(GYPSY); }

    if (worn(snap, 'Silverlight')) {
        if (!shootsDelrith(snap)) { return customStep('fight Delrith', fightDelrith); }
        // Why: Delrith takes damage while Silverlight is wielded and no staff can be held beside it, so the pack pays for every rune.
        const runes = stillShooting(snap, COVERS.delrith) ? null : strikesFor(snap, DELRITH_SHOT, TOOLS, ['Silverlight']);
        return runes ?? customStep('shoot Delrith', shootDelrith);
    }
    if (has(snap, 'Silverlight')) { return { kind: 'equip', item: 'Silverlight' }; }

    const ids = snap.invIds;
    const room = snap.freeSlots ?? 28;
    const hasRovin = (ids?.get(ROVIN_KEY_ID) ?? 0) > 0;
    const hasTraiborn = (ids?.get(TRAIBORN_KEY_ID) ?? 0) > 0;
    if (!underground && hasRovin && hasTraiborn && ids && !ids.has(DRAIN_KEY_ID)) {
        const bucket = has(snap, 'Bucket') || has(snap, 'Bucket of water');
        const slots = bucket ? 1 : 2;
        if (room < slots && (ids.get(BONES_ID) ?? 0) > 0) {
            return { kind: 'deposit', keep: [], keepIds: [...ids.keys()].filter(id => id !== BONES_ID) };
        }
        if (!bucket && room >= slots && bankedId(snap, BUCKET_ID) > 0) {
            return { kind: 'withdraw', items: [{ name: 'Bucket', id: BUCKET_ID, qty: 1 }] };
        }
    }

    if (hasRovin && !hasTraiborn) {
        const missing = BONES_NEEDED - (ids?.get(BONES_ID) ?? snap.inv.get('bones') ?? 0);
        if (missing > 0 && room > 0) {
            if (!snap.bankKnown) { return { kind: 'scanBank' }; }
            const banked = snap.bankIds?.get(BONES_ID) ?? snap.bank?.get('bones') ?? 0;
            const qty = Math.min(missing, banked, room);
            if (qty > 0) { return { kind: 'withdraw', items: [{ name: 'Bones', id: BONES_ID, qty }] }; }
        }
    }

    return customStep('key hunt', keyHunt);
}

export const demonslayer: QuestModule = {
    record: questRecord('demon'),
    bank: new Tile(3185, 3440, 0),
    travelArea: tile => TRAIBORN.anchor.distanceTo(tile) <= TRAIBORN.leash ? 'traiborn' : 'unknown',
    grind: ['delrith', 'weakened delrith', 'dark wizard', 'goblin'],
    gather: {
        'bucket of water': fillBucket,
        'bones': () => customStep('grind bones', grindGoblins)
    },
    tools: TOOLS,
    // Why: a wizard's strike with auto-retaliate on walks the account into the circle after it.
    autoRetaliate: snap => !(shootsDelrith(snap) && worn(snap, 'Silverlight')),
    decide
};
