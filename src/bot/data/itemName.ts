import packedNames from './itemNames.json';

const names: readonly (string | number | null)[] = packedNames;
const placeholder = /^(?:null|unnamed|unknown(?: item)?|(?:obj|item)[ _#-]*\d+|#?\d+)$/i;

const idsByName = new Map<string, number[]>();
for (const [id, name] of names.entries()) {
    if (typeof name !== 'string' || placeholder.test(name)) continue;
    const key = name.toLowerCase();
    idsByName.set(key, [...idsByName.get(key) ?? [], id]);
}

/** Every unnoted object of that name, in id order. */
export function itemIds(name: string): readonly number[] {
    return idsByName.get(name.toLowerCase()) ?? [];
}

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
