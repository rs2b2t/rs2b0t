import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { SV_ITEM, SV_LOC, SV_TILE, type ShiloItem } from './areas.js';
import { CrumpledMemo, readScroll } from './ahzarhoon.js';
import { SHILO_QUEST } from './journal.js';
import { driveUntil, heldId, here, promptLoc, settleScene, useOnLoc } from './scene.js';

const YES_CRAWL = ['Yes Please, I can think of nothing nicer!'];
const YES_NOTES = ["Yes, I'll make some notes."];

/** Crawling in needs the tattered scroll read; the pack routes over the log bridge. */
async function enterBerviriusTomb(log: (m: string) => void): Promise<boolean> {
    if (here() === 'berviriusTomb') {
        return true;
    }
    const ok = await promptLoc(
        {
            name: SV_LOC.WELL_STACKED_ROCKS,
            op: 'Search',
            near: SV_TILE.WELL_STACKED_ROCKS,
            prefer: YES_CRAWL,
            // A failed Agility roll briefly traps the player in the crevice before returning them.
            expect: () => here() === 'berviriusTomb'
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

export async function leaveBerviriusTomb(log: (m: string) => void): Promise<boolean> {
    if (here() !== 'berviriusTomb') {
        return true;
    }
    const ok = await promptLoc(
        {
            name: SV_LOC.HANDHOLDS,
            op: 'Climb',
            near: SV_TILE.HANDHOLDS,
            expect: () => here() !== 'berviriusTomb'
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

// Why: The first search gives three items and sets `used_dolmen_paper`; later searches request papyrus and charcoal.

/** Search the Bervirius dolmen. */
export async function searchBerviriusDolmen(log: (m: string) => void): Promise<boolean> {
    if (heldId(SV_ITEM.SWORD_POMMEL.id) > 0 || heldId(SV_ITEM.BONE_BEADS.id) > 0 || heldId(SV_ITEM.DEAD_BEADS.id) > 0) {
        return true;
    }
    if (!(await enterBerviriusTomb(log))) {
        return false;
    }
    return promptLoc(
        {
            name: SV_LOC.BERVIRIUS_DOLMEN,
            op: 'Search',
            near: SV_TILE.BERVIRIUS_DOLMEN,
            prefer: YES_NOTES,
            expect: () => heldId(SV_ITEM.SWORD_POMMEL.id) > 0
        },
        log
    );
}

/** How many times one craft's use is sent before the step gives up. */
export const CRAFT_TRIES = 3;

// Why: the engine drops an item-on-item use without a word while the player is delayed, and the wire comes from `smithing_anvil`, which adds the wire and then `p_delay(2)`s, so a use sent the tick the wire lands does nothing.
const CRAFT_ANSWER_TICKS = 3;

// Why: each craft answers a level it lacks with "You need a Crafting level..." and an unread scroll or unsearched door with a "not ... sure" line, which no resend passes.
const CRAFT_REFUSED = /you need|not (?:really|quite) sure/i;

/** One craft's facts after a use: whether it made the product, was refused, and still carries what it works on. */
export interface CraftTry {
    made: boolean;
    refused: boolean;
    targetHeld: boolean;
    tries: number;
}

/** After one use: done, send the use again, or stop and say why. */
export function craftVerdict(t: CraftTry): 'made' | 'retry' | 'stop' {
    if (t.made) {
        return 'made';
    }
    return t.refused || !t.targetHeld || t.tries >= CRAFT_TRIES ? 'stop' : 'retry';
}

/** Why a craft failed: the pages and game lines it raised, the Crafting level against the content's gate, and whether the item is still held. */
export function craftFailure(f: {
    what: string;
    tries: number;
    pages: readonly string[];
    said: readonly string[];
    level: number;
    gate: number;
    target: string;
    targetHeld: boolean;
}): string {
    const pages = f.pages.length > 0 ? f.pages.join(' / ') : 'no page came up';
    const said = f.said.length > 0 ? f.said.join(' / ') : 'none';
    return `${f.what} after ${f.tries} use(s): pages ${pages}; game lines ${said}; `
        + `Crafting ${f.level} (the content wants ${f.gate}); ${f.target} ${f.targetHeld ? 'still held' : 'not held'}`;
}

interface Craft {
    source: ShiloItem;
    target: ShiloItem;
    want: ShiloItem;
    gate: number;
    what: string;
}

async function useItemOnItem(craft: Craft, log: (m: string) => void): Promise<boolean> {
    const made = (): boolean => heldId(craft.want.id) > 0;
    if (made()) {
        return true;
    }
    const mark = GameMessages.mark();
    const pages: string[] = [];
    const note = (): void => {
        for (const text of ChatDialog.texts()) {
            if (text && !pages.includes(text)) pages.push(text);
        }
    };
    const refused = (): boolean => pages.some(text => CRAFT_REFUSED.test(text)) || GameMessages.sawSince(mark, CRAFT_REFUSED);
    let tries = 0;
    for (;;) {
        const source = Inventory.items().find(item => item.id === craft.source.id);
        const target = Inventory.items().find(item => item.id === craft.target.id);
        if (!source) {
            log(`${craft.what}: no ${craft.source.name} in the pack`);
            return false;
        }
        if (target) {
            tries++;
            if (await source.useOn(target)) {
                const answered = await Execution.delayUntilTicks(() => {
                    note();
                    return made() || ChatDialog.isOpen() || ChatDialog.canContinue();
                }, CRAFT_ANSWER_TICKS);
                if (answered && !made()) {
                    await driveUntil(() => {
                        note();
                        return made();
                    }, [], log, 10_000);
                }
            }
        }
        const verdict = craftVerdict({ made: made(), refused: refused(), targetHeld: heldId(craft.target.id) > 0, tries });
        if (verdict === 'made') {
            return true;
        }
        if (verdict === 'stop') {
            log(craftFailure({
                what: craft.what,
                tries,
                pages,
                said: GameMessages.since(mark).map(m => m.text),
                level: Skills.effective('crafting'),
                gate: craft.gate,
                target: craft.target.name,
                targetHeld: heldId(craft.target.id) > 0
            }));
            return false;
        }
    }
}

export function craftBoneBeads(log: (m: string) => void): Promise<boolean> {
    return useItemOnItem({
        source: SV_ITEM.CHISEL, target: SV_ITEM.SWORD_POMMEL, want: SV_ITEM.BONE_BEADS, gate: 15, what: 'the pommel did not become beads'
    }, log);
}

const UNREAD = /instructions on this/i;
const DEAD_BEADS_CRAFT: Craft = {
    source: SV_ITEM.BRONZE_WIRE, target: SV_ITEM.BONE_BEADS, want: SV_ITEM.DEAD_BEADS, gate: 16,
    what: 'the beads were not wired (the crumpled scroll read)'
};

/** Refused until the crumpled scroll has been read, whatever the Crafting level; a refusal reads a held scroll and wires once more. */
export async function craftDeadBeads(log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
        const mark = GameMessages.mark();
        if (await useItemOnItem(DEAD_BEADS_CRAFT, log)) {
            return true;
        }
        if (!GameMessages.sawSince(mark, UNREAD)) {
            return false;
        }
        CrumpledMemo.read = false;
        if (attempt > 0 || heldId(SV_ITEM.CRUMPLED_SCROLL.id) === 0) {
            CrumpledMemo.refused = true;
            log('the wire wants the crumpled scroll read; fetching it from the bank or the old sacks');
            return false;
        }
        log('the wire wants the crumpled scroll read; reading it again');
        if (!(await readScroll(SV_ITEM.CRUMPLED_SCROLL.id)(log))) {
            return false;
        }
    }
    return false;
}

/** Refused until the carved doors have been searched, whatever the Crafting level. */
export function craftBoneKey(log: (m: string) => void): Promise<boolean> {
    return useItemOnItem({
        source: SV_ITEM.CHISEL, target: SV_ITEM.BONE_SHARD, want: SV_ITEM.BONE_KEY, gate: 20,
        what: "the shard did not become a key (the door's Search sets the bit)"
    }, log);
}

/** The quest ends by laying Rashiliyia beside her son on the Bervirius dolmen. */
export async function deliverCorpse(log: (m: string) => void): Promise<boolean> {
    if (!(await enterBerviriusTomb(log))) {
        return false;
    }
    return useOnLoc(
        SV_ITEM.RASH_CORPSE.id,
        { name: SV_LOC.BERVIRIUS_DOLMEN, near: SV_TILE.BERVIRIUS_DOLMEN },
        [],
        () => Quests.status(SHILO_QUEST) === 'complete',
        log
    );
}
