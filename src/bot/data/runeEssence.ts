export const ESSENCE = 'Rune essence';
export const ESSENCE_ID = 1436;
export const NOTED_ESSENCE_ID = 1437;

export function offeredEssence(items: readonly { id: number; count: number }[]): number {
    if (items.some(item => item.id === NOTED_ESSENCE_ID)) return 0;
    return items.reduce((sum, item) => item.id === ESSENCE_ID ? sum + item.count : sum, 0);
}
