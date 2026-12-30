/**
 * Set while a script plays an account that must never gain Defence experience (a "1 Defence" account).
 * Combat-style selection and lamp rewards read it, so every path that could pay Defence refuses to.
 */
export const DefenceLock = { on: false };

/** The lamp skill to rub for, never Defence while the lock is on. */
export function lampSkillUnderLock(skill: string): string {
    return DefenceLock.on && /^defen[cs]e$/i.test(skill.trim()) ? 'strength' : skill;
}
