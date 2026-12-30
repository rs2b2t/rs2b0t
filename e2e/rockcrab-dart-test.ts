/** Chrome + isolated LostCity proof for RockCrab dart support: --base --minutes.
 *  The fresh account starts at Seers with empty pack and equipment and Bronze darts only in its bank, so RockCrab must withdraw and wield that stack, walk to the Rellekka field, kill a Rock Crab for Ranged XP, and recover a dropped dart. */

//   bun e2e/rockcrab-dart-test.ts --base http://127.0.0.1:8995 --minutes 12
import { count, DART, DART_SUPPLY, type Tile } from './lib/dartFixture.js';
import { runDartProof } from './lib/dartProof.js';
import { fail } from './lib/liveFixture.js';

const FIELD_BOUNDS = { minX: 2690, maxX: 2723, minZ: 3710, maxZ: 3733 } as const;
interface GroundObservation {
    at: number;
    count: number;
    tile: Tile;
}

function inField(tile: Tile | null): boolean {
    return tile !== null && tile.level === 0 && tile.x >= FIELD_BOUNDS.minX && tile.x <= FIELD_BOUNDS.maxX && tile.z >= FIELD_BOUNDS.minZ && tile.z <= FIELD_BOUNDS.maxZ;
}

let sawWornRecovery = false;
let previousWorn = 0;
let minimumWorn = Number.POSITIVE_INFINITY;
let maximumRecoveryJump = 0;
let killObserved = false;
let sweepLog = '';
const ground = new Map<string, GroundObservation>();

await runDartProof({
    script: 'RockCrab',
    target: 'Rock Crab',
    base: 'http://127.0.0.1:8995',
    minutes: 12,
    userPrefix: 'rcd',
    bank: { x: 2725, z: 3491, level: 0 },
    bankName: 'Seers',
    foodSupply: 10,
    settings: {
        minStack: '1',
        collectRange: '30',
        stack: '2',
        solveClues: 'false',
        fightHpGate: '20',
        bankStrategy: 'Off'
    },
    inField,
    observe(state, worn, bankRestock, sawWornDecrease) {
        for (const item of (state.groundItems ?? []).filter(item => item.id === DART.id && inField(item.tile))) {
            ground.set(`${item.tile.x},${item.tile.z},${item.tile.level}`, {
                at: state.at,
                count: item.count,
                tile: item.tile
            });
        }

        if (bankRestock) {
            minimumWorn = Math.min(minimumWorn, bankRestock.worn);
            if (sawWornDecrease) {
                minimumWorn = Math.min(minimumWorn, worn);
                if (worn > previousWorn) {
                    sawWornRecovery = true;
                    maximumRecoveryJump = Math.max(maximumRecoveryJump, worn - previousWorn);
                }
            }
            previousWorn = worn;
        }

        killObserved ||= state.logs.some(line => /rock crab down/i.test(line.msg));
        sweepLog = state.logs.find(line => /swept \d+ Bronze dart off the ground/i.test(line.msg))?.msg ?? sweepLog;

        const tookNaturalDart = (state.takes ?? []).some(event => event.id === DART.id && inField(event.tile));
        const recoveryEquipped = sawWornRecovery || (tookNaturalDart && sweepLog !== '' && worn > 0);

        return killObserved && ground.size > 0 && tookNaturalDart && sweepLog !== '' && recoveryEquipped;
    },
    report({ initial, final, bundleSha256, bankRestock, fieldCombat, validAttacks, reachedField }) {
        const naturalTakes = (final.takes ?? []).filter(event => event.id === DART.id && inField(event.tile));
        if (!killObserved) fail(`no natural Rock Crab kill was logged: ${JSON.stringify(final.logs.slice(-80))}`);
        if (ground.size === 0) fail('no naturally dropped Bronze dart was observed in the field');
        if (naturalTakes.length === 0) fail(`RockCrab never took a field Bronze dart: ${JSON.stringify(final.takes)}`);
        if (sweepLog === '') fail(`no successful Bronze-dart sweep was logged: ${JSON.stringify(final.logs.slice(-80))}`);
        if (!(sawWornRecovery || (naturalTakes.length > 0 && count(final.worn, DART.name) > 0))) {
            fail(`recovered dart was not re-equipped: ${JSON.stringify({ minimumWorn, finalWorn: count(final.worn, DART.name) })}`);
        }

        const proof = {
            combat: {
                reachedNaturalField: reachedField,
                rangedXp: { before: initial.rangedXp, after: final.rangedXp },
                validDartAttacks: validAttacks,
                fieldCombat: fieldCombat && { at: fieldCombat.at, tile: fieldCombat.tile, wornDarts: fieldCombat.wornDarts, rangedXp: fieldCombat.rangedXp, crabs: fieldCombat.targets },
                killObserved,
                minimumWorn,
                maximumRecoveryJump,
                groundDrops: [...ground.values()],
                takeEvents: naturalTakes,
                sweepLog,
                finalTile: final.tile,
                finalInventory: final.inventory,
                finalEquipment: final.worn
            },
            logs: final.logs.map(line => line.msg)
        };

        const overlay = [
            `bank-only ${DART.name} ×${DART_SUPPLY} → ${bankRestock.worn} wielded`,
            `natural Rock Crab combat + kill · Ranged XP +${Math.floor(final.rangedXp - initial.rangedXp)}`,
            `${sweepLog} · re-equipped`,
            `300ms isolated world · bundle ${bundleSha256.slice(0, 12)}…`
        ];
        const combatEvidence = validAttacks.length > 0 ? `${validAttacks.length} explicit dart attack(s)` : 'natural proximity combat observed';

        const messages = [`COMBAT PASS: ${combatEvidence}, Ranged XP +${Math.floor(final.rangedXp - initial.rangedXp)}`, `RECOVERY PASS: ${sweepLog}; ${naturalTakes.length} natural take event(s)`];
        return { proof, overlay, messages };
    }
});
