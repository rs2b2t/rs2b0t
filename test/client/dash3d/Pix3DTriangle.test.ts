import { expect, test } from 'bun:test';
import Pix3D from '#/client/dash3d/Pix3D.js';
import { withPixelViewport } from './pixelViewport.fixture.js';

test('clipped triangles keep their edge coverage and vertex colours in every winding', () => {
    const previous = { ...Pix3D };
    try {
        Pix3D.hclip = true;
        Pix3D.lowDetail = false;
        Pix3D.trans = 0;
        Pix3D.colourTable = Int32Array.from({ length: 256 }, (_, i) => i);
        const vertices = [{ x: 1, y: -1, colour: 12 }, { x: 6, y: 1, colour: 72 }, { x: 2, y: 5, colour: 6 }];
        const expected = [
            0, 11, 26,  0,  0,  0, 0,
            0, 10, 22, 34, 47, 59, 0,
            0,  9, 20, 32, 43,  0, 0,
            0,  8, 18, 28,  0,  0, 0,
            0,  7, 14,  0,  0,  0, 0
        ];
        withPixelViewport(Pix3D, 7, 5, pixels => {
            for (const order of ['012', '021', '102', '120', '201', '210']) {
                const [a, b, c] = [...order].map(index => vertices[Number(index)]);
                pixels.fill(0);
                Pix3D.gouraudTriangle(a.x, b.x, c.x, a.y, b.y, c.y, a.colour, b.colour, c.colour);
                expect([...pixels]).toEqual(expected);
                pixels.fill(0);
                Pix3D.flatTriangle(a.x, b.x, c.x, a.y, b.y, c.y, 1);
                expect([...pixels]).toEqual(expected.map(value => Number(value !== 0)));
            }
        });
    } finally {
        Object.assign(Pix3D, previous);
    }
});
