import Pix2D from '#/client/graphics/Pix2D.js';
import Pix8 from '#/client/graphics/Pix8.js';

import JagFile from '#/client/io/JagFile.js';
import { TypedArray1d } from '#/client/util/Arrays.js';

interface TexturePlane {
    texels: Int32Array | null;
    u: number;
    v: number;
    w: number;
    uStride: number;
    vStride: number;
    wStride: number;
    uStepVertical: number;
    vStepVertical: number;
    wStepVertical: number;
}

export default class Pix3D extends Pix2D {
    static lowMem: boolean = false;
    static lowDetail: boolean = true;

    static divTable: Int32Array = new Int32Array(512);
    static divTable2: Int32Array = new Int32Array(2048);
    static sinTable: Int32Array = new Int32Array(2048);
    static cosTable: Int32Array = new Int32Array(2048);
    static colourTable: Int32Array = new Int32Array(65536);

    static textures: (Pix8 | null)[] = new TypedArray1d(50, null);
    private static texTrans: boolean[] = new TypedArray1d(50, false);
    private static texAverage: Int32Array = new Int32Array(50);
    static activeTexels: (Int32Array | null)[] = new TypedArray1d(50, null);
    static texCycle: Int32Array = new Int32Array(50);
    static texPal: (Int32Array | null)[] = new TypedArray1d(50, null);
    static numTextures: number = 0;
    static originX: number = 0;
    static originY: number = 0;
    static texelPool: (Int32Array | null)[] | null = null;
    static poolSize: number = 0;
    private static texelBuffers: (Int32Array | null)[] = [];
    private static texelLength = 0;
    private static retainedPoolSize = 0;
    private static opaque: boolean = false;

    static cycle: number = 0;
    static scanline: Int32Array = new Int32Array();
    static hclip: boolean = false;
    static trans: number = 0;

    static {
        for (let i: number = 1; i < 512; i++) {
            this.divTable[i] = (32768 / i) | 0;
        }

        for (let i: number = 1; i < 2048; i++) {
            this.divTable2[i] = (65536 / i) | 0;
        }

        for (let i: number = 0; i < 2048; i++) {
            this.sinTable[i] = (Math.sin(i * 0.0030679615757712823) * 65536.0) | 0;
            this.cosTable[i] = (Math.cos(i * 0.0030679615757712823) * 65536.0) | 0;
        }
    }

    static setRenderClipping(): void {
        this.scanline = new Int32Array(Pix2D.height);
        for (let y: number = 0; y < Pix2D.height; y++) {
            this.scanline[y] = Pix2D.width * y;
        }
        this.originX = (Pix2D.width / 2) | 0;
        this.originY = (Pix2D.height / 2) | 0;
    }

    static override setClipping(width: number, height: number): void {
        this.scanline = new Int32Array(height);
        for (let y: number = 0; y < height; y++) {
            this.scanline[y] = width * y;
        }
        this.originX = (width / 2) | 0;
        this.originY = (height / 2) | 0;
    }

    static clearTexels(): void {
        this.texelPool = null;
        this.activeTexels.fill(null);
    }

    static initPool(size: number): void {
        if (this.texelPool) {
            return;
        }

        const texelLength = this.lowMem ? 16384 : 65536;
        if (this.texelBuffers.length !== size || this.texelLength !== texelLength) {
            this.texelBuffers = new TypedArray1d(size, null);
            this.texelLength = texelLength;
            this.retainedPoolSize = 0;
        } else {
            this.retainedPoolSize = size;
        }
        this.texelPool = [...this.texelBuffers];
        this.poolSize = size;
        this.activeTexels.fill(null);
    }

    static unpackTextures(textures: JagFile): void {
        this.numTextures = 0;

        for (let i: number = 0; i < 50; i++) {
            try {
                this.textures[i] = Pix8.depack(textures, i.toString());

                if (this.lowMem && this.textures[i]?.owi === 128) {
                    this.textures[i]?.halveSize();
                } else {
                    this.textures[i]?.trim();
                }

                this.numTextures++;
            } catch (_e) {
            }
        }
    }

    static getTextureAverage(id: number): number {
        if (this.texAverage[id] !== 0) {
            return this.texAverage[id];
        }

        const palette: Int32Array | null = this.texPal[id];
        if (!palette) {
            return 0;
        }

        let r: number = 0;
        let g: number = 0;
        let b: number = 0;
        const length: number = palette.length;
        for (let i: number = 0; i < length; i++) {
            r += (palette[i] >> 16) & 0xff;
            g += (palette[i] >> 8) & 0xff;
            b += palette[i] & 0xff;
        }

        let rgb: number = (((r / length) | 0) << 16) + (((g / length) | 0) << 8) + ((b / length) | 0);
        rgb = this.gammaCorrect(rgb, 1.4);
        if (rgb === 0) {
            rgb = 1;
        }
        this.texAverage[id] = rgb;
        return rgb;
    }

    static pushTexture(id: number): void {
        if (this.activeTexels[id] && this.texelPool) {
            this.texelPool[this.poolSize++] = this.activeTexels[id];
            this.activeTexels[id] = null;
        }
    }

    private static getTexels(id: number): Int32Array | null {
        this.texCycle[id] = this.cycle++;
        if (this.activeTexels[id]) {
            return this.activeTexels[id];
        }

        const texture = this.textures[id];
        const palette = this.texPal[id];
        let texels: Int32Array | null;
        if (this.poolSize > 0 && this.texelPool) {
            const slot = this.poolSize - 1;
            texels = this.texelPool[slot];
            if (!texels) {
                texels = new Int32Array(this.texelLength);
                this.texelBuffers[slot] = texels;
            }
            this.poolSize = slot;
            this.texelPool[slot] = null;
            if (slot < this.retainedPoolSize) {
                this.retainedPoolSize = slot;
                if (!texture || !palette) texels.fill(0);
            }
        } else {
            let cycle: number = 0;
            let selected: number = -1;
            for (let t: number = 0; t < this.numTextures; t++) {
                if (this.activeTexels[t] && (this.texCycle[t] < cycle || selected === -1)) {
                    cycle = this.texCycle[t];
                    selected = t;
                }
            }
            texels = this.activeTexels[selected];
            this.activeTexels[selected] = null;
        }

        this.activeTexels[id] = texels;

        if (!texels || !texture || !palette) {
            return null;
        }

        if (this.lowMem) {
            this.texTrans[id] = false;
            for (let i: number = 0; i < 4096; i++) {
                const rgb: number = (texels[i] = palette[texture.data[i]] & 0xf8f8ff);
                if (rgb === 0) {
                    this.texTrans[id] = true;
                }
                texels[i + 4096] = (rgb - (rgb >>> 3)) & 0xf8f8ff;
                texels[i + 8192] = (rgb - (rgb >>> 2)) & 0xf8f8ff;
                texels[i + 12288] = (rgb - (rgb >>> 2) - (rgb >>> 3)) & 0xf8f8ff;
            }
        } else {
            if (texture.wi === 64) {
                for (let y: number = 0; y < 128; y++) {
                    for (let x: number = 0; x < 128; x++) {
                        texels[x + ((y << 7) | 0)] = palette[texture.data[(x >> 1) + (((y >> 1) << 6) | 0)]];
                    }
                }
            } else {
                for (let i: number = 0; i < 16384; i++) {
                    texels[i] = palette[texture.data[i]];
                }
            }

            this.texTrans[id] = false;
            for (let i: number = 0; i < 16384; i++) {
                texels[i] &= 0xf8f8ff;
                const rgb: number = texels[i];
                if (rgb === 0) {
                    this.texTrans[id] = true;
                }
                texels[i + 16384] = (rgb - (rgb >>> 3)) & 0xf8f8ff;
                texels[i + 32768] = (rgb - (rgb >>> 2)) & 0xf8f8ff;
                texels[i + 49152] = (rgb - (rgb >>> 2) - (rgb >>> 3)) & 0xf8f8ff;
            }
        }

        return texels;
    }

    static initColourTable(brightness: number): void {
        const randomBrightness: number = brightness + Math.random() * 0.03 - 0.015;
        const channels = new Int32Array(256);
        for (let i = 0; i < channels.length; i++) {
            channels[i] = this.gammaCorrectChannel(i, randomBrightness);
        }

        let offset: number = 0;
        for (let y: number = 0; y < 512; y++) {
            const hue: number = ((y / 8) | 0) / 64.0 + 0.0078125;
            const saturation: number = (y & 0x7) / 8.0 + 0.0625;

            for (let x: number = 0; x < 128; x++) {
                const lightness: number = x / 128.0;
                let r: number = lightness;
                let g: number = lightness;
                let b: number = lightness;

                if (saturation !== 0.0) {
                    let q: number;
                    if (lightness < 0.5) {
                        q = lightness * (saturation + 1.0);
                    } else {
                        q = lightness + saturation - lightness * saturation;
                    }

                    const p: number = lightness * 2.0 - q;
                    let t: number = hue + 0.3333333333333333;
                    if (t > 1.0) {
                        t--;
                    }

                    let d11: number = hue - 0.3333333333333333;
                    if (d11 < 0.0) {
                        d11++;
                    }

                    if (t * 6.0 < 1.0) {
                        r = p + (q - p) * 6.0 * t;
                    } else if (t * 2.0 < 1.0) {
                        r = q;
                    } else if (t * 3.0 < 2.0) {
                        r = p + (q - p) * (0.6666666666666666 - t) * 6.0;
                    } else {
                        r = p;
                    }

                    if (hue * 6.0 < 1.0) {
                        g = p + (q - p) * 6.0 * hue;
                    } else if (hue * 2.0 < 1.0) {
                        g = q;
                    } else if (hue * 3.0 < 2.0) {
                        g = p + (q - p) * (0.6666666666666666 - hue) * 6.0;
                    } else {
                        g = p;
                    }

                    if (d11 * 6.0 < 1.0) {
                        b = p + (q - p) * 6.0 * d11;
                    } else if (d11 * 2.0 < 1.0) {
                        b = q;
                    } else if (d11 * 3.0 < 2.0) {
                        b = p + (q - p) * (0.6666666666666666 - d11) * 6.0;
                    } else {
                        b = p;
                    }
                }

                const intR = channels[(r * 256.0) | 0];
                const intG = channels[(g * 256.0) | 0];
                const intB = channels[(b * 256.0) | 0];
                this.colourTable[offset++] = (intR << 16) + (intG << 8) + intB;
            }
        }

        for (let id: number = 0; id < 50; id++) {
            const texture: Pix8 | null = this.textures[id];
            if (!texture) {
                continue;
            }

            const palette: Int32Array = texture.bpal;
            const texturePalette = new Int32Array(palette.length);
            for (let i: number = 0; i < palette.length; i++) {
                const rgb = palette[i];
                texturePalette[i] = (channels[rgb >> 16] << 16) + (channels[(rgb >> 8) & 0xff] << 8) + channels[rgb & 0xff];
            }
            this.texPal[id] = texturePalette;
        }

        for (let id: number = 0; id < 50; id++) {
            this.pushTexture(id);
        }
    }

    private static gammaCorrectChannel(channel: number, gamma: number): number {
        return (Math.pow(channel / 256.0, gamma) * 256.0) | 0;
    }

    private static gammaCorrect(rgb: number, gamma: number): number {
        const intR = this.gammaCorrectChannel(rgb >> 16, gamma);
        const intG = this.gammaCorrectChannel((rgb >> 8) & 0xff, gamma);
        const intB = this.gammaCorrectChannel(rgb & 0xff, gamma);
        return (intR << 16) + (intG << 8) + intB;
    }

    private static scanTriangle(
        xA: number, xB: number, xC: number,
        yA: number, yB: number, yC: number,
        shadeA: number, shadeB: number, shadeC: number,
        shadeBits: 0 | 15 | 16, colour: number, texture?: TexturePlane
    ): void {
        if (yA <= yB && yA <= yC) {
            this.scanFromTop(xA, xB, xC, yA, yB, yC, shadeA, shadeB, shadeC, shadeBits, colour, texture, 0);
        } else if (yB <= yC) {
            this.scanFromTop(xB, xC, xA, yB, yC, yA, shadeB, shadeC, shadeA, shadeBits, colour, texture, 1);
        } else {
            this.scanFromTop(xC, xA, xB, yC, yA, yB, shadeC, shadeA, shadeB, shadeBits, colour, texture, 2);
        }
    }

    private static scanFromTop(
        xA: number, xB: number, xC: number,
        yA: number, yB: number, yC: number,
        shadeA: number, shadeB: number, shadeC: number,
        shadeBits: 0 | 15 | 16, colour: number, texture: TexturePlane | undefined, topIndex: number
    ): void {
        const top = Math.max(0, yA);
        const endB = Math.min(Pix2D.clipMaxY, yB);
        const endC = Math.min(Pix2D.clipMaxY, yC);
        const bottom = Math.max(endB, endC);
        if (top >= bottom) return;

        const dxAB = yB === yA ? 0 : (((xB - xA) << 16) / (yB - yA)) | 0;
        const dxBC = yC === yB ? 0 : (((xC - xB) << 16) / (yC - yB)) | 0;
        const dxCA = yA === yC ? 0 : (((xA - xC) << 16) / (yA - yC)) | 0;
        const dsAB = !shadeBits || yB === yA ? 0 : (((shadeB - shadeA) << shadeBits) / (yB - yA)) | 0;
        const dsBC = !shadeBits || yC === yB ? 0 : (((shadeC - shadeB) << shadeBits) / (yC - yB)) | 0;
        const dsCA = !shadeBits || yA === yC ? 0 : (((shadeA - shadeC) << shadeBits) / (yA - yC)) | 0;

        const bFirst = endB < endC;
        const split = Math.max(top, Math.min(endB, endC));
        let caLeft = dxCA < dxAB;
        // Why: clipping a flat top must preserve the original vertex order on shared edges.
        if (split === top && (topIndex === 0 || (topIndex === 1 && bFirst))) {
            caLeft = bFirst ? dxCA > dxBC : dxBC > dxAB;
        }

        let leftStep = caLeft ? dxCA : dxAB;
        let rightStep = caLeft ? dxAB : dxCA;
        let leftShadeStep = caLeft ? dsCA : dsAB;
        let rightShadeStep = caLeft ? dsAB : dsCA;
        let left = ((xA << 16) + leftStep * (top - yA)) | 0;
        let right = ((xA << 16) + rightStep * (top - yA)) | 0;
        let leftShade = ((shadeA << shadeBits) + leftShadeStep * (top - yA)) | 0;
        let rightShade = ((shadeA << shadeBits) + rightShadeStep * (top - yA)) | 0;
        let off = this.scanline[top];
        const pixels = Pix2D.pixels;
        let y = top;
        for (let part = 0; part < 2 && y < bottom; part++) {
            const end = part === 0 ? split : bottom;
            if (part === 1) {
                const skipped = split - (bFirst ? yB : yC);
                const x = (((bFirst ? xB : xC) << 16) + dxBC * skipped) | 0;
                const shade = (((bFirst ? shadeB : shadeC) << shadeBits) + dsBC * skipped) | 0;
                if (bFirst !== caLeft) {
                    left = x;
                    leftShade = shade;
                    leftStep = dxBC;
                    leftShadeStep = dsBC;
                } else {
                    right = x;
                    rightShade = shade;
                    rightStep = dxBC;
                    rightShadeStep = dsBC;
                }
            }

            if (texture) {
                const dy = y - this.originY;
                let u = (texture.u + texture.uStepVertical * dy) | 0;
                let v = (texture.v + texture.vStepVertical * dy) | 0;
                let w = (texture.w + texture.wStepVertical * dy) | 0;
                for (; y < end; y++) {
                    this.textureRaster(left >> 16, right >> 16, pixels, off, texture.texels, 0, 0,
                        u, v, w, texture.uStride, texture.vStride, texture.wStride, leftShade >> 8, rightShade >> 8);
                    left = (left + leftStep) | 0;
                    right = (right + rightStep) | 0;
                    leftShade = (leftShade + leftShadeStep) | 0;
                    rightShade = (rightShade + rightShadeStep) | 0;
                    off += Pix2D.width;
                    u = (u + texture.uStepVertical) | 0;
                    v = (v + texture.vStepVertical) | 0;
                    w = (w + texture.wStepVertical) | 0;
                }
            } else if (shadeBits) {
                for (; y < end; y++) {
                    this.gouraudRaster(left >> 16, right >> 16, leftShade >> 7, rightShade >> 7, pixels, off, 0);
                    left = (left + leftStep) | 0;
                    right = (right + rightStep) | 0;
                    leftShade = (leftShade + leftShadeStep) | 0;
                    rightShade = (rightShade + rightShadeStep) | 0;
                    off += Pix2D.width;
                }
            } else {
                for (; y < end; y++) {
                    this.flatRaster(left >> 16, right >> 16, pixels, off, colour);
                    left = (left + leftStep) | 0;
                    right = (right + rightStep) | 0;
                    off += Pix2D.width;
                }
            }
        }
    }

    static gouraudTriangle(
        xA: number, xB: number, xC: number,
        yA: number, yB: number, yC: number,
        colourA: number, colourB: number, colourC: number
    ): void {
        this.scanTriangle(xA, xB, xC, yA, yB, yC, colourA, colourB, colourC, 15, 0);
    }

    private static gouraudRaster(
        xA: number, xB: number,
        colourA: number, colourB: number,
        dst: Int32Array, off: number, len: number
    ): void {
        let rgb: number;

        if (this.lowDetail) {
            let colourStep: number;

            if (this.hclip) {
                if (xB - xA > 3) {
                    colourStep = ((colourB - colourA) / (xB - xA)) | 0;
                } else {
                    colourStep = 0;
                }

                if (xB > Pix2D.sizeX) {
                    xB = Pix2D.sizeX;
                }

                if (xA < 0) {
                    colourA -= xA * colourStep;
                    xA = 0;
                }

                if (xA >= xB) {
                    return;
                }

                off += xA;
                len = (xB - xA) >> 2;
                colourStep <<= 2;
            } else if (xA < xB) {
                off += xA;
                len = (xB - xA) >> 2;

                if (len > 0) {
                    colourStep = ((colourB - colourA) * this.divTable[len]) >> 15;
                } else {
                    colourStep = 0;
                }
            } else {
                return;
            }

            if (this.trans === 0) {
                while (true) {
                    len--;

                    if (len < 0) {
                        len = (xB - xA) & 0x3;

                        if (len > 0) {
                            rgb = this.colourTable[colourA >> 8];

                            do {
                                dst[off++] = rgb;
                                len--;
                            } while (len > 0);

                            return;
                        }

                        break;
                    }

                    rgb = this.colourTable[colourA >> 8];
                    colourA += colourStep;
                    dst[off++] = rgb;
                    dst[off++] = rgb;
                    dst[off++] = rgb;
                    dst[off++] = rgb;
                }
            } else {
                const alpha: number = this.trans;
                const invAlpha: number = 256 - this.trans;

                while (true) {
                    len--;

                    if (len < 0) {
                        len = (xB - xA) & 0x3;

                        if (len > 0) {
                            rgb = this.colourTable[colourA >> 8];
                            rgb = ((((rgb & 0xff00ff) * invAlpha) >> 8) & 0xff00ff) + ((((rgb & 0xff00) * invAlpha) >> 8) & 0xff00);

                            do {
                                dst[off++] = rgb + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                                len--;
                            } while (len > 0);
                        }

                        break;
                    }

                    rgb = this.colourTable[colourA >> 8];
                    colourA += colourStep;
                    rgb = ((((rgb & 0xff00ff) * invAlpha) >> 8) & 0xff00ff) + ((((rgb & 0xff00) * invAlpha) >> 8) & 0xff00);

                    dst[off++] = rgb + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                    dst[off++] = rgb + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                    dst[off++] = rgb + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                    dst[off++] = rgb + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                }
            }
        } else if (xA < xB) {
            const colourStep: number = ((colourB - colourA) / (xB - xA)) | 0;

            if (this.hclip) {
                if (xB > Pix2D.sizeX) {
                    xB = Pix2D.sizeX;
                }

                if (xA < 0) {
                    colourA -= xA * colourStep;
                    xA = 0;
                }

                if (xA >= xB) {
                    return;
                }
            }

            off += xA;
            len = xB - xA;

            if (this.trans === 0) {
                do {
                    dst[off++] = this.colourTable[colourA >> 8];
                    colourA += colourStep;
                    len--;
                } while (len > 0);
            } else {
                const alpha: number = this.trans;
                const invAlpha: number = 256 - this.trans;

                do {
                    rgb = this.colourTable[colourA >> 8];
                    colourA += colourStep;
                    rgb = ((((rgb & 0xff00ff) * invAlpha) >> 8) & 0xff00ff) + ((((rgb & 0xff00) * invAlpha) >> 8) & 0xff00);

                    dst[off++] = rgb + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                    len--;
                } while (len > 0);
            }
        }
    }

    static flatTriangle(
        xA: number, xB: number, xC: number,
        yA: number, yB: number, yC: number,
        colour: number
    ): void {
        this.scanTriangle(xA, xB, xC, yA, yB, yC, 0, 0, 0, 0, colour);
    }

    private static flatRaster(
        xA: number, xB: number,
        dst: Int32Array, off: number,
        colour: number
    ): void {
        if (this.hclip) {
            if (xB > Pix2D.sizeX) {
                xB = Pix2D.sizeX;
            }

            if (xA < 0) {
                xA = 0;
            }
        }

        if (xA >= xB) {
            return;
        }

        off += xA;
        let len: number = (xB - xA) >> 2;

        if (this.trans === 0) {
            while (true) {
                len--;

                if (len < 0) {
                    len = (xB - xA) & 0x3;

                    while (true) {
                        len--;

                        if (len < 0) {
                            return;
                        }

                        dst[off++] = colour;
                    }
                }

                dst[off++] = colour;
                dst[off++] = colour;
                dst[off++] = colour;
                dst[off++] = colour;
            }
        } else {
            const alpha: number = this.trans;
            const invAlpha: number = 256 - this.trans;
            colour = ((((colour & 0xff00ff) * invAlpha) >> 8) & 0xff00ff) + ((((colour & 0xff00) * invAlpha) >> 8) & 0xff00);

            while (true) {
                len--;

                if (len < 0) {
                    len = (xB - xA) & 0x3;

                    while (true) {
                        len--;

                        if (len < 0) {
                            return;
                        }

                        dst[off++] = colour + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                    }
                }

                dst[off++] = colour + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                dst[off++] = colour + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                dst[off++] = colour + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
                dst[off++] = colour + ((((dst[off] & 0xff00ff) * alpha) >> 8) & 0xff00ff) + ((((dst[off] & 0xff00) * alpha) >> 8) & 0xff00);
            }
        }
    }

    static textureTriangle(
        xA: number, xB: number, xC: number,
        yA: number, yB: number, yC: number,
        shadeA: number, shadeB: number, shadeC: number,
        originX: number, originY: number, originZ: number,
        txB: number, txC: number,
        tyB: number, tyC: number,
        tzB: number, tzC: number,
        texture: number
    ): void {
        const texels: Int32Array | null = this.getTexels(texture);
        this.opaque = !this.texTrans[texture];

        const verticalX: number = originX - txB;
        const verticalY: number = originY - tyB;
        const verticalZ: number = originZ - tzB;

        const horizontalX: number = txC - originX;
        const horizontalY: number = tyC - originY;
        const horizontalZ: number = tzC - originZ;

        const u: number = (horizontalX * originY - horizontalY * originX) << 14;
        const uStride: number = (horizontalY * originZ - horizontalZ * originY) << 8;
        const uStepVertical: number = (horizontalZ * originX - horizontalX * originZ) << 5;

        const v: number = (verticalX * originY - verticalY * originX) << 14;
        const vStride: number = (verticalY * originZ - verticalZ * originY) << 8;
        const vStepVertical: number = (verticalZ * originX - verticalX * originZ) << 5;

        const w: number = (verticalY * horizontalX - verticalX * horizontalY) << 14;
        const wStride: number = (verticalZ * horizontalY - verticalY * horizontalZ) << 8;
        const wStepVertical: number = (verticalX * horizontalZ - verticalZ * horizontalX) << 5;

        this.scanTriangle(xA, xB, xC, yA, yB, yC, shadeA, shadeB, shadeC, 16, 0, {
            texels, u, v, w, uStride, vStride, wStride, uStepVertical, vStepVertical, wStepVertical
        });
    }

    private static textureRaster(
        xA: number, xB: number,
        dst: Int32Array, off: number,
        texels: Int32Array | null,
        curU: number, curV: number,
        u: number, v: number, w: number,
        uStride: number, vStride: number, wStride: number,
        shadeA: number, shadeB: number
    ): void {
        if (!texels) {
            return;
        }

        if (xA >= xB) {
            return;
        }

        let shadeStrides: number;
        let strides: number;
        if (this.hclip) {
            shadeStrides = ((shadeB - shadeA) / (xB - xA)) | 0;

            if (xB > Pix2D.sizeX) {
                xB = Pix2D.sizeX;
            }

            if (xA < 0) {
                shadeA -= xA * shadeStrides;
                xA = 0;
            }

            if (xA >= xB) {
                return;
            }

            strides = (xB - xA) >> 3;
            shadeStrides <<= 12;
        } else {
            if (xB - xA > 7) {
                strides = (xB - xA) >> 3;
                shadeStrides = ((shadeB - shadeA) * this.divTable[strides]) >> 6;
            } else {
                strides = 0;
                shadeStrides = 0;
            }
        }

        shadeA <<= 9;
        off += xA;

        let nextU: number;
        let nextV: number;
        let curW: number;
        let dx: number;
        let stepU: number;
        let stepV: number;
        let shadeShift: number;

        if (this.lowMem) {
            nextU = 0;
            nextV = 0;

            dx = xA - this.originX;
            u = u + (uStride >> 3) * dx;
            v = v + (vStride >> 3) * dx;
            w = w + (wStride >> 3) * dx;
            u |= 0;
            v |= 0;
            w |= 0;

            curW = w >> 12;

            if (curW !== 0) {
                curU = (u / curW) | 0;
                curV = (v / curW) | 0;

                if (curU < 0) {
                    curU = 0;
                } else if (curU > 4032) {
                    curU = 4032;
                }
            }

            u = u + uStride;
            v = v + vStride;
            w = w + wStride;
            u |= 0;
            v |= 0;
            w |= 0;

            curW = w >> 12;

            if (curW !== 0) {
                nextU = (u / curW) | 0;
                nextV = (v / curW) | 0;

                if (nextU < 7) {
                    nextU = 7;
                } else if (nextU > 4032) {
                    nextU = 4032;
                }
            }

            stepU = (nextU - curU) >> 3;
            stepV = (nextV - curV) >> 3;
            curU += (shadeA >> 3) & 0xc0000;
            shadeShift = shadeA >> 23;

            if (this.opaque) {
                while (strides-- > 0) {
                    dst[off++] = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift;
                    curU = nextU;
                    curV = nextV;

                    u += uStride;
                    v += vStride;
                    w += wStride;
                    u |= 0;
                    v |= 0;
                    w |= 0;

                    curW = w >> 12;

                    if (curW !== 0) {
                        nextU = (u / curW) | 0;
                        nextV = (v / curW) | 0;

                        if (nextU < 7) {
                            nextU = 7;
                        } else if (nextU > 4032) {
                            nextU = 4032;
                        }
                    }

                    stepU = (nextU - curU) >> 3;
                    stepV = (nextV - curV) >> 3;
                    shadeA += shadeStrides;
                    curU += (shadeA >> 3) & 0xc0000;
                    shadeShift = shadeA >> 23;
                }

                strides = (xB - xA) & 0x7;

                while (strides-- > 0) {
                    dst[off++] = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;
                }
            } else {
                while (strides-- > 0) {
                    let rgb: number;
                    if ((rgb = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU = nextU;
                    curV = nextV;

                    u += uStride;
                    v += vStride;
                    w += wStride;
                    u |= 0;
                    v |= 0;
                    w |= 0;

                    curW = w >> 12;

                    if (curW !== 0) {
                        nextU = (u / curW) | 0;
                        nextV = (v / curW) | 0;

                        if (nextU < 7) {
                            nextU = 7;
                        } else if (nextU > 4032) {
                            nextU = 4032;
                        }
                    }

                    stepU = (nextU - curU) >> 3;
                    stepV = (nextV - curV) >> 3;
                    shadeA += shadeStrides;
                    curU += (shadeA >> 3) & 0xc0000;
                    shadeShift = shadeA >> 23;
                }

                strides = (xB - xA) & 0x7;

                while (strides-- > 0) {
                    let rgb: number;
                    if ((rgb = texels[(curV & 0xfc0) + (curU >> 6)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;
                }
            }
        } else {
            nextU = 0;
            nextV = 0;

            dx = xA - this.originX;
            u = u + (uStride >> 3) * dx;
            v = v + (vStride >> 3) * dx;
            w = w + (wStride >> 3) * dx;
            u |= 0;
            v |= 0;
            w |= 0;

            curW = w >> 14;

            if (curW !== 0) {
                curU = (u / curW) | 0;
                curV = (v / curW) | 0;

                if (curU < 0) {
                    curU = 0;
                } else if (curU > 16256) {
                    curU = 16256;
                }
            }

            u = u + uStride;
            v = v + vStride;
            w = w + wStride;
            u |= 0;
            v |= 0;
            w |= 0;

            curW = w >> 14;

            if (curW !== 0) {
                nextU = (u / curW) | 0;
                nextV = (v / curW) | 0;

                if (nextU < 7) {
                    nextU = 7;
                } else if (nextU > 16256) {
                    nextU = 16256;
                }
            }

            stepU = (nextU - curU) >> 3;
            stepV = (nextV - curV) >> 3;
            curU += shadeA & 0x600000;
            shadeShift = shadeA >> 23;

            if (this.opaque) {
                while (strides-- > 0) {
                    dst[off++] = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;

                    dst[off++] = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift;
                    curU = nextU;
                    curV = nextV;

                    u += uStride;
                    v += vStride;
                    w += wStride;
                    u |= 0;
                    v |= 0;
                    w |= 0;

                    curW = w >> 14;

                    if (curW !== 0) {
                        nextU = (u / curW) | 0;
                        nextV = (v / curW) | 0;

                        if (nextU < 7) {
                            nextU = 7;
                        } else if (nextU > 16256) {
                            nextU = 16256;
                        }
                    }

                    stepU = (nextU - curU) >> 3;
                    stepV = (nextV - curV) >> 3;
                    shadeA += shadeStrides;
                    curU += shadeA & 0x600000;
                    shadeShift = shadeA >> 23;
                }

                strides = (xB - xA) & 0x7;

                while (strides-- > 0) {
                    dst[off++] = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift;
                    curU += stepU;
                    curV += stepV;
                }
            } else {
                while (strides-- > 0 && texels) {
                    let rgb: number;
                    if ((rgb = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;

                    if ((rgb = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU = nextU;
                    curV = nextV;

                    u += uStride;
                    v += vStride;
                    w += wStride;
                    u |= 0;
                    v |= 0;
                    w |= 0;

                    curW = w >> 14;

                    if (curW !== 0) {
                        nextU = (u / curW) | 0;
                        nextV = (v / curW) | 0;

                        if (nextU < 7) {
                            nextU = 7;
                        } else if (nextU > 16256) {
                            nextU = 16256;
                        }
                    }

                    stepU = (nextU - curU) >> 3;
                    stepV = (nextV - curV) >> 3;
                    shadeA += shadeStrides;
                    curU += shadeA & 0x600000;
                    shadeShift = shadeA >> 23;
                }

                strides = (xB - xA) & 0x7;

                while (strides-- > 0 && texels) {
                    let rgb: number;
                    if ((rgb = texels[(curV & 0x3f80) + (curU >> 7)] >>> shadeShift) !== 0) {
                        dst[off] = rgb;
                    }
                    off++;
                    curU += stepU;
                    curV += stepV;
                }
            }
        }
    }
}
