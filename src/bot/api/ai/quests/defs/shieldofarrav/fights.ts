// docs/reference/quest-fight-model.md
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { foeByNpc } from '../../fight/melee.js';
import { newcomerSupplies, type OpenFight } from '../../fight/style.js';
import { QUEST_RATIONS } from '../../food.js';
import { SOA_KIT } from './areas.js';

export const JONNY_NPC = 645;
export const WEAPONSMASTER_NPC = 643;

const inReach = (npc: number): OpenFight => ({ melee: { foe: foeByNpc(npc)!, flick: true }, cast: [{ npc }] });

/** Jonny the beard, level 2, in the Blue Moon Inn. */
export const JONNY = inReach(JONNY_NPC);
/** The Weaponsmaster, level 23, in a store with nothing in it to stand behind; he attacks nobody first. */
export const WEAPONSMASTER = inReach(WEAPONSMASTER_NPC);

const FIGHT_KIT = [...SOA_KIT, ...QUEST_RATIONS.map(name => name.toLowerCase())];

/** The step that packs for one of them; null for an account that beats him as it stands. */
export const gangSupplies = (snap: QuestSnapshot, fight: OpenFight): QuestStep | null => newcomerSupplies(snap, fight, undefined, FIGHT_KIT);
