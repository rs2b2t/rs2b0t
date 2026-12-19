import packedNames from './itemNames.json';

const names: readonly (string | number | null)[] = packedNames;
const placeholder = /^(?:null|unnamed|unknown(?: item)?|(?:obj|item)[ _#-]*\d+|#?\d+)$/i;

export function itemName(id: number, ...observed: (string | null | undefined)[]): string {
    for (const value of observed) {
        const label = value?.trim();
        if (label && !placeholder.test(label)) return label;
    }
    const entry = names[id];
    const base = typeof entry === 'number' ? names[entry] : entry;
    if (typeof base !== 'string') return `item ${id}`;
    return typeof entry === 'number' ? `${base} (noted)` : base;
}
