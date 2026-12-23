import { expect, test } from 'bun:test';
import { LocDef, Reader } from '../../../tools/nav/lib.js';
import { readVariants } from '#/client/config/variants.js';

for (const nextgen of [false, true]) {
    test(`map and client stay aligned after a ${nextgen ? 295 : 289} location variant`, () => {
        const body = [0, 3, ...(nextgen ? [0, 7] : []), 1, 0, 42, 255, 255];
        const reader = new Reader(Uint8Array.of(...body, 14, 2, 0));
        expect(readVariants(reader, nextgen)).toEqual({ multivarbit: 3, multivarp: nextgen ? 7 : -1, variants: [42, -1] });
        expect(reader.g1()).toBe(14);
        const loc = new LocDef(nextgen);
        loc.decodeType(new Reader(Uint8Array.of(77, ...body, 14, 2, 0)));
        expect(loc.width).toBe(2);
    });
}
