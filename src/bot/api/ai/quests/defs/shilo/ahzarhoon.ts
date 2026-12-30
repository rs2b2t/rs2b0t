import { itemName } from '#/bot/data/itemName.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { reader } from '../../../../../adapter/ClientAdapter.js';
import { foodCount, foodForms } from '../../../../combat/food.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Game } from '../../../../game/Game.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import type { CustomStepProgress } from '../../engine/types.js';
import { SV_ITEM, SV_LOC, SV_TILE } from './areas.js';
import { AH_ZA_RHOON_FINDS, type AhZaRhoonFind } from './finds.js';
import { clearBoxes, driveUntil, heldId, here, locNear, promptLoc, settleScene, useOnLoc, type LocPrompt } from './scene.js';
import { foodNames } from './supplies.js';
import { promptPastUndead, type UndeadRetry } from './undead.js';

const YES_CRAWL = ["Yes, I'll give it a go!"];
const YES_SEARCH = ["Yes, I'm quite sure."];
const YES_CORPSE = ['Yes, I may find something else on the corpse.'];
const YES_PATH = ["Yes, I'll follow the path."];
const YES_READ = ['Yes please.'];
const YES_WRIGGLE = ["Yes, I'll wriggle through."];
const JUNGLE_HP_RESERVE = 10;

/** How long a chat here may take from the click to what it gives; a swing that closed it leaves nothing to wait for. */
const CHAT_MS = 8_000;
// Why: the cave-in and the rocks open their first page at once, so a click sent 3 ticks after a swing runs on the next one's tick, behind it, with the 4 ticks to the one after for the answers.
const CAVE_IN_RETRY: UndeadRetry = { aim: 3, tries: 6 };
const SEARCH_RETRY: UndeadRetry = { aim: 3 };

function inCaves(): boolean {
    const area = here();
    return area === 'ahZaRhoonNorth' || area === 'ahZaRhoonSouth';
}

function fissure(): ReturnType<typeof locNear> {
    return locNear(SV_LOC.FISSURE, 'Search', 10);
}

// Why: the fissure is a 50-tick `loc_change` over the mound, and looking at the mound re-creates whichever fissure the stage has earned.

/** Make sure the stage's fissure exists before acting on it. */
async function ensureFissure(log: (m: string) => void): Promise<boolean> {
    if (fissure()) {
        return true;
    }
    return promptLoc(
        {
            name: SV_LOC.MOUND,
            op: 'Look-at',
            near: SV_TILE.MOUND_STAND,
            expect: () => fissure() !== null,
            expectMs: 10_000
        },
        log
    );
}

export async function digMound(log: (m: string) => void): Promise<boolean> {
    if (fissure()) {
        return true;
    }
    return useOnLoc(
        SV_ITEM.SPADE.id,
        { name: SV_LOC.MOUND, near: SV_TILE.MOUND_STAND },
        [],
        () => fissure() !== null,
        log
    );
}

/** The light source is burned by the fissure, so its disappearance is the receipt. */
export async function lightFissure(log: (m: string) => void): Promise<boolean> {
    const before = heldId(SV_ITEM.LIT_CANDLE.id);
    if (before === 0) {
        log('no lit candle to drop into the fissure');
        return false;
    }
    if (!(await ensureFissure(log))) {
        return false;
    }
    return useOnLoc(
        SV_ITEM.LIT_CANDLE.id,
        { name: SV_LOC.FISSURE, near: SV_TILE.MOUND_STAND },
        [],
        () => heldId(SV_ITEM.LIT_CANDLE.id) < before,
        log
    );
}

export async function ropeFissure(log: (m: string) => void): Promise<boolean> {
    const before = heldId(SV_ITEM.ROPE.id);
    if (before === 0) {
        log('no rope to tie to the fissure');
        return false;
    }
    if (!(await ensureFissure(log))) {
        return false;
    }
    return useOnLoc(
        SV_ITEM.ROPE.id,
        { name: SV_LOC.FISSURE, near: SV_TILE.MOUND_STAND },
        [],
        () => heldId(SV_ITEM.ROPE.id) < before,
        log
    );
}

export async function enterFissure(log: (m: string) => void): Promise<boolean> {
    if (inCaves()) {
        return true;
    }
    if (!(await ensureFissure(log))) {
        return false;
    }
    const ok = await promptLoc(
        {
            name: SV_LOC.FISSURE,
            op: 'Search',
            near: SV_TILE.MOUND_STAND,
            prefer: YES_CRAWL,
            expect: () => here() === 'ahZaRhoonNorth'
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

/** The south room is 2 crossings from the surface, and a death or restart puts us back on Karamja. */
async function inSouthRoom(log: (m: string) => void): Promise<boolean> {
    if (!inCaves() && !(await enterFissure(log))) {
        return false;
    }
    return crossCaveIn('ahZaRhoonSouth', log);
}

/** The two cave rooms are separate mapsquares joined only by this rubble squeeze. */
export async function crossCaveIn(to: 'ahZaRhoonNorth' | 'ahZaRhoonSouth', log: (m: string) => void): Promise<boolean> {
    if (here() === to) {
        return true;
    }
    const near = to === 'ahZaRhoonSouth' ? SV_TILE.CAVE_IN_NORTH : SV_TILE.CAVE_IN_SOUTH;
    const ok = await promptPastUndead(
        { name: SV_LOC.CAVE_IN, op: 'Search', near, prefer: YES_WRIGGLE, expect: () => here() === to, expectMs: CHAT_MS },
        log,
        CAVE_IN_RETRY
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

export async function takeTatteredScroll(log: (m: string) => void): Promise<boolean> {
    if (heldId(SV_ITEM.TATTERED_SCROLL.id) > 0) {
        return true;
    }
    if (!(await inSouthRoom(log))) {
        return false;
    }
    // Why: a failed Agility roll drops the ceiling on you, and the step runs again.
    return searchForFind(
        AH_ZA_RHOON_FINDS.TATTERED,
        { name: SV_LOC.LOOSE_ROCKS, op: 'Search', near: SV_TILE.LOOSE_ROCKS, prefer: YES_SEARCH },
        log
    );
}

export async function takeCrumpledScroll(log: (m: string) => void): Promise<boolean> {
    if (heldId(SV_ITEM.CRUMPLED_SCROLL.id) > 0) {
        return true;
    }
    if (!(await inSouthRoom(log))) {
        return false;
    }
    return searchForFind(AH_ZA_RHOON_FINDS.CRUMPLED, { name: SV_LOC.OLD_SACKS, op: 'Search', near: SV_TILE.OLD_SACKS }, log);
}

// Why: the gallows' first page opens 3 ticks after the search and wants three answers, so a click sent as the swing is seen has the next swing before the page and the one after it behind the corpse.
const GALLOWS_RETRY: UndeadRetry = { aim: 0, tries: 12, alone: true };

export async function takeZadimusCorpse(log: (m: string) => void): Promise<boolean> {
    if (heldId(SV_ITEM.ZADIMUS_CORPSE.id) > 0 || heldId(SV_ITEM.BONE_SHARD.id) > 0 || heldId(SV_ITEM.BONE_KEY.id) > 0) {
        return true;
    }
    if (!(await inSouthRoom(log))) {
        return false;
    }
    return searchForFind(
        AH_ZA_RHOON_FINDS.CORPSE,
        { name: SV_LOC.GALLOWS, op: 'Search', near: SV_TILE.GALLOWS, prefer: YES_CORPSE, expectMs: CHAT_MS },
        log,
        GALLOWS_RETRY
    );
}

// Why: a find a full pack cannot take falls on the floor, where the spot's `~obj_gettotal` no longer counts it, so the next search makes another to lose.

/** Eat a bite when the pack is full, so the find has a slot; false when it stays full. */
async function roomForFind(find: AhZaRhoonFind, log: (m: string) => void): Promise<boolean> {
    if (!Inventory.isFull()) {
        return true;
    }
    const foods = foodNames().map(name => name.toLowerCase());
    const food = Inventory.items().find(item => foods.includes((item.name ?? '').toLowerCase()));
    if (food && (await food.interact('Eat'))) {
        await Execution.delayUntilTicks(() => !Inventory.isFull(), 3);
    }
    if (!Inventory.isFull()) {
        return true;
    }
    log(`no pack slot for the ${find.item.name} from ${find.spot} and no food to eat for one: the find would fall on the floor and be lost`);
    return false;
}

/** Search a spot for its find; a spot that answers "nothing" is reported as a copy in the bank. */
async function searchForFind(find: AhZaRhoonFind, spot: Omit<LocPrompt, 'expect'>, log: (m: string) => void, retry = SEARCH_RETRY): Promise<boolean> {
    if (!(await roomForFind(find, log))) {
        return false;
    }
    const mark = GameMessages.mark();
    const foods = find === AH_ZA_RHOON_FINDS.CORPSE ? foodNames().flatMap(foodForms) : null;
    let nothing = false;
    const found = (): boolean => heldId(find.item.id) > 0;
    await promptPastUndead(
        {
            ...spot,
            expect: () => {
                nothing ||= GameMessages.sawSince(mark, find.nothing) || ChatDialog.texts().some(text => find.nothing.test(text));
                return found() || nothing || (foods !== null && Game.inCombat() && foodCount(Inventory.items(), foods) === 0);
            }
        },
        log,
        retry
    );
    if (found()) {
        return true;
    }
    if (nothing) {
        await clearBoxes();
        const counted = find.counts.map(item => item.name).join(' or ');
        log(`${find.spot} gave no ${find.item.name}: the spot gives none while a ${counted} is banked, so check the bank`);
    }
    return false;
}

// Why: reading sets the bits that gate the Bervirius tomb and the necklace craft, and the journal stops rendering them once the dolmen is searched, so read on sight.

/** Read a scroll, setting the tomb and necklace bits. */
export function readScroll(itemId: number): (log: (m: string) => void) => Promise<boolean> {
    return async log => {
        const scroll = Inventory.items().find(item => item.id === itemId);
        if (!scroll) {
            log(`no ${itemName(itemId)} in the pack to read`);
            return false;
        }
        await Execution.delayTicks(1);
        let opened = false;
        for (let attempt = 0; attempt < 3 && !opened; attempt++) {
            if (!(await scroll.interact('Read'))) return false;
            opened = await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue() || reader.modals().main !== -1, 2500);
        }
        if (!opened) return false;
        if (!(await driveUntil(() => reader.modals().main !== -1, YES_READ, log, 10_000))) return false;
        if (itemId === SV_ITEM.CRUMPLED_SCROLL.id) {
            CrumpledMemo.read = true;
        }
        return Modals.close();
    };
}

async function recoverBeforeWaterfall(log: (m: string) => void, progress: CustomStepProgress): Promise<boolean> {
    const base = Skills.level('hitpoints');
    const fallDamage = Math.floor(base * 30 / 100) + 3;
    const target = Math.min(base, fallDamage + JUNGLE_HP_RESERVE);
    let hp = Skills.effective('hitpoints');
    while (hp > 0 && hp < target && !Game.inCombat()) {
        if (EventSignal.pending()) return false;
        await Sustain.run();
        const changed = () => EventSignal.pending() || Game.inCombat() || Skills.effective('hitpoints') !== hp;
        if (!changed()) {
            log(`resting at ${hp} HP before the waterfall`);
            await Execution.delayUntil(changed, 90_000);
        }
        if (EventSignal.pending()) {
            progress.interruptedHealHp = hp;
            return false;
        }
        const next = Skills.effective('hitpoints');
        if (next <= hp) return next > 0 && Game.inCombat();
        Execution.noteProgress();
        progress.progressAt = Date.now();
        hp = next;
    }
    return hp > 0 && !EventSignal.pending();
}

// Why: only the crumpled scroll's "Yes please." sets the bit the bronze wire wants, the varp is not sent, and the journal stops showing it once the dolmen notes are taken.

/** What this run has learned about the crumpled scroll's bit. */
export const CrumpledMemo = { read: false, refused: false };

export function resetCrumpledMemo(): void {
    CrumpledMemo.read = false;
    CrumpledMemo.refused = false;
}

export type CrumpledMove = 'none' | 'read' | 'withdraw' | 'scanBank' | 'sacks';

export interface CrumpledState {
    journalRead: boolean;
    readThisRun: boolean;
    /** The wire said "Maybe Ah Za Rhoon has some instructions on this?". */
    refused: boolean;
    held: boolean;
    banked: boolean;
    bankKnown: boolean;
    /** Off Karamja, where a bank trip costs no crossing. */
    nearBank: boolean;
}

/** The crumpled scroll errand before wiring the bone beads. */
export function crumpledMove(s: CrumpledState): CrumpledMove {
    if (s.journalRead || s.readThisRun) return 'none';
    if (s.held) return 'read';
    if (s.banked && (s.refused || s.nearBank)) return 'withdraw';
    if (!s.refused) return 'none';
    return s.bankKnown ? 'sacks' : 'scanBank';
}

/** The waterfall path is the repeatable way out; the raft is a one-shot. */
export async function leaveAhZaRhoon(log: (m: string) => void, progress: CustomStepProgress = {}): Promise<boolean> {
    if (!inCaves()) {
        return true;
    }
    if (!(await crossCaveIn('ahZaRhoonNorth', log))) {
        return false;
    }
    if (!(await recoverBeforeWaterfall(log, progress))) return false;
    const ok = await promptLoc(
        {
            name: SV_LOC.WATERFALL_ROCKS,
            op: 'Search',
            near: SV_TILE.WATERFALL_ROCKS,
            prefer: YES_PATH,
            expect: () => !inCaves()
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

/** Zadimus only rests on the sacred ground behind Trufitus's hut. */
export async function buryZadimus(log: (m: string) => void): Promise<boolean> {
    if (heldId(SV_ITEM.BONE_SHARD.id) > 0 || heldId(SV_ITEM.BONE_KEY.id) > 0) {
        return true;
    }
    if (!(await Traversal.walkResilient(SV_TILE.SACRED_GROUND, { radius: 1, attempts: 4, timeoutMs: 240_000, log }))) {
        return false;
    }
    const tile = Game.tile();
    if (!tile || tile.x < 2794 || tile.x > 2798 || tile.z < 3087 || tile.z > 3090) {
        log('not standing on the sacred ground yet');
        return false;
    }
    const corpse = Inventory.items().find(item => item.id === SV_ITEM.ZADIMUS_CORPSE.id);
    if (!corpse) {
        log('no Zadimus corpse to bury');
        return false;
    }
    if (!(await corpse.interact('Bury'))) {
        return false;
    }
    // Dig, apparition, speech, shard, closing box: a chain with gaps, so the shard ends the step.
    return driveUntil(() => heldId(SV_ITEM.BONE_SHARD.id) > 0, [], log, 60_000);
}
