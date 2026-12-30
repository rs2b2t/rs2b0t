# AccountLeveler shopping budgets and bank recovery

[AccountLeveler methods and equipment](ACCOUNT_LEVELER_METHODS.md)

## Shopping budgets

Startup shopping defers Nurmof's underground shop below Hitpoints 25 or Defence 20. The tool is purchased when mining starts after combat training. Startup shopping shares a budget across the equipment and consumable list, retaining at least 200 coins or 10% of bank gold, whichever is larger. Individual provisioning trips reserve 200 coins for travel and verify inventory capacity and delivered items. Purchase budgets are conservative ceilings.

Rune and arrow provisioning tries both shops for any remaining shortfall, banking partial purchases between suppliers. A filled order skips the second shop.

Startup shopping buys the available stock once and banks it. Training accepts smaller arrow/feather/thread batches and complete sets of spell runes, with child restock quantities matched to the actual loadout. The next refill rechecks normal targets so a small purchase does not permanently shrink future batches. When a shop sells out of an item, AccountLeveler waits a random 20–30 minutes before trying that item at that shop again. The timer survives restarts. It can use banked supplies, buy other items from the same shop, or try another supplier in the meantime. Unreachable vendors still allow owned gear or other available tiers.

Vial provisioning banks partial purchases and moves to the next supplier when stock runs out, a purchase fails, or the supplier cannot be reached. Empty-vial requirements use Jatix, Sigmund, then Jiminua. The leveler checks actual inventory changes, keeps the travel coin reserve, and fills one vial at a time at Falador fountain. If every source is exhausted, mandatory provisioning reports a temporary stock shortage. Optional startup shopping defers the deficit. Quest-gated shops are excluded.

## Bank recovery

In Train skills mode, AccountLeveler checks how many new stacks the pack needs. If the bank is full, it can identify small stacks of herbs and merge them into existing clean stacks. The batch must fit in the pack and free enough slots for the deposit. It keeps the items if it cannot make room.

If the pack still needs more slots or the bank refuses a deposit, training stops and reports the reason. Free the indicated slots or resolve the refusal, then restart the script. Three unchanged deposit attempts also stop training. The failure report includes the bank contents when the snapshot is available.

## Other retries

For other preparation failures, the leveler retries from the bank twice, then discards the queued plan and replans. Repeated preparation errors increase the retry delay from 3 seconds to a maximum of 60 seconds. Repeatedly failing combat or quest plans receive a 15-minute cooldown. Routine gathering resets twice, then replans after 30 seconds without cooling down food production. A combat camp that remains unreachable after navigation recovery is immediately cooled down for 15 minutes, allowing another camp to be selected.

When no method is currently possible, the leveler rechecks bank supplies and supplier availability at least every 30 seconds, or when an earlier cooldown expires. The blocking reason stays visible. Old gathering cooldowns are discarded, and the latest failure reason is saved separately from the short diagnostic history. On World 1, reaching every target starts Seers supply runs when "Supply Seers after target" is enabled. The leveler sells surplus ores, runes and Herblore secondaries, then rotates between gathering methods it can already run. It keeps 10,000 air runes, 1,000 each of fire, water, earth, law and nature runes, and 100 of each eligible ore or secondary. Each item sells in multiples of 1,000 above its reserve. Rune sales also require more than 2,000 of the same type banked. Any remainder stays banked. Disabling the setting finishes training at the target. Hard clue farming keeps its own completion rules.

The leveler uses `src/bot/scripts/AccountLeveler/catalog.ts`, `methods.ts`, `equipment.ts`, `magic.ts`, `dragons.ts`, `runes.ts`, `combat.ts`, `combatProgression.ts`, `trainingCamps.ts`, and the existing gathering-location, tool-tier, spell and shop databases.
