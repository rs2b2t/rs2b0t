[Manual](../README.md) › [Quests](../QUESTS.md) › Quest pitfalls

# Quest pitfalls: engine behaviour

## Dialogue and journals

An interaction can open a dialogue one tick later. Calling `talkThrough` before
`ChatDialog.isOpen()` can start a second conversation or trigger an attack.

Scrolls built with `if_settext` use a main modal. While it is open, dialogue
drivers cannot see the scroll and journal reads return empty. `readProgress`
closes the modal with `actions.closeModal()`.

Journal normalization replaces colour tags with spaces. For example,
`potion@dbl@.` becomes `potion .`, so a search for `potion.` misses the line.

## Supplies

With `ownsInventory: true`, the quest handles food withdrawals itself. The
`sustain` settings alone do not put food in the pack. Missing tools can also
fail silently. Mining without a pickaxe gives no response, so the step can
retry until the watchdog parks it.

`Shop.open()` matches the owner's display name. The engine's `.npc` config
identifies the owner with `param=owned_shop`.

## Shilo Village

The Ah Za Rhoon mound and Rashiliyia's tomb sit in a 6,193-tile jungle.
The two Agility shortcuts to the mainland were missing from the graph built
by `derive-doors`. Four directed edges in `transports.json` restored the route.

At Rashiliyia's tomb, `Open` still reports a locked exit while the bone key
is in the pack. The `oplocu` handler takes a `useOn` action with the key.

## Jungle Potion

At `found_snake_weed`, the journal can be blank while the unidentified herb
is in the pack. The other `found_` stages still show the previous instruction
to pick the herb. The held herb identifies progress in both cases.

## See also

- [Tooling and verification habits](quest-pitfalls-habits.md)
- [The map](quest-pitfalls.md)
- [Per-quest](quest-pitfalls-2.md)
