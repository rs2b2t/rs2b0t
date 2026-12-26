import { actions, reader, type WorldTile } from '../../adapter/ClientAdapter.js';
import { BotHost } from '../../runtime/BotHost.js';
import { Input } from '../../input/Input.js';
import { Execution } from '../execution/Execution.js';
import { CombatStyleController, type CombatModeLabel, type CombatStyleResolution, type MeleeCombatStyle } from '../combat/CombatStyle.js';
import { resolveTeleport, resolveTeleportComponent } from '../map/Teleport.js';
import type { GroundItem } from '../model/GroundItem.js';
import type { Loc } from '../model/Loc.js';
import type { Npc } from '../model/Npc.js';
import type { InvItem } from '../inventory/Inventory.js';

const COM_MODE_VARP = 43;
const RUN_VARP = 173;
const MAGIC_TAB = 6;

/** option_nodef. Inverted: 0 = auto-retaliate on. */
export const RETALIATE_VARP = 172;

export function retaliateOnFromVarp(value: number): boolean {
    return value === 0;
}

/** The engine encodes a player face target as slot + 32768. */
export const PLAYER_FACE_BASE = 32768;

export function facingPlayer(faceEntity: number): boolean {
    return faceEntity >= PLAYER_FACE_BASE;
}

function offeredCombatModes() {
    const root = reader.sideTabInterface(0);
    return root === -1 ? null : reader.selectButtonLabelsByVarp(root, COM_MODE_VARP);
}

function selectCombatMode(mode: number): boolean {
    const root = reader.sideTabInterface(0);
    if (root === -1) {
        return false;
    }
    const btn = reader.selectButtonByVarp(root, COM_MODE_VARP, mode);
    return btn !== -1 && actions.ifButton(btn);
}

const meleeCombatStyles = new CombatStyleController({
    offeredModes: offeredCombatModes,
    currentMode: () => reader.varp(COM_MODE_VARP),
    selectMode: selectCombatMode
});

export function waitForPlayerTile(timeoutMs = 0): Promise<boolean> {
    return Execution.delayUntil(() => Game.ingame() && Game.tile() !== null, timeoutMs);
}

/**
 * Local player and world state.
 * @see docs/reference/api-game.md
 */
export const Game = {
    ingame(): boolean {
        return reader.ingame();
    },

    /** True when logged in with a fully built scene and known world tile. Sending input earlier can fail silently (#445). */
    sceneReady(): boolean {
        return reader.ingame() && reader.sceneState() === 2 && reader.worldTile() !== null;
    },

    /** Raw client scene build state: 0 idle/loading, 1 building, 2 ready. */
    sceneState(): number {
        return reader.sceneState();
    },

    tile(): WorldTile | null {
        return reader.worldTile();
    },

    energy(): number {
        return reader.energy();
    },

    /** Orbit camera yaw 0 to 2047 (client-only). */
    cameraYaw(): number {
        return reader.cameraYaw();
    },

    /** Orbit camera pitch 128 to 383 (client-only). */
    cameraPitch(): number {
        return reader.cameraPitch();
    },

    /** Snap orbit camera yaw (0 to 2047), client-only; prefer Global.navCameraFollow for auto-facing during walks. */
    setCameraYaw(yaw: number): boolean {
        return actions.setCameraYaw(yaw);
    },

    runEnabled(): boolean {
        return reader.varp(RUN_VARP) === 1;
    },

    weight(): number {
        return reader.weight();
    },

    inCombat(): boolean {
        return reader.inCombat();
    },

    autoRetaliateOn(): boolean {
        return retaliateOnFromVarp(reader.varp(RETALIATE_VARP));
    },

    // Grind bots never initiate PvP, so a player face target came from auto-retaliate.
    attackedByPlayer(): boolean {
        return facingPlayer(reader.selfFaceEntity());
    },

    animating(): boolean {
        return reader.selfAnim() !== -1;
    },

    tick(): number {
        return BotHost.tickCount;
    },

    combatMode(): number {
        return reader.varp(COM_MODE_VARP);
    },

    /**
     * The combat-tab style buttons this weapon offers, in on-screen order (top-to-bottom, left-to-right); null until the combat tab has loaded.
     * Why: index into this to pick a style without guessing what the weapon calls it.
     */
    combatStyles(): readonly CombatModeLabel[] | null {
        return offeredCombatModes();
    },

    combatStyleResolution(style: MeleeCombatStyle): CombatStyleResolution | null {
        return meleeCombatStyles.resolution(style);
    },

    combatStyleMode(style: MeleeCombatStyle): number | null {
        return meleeCombatStyles.mode(style);
    },

    hasCombatStyle(style: MeleeCombatStyle): boolean {
        return meleeCombatStyles.has(style);
    },

    setCombatStyle(style: MeleeCombatStyle | number): boolean {
        if (typeof style === 'number') {
            return Game.setCombatMode(style);
        }
        return meleeCombatStyles.set(style);
    },

    /** Set an exact combat-tab varp mode (used by ranged styles). */
    setCombatMode(mode: number): boolean {
        return selectCombatMode(mode);
    },

    /** Toggle Auto Retaliate. Gathering and agility disable it to avoid being held in multi-combat. */
    setAutoRetaliate(on: boolean): boolean {
        return actions.setRetaliate(on);
    },

    myName(): string | null {
        return reader.localPlayerName();
    },

    async openSideTab(tab: number): Promise<boolean> {
        if (reader.activeSideTab() === tab) {
            return true;
        }

        if (!actions.clickSideTab(tab)) {
            return false;
        }

        return Execution.delayUntil(() => reader.activeSideTab() === tab, 2000);
    },

    async castOnNpc(spell: string, npc: Npc): Promise<boolean> {
        const root = reader.sideTabInterface(MAGIC_TAB);
        const comId = reader.targetButtonByBase(root, spell);
        if (comId === -1) {
            return false;
        }

        return Input.castOnNpc(comId, npc.index);
    },

    // Why: a spell aimed at scenery is `oploct`, which no op-based step can express; the Legends Quest magic gate only opens by charging an orb at it.

    /** Cast a targeted spell at a piece of scenery. */
    async castOnLoc(spell: string, loc: Loc): Promise<boolean> {
        const root = reader.sideTabInterface(MAGIC_TAB);
        const comId = reader.targetButtonByBase(root, spell);
        if (comId === -1) {
            return false;
        }

        const tile = loc.tile();
        const local = reader.toLocal(tile.x, tile.z);
        if (!local) {
            return false;
        }

        return Input.castOnLoc(comId, local.lx, local.lz, loc.snap.typecode);
    },

    /** Cast a targeted spell at an item on the ground, the `TGT_OBJ` menu action Telekinetic Grab needs. */
    async castOnGroundItem(spell: string, item: GroundItem): Promise<boolean> {
        const comId = reader.targetButtonByBase(reader.sideTabInterface(MAGIC_TAB), spell);
        const tile = item.tile();
        const local = reader.toLocal(tile.x, tile.z);
        return comId !== -1 && local !== null && Input.castOnObj(comId, local.lx, local.lz, item.id);
    },

    /** Cast a targeted spell at a pack item, the `TGT_HELD` menu action Superheat Item needs. */
    async castOnItem(spell: string, item: InvItem): Promise<boolean> {
        const root = reader.sideTabInterface(MAGIC_TAB);
        const comId = reader.targetButtonByBase(root, spell);
        if (comId === -1) {
            return false;
        }

        return Input.castOnItem(comId, item.id, item.slot, item.snap.comId);
    },

    /** Cast a standard spellbook teleport by name. Returns when the click is sent; the caller checks arrival. */
    async teleport(name: string): Promise<boolean> {
        const teleport = resolveTeleport(name);
        if (teleport === null) {
            return false;
        }

        const root = reader.sideTabInterface(MAGIC_TAB);
        const comId = resolveTeleportComponent(teleport, label => reader.buttonByText(root, label));
        return actions.ifButton(comId);
    }
};

export type { WorldTile };
