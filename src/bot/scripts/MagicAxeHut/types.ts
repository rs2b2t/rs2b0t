import type Tile from '../../geometry/Tile.js';
import type { MeleeCombatStyle } from '../../api/combat/CombatStyle.js';

export type StyleChoice = MeleeCombatStyle | 'minimum';
import type { PrayerFlicker } from './PrayerFlicker.js';
import type { PotionPlan } from '../../api/combat/boostPotions.js';

export interface AxeHutContext {
    spot: Tile;
    /** Selected camp name, used to choose the bank route. */
    camp: string;
    target: string;
    leash: number;
    roam: number;
    style: StyleChoice;
    /** Explicit loadout gear; current equipment when no loadout is chosen. */
    gear: readonly string[];
    flicker: PrayerFlicker;
    potions: PotionPlan[];
    usePotions: boolean;
    useSpecial: boolean;
    died: boolean;
    /** True while the hut is being left to lose a swarm random event. */
    fleeing: boolean;
    /** Bank mode; "Off" never leaves the hut for supplies. */
    bankMode: string;
    bankLocation: string;
    bankEveryMinutes: number;
    lastBankAt: number;
    foodName: string;
    foodQuantity: number;
    eatAtHp: number;
    superQuantity: number;
    prayerQuantity: number;
    /** Targets were met at start or after a bank trip. */
    provisioned: boolean;
    /** Why a bank trip is due, or null. */
    bankReason(): string | null;
    /** Record a completed bank trip for the timed-bank interval. */
    noteBankDone(): void;
    /** True while the lever trip is in progress, so ReturnToSpot leaves the walk alone. */
    bankTripActive: boolean;
    log(message: string): void;
    setStatus(message: string): void;
    countKill(): void;
}
