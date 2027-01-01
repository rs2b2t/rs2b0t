import type { Case } from './manifestTypes.js';

/** Every case the e2e suite can run. The runner iterates this; nothing globs the directory. */
export const CASES: readonly Case[] = [
    {
        id: 'boneburier-bank-live',
        harness: 'boneburier-bank-live.ts',
        covers: { scripts: ['BoneBurier'] },
        status: 'vetted',
        provenAt: 'f6700b76',
        budgetMin: 5,
        note: 'Varrock West stocked with 3000 dragon bones: default settings (instant bank leg) proved 103 buried in 150 s (41.1 bones/min, 177k Prayer XP/hr, 4/4 instant trips); FAST_BANK=0 runs the confirmed route for a baseline.'
    },
    {
        id: 'gemcutter-bank-live',
        harness: 'gemcutter-bank-live.ts',
        covers: { scripts: ['GemCutter'] },
        status: 'vetted',
        provenAt: 'b6d08709',
        budgetMin: 5,
        note: 'Varrock West stocked with 1500 uncut sapphires and a chisel: default settings (instant bank leg, three-check empty confirmation) proved 496 cut in 90 s (330.5/min, 19/19 instant trips) against 361 (238.5/min) with FAST_BANK=0.'
    },
    {
        id: 'magic-axe-hut-live',
        harness: 'magic-axe-hut-live.ts',
        covers: { scripts: ['MagicAxeHut'] },
        status: 'vetted',
        provenAt: '43319ed2',
        budgetMin: 20,
        note: 'East Ardougne start with only a rune scimitar equipped and lobsters, super potions, prayer potions and a lockpick banked: provisions with the default 5 super potions, takes the Deserted Keep lever, picks the hut door and reports combat XP. Proven: 1139 combat XP in 3 min and a 2 min default-settings pass fighting at (3191,3958).'
    },
    {
        id: 'cannon-ranger-live',
        harness: 'cannon-ranger-live.ts',
        covers: { scripts: ['CannonRanger'] },
        status: 'vetted',
        provenAt: 'a5a4933d',
        budgetMin: 12,
        note: 'Ardougne West start with the Dwarf cannon set, 6000 cannonballs, magic shortbow and rune arrows banked: default settings (5000-ball and 5000-arrow trip targets) place the cannon on the south tile 2528,3371, keep it loaded and prove ranged XP, ball consumption and firing from the balls each top-up takes. Proven: 3 min run gave rangedXp=2916, balls 6000 to 4915, 21 shot logs and firing confirmed.'
    },
    {
        id: 'shades-of-mortton-expedition',
        harness: 'shades-of-mortton-live.ts',
        covers: { scripts: ['ShadesOfMortton'] },
        status: 'documented',
        documentedIn: 'docs/how-to/run-shades-of-mortton.md',
        manual: true,
        args: ['expedition'],
        budgetMin: 15,
        note: 'Local disposable account completes a hunt, buyback, cremation and chest cycle without a second bank visit. Supply, prayer and alchemy probes are available separately.'
    },
    {
        id: 'shades-of-mortton-cycle',
        harness: 'shades-of-mortton-live.ts',
        covers: { scripts: ['ShadesOfMortton'] },
        status: 'documented',
        documentedIn: 'docs/how-to/run-shades-of-mortton.md',
        manual: true,
        args: ['cycle'],
        budgetMin: 35,
        note: 'Local disposable account checks Fiyr cremations, matching chests and a second hunt. Other harness modes isolate progression and renewable supplies.'
    },
    {
        id: 'gnome-magic-north-stair-live',
        harness: 'gnome-magic-north-stair-live.ts',
        covers: { scripts: ['GnomeMagicChopper'] },
        status: 'unvetted',
        manual: true,
        budgetMin: 5,
        note: 'Starts north of the bank and checks the northern staircase ascent during gear bootstrap. Requires ENGINE_DIR for an isolated client deployment.'
    },
    {
        id: 'gnome-magic-full-pack-fruit-live',
        harness: 'gnome-fruit-bank-live.ts',
        covers: { scripts: ['GnomeMagicChopper'] },
        status: 'unvetted',
        manual: true,
        budgetMin: 12,
        note: 'Seeds a full 28-slot pack with Strange fruit after the first log bank trip; the script must bank the fruit and resume chopping. Requires a local revision-289 engine and per-account cheats.'
    },
    {
        id: 'desktop-storage-ipc',
        harness: 'desktop-storage-ipc-test.ts',
        ownsServices: true,
        covers: { subsystems: ['multibox'] },
        status: 'vetted',
        provenAt: '8c750b2b',
        manual: true,
        budgetMin: 3,
        note: 'Isolated Electron profile checks frame settings sync, frame replacement, reloads, external writes and zero missing IPC bridge errors. Requires desktop dependencies and a display; no game login.'
    },
    {
        id: 'account-leveler-concurrent',
        harness: 'account-leveler-concurrent-test.ts',
        covers: { scripts: ['AccountLeveler'], subsystems: ['multibox'] },
        status: 'unvetted',
        manual: true,
        budgetMin: 25,
        note: 'Twenty disposable local accounts check shopping, combat progress, camp variety and death recovery. Requires the local engine and account fixtures; the full swarm has not been validated.'
    },
    {
        id: 'desktop-instances',
        harness: 'desktop-instances-test.ts',
        ownsServices: true,
        covers: { subsystems: ['multibox'] },
        status: 'vetted',
        provenAt: 'dc9ded2f381c756a06a21483ed733b85b9bf4b5b',
        manual: true,
        budgetMin: 3,
        note: 'Two live launcher builds and real Electron windows share saved accounts/settings across separate ports. Checks migration, concurrent vault edits, iframe storage, zero synchronous settings reads during path drawing, write/revert races, persistence and independent shutdown. Requires desktop dependencies and a display; no game login.'
    },
    {
        id: 'lostcity-strike-safespot-live',
        harness: 'lostcity-strike-safespot-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: 'bef82841aaff06f447e0924836a4fa6a9de302b8',
        manual: true,
        budgetMin: 24,
        note: 'Fresh Magic 13 accounts fight the Tree Spirit with Fire Strike and no protection prayer. Checks safespot damage, rune exhaustion, retained food and five staves at quest completion.'
    },
    {
        id: 'snape-bank-distance-653-live',
        harness: 'snape-bank-distance-653-live.ts',
        covers: { scripts: ['HerbloreSecondaries'] },
        status: 'vetted',
        provenAt: '0a2d971942e2fb815dc8bacad2e77407178d112d',
        manual: true,
        budgetMin: 5,
        note: 'Fresh local account banks 28 Snape grass at Falador East and returns to gather with teleports disabled. Checks travelled distance and saves logs and a screenshot.'
    },
    {
        id: 'duel-clue-373-live',
        harness: 'duel-clue-373-live.ts',
        covers: { scripts: ['ClueSolver', 'DuelArena'], subsystems: ['clues', 'multibox'] },
        status: 'vetted',
        provenAt: '1b66e152',
        manual: true,
        budgetMin: 7,
        note: 'Two fresh local accounts negotiate a no-stake obstacle duel, dig clue3554, forfeit, open the casket outside and bank the reward. Both players retain their starting HP. Saves logs and screenshots.'
    },
    {
        id: 'potionmaker-empty-secondary-live',
        harness: 'potionmaker-empty-secondary-live.ts',
        covers: { scripts: ['PotionMaker'] },
        status: 'vetted',
        provenAt: '7217e27b',
        manual: true,
        budgetMin: 3,
        note: 'Fresh local account holds unfinished potions with no secondary banked; verifies the stop, closed bank and preserved batch.'
    },
    {
        id: 'firemaker-empty-bank-live',
        harness: 'firemaker-empty-bank-live.ts',
        covers: { scripts: ['Firemaker'] },
        status: 'vetted',
        provenAt: '8cc200c08aa8a732b6742b38e832782c39faff86',
        manual: true,
        budgetMin: 3,
        note: 'Fresh local account with a tinderbox and no banked logs; verifies the ready empty-bank stop and saves a screenshot.'
    },
    {
        id: 'mortton-shop-798-live',
        harness: 'mortton-shop-798-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['nav'] },
        status: 'vetted',
        provenAt: 'aec09f58',
        manual: true,
        budgetMin: 5,
        note: 'Fresh local account walks town and temple into Razmire, then from Razmire through both doors to Ulsquire. Saves route logs and screenshots.'
    },
    {
        id: 'cookbot-zanaris-live',
        harness: 'cookbot-zanaris-live.ts',
        covers: { scripts: ['CookBot'] },
        status: 'vetted',
        provenAt: '3fe15f03',
        manual: true,
        budgetMin: 4,
        note: 'Fresh local account completes Lost City, opts into Zanaris banking, withdraws a banked shrimp and cooks it at the nearby range.'
    },
    ...(['missing-dds', 'missing-superanti', 'sharks14', 'guardian', 'reward'] as const).map(scenario => ({
        id: `jive-private-${scenario}`,
        harness: 'jive-private-live.ts',
        covers: { scripts: ['JiveDragons'] as const, subsystems: ['clues'] as const },
        status: 'unvetted' as const,
        manual: true as const,
        env: { JIVE_SCENARIO: scenario },
        budgetMin: 12,
        note: 'Offline-authored, not run. PRIVATE 8891 and RUNTIME_AUTHORIZED only; explicit bundle, fresh jive-private-observer stream and reward fixture hash required. Setup/cleanup: e2e/jive-private-setup.md.'
    })),
    {
        id: 'jivedragons-clue-bank-live',
        harness: 'jivedragons-clue-bank-live.ts',
        covers: { scripts: ['JiveDragons'] },
        status: 'unvetted',
        manual: true,
        budgetMin: 10,
        note: 'PRIVATE 8891 only, explicit RUNTIME_AUTHORIZED=1 after producer handoff. Fresh attested candidate; blue dungeon clue2693/trail_status0, Falador egress before bank, actual hide deposit with clue held, then solver path progress. No combat-refill requirement.'
    },
    {
        id: 'jivedragons-black-range-live',
        harness: 'jivedragons-black-range-live.ts',
        covers: { scripts: ['JiveDragons'] },
        status: 'unvetted',
        manual: true,
        args: ['--site', 'black', '--style', 'range', '--stand', '1', '--tick', '200', '--minutes', '4', '--no-starve'],
        budgetMin: 10,
        note: 'PRIVATE 8891 only; ENGINE_DIR ends /shilo-private/engine, HEADED=1 SLOWMO=0, BLACK_SERVER_TRACE and candidate E2E_CLIENT_PAGE/BLACK_BUNDLE required. Full Sharks after equip; real Drop/Bury/Take, XP and NPC54 lifetimes. Closer-position safety remains a separate unvetted claim.'
    },
    {
        id: 'jivedragons-blue-readiness-live',
        harness: 'jivedragons-black-range-live.ts',
        covers: { scripts: ['JiveDragons'] },
        status: 'unvetted',
        manual: true,
        args: ['--site', 'blue', '--style', 'range', '--stand', '1', '--tick', '200', '--minutes', '3', '--no-starve'],
        budgetMin: 8,
        note: 'PRIVATE candidate only: same explicit environment as Black case. Blue NPC55 moving readiness at safe range6, full-food bones/bury/hide/other/return and authoritative deaths; foreign claims covered separately by unit tests.'
    },
    {
        id: 'shilo-north-bank-live',
        harness: 'shilo-north-bank-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'unvetted',
        manual: true,
        budgetMin: 18,
        note: 'PRIVATE world only: BASE localhost:8891, HEADED=1, E2E_CLIENT_PAGE=/bot-north-green.html and NORTH_SERVER_TRACE required. Three stationary north-only NPC317 spawns; actual Fisher full catch, teller deposit, bridge return and next catch. Never run on shared 8890.'
    },
    {
        id: 'leather-thread-279-live',
        harness: 'leather-thread-279-live.ts',
        covers: { scripts: ['LeatherCrafter'] },
        status: 'vetted',
        provenAt: '5b423ccaa000b99bbb0b9a900e337755c6684d4e',
        manual: true,
        budgetMin: 10,
        note: 'Fresh local account; no thread, banked leather and coins at Varrock West. Actual nearest-shop purchase, original-bank return and Crafting XP; screenshots docs/e2e/issue-279*.png.'
    },
    {
        id: 'nature-runner-coins-739-live',
        harness: 'nature-runner-coins-739-live.ts',
        covers: { scripts: ['JiveRC'] },
        status: 'vetted',
        provenAt: '39e3095468c329823aabd554db5455c2cef02401',
        budgetMin: 3,
        note: 'drops 450 Coins outside the altar and proves the runner takes that ground stack into inventory'
    },
    {
        id: 'witchs-house-patrol-847-live',
        harness: 'witchs-house-patrol-847-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: '50642e21fb6f0736cd85fa01188cef71fb65035b',
        budgetMin: 12,
        note: 'Fresh account after the diary stage; running disabled. Obtains the fountain key, crosses to the shed, defeats every form and returns the ball without a catch. Trace and screenshot: docs/e2e/issue-847.*'
    },
    {
        id: 'deathplateau-secret-path-843-live',
        harness: 'deathplateau-secret-path-843-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: '90eae720314783c6df7b8937cc772717d66a2d33',
        budgetMin: 6,
        note: 'Fresh account scouts from inside Tenzing’s hut, returns through the stile and completes the quest without entering the Thrower Troll approach or losing hitpoints.'
    },
    {
        id: 'deathplateau-cocktail-844-live',
        harness: 'deathplateau-cocktail-844-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: '90eae720314783c6df7b8937cc772717d66a2d33',
        budgetMin: 6,
        note: 'Fresh sober Harold drinks a premade Blurberry special and gives an IOU on the first 101gp stake; all 500 starting coins remain.'
    },
    {
        id: 'deathplateau-scout-470-live',
        harness: 'deathplateau-scout-470-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: 'baf798efe70b4d892fd232b2926e635b266e07db',
        budgetMin: 8,
        note: 'starts three tiles south of the scout zone with the secret map and proves AIOQuester enters the zone and advances death_map from 7 to 8'
    },
    {
        id: 'clue-rune-budget-593-live',
        harness: 'clue-rune-budget-593-live.ts',
        covers: { scripts: ['ClueSolver'], subsystems: ['clues'] },
        status: 'vetted',
        provenAt: '2773b993e38a40c737beb2c34901238f28632dbb',
        budgetMin: 6,
        note: 'prepares a Hans clue from a real bank and proves 20 Law, 100 Air, 20 Earth, 20 Fire and 20 Water runes plus the ten-food cap'
    },
    {
        id: 'catherby-sweep-687-live',
        harness: 'catherby-sweep-687-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'vetted',
        provenAt: 'adeab3c5186429fcd01479bb1180b488a552dbf5',
        budgetMin: 7,
        note: 'starts within 28 tiles of camp with no visible fishing NPC and proves a shoreline sweep produces a real catch and Fishing XP'
    },
    {
        id: 'fishing-gear-749-live',
        harness: 'fishing-gear-749-live.ts',
        covers: { subsystems: ['random-events'] },
        status: 'vetted',
        provenAt: '08632baa06d5649e3aaa50004a21bd38252be086',
        budgetMin: 5,
        note: 'leaves dropped bait and feathers down near and away from water, leaves a tool down away from water, and recovers a dropped tool beside a real whirlpool NPC'
    },
    {
        id: 'flour-collector-310-live',
        harness: 'flour-collector-310-live.ts',
        covers: { scripts: ['FlourCollector'] },
        status: 'vetted',
        provenAt: '2624b0c7561ed0e91a5500184e72bf89ff3b23c3',
        manual: true,
        budgetMin: 12,
        note: 'Fresh local account with Murder Mystery started and 30 banked pots. Withdraws unnoted pots, fills 28, banks flour at Seers and fills the next load; screenshots docs/e2e/issue-310*.png.'
    },
    {
        id: 'shilo-gear-703-live',
        harness: 'shilo-gear-703-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: '458d230867335cd6a7dcbe0241b43547a1e01703',
        manual: true,
        budgetMin: 12,
        note: 'Fresh local accounts; actual Shilo inventory equip and full-pack bank provisioning preserve Rope and Tattered scroll. Isolated deployment; --no-deploy requires CLIENT_PAGE.'
    },
    {
        id: 'donovan-door-771-live',
        harness: 'donovan-door-771-live.ts',
        covers: { scripts: ['ClueSolver'], subsystems: ['nav', 'clues'] },
        status: 'vetted',
        provenAt: '2707b229c279f1b99018ce520f6428e9c184090e',
        manual: true,
        budgetMin: 10,
        note: 'Exclusive local door run. Waits for Donovan to enter his natural pocket, opens the real bedroom door, proves collision blocks him, then Reach closes the leaf and reaches real dialogue; screenshots docs/e2e/issue-771*.png.'
    },
    {
        id: 'ranged-ammo-483-live',
        harness: 'ranged-ammo-483-live.ts',
        covers: { scripts: ['FireGiant'] },
        status: 'vetted',
        provenAt: 'a029256ea6f047f095f908475c8c64b52355fb3e',
        manual: true,
        budgetMin: 18,
        note: 'Fresh local accounts; custom Crossbow/Bolts and Rune knife must equip, merge carried refills and gain ranged XP against Fire giants. Isolated deployment; --no-deploy requires CLIENT_PAGE.'
    },
    {
        id: 'fisher-three-tick-live',
        harness: 'fisher-three-tick-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'unvetted',
        args: [],
        budgetMin: 8,
        note: 'real Fisher with threeTickFly at a teleported fly-fishing spot; records fishing xp/hr after the first roll, asserts the delay log is never consumed, and keeps power/drop mode on'
    },
    {
        id: 'fisher-three-tick-methods-live',
        harness: 'fisher-three-tick-methods-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'vetted',
        provenAt: '691a09aa',
        args: [],
        budgetMin: 12,
        note: 'Fisher with threeTickFly off vs on for fly, pike, lava eel and lobster: compares fishing xp/hr after the first catch, asserts 3-tick batches at a 3-tick median for supported methods, and proves an incompatible cage spot falls back to normal fishing. Proven 45s windows at 99: fly 65,596 to 115,169 xp/hr, pike 38,394 to 38,397 (90s retest 11,999 to 35,998), lava 19,197 to 38,394, supported average 41,062 to 63,987 (1.56x), 26-28 batches at 3-tick median with 0 fallbacks; lobster fallback 0 batches.'
    },
    {
        id: 'fisher-shilo-shopping-live',
        harness: 'fisher-shilo-shopping-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'unvetted',
        args: ['--scenario', 'all', '--minutes', '8'],
        budgetMin: 24,
        note: 'actual registry Fisher (GatheringBot): fresh full-pack and empty-pack Shilo fixtures; bank fish/junk before either shop, fund Obli vials plus Fernahei feathers, deposit vials before resumed Fishing XP. Evidence under out/e2e; no speed changes; --tick200 asserts an already configured engine'
    },
    {
        id: 'fisher-shilo-shopping-limited',
        harness: 'fisher-shilo-shopping-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'unvetted',
        manual: true,
        args: ['--scenario', 'limited', '--minutes', '8'],
        budgetMin: 12,
        note: 'requires Obli runtime vial stock 0..24 and Fernahei feather stock >0; records actual stock at Shop.open, buys limited stock or skips a zero shelf once, then resumes fishing; does not fabricate or mutate shared shop stock'
    },
    {
        id: 'aio-quest-test',
        harness: 'aio-quest-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 120,
        documentedIn: 'docs/reference/quest-harness-recipes-4.md'
    },
    {
        id: 'aio-full-queue-live',
        harness: 'aio-full-queue-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        manual: true,
        budgetMin: 480,
        note: 'every implemented quest on a level-70 account seeded with the mustHave items, a coin float, food and a rune kit'
    },
    {
        id: 'aio-fresh-pack-live',
        harness: 'aio-fresh-pack-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        args: ['--quest', 'doric', '--junk', '28', '--minutes', '8'],
        budgetMin: 10,
        provenAt: '0f80d90b',
        note: 'seeds 28 cow hides into the pack and proves the quest banks them before it provisions'
    },
    {
        id: 'aio-skip-quest-432-live',
        harness: 'aio-skip-quest-432-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'alcher-nearest-bank-live',
        harness: 'alcher-nearest-bank-live.ts',
        covers: { scripts: ['Alcher'] },
        status: 'vetted',
        provenAt: 'd00d66de',
        budgetMin: 12,
        note: 'noted rune chainbodies, natures and a fire staff banked at Varrock West; passes when the note stack shrinks, coins appear and magic XP moves. `--item "Iron platebody"` runs the same drain through the Custom chip on any item the database knows'
    },
    {
        id: 'alcher-low-744-live',
        harness: 'alcher-low-744-live.ts',
        covers: { scripts: ['Alcher'] },
        status: 'unvetted',
        budgetMin: 10,
        note: 'Magic 25 at Varrock West with spell=Low; before (main) stops because High needs 55 Magic; after casts Low Level Alchemy (31xp) and the note stack turns into coins'
    },
    {
        id: 'alcher-fire-battlestaff-live',
        harness: 'alcher-fire-battlestaff-live.ts',
        covers: { scripts: ['Alcher'] },
        status: 'unvetted',
        budgetMin: 8,
        note: 'Varrock West with rune chainbodies, natures and a Fire battlestaff banked (no Staff of fire); passes on wore Fire battlestaff plus notes turning into coins'
    },
    {
        id: 'alcher-swarm-drain-live',
        harness: 'alcher-swarm-drain-live.ts',
        covers: { scripts: ['Alcher'] },
        status: 'unvetted',
        budgetMin: 8,
        note: 'two ticked items at Varrock West, rune chainbodies over yew longbows, with macro_swarm spawned mid-alch; passes when the event interrupts the cast loop and is evaded, then the drain retires the chainbodies and moves on to the longbows'
    },
    {
        id: 'banksorter-live',
        harness: 'banksorter-live.ts',
        covers: { scripts: ['BankSorter'] },
        status: 'vetted',
        provenAt: 'd02c664c',
        budgetMin: 8,
        note: 'seeds a scrambled bank at Varrock West, sorts it cold, then tops it up and re-sorts; passes when both orders are contiguous by category and ranked by tier inside each one, the incremental pass takes one insert batch, and varp 304 comes back to where it started'
    },
    {
        id: 'banksorter-quest-junk-live',
        harness: 'banksorter-quest-junk-live.ts',
        covers: { scripts: ['BankSorter'] },
        status: 'unvetted',
        budgetMin: 8,
        note: "seeds a Silverlight key, Rat's tail and Stake after Demon Slayer / Witch's Potion / Vampire Slayer complete; passes when BankSorter logs all three as complete leftovers"
    },
    {
        id: 'ardyfighter-restock-loop-live',
        harness: 'ardyfighter-restock-loop-live.ts',
        covers: { scripts: ['ArdyFighter'] },
        status: 'vetted',
        budgetMin: 5,
        provenAt: 'b0ae0134ec44db595faa9d58947fb30e14f6e56c'
    },
    {
        id: 'resume-loop-concurrency-live',
        harness: 'resume-loop-concurrency-live.ts',
        covers: { scripts: ['WalkToBot'], subsystems: ['infra', 'nav'] },
        status: 'unvetted',
        budgetMin: 10,
        note: 'pauses and resumes in the middle of a walk and proves one loop body comes back, not two (#580 regression)'
    },
    {
        id: 'run-override-live',
        harness: 'run-override-live.ts',
        covers: { scripts: ['DoorOpener'], subsystems: ['infra'] },
        status: 'unvetted',
        manual: true,
        budgetMin: 2,
        note: 'headed: Global auto-run re-enables, RunManager.override({ runAuto: false }) holds the orb off, and script start/stop clear the overlay'
    },
    {
        id: 'autofighter-eat-resume-659-live',
        harness: 'autofighter-eat-resume-659-live.ts',
        covers: { scripts: ['AutoFighter'] },
        status: 'vetted',
        provenAt: 'a49c73c641bb0f731ac9a269a8dda83577900b4b',
        budgetMin: 5,
        note: 'eats during combat and gains attack XP against the same guard without another damaging hit'
    },
    {
        id: 'autofighter-bank-resume-live',
        harness: 'autofighter-bank-resume-live.ts',
        covers: { scripts: ['AutoFighter'] },
        status: 'vetted',
        provenAt: 'b668c7d8',
        budgetMin: 12,
        note: 'empty pack plus banked trout forces the out-of-food trip; the run fails if the booth stays open or combat never resumes'
    },
    {
        id: 'autofighter-transitions-live',
        harness: 'autofighter-transitions-live.ts',
        covers: { scripts: ['AutoFighter'] },
        status: 'unvetted',
        budgetMin: 10,
        note: 'checks four Shadow warrior kills for a new attack within two server ticks'
    },
    {
        id: 'autofighter-special-live',
        harness: 'autofighter-special-live.ts',
        covers: { scripts: ['AutoFighter'] },
        status: 'unvetted',
        budgetMin: 10,
        note: 'a dragon dagger on a full bar: %sa_energy has to fall with specials on and stay at 1000 with the setting off'
    },
    {
        id: 'autofighter-targets-loot-live',
        harness: 'autofighter-targets-loot-live.ts',
        covers: { scripts: ['AutoFighter'] },
        status: 'vetted',
        provenAt: '7fe84288',
        budgetMin: 14,
        note: 'spawns two Chickens and two Rats, drops guam and marrentill, then proves both names die, the avoided guam stays down, and an explicit Cake setting beats a pack of trout'
    },
    {
        id: 'bankfletcher-live',
        harness: 'bankfletcher-live.ts',
        covers: { scripts: ['BankFletcher'] },
        status: 'unvetted',
        budgetMin: 8,
        note: 'Draynor start banks locally rather than trekking to the Varrock West preset, then Varrock West: knife stays through a willow longbow bank trip, stringing raises strung id 847, headless attach climbs'
    },
    {
        id: 'baxtorian-rope-369-live',
        harness: 'baxtorian-rope-369-live.ts',
        covers: { subsystems: ['world'] },
        status: 'unvetted'
    },
    {
        id: 'biohazard-234-live',
        harness: 'biohazard-234-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        budgetMin: 30,
        provenAt: '8b1c5e06',
        documentedIn: 'docs/reference/quest-harness-recipes.md',
        note: 'clean account to journal complete in 14min at --tick 100, no parks'
    },
    {
        id: 'brimhaven-agility-test',
        harness: 'brimhaven-agility-test.ts',
        covers: { scripts: ['BrimhavenAgility'] },
        status: 'unvetted'
    },
    {
        id: 'brimhaven-landing-plank-live',
        harness: 'brimhaven-landing-plank-live.ts',
        covers: { scripts: ['BrimhavenAgility'] },
        status: 'documented',
        documentedIn: 'docs/how-to/brimhaven-landing-plank.md',
        manual: true,
        budgetMin: 12,
        note: 'Local engine only. Waits at the landing for a plank-route pillar whose intact plank row is not the middle one, then requires the script to cross that row with no fall. EXPECT_MODE=before expects a fall on the broken middle row.'
    },
    {
        id: 'brimhaven-mossgiants-live',
        harness: 'brimhaven-mossgiants-live.ts',
        covers: { scripts: ['BrimhavenMossGiants'] },
        status: 'vetted',
        provenAt: 'd00d66de',
        budgetMin: 18,
        note: 'empty pack at the Ardougne pier bank; passes only after the bank phase, the Captain Barnaby hop and combat XP on the island. Seeds Agility 30: the field sits behind an Agility 10 ropeswing and a combat-only account reads the field as unreachable'
    },
    {
        id: 'brimhaven-swarm-597-live',
        harness: 'brimhaven-swarm-597-live.ts',
        covers: { scripts: ['BrimhavenAgility'] },
        status: 'unvetted'
    },
    {
        id: 'brimhaven-steal-restock-live',
        harness: 'brimhaven-steal-restock-live.ts',
        covers: { scripts: ['BrimhavenAgility'] },
        status: 'unvetted'
    },
    {
        id: 'chompy-bird-235-live',
        harness: 'chompy-bird-235-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        budgetMin: 90,
        provenAt: '51ea75ed',
        documentedIn: 'docs/reference/quest-harness-recipes-17.md',
        note: 'uncheated --stage 0 --until 65 finished in 13 minutes at --tick 200; members-only, so it needs the :8890 world'
    },
    {
        id: 'clue-guardian-eat-live',
        harness: 'clue-guardian-eat-live.ts',
        covers: { scripts: ['ClueSolver'] },
        status: 'unvetted'
    },
    {
        id: 'clue-jungle-bank-live',
        harness: 'clue-jungle-bank-live.ts',
        covers: { scripts: ['ClueSolver'], subsystems: ['clues', 'nav'] },
        status: 'unvetted'
    },
    {
        id: 'clue-shantay-pass-live',
        harness: 'clue-shantay-pass-live.ts',
        covers: { subsystems: ['clues', 'nav'] },
        status: 'unvetted'
    },
    {
        id: 'clue-trails-live',
        harness: 'clue-trails-live.ts',
        covers: { scripts: ['ClueSolver'] },
        status: 'unvetted'
    },
    {
        id: 'clock-tower-236-live',
        harness: 'clock-tower-236-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        budgetMin: 60,
        provenAt: 'ae6a6bc5',
        note: 'Clock Tower start to finish in 6 minutes at --tick 200; --stage counts placed cogs'
    },
    {
        id: 'scorpion-catcher-258-live',
        harness: 'scorpion-catcher-258-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'coaltrucks-test',
        harness: 'coaltrucks-test.ts',
        covers: { scripts: ['CoalTrucks'] },
        status: 'documented',
        documentedIn: 'package.json verify:coaltrucks'
    },
    {
        id: 'common-reward-banking-test',
        harness: 'common-reward-banking-test.ts',
        covers: { scripts: ['AutoFighter'] },
        status: 'unvetted'
    },
    {
        id: 'crandor-ship-367-live',
        harness: 'crandor-ship-367-live.ts',
        covers: { subsystems: ['world'] },
        status: 'unvetted'
    },
    {
        id: 'dartfletcher-test',
        harness: 'dartfletcher-test.ts',
        covers: { scripts: ['DartFletcher'] },
        status: 'unvetted'
    },
    {
        id: 'deathplateau-237-live',
        harness: 'deathplateau-237-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'broken',
        note: 'exits 0 whatever happens; asserts no verdict'
    },
    {
        id: 'demon-slayer-goblins-test',
        harness: 'demon-slayer-goblins-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'desert-camp-surface-live',
        harness: 'desert-camp-surface-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'unvetted'
    },
    {
        id: 'digsite-251-live',
        harness: 'digsite-251-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        budgetMin: 150,
        provenAt: 'a0f40788',
        documentedIn: 'docs/reference/quest-harness-recipes-15.md',
        note: 'uncheated --stage 0 --until 9 at --tick 150'
    },
    {
        id: 'doric-level3-test',
        harness: 'doric-level3-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'dragon-slayer-379-live',
        harness: 'dragon-slayer-379-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'dragon-slayer-669-live',
        harness: 'dragon-slayer-669-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted',
        args: ['--minutes', '20'],
        budgetMin: 25
    },
    {
        id: 'dragonfire-shield-live',
        harness: 'dragonfire-shield-live.ts',
        covers: { scripts: ['DragonfireShield'] },
        status: 'vetted',
        provenAt: 'd1c3a9fa',
        budgetMin: 8,
        note: 'farms the Duke with the dragon_shield var, drops/loots/banks three or more shields, carries the noted stack and crosses the Al Kharid toll gate both ways'
    },
    {
        id: 'dragon-slayer-resume-live',
        harness: 'dragon-slayer-resume-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        provenAt: '9fb7d961',
        args: ['--stage', '8', '--until', '9', '--minutes', '15'],
        budgetMin: 18,
        note: "resumes Dragon Slayer with the map already in Ned's hands and an empty pack; fails on any shopping line and passes once the ship has sailed"
    },
    {
        id: 'dragon-slayer-resume-hull-live',
        harness: 'dragon-slayer-resume-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        provenAt: '18a7c16b',
        args: ['--stage', '3', '--until', '7', '--minutes', '45'],
        budgetMin: 40,
        note: 'resumes Dragon Slayer with the ship bought and nothing but the map, the shield and coins in the pack; passes once the hull is patched, which is the hammer, twelve smithed nails and three wilderness planks fetched in one trip'
    },
    {
        id: 'dragonslayer-solo-test',
        harness: 'dragonslayer-solo-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'dwarf-cannon-254-live',
        harness: 'dwarf-cannon-254-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted',
        budgetMin: 60
    },
    {
        id: 'eadgar-ruse-241-live',
        harness: 'eadgar-ruse-241-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 180,
        documentedIn: 'docs/reference/quest-harness-recipes-4.md',
        note: "Eadgar's Ruse leg by leg at --tick 200; --stage jumps %eadgar_quest, --unfreed exercises the free-Eadgar recovery"
    },
    {
        id: 'entrana-gear-368-live',
        harness: 'entrana-gear-368-live.ts',
        covers: { subsystems: ['world'] },
        status: 'unvetted'
    },
    {
        id: 'ernest-chicken-229-live',
        harness: 'ernest-chicken-229-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 45,
        documentedIn: 'docs/reference/quest-harness-recipes-4.md'
    },
    {
        id: 'external-script-test',
        harness: 'external-script-test.ts',
        covers: { scripts: ['BoneBurier'] },
        status: 'unvetted',
        manual: true
    },
    {
        id: 'family-crest-210-live',
        harness: 'family-crest-210-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 75,
        documentedIn: 'docs/reference/quest-harness-recipes-2.md'
    },
    {
        id: 'fight-arena-233-live',
        harness: 'fight-arena-233-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        budgetMin: 20,
        provenAt: 'd708e10e',
        documentedIn: 'docs/reference/quest-harness-recipes-2.md',
        note: 'uncheated --stage 0 --until 14 finished in 7 minutes at --tick 150'
    },
    {
        id: 'fight-arena-iron-374-live',
        harness: 'fight-arena-iron-374-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'unvetted'
    },
    {
        id: 'firegiant-test',
        harness: 'firegiant-test.ts',
        covers: { scripts: ['FireGiant'] },
        status: 'unvetted'
    },
    {
        id: 'firegiant-full-pack-bank-live',
        harness: 'firegiant-full-pack-bank-live.ts',
        covers: { scripts: ['FireGiant'] },
        status: 'documented',
        documentedIn: 'docs/how-to/e2e-suite.md',
        manual: true,
        budgetMin: 25,
        note: 'Local engine only. A restock that fills the pack, and one dropped Big bones after a 24-food restock, must not bank before the first fight.'
    },
    {
        id: 'firegiant-last-food-live',
        harness: 'firegiant-last-food-live.ts',
        covers: { scripts: ['FireGiant'] },
        status: 'documented',
        documentedIn: 'docs/how-to/firegiant-last-food.md',
        manual: true,
        budgetMin: 20,
        note: 'Local engine only. Three lobsters at the melee anchor: after the last food the bot must bank at once, not fight on to the panic line. Every target change must be accounted for, and any refused attack must be corrected by a re-pick within 8 seconds.'
    },
    {
        id: 'jivedragons-live',
        harness: 'jivedragons-live.ts',
        covers: { scripts: ['JiveDragons'] },
        status: 'vetted',
        budgetMin: 25,
        provenAt: 'b66cb7f3',
        note: "`--site blue|black|heroes|gutanoth|iron|steel` picks the lair. The black run seeds Sharks and a Superantipoison and passes on the corridor stand, both spawns in view, with no health lost on a safespot. The heroes run sets heroquest itself and asserts no key leg: it casts through the pen fence and walks the drops out through the gate. The gutanoth run sets itwatchtower itself, talks past the Enclave guard, banks at Yanille on the Watchtower spell, and claims it held the stand rather than that nothing hit it, since the cave reaches the tile at range; `--stand n` picks one of its six, one per dragon, and the run also requires a greater demon killed off the same stand while a dragon was respawning. The iron and steel runs need the 289 sim: they set elenaquest for the Ardougne teleport, seed coins, a Rune axe, Antifire potions and the shield, and require Saniboch paid, the walk through the vines, stones, log and pipe, a dose drunk, a kill and a bank trip through Ardougne; the stands are open camps that each see most of one dragon's wander, since the breath is 0 through the shield with a dose up, and `--stand 2` is the south-west. `--style melee` there chases the dragon from the camp under Protect from Melee with the Dragon longsword on its stab style, and requires the overhead to go up"
    },
    {
        id: 'jivedragons-potion-restock-live',
        harness: 'jivedragons-potion-restock-live.ts',
        covers: { scripts: ['JiveDragons'] },
        status: 'documented',
        documentedIn: 'docs/how-to/farm-blue-dragon-clues.md',
        budgetMin: 5
    },
    {
        id: 'jivedragons-longsword-puzzle-live',
        harness: 'jivedragons-longsword-clue-live.ts',
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'documented',
        documentedIn: 'docs/how-to/farm-blue-dragon-clues.md',
        budgetMin: 15
    },
    {
        id: 'jivedragons-clue-transitions-live',
        harness: 'jivedragons-clue-transitions-live.ts',
        ownsServices: true,
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'documented',
        documentedIn: 'docs/how-to/test-clue-transitions.md',
        manual: true,
        budgetMin: 60,
        note: 'Starts its own local engine on port 8890 with a seeded next-clue selection for fresh test accounts.'
    },
    {
        id: 'jivedragons-longsword-entrana-live',
        harness: 'jivedragons-longsword-clue-live.ts',
        args: ['--entrana'],
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'documented',
        documentedIn: 'docs/how-to/farm-blue-dragon-clues.md',
        budgetMin: 15
    },
    {
        id: 'jivedragons-longsword-pilot-live',
        harness: 'jivedragons-longsword-clue-live.ts',
        args: ['--pilot'],
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'documented',
        documentedIn: 'docs/how-to/farm-blue-dragon-clues.md',
        budgetMin: 15
    },
    {
        id: 'jivedragons-longsword-guardian-live',
        harness: 'jivedragons-longsword-clue-live.ts',
        args: ['--guardian'],
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'documented',
        documentedIn: 'docs/how-to/farm-blue-dragon-clues.md',
        budgetMin: 15
    },
    {
        id: 'jivedragons-melee-clue-live',
        harness: 'jivedragons-melee-clue-live.ts',
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'documented',
        documentedIn: 'docs/how-to/farm-blue-dragon-clues.md',
        budgetMin: 35,
        note: 'Melee Taverley blue dragons with three-dose super sets, a final hard map clue, restocking and resumed combat without deaths.'
    },
    {
        id: 'jivedragons-melee-guardian-live',
        harness: 'jivedragons-melee-clue-live.ts',
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'unvetted',
        args: ['--guardian'],
        budgetMin: 35,
        note: 'The same melee farming cycle with a Saradomin Wizard on the final hard clue step.'
    },
    {
        id: 'jivedragons-heroes-melee-clue-live',
        harness: 'jivedragons-melee-clue-live.ts',
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'documented',
        documentedIn: 'docs/how-to/farm-blue-dragon-clues.md',
        args: ['--site', 'heroes-blue'],
        budgetMin: 35,
        note: 'Heroes Guild melee through the pen gate, super sets, a final map clue and return to combat.'
    },
    {
        id: 'jivedragons-enclave-melee-clue-live',
        harness: 'jivedragons-melee-clue-live.ts',
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'documented',
        documentedIn: 'docs/how-to/farm-blue-dragon-clues.md',
        args: ['--site', 'gutanoth-blue', '--targets', 'demons'],
        budgetMin: 35,
        note: 'Gu\'Tanoth greater demon melee, super sets, a final map clue and return through the Enclave guard.'
    },
    {
        id: 'jivedragons-enclave-melee-guardian-live',
        harness: 'jivedragons-melee-clue-live.ts',
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'documented',
        documentedIn: 'docs/how-to/farm-blue-dragon-clues.md',
        args: ['--site', 'gutanoth-blue', '--targets', 'dragons', '--guardian'],
        budgetMin: 35,
        note: 'Gu\'Tanoth blue dragon melee through a Saradomin Wizard clue and back to farming.'
    },
    {
        id: 'jivedragons-clue-guardian-live',
        harness: 'jivedragons-live.ts',
        covers: { scripts: ['JiveDragons'], subsystems: ['clues'] },
        status: 'unvetted',
        args: ['--clue', 'guardian', '--minutes', '30', '--no-starve'],
        budgetMin: 35,
        note: 'The trail alone, on a hard coordinate clue guarded by a Saradomin Wizard on dry land at Feldip (2581,3030). Seeds the hard kit, Lost City with a relog, a Dragon dagger(p), Superantipoison and Sharks, and requires a dose drunk before the wizard shows, the casket dug up after it, and that casket opened where it stands with the trail moving on. The wizard melees under Protect from Magic and nineteen hits in twenty poison, so this is the antidote proof.'
    },
    {
        id: 'jivedemons-live',
        harness: 'jivedemons-live.ts',
        covers: { scripts: ['JiveDemons'] },
        status: 'vetted',
        budgetMin: 25,
        provenAt: '9ff4ff8b'
    },
    {
        id: 'jivekq-live',
        harness: 'jivekq-live.ts',
        covers: { scripts: ['JiveKQ'] },
        status: 'documented',
        documentedIn: 'docs/e2e/jivekq-validation.md',
        budgetMin: 75,
        note: 'Four fresh max-stat accounts on local 289: role-specific food and ropes, super potions, dueling-ring escape, banked and bought passes, both rope gates, cardinal formation, per-player combat XP, a respawn fought before banking, boss loot banked, ten completed trips and kills within 60 minutes, and pause recovery. Isolated client; no server speed or boss changes.'
    },
    {
        id: 'jivekbd-live',
        harness: 'jivekbd-live.ts',
        covers: { scripts: ['JiveDragons'] },
        status: 'vetted',
        budgetMin: 45,
        provenAt: 'ec523361',
        note: 'a kill from full health is three food trips at about 9% per cast, so --kill-min 35 is the budget the proof ran with'
    },
    {
        id: 'jivecrafting-live',
        harness: 'jivecrafting-live.ts',
        covers: { scripts: ['JiveCrafting'] },
        status: 'vetted',
        provenAt: '6bba87ec',
        budgetMin: 10,
        note: 'seeds a mould, 30 gold bars and 30 gems in the Al Kharid bank with Crafting 99; passes once a full load has come back to the bank as jewels, a second trip has left, and the furnace has taken bars again'
    },
    {
        id: 'jiveenchanter-live',
        harness: 'jiveenchanter-live.ts',
        covers: { scripts: ['JiveEnchanter'] },
        status: 'vetted',
        provenAt: '8d156980',
        budgetMin: 8,
        note: 'seeds 60 jewels, the runes for 80 casts and a matching staff at Varrock West with Magic 70; passes once the staff is wielded, a full load has come back to the bank as products, a second trip has left and the casting has resumed'
    },
    {
        id: 'jivemarketdumper-live',
        harness: 'jivemarketdumper-live.ts',
        covers: { scripts: ['JiveMarketDumper', 'MarketMaker'] },
        status: 'vetted',
        provenAt: 'ed09b5e7',
        budgetMin: 8,
        note: 'a MarketMaker on a two-row book at Seers with a 200k float, a customer holding three junk slots whose bank holds 500 yews, 1000 iron and two chainbodies the book does not price; passes when the pack it started with is banked first, one pile takes the maker ceiling of 100k, the chainbodies ride along unpriced and the bank ends bare'
    },
    {
        id: 'jivechests-live',
        harness: 'jivechests-live.ts',
        covers: { scripts: ['JiveChests'] },
        status: 'vetted',
        provenAt: '5c9e5d69',
        budgetMin: 10,
        note: 'seeds 14 crystal keys and a teleport kit at Falador West; passes once a seven-key trip is open at the Taverley chest, the haul is banked, the next seven are drawn and no swordfish, body runes or spinach rolls come home'
    },
    {
        id: 'fishing-contest-244-live',
        harness: 'fishing-contest-244-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        budgetMin: 15,
        provenAt: '8b21aef5',
        documentedIn: 'docs/reference/quest-harness-recipes-2.md',
        note: 'uncheated --stage 0 --until 5 finished in 6 minutes at --tick 150; --stage is %fishingcompo'
    },
    {
        id: 'fremennik-trials-266-live',
        harness: 'fremennik-trials-266-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        provenAt: '7a90d351',
        budgetMin: 180,
        documentedIn: 'docs/reference/quest-harness-recipes-18.md',
        note: 'Seven trials at 70 stats and --tick 200; --stage counts whole trials won. Koschei passes on a roll that lands on the last hitpoint, so a run can spend one death and a walk back from Lumbridge'
    },
    {
        id: 'flaxaio-pick-spin-live',
        harness: 'flaxaio-pick-spin-live.ts',
        covers: { scripts: ['FlaxAIO'] },
        status: 'broken',
        budgetMin: 18,
        note: 'both toggles on from an empty pack at the Seers bank. Picking passes; the spin leg does not. Make-X is accepted 17 times at the wheel and the flax count never moves, so the run parks until the watchdog walks it home'
    },
    {
        id: 'flaxrunner-bank-results-live',
        harness: 'flaxrunner-bank-results-live.ts',
        covers: { scripts: ['FlaxRunner'] },
        status: 'documented',
        documentedIn: 'docs/how-to/e2e-suite.md',
        manual: true,
        budgetMin: 12,
        note: 'Local engine only. Seeds strings and teleports the account to test failed bank prerequisites and a successful deposit.'
    },
    {
        id: 'gatheringbot-cooker-pair-test',
        harness: 'gatheringbot-cooker-pair-test.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'documented',
        documentedIn: 'docs/how-to/gatheringbot-smoke.md'
    },
    {
        id: 'marketmaker-pair-live',
        harness: 'marketmaker-pair-live.ts',
        covers: { scripts: ['MarketMaker'] },
        status: 'vetted',
        provenAt: '96aeecbd',
        budgetMin: 17,
        env: { BUDGET_S: '900' },
        note: 'two accounts at Seers bank: a sale whose goods go up before a coin is offered against them, a mixed pile bought with no chat, a live re-price mid-trade, a pile over the trade cap bid at the cap, coins ignored and named, a cooldown after walking out, a second order placed the moment a sale completes, served with the takings banked first, and a reset that sorts the bank, with the startup sort asserted before the legs'
    },
    {
        id: 'marketmaker-aliases-live',
        harness: 'marketmaker-aliases-live.ts',
        covers: { scripts: ['MarketMaker'] },
        status: 'vetted',
        provenAt: 'f4e6d57c',
        budgetMin: 14,
        env: { BUDGET_S: '900' },
        note: 'the names the content repeats: a list carrying only stock, a repeated name answered with its colours, and a colour and a key half each resolving to the one obj the customer named'
    },
    {
        id: 'marketmaker-short-float-live',
        harness: 'marketmaker-short-float-live.ts',
        covers: { scripts: ['MarketMaker'] },
        status: 'vetted',
        budgetMin: 6,
        env: { WATCH_S: '90' },
        provenAt: '974e867e',
        note: 'a bank holding less than the coin float: one trip and open for business, rather than banking and re-withdrawing the same stack every loop'
    },
    {
        id: 'marketmaker-upkeep-live',
        harness: 'marketmaker-upkeep-live.ts',
        covers: { scripts: ['MarketMaker'], subsystems: ['panel'] },
        status: 'vetted',
        budgetMin: 20,
        env: { IDLE_MIN: '12' },
        provenAt: 'f8a624c9',
        note: 'a shop left standing past the 10min wedge with no stall-guard restart, its own chat read back off its own client, and the order book filtered and edited without losing the scroll or the caret'
    },
    {
        id: 'gatheringbot-mule-pair-test',
        harness: 'gatheringbot-mule-pair-test.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'documented',
        documentedIn: 'docs/how-to/gatheringbot-smoke.md'
    },
    {
        id: 'gatheringbot-range-path-test',
        harness: 'gatheringbot-range-path-test.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'documented',
        documentedIn: 'docs/how-to/gatheringbot-smoke.md'
    },
    {
        id: 'gatheringbot-test',
        harness: 'gatheringbot-test.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'documented',
        documentedIn: 'package.json verify:gatheringbot'
    },
    {
        id: 'gertrudes-cat-245-live',
        harness: 'gertrudes-cat-245-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 60,
        documentedIn: 'docs/reference/quest-harness-recipes-11.md'
    },
    {
        id: 'greendragon-pk-flee-test',
        harness: 'greendragon-pk-flee-test.ts',
        covers: { scripts: ['JiveDragons'] },
        status: 'unvetted'
    },
    {
        id: 'grand-tree-247-live',
        harness: 'grand-tree-247-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted',
        budgetMin: 90
    },
    {
        id: 'greendragon-test',
        harness: 'greendragon-test.ts',
        covers: { scripts: ['JiveDragons'] },
        status: 'unvetted'
    },
    {
        id: 'gutanoth-ledges-364-live',
        harness: 'gutanoth-ledges-364-live.ts',
        covers: { subsystems: ['world'] },
        status: 'unvetted'
    },
    {
        id: 'herbcleaner-empty-bank-live',
        harness: 'herbcleaner-empty-bank-live.ts',
        covers: { scripts: ['HerbCleaner'] },
        status: 'vetted',
        provenAt: '723cde25',
        budgetMin: 8,
        note: 'two herbs selected and only one banked; the run waits for the absent one to be marked and the script to stop'
    },
    {
        id: 'hazeel-cult-248-live',
        harness: 'hazeel-cult-248-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        budgetMin: 45,
        provenAt: 'a8fa0762',
        documentedIn: 'docs/reference/quest-harness-recipes-8.md',
        note: 'clean account to journal complete in 4min at --tick 200, no parks; --stage is %hazeelcultquest'
    },
    {
        id: 'herblore-grinding-live',
        harness: 'herblore-grinding-live.ts',
        covers: { scripts: ['HerbloreSecondaries'] },
        status: 'documented',
        documentedIn: 'docs/how-to/grind-herblore-secondaries.md',
        budgetMin: 8,
        note: 'normal tick speed; chocolate and two bank loads of unicorn horns, with five products per tick'
    },
    {
        id: 'herblore-survival-live',
        harness: 'herblore-survival-live.ts',
        covers: { scripts: ['HerbloreSecondaries'] },
        status: 'documented',
        documentedIn: 'docs/how-to/e2e-suite.md',
        manual: true,
        budgetMin: 18,
        note: 'Requires ENGINE_DIR and PROOF_DIR. Fresh level-3 account collects real eggs, banks and returns at normal tick speed; inspect HP, food and position samples for eating during travel.'
    },
    {
        id: 'herblore-secondaries-test',
        harness: 'herblore-secondaries-test.ts',
        covers: { scripts: ['HerbloreSecondaries'] },
        status: 'unvetted'
    },
    {
        id: 'heros-quest-items-249-live',
        harness: 'heros-quest-items-249-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        budgetMin: 60,
        documentedIn: 'docs/reference/quest-harness-recipes-19.md',
        note: 'one account seeded at stage 13 — proves the eel chain, the feather and the hand-in'
    },
    {
        id: 'heros-quest-pair-249-live',
        harness: 'heros-quest-pair-249-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        budgetMin: 90,
        manual: true,
        documentedIn: 'docs/reference/quest-harness-recipes-19.md',
        note: 'two accounts, one per gang; --stage grip proves the armband dance in 9min at --tick 300'
    },
    {
        id: 'hillgiant-bank-428-live',
        harness: 'hillgiant-bank-428-live.ts',
        covers: { scripts: ['HillGiant'] },
        status: 'unvetted'
    },
    {
        id: 'hillgiant-test',
        harness: 'hillgiant-test.ts',
        covers: { scripts: ['HillGiant'] },
        status: 'unvetted'
    },
    {
        id: 'holy-grail-246-live',
        harness: 'holy-grail-246-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        budgetMin: 90,
        provenAt: '8b21aef5',
        note: 'Holy Grail start to finish in 26 minutes at --tick 200; --stage takes the %grail values quest_grail.constant uses'
    },
    {
        id: 'horror-deep-216-live',
        harness: 'horror-deep-216-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 90,
        documentedIn: 'docs/reference/quest-harness-recipes-6.md'
    },
    {
        id: 'chicken-killer-locations-live',
        harness: 'chicken-killer-locations-live.ts',
        covers: { scripts: ['ChickenKiller'] },
        status: 'vetted',
        provenAt: 'fe227ce7',
        budgetMin: 8,
        note: 'teleports to every MonsterMap chicken anchor and requires a Chicken in the 12-tile leash, then runs ChickenKiller with the default bones|feather loot at Lumbridge East Farm and proves a feather is looted and bones are buried. Proven: all 18 anchors showed their full 75 spawns in leash; Auto picked Lumbridge East Farm, looted Feather x15 and Bones, buried the bones.'
    },
    {
        id: 'hosted-proof-test',
        harness: 'hosted-proof-test.ts',
        covers: { scripts: ['ChickenKiller'] },
        status: 'documented',
        manual: true,
        documentedIn: 'docs/how-to/maintainer-infra.md'
    },
    {
        id: 'hosted-wall-test',
        harness: 'hosted-wall-test.ts',
        covers: { subsystems: ['multibox'] },
        status: 'documented',
        manual: true,
        documentedIn: 'docs/how-to/maintainer-infra.md'
    },
    {
        id: 'imp-catcher-230-live',
        harness: 'imp-catcher-230-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 90,
        documentedIn: 'docs/reference/quest-harness-recipes-3.md'
    },
    {
        id: 'knights-sword-228-live',
        harness: 'knights-sword-228-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted',
        budgetMin: 60
    },
    {
        id: 'legends-quest-253-live',
        harness: 'legends-quest-253-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted',
        budgetMin: 180
    },
    {
        id: 'loadout-panel-live',
        harness: 'loadout-panel-live.ts',
        covers: { subsystems: ['panel'] },
        status: 'unvetted'
    },
    {
        id: 'loot-csv-panel-live',
        harness: 'loot-csv-panel-live.ts',
        covers: { scripts: ['AutoFighter'], subsystems: ['panel'] },
        status: 'vetted',
        provenAt: 'e3ef8111',
        budgetMin: 4,
        note: 'drives the params modal: list chips, switch to CSV, copy, paste, and back to chips with the pasted list intact'
    },
    {
        id: 'lostcity-spirit-eat-393-live',
        harness: 'lostcity-spirit-eat-393-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'lostcity-test',
        harness: 'lostcity-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'mage-bank-live',
        harness: 'mage-bank-live.ts',
        covers: { subsystems: ['world'] },
        status: 'unvetted'
    },
    {
        id: 'map-picker-basemap-live',
        harness: 'map-picker-basemap-live.ts',
        covers: { scripts: ['WalkToBot'] },
        status: 'documented',
        documentedIn: 'package.json verify:map-picker'
    },
    {
        id: 'map-picker-showcase-live',
        harness: 'map-picker-showcase-live.ts',
        covers: { scripts: ['WalkToBot'] },
        status: 'unvetted'
    },
    {
        id: 'map-picker-walkto-e2e-live',
        harness: 'map-picker-walkto-e2e-live.ts',
        covers: { scripts: ['WalkToBot'] },
        status: 'documented',
        documentedIn: 'package.json verify:map-picker-e2e'
    },
    {
        id: 'maze-at-start-live',
        harness: 'maze-at-start-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'unvetted'
    },
    {
        id: 'maze-probe-live',
        harness: 'maze-probe-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'vetted',
        args: ['--spawn', 'se', '--minutes', '4'],
        budgetMin: 6,
        provenAt: 'f3e20a70',
        note: 'teleports to one of the four maze corners and passes when the guardian solves the route out. `--spawn se` is the 28-step leg to the door at (2936,4560) that used to read as walled off; nw, ne and sw all pass too'
    },
    {
        id: 'merlin-mordred-353-live',
        harness: 'merlin-mordred-353-live.ts',
        covers: { subsystems: ['quests', 'world'] },
        status: 'unvetted',
        note: 'import-fences.md names it as an ABI consumer, not as run instructions'
    },
    {
        id: 'monks-friend-240-live',
        harness: 'monks-friend-240-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        budgetMin: 30,
        provenAt: '8b21aef5',
        note: "Monk's Friend start to finish in 5 minutes at --tick 200; --stage is the raw %drunkmonkquest"
    },
    {
        id: 'mortton-255-live',
        harness: 'mortton-255-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: '929f506d',
        budgetMin: 120,
        documentedIn: 'docs/reference/quest-harness-recipes-3.md'
    },
    {
        id: 'leathercrafter-nearest-bank-live',
        harness: 'leathercrafter-nearest-bank-live.ts',
        covers: { scripts: ['LeatherCrafter'] },
        status: 'vetted',
        provenAt: '64a451e9',
        budgetMin: 8,
        note: 'starts at Varrock West with the kit banked there; coming within 20 tiles of the Al Kharid booth fails the run'
    },
    {
        id: 'leathercrafter-hard-bank-gap-live',
        harness: 'leathercrafter-hard-bank-gap-live.ts',
        covers: { scripts: ['LeatherCrafter'] },
        status: 'vetted',
        provenAt: 'd6bb4f22',
        budgetMin: 8,
        note: 'pins the standard 600ms tick and times out-of-leather to bank-opened across ten hard-leather trips; fails when any gap exceeds GAP_MAX_MS'
    },
    {
        id: 'leathercrafter-hard-total-live',
        harness: 'leathercrafter-hard-total-live.ts',
        covers: { scripts: ['LeatherCrafter'] },
        status: 'vetted',
        provenAt: 'd6bb4f22',
        budgetMin: 8,
        note: 'total wall-clock for ten full hard-leather inventories, inventory-only completion so the same harness runs pre-fix and post-fix'
    },
    {
        id: 'gathering-power-drop-test',
        harness: 'gathering-power-drop-test.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'vetted',
        provenAt: '8edeb1e4b098c586182585dfbed86bcdcb7c61c1',
        budgetMin: 12,
        note: 'checks Miner batch dropping with Bank=false, completes a mining/drop cycle, and preserves supplies across iron, clay and coal camps'
    },
    {
        id: 'tick-woodcutter-live',
        harness: 'tick-woodcutter-live.ts',
        covers: { scripts: ['TickWoodcutter'] },
        status: 'unvetted',
        args: [],
        budgetMin: 8,
        note: 'Standalone TickWoodcutter starts at Seers Willows with axe, knife and a carrier log already held, measures 180s of 3-tick willow XP/hr at 600ms (85,054 XP/hr local), then fills the pack and asserts the cycle resumes with the carrier kept'
    },
    {
        id: 'miner-bank-food-live',
        harness: 'miner-bank-food-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'documented',
        documentedIn: 'docs/e2e/miner-bank-food-proof.json',
        budgetMin: 5,
        note: 'banks 27 coal at 50/80 HP, eats two lobsters with no trip food, then returns to the Wilderness Skeleton Mine and gains mining XP'
    },
    {
        id: 'miner-fight-arena-bank-live',
        harness: 'miner-fight-arena-bank-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'vetted',
        provenAt: '4f99b5cf',
        budgetMin: 8,
        note: 'a full ore pack at the Fight Arena Mine has to reach the Yanille booth, and the run fails if the walk drifts to East Ardougne'
    },
    {
        id: 'miner-skeleton-mine-live',
        harness: 'miner-skeleton-mine-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'vetted',
        provenAt: '2c03f6e859f03a3da50e3db6c229451fb6f163d6',
        budgetMin: 12,
        note: 'coal depletion retarget latency under Skeleton attacks, Auto Retaliate off, and native random rock choices'
    },
    {
        id: 'mossgiant-dart-test',
        harness: 'mossgiant-dart-test.ts',
        covers: { scripts: ['MossGiant'] },
        status: 'unvetted'
    },
    {
        id: 'mulecrafter-test',
        harness: 'mulecrafter-test.ts',
        covers: { scripts: ['MuleCrafter'] },
        status: 'unvetted'
    },
    {
        id: 'mulecrafter-bankless-test',
        harness: 'mulecrafter-test.ts',
        covers: { scripts: ['MuleCrafter'] },
        env: { TRADES_PER_BANK: '0', BANK_FILL: '0' },
        status: 'vetted',
        provenAt: 'a52af7e2',
        budgetMin: 3,
        note: 'crafter + one mule with bankFill=false and tradesPerBank=0; the documented bankless setup must still trade, enter the altar on empty, and craft'
    },
    {
        id: 'multibox-profile-transfer-test',
        harness: 'multibox-profile-transfer-test.ts',
        covers: { subsystems: ['multibox'] },
        status: 'unvetted'
    },
    {
        id: 'multibox-roster-test',
        harness: 'multibox-roster-test.ts',
        covers: { subsystems: ['multibox'] },
        status: 'unvetted',
        budgetMin: 3,
        note: 'Roster modal with fixture clients checks settings copies, individual edits, world changes, travel and keyboard focus. No game login.'
    },
    {
        id: 'multibox-tab-renderer-test',
        harness: 'multibox-tab-renderer-test.ts',
        covers: { subsystems: ['multibox'] },
        status: 'unvetted'
    },
    {
        id: 'multibox-tabs-test',
        harness: 'multibox-tabs-test.ts',
        covers: { subsystems: ['multibox'] },
        status: 'unvetted'
    },
    {
        id: 'murder-mystery-256-live',
        harness: 'murder-mystery-256-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 90,
        documentedIn: 'docs/reference/quest-harness-recipes-6.md',
        note: 'Murder Mystery start to finish; --stage seeds the guilty sibling as well as the evidence'
    },
    {
        id: 'jiverc-cosmic-live',
        harness: 'jiverc-cosmic-live.ts',
        covers: { scripts: ['JiveRC'] },
        status: 'documented',
        manual: true,
        budgetMin: 22,
        documentedIn: 'docs/e2e/jiverc-cosmic.md',
        note: 'Local server: outside and inside altar trades, repeated Cosmic crafting, runner restocks, and master banking with a return to crafting.'
    },
    {
        id: 'naturecrafter-soak-test',
        harness: 'naturecrafter-soak-test.ts',
        covers: { scripts: ['JiveRC'] },
        status: 'unvetted'
    },
    {
        id: 'naturespirit-239-live',
        harness: 'naturespirit-239-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 120,
        documentedIn: 'docs/reference/quest-harness-recipes-14.md'
    },
    {
        id: 'nav-path-paint-live',
        harness: 'nav-path-paint-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'documented',
        documentedIn: 'docs/how-to/compare-path-paint.md'
    },
    {
        id: 'nav-script-routes-live',
        harness: 'nav-script-routes-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'documented',
        documentedIn: 'docs/how-to/script-travel-od.md'
    },
    {
        id: 'nav-script-travel-live',
        harness: 'nav-script-travel-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'documented',
        documentedIn: 'docs/how-to/script-travel-od.md'
    },
    {
        id: 'nav-stress-live',
        harness: 'nav-stress-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'documented',
        documentedIn: 'docs/how-to/compare-path-paint.md'
    },
    {
        id: 'nav-two-route-smoke-live',
        harness: 'nav-two-route-smoke-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'unvetted'
    },
    {
        id: 'hardclue-nav-live',
        harness: 'clues/hardclue-nav-live.ts',
        covers: { subsystems: ['nav', 'clues'] },
        status: 'unvetted',
        manual: true,
        budgetMin: 240,
        args: ['--limit', '8'],
        note: 'web-walks to every hard clue destination with the transport quests complete and the gate kit carried; --limit 0 sweeps them all'
    },
    {
        id: 'tirannwn-clue-gate-live',
        harness: 'clues/tirannwn-clue-gate-live.ts',
        covers: { scripts: ['ClueSolver'], subsystems: ['clues', 'quests'] },
        status: 'unvetted',
        budgetMin: 10,
        args: ['--tick', '150'],
        note: 'runs 3560/3562/3564 through ClueSolver with Regicide unfinished then seeded complete; asserts the gate shuts and opens, and reports the Isafdar nav gap without failing on it'
    },
    {
        id: 'spirit-tree-walk-live',
        harness: 'spirit-tree-walk-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'unvetted',
        budgetMin: 15,
        note: 'every transport quest complete, then three legs the pack plans through a Spirit Tree'
    },
    {
        id: 'observatory-252-live',
        harness: 'observatory-252-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        budgetMin: 90,
        provenAt: '8b21aef5',
        note: 'Observatory Quest start to finish in 14 minutes at --tick 200, 70 stats; --stage is the raw %itgronigen'
    },
    {
        id: 'route-walk-live',
        harness: 'nav/route-walk-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'unvetted'
    },
    {
        id: 'boat-stall-probe-live',
        harness: 'nav/boat-stall-probe-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'unvetted'
    },
    {
        id: 'karamja-fare-755-live',
        harness: 'karamja-fare-755-live.ts',
        covers: { scripts: ['WalkToBot'], subsystems: ['nav'] },
        status: 'vetted',
        provenAt: '26a714e489b30919f98293af8a41380bd8d0a8f1',
        budgetMin: 10,
        note: 'starts in Brimhaven without coins, earns the Luthas fare and reaches Draynor'
    },
    {
        id: 'piratestreasure-231-live',
        harness: 'piratestreasure-231-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'plague-city-243-live',
        harness: 'plague-city-243-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        budgetMin: 45,
        provenAt: '3ab5d0a4',
        documentedIn: 'docs/reference/quest-harness-recipes-5.md',
        note: 'clean account to journal complete in 23min at --tick 300, no parks'
    },
    {
        id: 'upass-265-live',
        harness: 'upass-265-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        budgetMin: 110,
        documentedIn: 'docs/reference/quest-harness-recipes-16.md',
        note: 'every leg 0 to 10 proven live from its own seeded stage; end to end stalls in the second cavern'
    },
    {
        id: 'regicide-257-live',
        harness: 'regicide-257-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        budgetMin: 90,
        note: 'seeds Underground Pass complete varp and bits; --stage is the %regicide_quest value, 0 to 15'
    },
    {
        id: 'west-ardougne-373-live',
        harness: 'west-ardougne-373-live.ts',
        covers: { subsystems: ['nav'] },
        status: 'vetted',
        provenAt: '83ff1932',
        budgetMin: 15,
        note: 'live sewer quest and worn-mask gates, mud-pile return, and both city-gate directions after Biohazard; screenshots and state proof under docs/e2e'
    },
    {
        id: 'plague-pipe-366-live',
        harness: 'plague-pipe-366-live.ts',
        covers: { subsystems: ['world'] },
        status: 'unvetted'
    },
    {
        id: 'princeali-solo-test',
        harness: 'princeali-solo-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'quest-armour-live',
        harness: 'quest-armour-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted',
        args: ['--armour', 'metal'],
        budgetMin: 25
    },
    {
        id: 'quest-failed-step-live',
        harness: 'quest-failed-step-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted',
        budgetMin: 5
    },
    {
        id: 'hostile-random-damage-live',
        harness: 'hostile-random-damage-live.ts',
        covers: { subsystems: ['random-events'] },
        status: 'vetted',
        provenAt: '417c30b6',
        budgetMin: 8,
        note: 'eight hostile families ignore spawns and zero hits, then escape and return after positive damage with no target information; includes a natural Swarm attack'
    },
    {
        id: 'random-events-live',
        harness: 'random-events-live.ts',
        covers: { subsystems: ['random-events'] },
        status: 'unvetted'
    },
    {
        id: 'rangingguild-live',
        harness: 'rangingguild-live.ts',
        covers: { scripts: ['RangingGuild'] },
        status: 'vetted',
        budgetMin: 15,
        provenAt: 'aeeb61ba'
    },
    {
        id: 'relogin-test',
        harness: 'relogin-test.ts',
        covers: { scripts: ['AIOTeleport'] },
        status: 'unvetted'
    },
    {
        id: 'rockcrab-dart-test',
        harness: 'rockcrab-dart-test.ts',
        covers: { scripts: ['RockCrab'] },
        status: 'unvetted'
    },
    {
        id: 'roguespurse-test',
        harness: 'roguespurse-test.ts',
        covers: { scripts: ['RoguesPurse'] },
        status: 'documented',
        documentedIn: 'docs/reference/quest-harness-recipes-2.md'
    },
    {
        id: 'romeo-juliet-rewrite-test',
        harness: 'romeo-juliet-rewrite-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'runecrafter-multibox-test',
        harness: 'runecrafter-multibox-test.ts',
        covers: { scripts: ['RuneCrafter'] },
        status: 'unvetted'
    },
    {
        id: 'scene-rebuild-test',
        harness: 'scene-rebuild-test.ts',
        covers: { subsystems: ['nav'] },
        status: 'unvetted'
    },
    {
        id: 'sea-slug-259-live',
        harness: 'sea-slug-259-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: '8b21aef5',
        budgetMin: 45,
        documentedIn: 'docs/reference/quest-harness-recipes-7.md',
        note: 'Sea Slug start to finish in 5 minutes at --tick 200; --stage writes %seaslugquest straight'
    },
    {
        id: 'shantay-pass-route-test',
        harness: 'shantay-pass-route-test.ts',
        covers: { subsystems: ['nav', 'world'] },
        status: 'unvetted'
    },
    {
        id: 'sheep-herder-260-live',
        harness: 'sheep-herder-260-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        budgetMin: 90
    },
    {
        id: 'shield-of-arrav-232-live',
        harness: 'shield-of-arrav-232-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: '0db0e3f6',
        budgetMin: 45,
        documentedIn: 'docs/reference/quest-harness-recipes-7.md',
        note: 'one gang side only — a lone account cannot redeem, so this never turns the journal green'
    },
    {
        id: 'shield-of-arrav-pair-232-live',
        harness: 'shield-of-arrav-pair-232-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        provenAt: '0db0e3f6',
        budgetMin: 90,
        manual: true,
        documentedIn: 'docs/reference/quest-harness-recipes-7.md',
        note: 'two fresh accounts, one per gang, both journals complete in 6min at --tick 300'
    },
    {
        id: 'shilo-solo-test',
        harness: 'shilo-solo-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        documentedIn: 'docs/reference/quest-harness-recipes-2.md'
    },
    {
        id: 'shopbuyout-fernahei-live',
        harness: 'shopbuyout-fernahei-live.ts',
        covers: { scripts: ['ShopBuyout'] },
        status: 'vetted',
        provenAt: '683f264f',
        budgetMin: 8,
        note: "Shilo Village marked complete and 1000gp banked; passes when the teller hands over the coins, the bot stands at Fernahei's counter and feathers land in the pack"
    },
    {
        id: 'smelter-swarm-422-live',
        harness: 'smelter-swarm-422-live.ts',
        covers: { scripts: ['SmelterBot'] },
        status: 'unvetted'
    },
    {
        id: 'superheater-bank-live',
        harness: 'superheater-bank-live.ts',
        covers: { scripts: ['Superheater'] },
        status: 'vetted',
        provenAt: '06321445',
        budgetMin: 5,
        note: 'Gold + Goldsmith gauntlets at Varrock West: reports bars/hr, bank trips, instant legs, gauntlet state and the nature count. Requires ENGINE_DIR for an isolated client deployment.'
    },
    {
        id: 'smithingbot-bank-loop-live',
        harness: 'smithingbot-bank-loop-live.ts',
        covers: { scripts: ['SmithingBot'] },
        status: 'vetted',
        provenAt: '57498434',
        budgetMin: 10,
        note: 'Varrock West bank → anvil → bank on a 54-bar Platebody load; the remainder the bot cannot smith has to send it back'
    },
    {
        id: 'smithingbot-doors-live',
        harness: 'smithingbot-doors-live.ts',
        covers: { scripts: ['SmithingBot'], subsystems: ['nav'] },
        status: 'vetted',
        provenAt: 'ca329ff5',
        budgetMin: 12,
        note: "Falador east bank into Doric's hut, the harness shuts the door, then back out; passes when both steps through the opened door leave on the tick the leaf swings"
    },
    {
        id: 'superheater-smelt-live',
        harness: 'superheater-smelt-live.ts',
        covers: { scripts: ['Superheater'] },
        status: 'vetted',
        provenAt: '7fe84288',
        budgetMin: 10,
        note: 'Varrock West with iron, coal, natures and a staff of fire banked; passes on steel bars plus magic and smithing XP together'
    },
    {
        id: 'superheater-fire-battlestaff-live',
        harness: 'superheater-fire-battlestaff-live.ts',
        covers: { scripts: ['Superheater'] },
        status: 'unvetted',
        budgetMin: 10,
        note: 'Varrock West with iron, coal, natures and a Fire battlestaff banked (no Staff of fire); passes on wore Fire battlestaff plus steel bars'
    },
    {
        id: 'strangebox-bank-open-live',
        harness: 'strangebox-bank-open-live.ts',
        covers: { subsystems: ['random-events'] },
        status: 'unvetted',
        budgetMin: 5,
        note: 'Varrock West booth left open, then ::give macro_cube; passes when the solver closes the bank, Open is present, and the box is consumed (#756)'
    },
    {
        id: 'strangebox-repro-live',
        harness: 'strangebox-repro-live.ts',
        covers: { subsystems: ['random-events'] },
        status: 'unvetted'
    },
    {
        id: 'strangebox-underscript-live',
        harness: 'strangebox-underscript-live.ts',
        covers: { scripts: ['GatheringBot'] },
        status: 'unvetted'
    },
    {
        id: 'tbwt-261-live',
        harness: 'tbwt-261-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'documented',
        budgetMin: 180,
        documentedIn: 'docs/reference/quest-harness-recipes-9.md'
    },
    {
        id: 'temple-of-ikov-250-live',
        harness: 'temple-of-ikov-250-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'vetted',
        budgetMin: 90,
        provenAt: '760bae8f',
        documentedIn: 'docs/reference/quest-harness-recipes-9.md',
        note: 'members-only, :8890 — uncheated --until 100 finished in 39 minutes at --tick 200 on 20 lobsters, no parks and no deaths; the default kit is coins, food and the gear the bank already holds'
    },
    {
        id: 'thievingbot-test',
        harness: 'thievingbot-test.ts',
        covers: { scripts: ['ThievingBot'] },
        status: 'documented',
        documentedIn: 'package.json verify:thievingbot'
    },
    {
        id: 'touristtrap-cart-recovery-test',
        harness: 'touristtrap-cart-recovery-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'trapdoor-mines-live',
        harness: 'trapdoor-mines-live.ts',
        covers: { subsystems: ['world'] },
        status: 'unvetted'
    },
    {
        id: 'treegnome-263-live',
        harness: 'treegnome-263-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted',
        budgetMin: 120
    },
    {
        id: 'tribal-totem-262-live',
        harness: 'tribal-totem-262-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'vetted',
        budgetMin: 45,
        provenAt: 'ea865e4d',
        note: 'Tribal Totem start to finish in 5 minutes at --tick 200 on 70 stats; --stage is %totemquest and --combo skips the KURT lock'
    },
    {
        id: 'trollstronghold-264-live',
        harness: 'trollstronghold-264-live.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted',
        budgetMin: 90
    },
    {
        id: 'vampire-slayer-live-test',
        harness: 'vampire-slayer-live-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'varrock-sewer-web-370-live',
        harness: 'varrock-sewer-web-370-live.ts',
        covers: { subsystems: ['world'] },
        status: 'unvetted'
    },
    {
        id: 'vialfiller-test',
        harness: 'vialfiller-test.ts',
        covers: { scripts: ['VialFiller'] },
        status: 'unvetted'
    },
    {
        id: 'walkmap-picker-443-live',
        harness: 'walkmap-picker-443-live.ts',
        covers: { scripts: ['WalkToBot'] },
        status: 'unvetted'
    },
    {
        id: 'watchtower-solo-test',
        harness: 'watchtower-solo-test.ts',
        covers: { scripts: ['AIOQuester'] },
        status: 'unvetted'
    },
    {
        id: 'waterfall-exit-test',
        harness: 'waterfall-exit-test.ts',
        covers: { subsystems: ['nav', 'quests'] },
        status: 'unvetted'
    },
    {
        id: 'cooksassistant-758-live',
        harness: 'cooksassistant-758-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        budgetMin: 10,
        note: "seeds 990 coins on a started Cook's Assistant at the Lumbridge farm; before withdraws Coins, after Takes the egg and never withdraws Coins (#758)"
    },
    {
        id: 'witchs-potion-rats-tail-live',
        harness: 'witchs-potion-rats-tail-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        budgetMin: 8,
        note: "seeds Rat's tail on a started Witch's Potion; passes when AIOQuester picks an onion and never attacks a Rimmington rat (#796)"
    },
    {
        id: 'runemysteries-759-live',
        harness: 'runemysteries-759-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        budgetMin: 8,
        note: 'seeds leftover air talismans plus the research package at stage 3; passes when AIOQuester talks to Aubury and never Sedridor (#759)'
    },
    {
        id: 'witchs-house-226-live',
        harness: 'witchs-house-226-live.ts',
        covers: { scripts: ['AIOQuester'], subsystems: ['quests'] },
        status: 'unvetted',
        args: ['--stage', '5', '--until', '6', '--at', '2901,3466,0', '--stocked', '--minutes', '30'],
        budgetMin: 35,
        note: "Witch's House by stage; --stage jumps %ballquest, --stocked hands over the cheese and gloves so a staged run does not shop for them"
    },
    {
        id: 'wildyagility-lap-timing-live',
        harness: 'wildyagility-lap-timing-live.ts',
        covers: { scripts: ['WildyAgility'] },
        status: 'vetted',
        provenAt: 'ca2fe1c53d540841ab15fb351d0767f5fbb00e26',
        budgetMin: 9,
        note: 'Times 10 laps from inside the course at Agility 52 and reports xp/hr plus the per-obstacle clear-tick split. Wall-clock speed proof, so it pins ::speed to the standard 600ms tick.'
    },
    {
        id: 'wildyagility-food-startup-live',
        harness: 'wildyagility-food-startup-live.ts',
        covers: { scripts: ['WildyAgility'] },
        status: 'vetted',
        provenAt: '43a7a587',
        budgetMin: 6,
        note: 'cake and chocolate cake both banked; the startup trip must bring back only the one the setting names'
    },
    {
        id: 'muledepot-dump-live',
        harness: 'muledepot-dump-test.ts',
        covers: { scripts: ['MuleDepot'] },
        status: 'vetted',
        provenAt: '77b72e2b',
        budgetMin: 4,
        note: 'two mules and a supermule at Seers over a two-item list; the list is seeded as two different unidentified herbs, which the engine both call Herb, so the run passes only when one pass drains both bank rows under that name. Asserts the supermule received every transfer, banked each delivery, no bot-side trade failure, and each mule stops on the empty bank rather than stalling'
    },
    {
        id: 'muledepot-supply-live',
        harness: 'muledepot-supply-test.ts',
        covers: { scripts: ['MuleDepot'] },
        status: 'vetted',
        provenAt: '77b72e2b',
        budgetMin: 4,
        note: 'one supplier and two clients at Seers with a five-line loadout at four slots a trade, so the plan is two batches and the pass needs all four trades. Asserts each client receives both batches and banks them, and the supplier stops itself naming the accounts it served'
    },
    {
        id: 'muledepot-short-supply-live',
        harness: 'muledepot-short-supply-test.ts',
        covers: { scripts: ['MuleDepot'] },
        status: 'vetted',
        provenAt: '4e7fe196',
        budgetMin: 4,
        note: 'one supplier and one client at Seers; the loadout asks for Air and Mind but only Air is seeded. Asserts the supplier still delivers Air and reports Mind as short, rather than claiming a complete supply'
    }
];
