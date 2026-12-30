import { gameHttpUrl } from './target.js';

export async function fetchJagChecksums(): Promise<number[] | null> {
    try {
        const response = await fetch(gameHttpUrl('/crc'), { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!response.ok) return null;
        const data = new DataView(await response.arrayBuffer());
        if (data.byteLength !== 40) return null;
        const values = Array.from({ length: 9 }, (_, i) => data.getInt32(i * 4));
        const checksum = values.reduce((sum, value) => ((sum << 1) + value) | 0, 1234);
        return values[8] !== 0 && checksum === data.getInt32(36) ? values : null;
    } catch {
        return null;
    }
}
