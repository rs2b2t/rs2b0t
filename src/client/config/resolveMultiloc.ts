import LocType from '#/client/config/LocType.js';
import NpcType from '#/client/config/NpcType.js';
import VarBitType from '#/client/config/VarBitType.js';

export function resolveMultiloc(loc: LocType, varps: number[]): LocType | null {
    if (loc.multiloc.length === 0) {
        return loc;
    }

    const id = loc.multiloc[variantIndex(loc, varps)];
    return id === undefined || id === -1 ? null : LocType.list(id);
}

export function resolveMultinpc(npc: NpcType, varps: number[]): NpcType | null {
    if (!npc.multinpc?.length) return npc;
    const id = npc.multinpc[variantIndex(npc, varps)];
    return id === undefined || id === -1 ? null : NpcType.list(id);
}

function variantIndex(type: LocType | NpcType, varps: number[]): number {
    if (type.multivarbit === -1) return varps[type.multivarp] ?? -1;
    const varbit = VarBitType.list[type.multivarbit];
    if (!varbit) {
        return -1;
    }

    const width = varbit.endbit - varbit.startbit;
    const mask = 2 ** (width + 1) - 1;
    return ((varps[varbit.basevar] ?? 0) >> varbit.startbit) & mask;
}
