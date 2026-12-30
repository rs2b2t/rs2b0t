import { expect, test } from 'bun:test';
import Pix2D from '#/client/graphics/Pix2D.js';
import Pix32 from '#/client/graphics/Pix32.js';
import Pix8 from '#/client/graphics/Pix8.js';

test('indexed and RGB sprites clip against all four edges without shifting the next row', () => {
    const { pixels, width, height, clipMinX, clipMinY, clipMaxX, clipMaxY } = Pix2D;
    const data = new Int32Array(16);
    try {
        Pix2D.setPixels(data, 4, 4);
        Pix2D.setClipping(1, 1, 3, 3);
        const palette = Int32Array.from({ length: 17 }, (_, i) => i);
        for (const sprite of [new Pix8(4, 4, palette), new Pix32(4, 4)]) {
            sprite.data.set(palette.subarray(1));
            data.fill(0);
            sprite.plotSprite(0, 0);
            expect([...data]).toEqual([0, 0, 0, 0, 0, 6, 7, 0, 0, 10, 11, 0, 0, 0, 0, 0]);
        }
    } finally {
        Pix2D.setPixels(pixels, width, height);
        Pix2D.setClipping(clipMinX, clipMinY, clipMaxX, clipMaxY);
    }
});
