import { afterEach, expect, test } from 'bun:test';
import Pix2D from '#/client/graphics/Pix2D.js';
import { MapView } from '#/client/mapview/MapView.js';

const width = Pix2D.width;
afterEach(() => { Pix2D.width = width; });

test.each([
    [1, 0, '1000/1100/1110'],
    [9, 0, '1110/1100/1000'],
    [2, 0, '1100/1000/1000'],
    [3, 0, '0011/0001/0001'],
    [4, 1, '1000/1110/1111'],
    [5, 2, '1111/1111/0111'],
    [6, 3, '0000/1111/1111'],
    [7, 0, '0000/1000/1100'],
    [8, 0, '1111/1111/0111'],
    [10, 0, '0011/0111/1111'],
    [11, 0, '1111/1111/1110']
] satisfies [number, number, string][])('overlay %i rotation %i keeps the seam and row padding', (shape, rotation, rows) => {
    Pix2D.width = 6;
    const pixels = new Int32Array(18).fill(9);
    MapView.prototype.drawOverlayShape(pixels, 1, 0, 1, 4, 3, shape, rotation);
    expect(pixels.join('')).toBe(rows.split('/').map(row => '9' + row + '9').join(''));
});
