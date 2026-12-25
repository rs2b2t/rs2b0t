import { defenceFreeMode, modePaysDefence, type CombatModeLabel } from '../../api/combat/CombatStyle.js';
import { DefenceLock } from '../../api/combat/defenceLock.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';

export type DefenceStyleFix = { kind: 'ok' } | { kind: 'switch'; mode: number } | { kind: 'none' };

// Why: the combat-mode number survives a weapon swap while its meaning changes, so a sword's Aggressive 2 becomes a staff's Defensive 2; the check reruns every pass rather than once per wield.

/** What the combat tab needs so the next hit or cast pays no Defence xp; an unread tab is left alone. */
export function defenceStyleFix(mode: number, offered: readonly CombatModeLabel[] | null): DefenceStyleFix {
    if (offered === null || modePaysDefence(mode, offered) !== true) return { kind: 'ok' };
    const safe = defenceFreeMode(offered);
    return safe === null ? { kind: 'none' } : { kind: 'switch', mode: safe };
}

export function defenceStyleNeedsFix(): boolean {
    return DefenceLock.on && Game.ingame() && defenceStyleFix(Game.combatMode(), Game.combatStyles()).kind !== 'ok';
}

/** Under DefenceLock, switch the combat tab to a Defence-free mode; 'none' when the wielded weapon has no such mode. */
export async function keepDefenceFreeStyle(): Promise<'ok' | 'switched' | 'none'> {
    if (!DefenceLock.on || !Game.ingame()) return 'ok';
    const fix = defenceStyleFix(Game.combatMode(), Game.combatStyles());
    if (fix.kind !== 'switch') return fix.kind;
    if (Game.setCombatMode(fix.mode)) await Execution.delayUntil(() => Game.combatMode() === fix.mode, 1800);
    return 'switched';
}
