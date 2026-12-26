[Manual](../README.md) › [World-walking](../NAV.md) › Pathfinding

# Pathfinding

[`PathFinder`](../../src/bot/event/webwalk/PathFinder.ts) is A\* over the pack, running inside a
worker ([`NavWorker.ts`](../../src/bot/event/webwalk/NavWorker.ts)) so a long search never stalls
the game loop. [`Navigator`](../../src/bot/event/webwalk/Navigator.ts) is the front end:

```ts
const path = await Navigator.findPath(from, to, { avoidDoors, timeoutMs, maxExpansions });
```

### Danger zones (optional avoid)

Scripts can ban axis-aligned map rects from A\* so low-level accounts do not walk
wolf packs (idea **@lolwut**). Known ids live in
[`dangerZones.ts`](../../src/bot/event/webwalk/data/dangerZones.ts); pass them on any walk
(`walkTo` or `walkResilient`, resilient forwards them on every baked repath):

```ts
await Traversal.walkResilient(dest, {
  radius: 2,
  avoidZones: ['white-wolf-mountain'],
  // or ad-hoc: { minX, maxX, minZ, maxZ, level? }
});
```

The pathfinder never expands *into* resolved danger tiles (walk or transport
landing). Ad-hoc rects and ordinary catalog zones are strict and opt-in.

Catalog entries may also define live activation policy. `draynor-jail-guards`
is automatic for players at combat level 50 or below. It is an
`allowWhenEndpointInside` transit exclusion: ordinary routes avoid the guarded
compound, while quest destinations inside remain reachable and a player already
inside can path out. Combat level 51 and above does not activate this bot-safety
policy. This threshold is navigation policy, not a claim that the guards stop
being aggressive at that level.

`white-wolf-pass` is automatic at combat level 40 or below. The way round the
mountain is two ships, so the zone also asks for their fares: `detourCoins: 60`
leaves it off for a pack that cannot pay, and the walker drops it again when no
route is found without the pass. It is narrower than `white-wolf-mountain`, which
stays opt-in, so the dwarves at both ends of the tunnel are outside it.

The Draynor bounds conservatively expand the four guard spawns by their maximum
interaction tether. Background configuration/map references:
[`draynor.npc`](https://github.com/LostCityRS/Content/blob/274/scripts/areas/area_draynor/configs/draynor.npc),
[`all.hunt`](https://github.com/LostCityRS/Content/blob/274/scripts/_unpack/225/all.hunt), and
[`m48_50.jm2`](https://github.com/LostCityRS/Content/blob/274/maps/m48_50.jm2).

**Pack check (baked collision):** Taverley bank ↔ Catherby bank free path crosses
White Wolf Mountain (~cost 239, dozens of zone tiles). With
`avoidZones: ['white-wolf-mountain']` the same OD stays outside the zone
(~cost 710+, longer coastal/ship detour, zero zone tiles). Unit tests live in
`test/event/webwalk/dangerZones.test.ts`.

The outcome is explicit about failure:

```ts
type PathOutcome =
    | { ok: true;  waypoints: Waypoint[]; cost: number; expanded: number }
    | { ok: false; reason: string;        expanded: number };
```

A `Waypoint` may carry a `TransportInfo`, which is how a door, stair, or ship
crossing is represented mid-path. `avoidDoors` lets a caller re-path around a barrier
that has refused to open.

[`DirectNavigator`](../../src/bot/event/webwalk/DirectNavigator.ts) is the script-facing wrapper,
see [Movement](../reference/api-movement.md).

## The origin is snapped to a tile with a way out

`findPath` snaps `from` with `snapWalkable` before it searches, because the live tile
is often one the pack calls blocked: a scripted `p_teleport` ignores collision, so a
crossing can leave the player standing on a loc.

A candidate has to be walkable **and** hold an exit or a transport edge. 6,423 walkable
tiles have neither, and A\* expands nothing from one of them, so a plan that starts
there reports every destination unreachable instead of routing.
[`goalCandidates`](../../src/bot/event/webwalk/PathFinder.ts) has always applied the same
connectivity rule to the target.

The Shilo log balance is the crossing that found it. `zq_logbalance` is two 1x1 blocking
locs at (2907,3049) and (2909,3049) with one open tile between them, and the script
crosses in two `p_teleport` hops of two tiles, so the player stands on (2908,3049) for a
tick. The generic landing check could accept that midpoint when the loc was clicked
from a distance, leaving the walker to re-path from an isolated tile. The Shilo crossing
now approaches the exact starting stand and waits for the exact far-bank tile before
continuing. Origin snapping still handles plans requested from isolated tiles.

## Following a path

[`WalkExecutor`](../../src/bot/event/webwalk/WalkExecutor.ts) turns waypoints into clicks. Each
pass it:

1. locates the player on the path ([corridor snap](../decisions/corridor-snap.md));
2. picks the furthest clickable tile within reach and clicks it;
3. watches for arrival, deviation, a shut barrier, or a stall;
4. re-paths when the world disagrees with the plan.

The pure geometry is split into [`followMath.ts`](../../src/bot/event/webwalk/geometry/followMath.ts) so it
can be unit-tested without a client, [`test/event/webwalk/followMath.test.ts`](../../test/event/webwalk/followMath.test.ts)
is the executable specification of the rules below.

## See also

- [World-walking](../NAV.md)
