[Manual](../README.md) › [Scripting API](../API.md) › Items

# Inventory, equipment and bank

## Inventory & Equipment

```ts
type ItemForm = 'unnoted' | 'noted' | 'any'
Inventory.items(): InvItem[]
Inventory.first(item: string | number, form?: ItemForm): InvItem | null
Inventory.contains(item: string | number, form?: ItemForm): boolean
Inventory.count(item: string | number, form?: ItemForm): number   // total qty across stacks/slots
Inventory.countById(id: number): number // exact object ID across stacks/slots
Inventory.used(): number                // occupied slots
Inventory.free(): number                // unoccupied slots (0 if normal pack UI is unavailable)
Inventory.isFull(): boolean

Equipment.items(): InvItem[]
Equipment.contains(name: string): boolean
Equipment.equip(name: string): Promise<boolean>    // Wield/Wear/Equip from pack
Equipment.unequip(name: string): Promise<boolean>  // Remove into pack
```

Numeric lookups match an exact ID. For example, `Inventory.first(1462)` selects a usable Nature talisman. Name lookups include both forms by default. Pass `'unnoted'` or `'noted'` to filter by form. `Inventory.items()` includes both forms.

### InvItem

```ts
class InvItem {
    name; id; slot; count; noted;
    actions(): string[];
    interact(action: string): boolean | Promise<boolean>;   // held op, e.g. 'Bury', 'Eat'
    useOn(target: InvItem | Loc | Npc): boolean | Promise<boolean>;
}
```

While the bank is open, these queries read the bank's side-backpack component.
Once populated, its counts and capacity remain authoritative even though the
normal inventory tab is hidden. The side snapshot can populate one tick after
the main bank component;
`Bank.withdrawX*` waits for that handoff before recording its baseline. Side-view
`InvItem` actions are the visible `Deposit-*` component buttons, and `useOn`
returns false until the bank is closed.

`useOn` is "use X with Y" behind every processing skill, knife→logs,
raw fish→range, ess→altar. Returns false if a loc target is off-scene.

```ts
const raw = Inventory.first(317);
const range = Locs.query().name('Range').within(3).nearest();
if (raw && range) await raw.useOn(range);
```

## Bank

Low-level bank UI. Prefer [`Banking.open`](api-banking.md) to walk to and open a bank;
use `Bank.*` once the interface is open.

```ts
Bank.isOpen(): boolean
Bank.ready(): boolean                     // a bank snapshot has arrived, including an empty one
Bank.waitReady(timeoutMs?, log?): Promise<boolean>
Bank.snapshotGeneration(): number         // take before a deposit
Bank.snapshotReady(): boolean             // the bank-side view has been captured
Bank.waitSnapshotAfter(gen, timeoutMs?): Promise<boolean>  // wait for the list that follows
Bank.loaded(): boolean                    // item list is non-empty; false for an empty bank
Bank.setNoteMode(on: boolean): Promise<void>
Bank.items(): BankItemSnapshot[]          // { slot, id, name, count, ops, comId }
Bank.count(name: string): number          // exact name, case-insensitive
Bank.countById(id: number): number        // when two objects share a display name
Bank.withdraw(name: string, op?: string): boolean | Promise<boolean>
Bank.withdrawById(id: number, op?: string): boolean | Promise<boolean>
Bank.withdrawX(item: string | number, count: number, form?: 'unnoted' | 'noted'): Promise<boolean>
Bank.withdrawXById(id: number, count: number, landsAsId?: number): Promise<boolean>
Bank.withdrawLoad(name: string | number): Promise<boolean>      // name or ID; All, else X for free slots
Bank.deposit(name: string, op?: string): boolean | Promise<boolean>
Bank.depositInventory(): Promise<void>
Bank.depositAllMatching(match: (name, id) => boolean, log?): Promise<void>
Bank.close(timeoutMs?: number): Promise<boolean> // waits for main + side modal halves
Bank.openBooth(stand, boothName, op, log?): Promise<boolean>
Bank.openNearest(boothName, op, log?): Promise<boolean>
Bank.openNearestAccess(access, log?): Promise<boolean>

// Pick a withdraw label from item.ops ("Withdraw-All" vs "Withdraw All")
withdrawOp(ops, amount: 'all' | '10' | '5' | '1' | 'x' | 'any'): string | null
```

**Gotchas**

- `Bank.open*` already waits for the item list, so `count()` / `items()` are
  good on the next line.
- After a deposit `ready()` is already true and will not block. Take
  `snapshotGeneration()` before the deposit and wait on `waitSnapshotAfter(gen)`.
- Test emptiness with `ready()`, never `loaded()`. `loaded()` is "the list is
  non-empty", so an empty bank never satisfies it and a still-loading bank is
  indistinguishable from a drained one.
- `withdraw`/`deposit`/`count` match names in full (case-insensitive).
  `op` is the context-menu label; use `withdrawOp(item.ops, 'all')` rather than
  hard-coding `'Withdraw-All'`.
- `Bank.withdraw`, `Bank.withdrawX` and `Bank.withdrawLoad` select Item mode by default and reject known duplicate names even when only one variant is in the bank. They also reject names matching multiple bank rows. Use an ID to select a specific row.
- `Bank.withdrawX(1436, 1000, 'noted')` resolves the note ID from the item catalog, verifies Note mode before clicking and checks the exact ID on arrival. It returns false if no note exists.
- `Bank.withdrawById` clicks the requested operation in the current mode. Use `Bank.withdrawX(id, count)` to verify Item mode and the arrival ID. With `Bank.withdrawXById`, a different `landsAsId` selects Note mode and specifies the ID to count.
- Do **not** hand-roll walk + booth click in new scripts, use `Banking.open`.

```ts
if (!(await Banking.open({ stand: bankTile }))) return;
await Bank.depositAllMatching(depositAllExcept(['Harpoon', 'Fishing bait']));
await Bank.withdrawLoad('Fishing bait');
await Bank.withdrawX('Feather', 100);
```

## See also

- [Banking helpers](api-banking.md)
- [Scripting API index](../API.md)
