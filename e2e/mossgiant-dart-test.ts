/** Live proof for MossGiant dart support (#420): --base --minutes.
 *  A fresh account at Ardougne North bank with empty pack and worn slots; darts and food exist only in the bank, so MossGiant must withdraw the dart stack as projectiles rather than a durable bow weapon, equip them, walk to the safespot and land Ranged XP with darts worn. */

//   bun e2e/mossgiant-dart-test.ts --base http://127.0.0.1:8888 --minutes 10
import { near } from './lib/dartFixture.js';
import { runDartProof } from './lib/dartProof.js';
import { fail } from './lib/liveFixture.js';

const BANK_TILE = { x: 2615, z: 3332, level: 0 } as const;
const SAFESPOT = { x: 2553, z: 3406, level: 0 } as const;
const FIELD_RADIUS = 12;

let startLog = '';
let killObserved = false;
const dartBanner = /darts 'Bronze dart'/i;

await runDartProof({
    script: 'MossGiant',
    target: 'Moss giant',
    base: 'http://127.0.0.1:8888',
    minutes: 10,
    userPrefix: 'mgd',
    bank: BANK_TILE,
    bankName: 'Ardougne North',
    foodSupply: 15,
    settings: {
        eatHp: '40',
        panicHp: '20',
        buryBones: 'false',
        bankCommonJunk: 'false',
        safespotTile: JSON.stringify(SAFESPOT),
        bankTile: JSON.stringify(BANK_TILE)
    },
    inField: tile => near(tile, SAFESPOT, FIELD_RADIUS),
    observe(state) {
        startLog = state.logs.find(line => /MossGiant — style range.*darts/i.test(line.msg))?.msg ?? startLog;

        killObserved ||= state.logs.some(line => /moss giant down/i.test(line.msg));
        return dartBanner.test(startLog);
    },
    report({ initial, final, username, bankRestock, fieldCombat, validAttacks, reachedField, sawWornDecrease }) {
        if (!dartBanner.test(startLog)) fail(`startup log did not announce dart loadout: '${startLog}' / ${JSON.stringify(final.logs.slice(0, 20))}`);

        const proof = {
            combat: {
                reachedField,
                fieldCombat: fieldCombat && { at: fieldCombat.at, tile: fieldCombat.tile, wornDarts: fieldCombat.wornDarts, rangedXp: fieldCombat.rangedXp, giants: fieldCombat.targets },
                validAttacks: validAttacks.length,
                rangedXp: { from: initial.rangedXp, to: final.rangedXp },
                sawWornDecrease,
                killObserved,
                startLog
            },
            final: {
                tile: final.tile,
                worn: final.worn,
                inventory: final.inventory,
                status: final.status
            }
        };
        const overlay = [
            `user ${username}`,
            bankRestock.withdrawnLog,
            `Ranged XP ${initial.rangedXp} → ${final.rangedXp}`,
            `worn darts decreased from ${bankRestock.worn}`,
            `field combat: ${fieldCombat ? 'yes' : `attacks=${validAttacks.length}`}`,
            `kill log: ${killObserved ? 'yes' : 'not required'}`
        ];

        return { proof, overlay };
    }
});
