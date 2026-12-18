export const sharedWildernessSettings = new Set(['loadout', 'food', 'foodWithdraw', 'foodReserve', 'panicHp', 'buryBones', 'bankCommonJunk', 'solveClues', 'logDetail']);

export function wildernessKey(key: string, site: string): string {
    if (key === 'bankTile' && site === 'wilderness-green') return 'wild_greenBankTile';
    return sharedWildernessSettings.has(key) ? key : 'wild_' + key;
}

export function wildernessSettings<T>(values: Record<string, T>, site: string): Record<string, T | string> {
    const settings: Record<string, T | string> = { site };
    for (const [key, value] of Object.entries(values)) {
        if (key !== 'target' && key !== 'site') settings[wildernessKey(key, site)] = value;
    }
    return settings;
}
