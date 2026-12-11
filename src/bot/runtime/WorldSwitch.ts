import { supportsWorldRouting } from '../../client/config/target.js';
import type { WorldNumber } from '../../client/config/worlds.js';

export type ArmourTripStatus = 'home' | 'shopping' | 'switching' | 'return-pending' | 'failed';

export interface ArmourTrip {
    status(): ArmourTripStatus;
    visit(): boolean;
    returnHome(success: boolean, reason?: string): boolean;
    failureReason(): string | undefined;
    clearFailure(): void;
}

let connectedWorld: () => WorldNumber | null = () => null;
let controls: ArmourTrip | undefined;

export function bindArmourTrip(world: () => WorldNumber | null, trip?: ArmourTrip): void {
    connectedWorld = world;
    controls = trip;
}

export const dragonArmourTrip = {
    world: () => supportsWorldRouting() ? connectedWorld() : null,
    status: () => controls?.status() ?? 'home',
    visit: () => controls?.visit() ?? false,
    returnHome: (success: boolean, reason?: string) => controls?.returnHome(success, reason) ?? false,
    failureReason: () => controls?.failureReason(),
    clearFailure: () => controls?.clearFailure()
};

export async function waitForWorldSwitch(prepare: () => boolean, signal: AbortSignal, timeoutMs = 30_000): Promise<boolean> {
    const deadline = performance.now() + timeoutMs;
    while (!signal.aborted) {
        if (prepare()) return true;
        if (performance.now() >= deadline) return false;
        await new Promise<void>(resolve => {
            const finish = () => {
                clearTimeout(timer);
                signal.removeEventListener('abort', finish);
                resolve();
            };
            const timer = setTimeout(finish, 100);
            signal.addEventListener('abort', finish, { once: true });
        });
    }
    return false;
}
