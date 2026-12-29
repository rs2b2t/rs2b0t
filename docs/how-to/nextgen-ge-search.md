[Manual](../README.md) › [NextGen](nextgen.md) › Grand Exchange search

# Update Grand Exchange search in a custom NextGen client

If you can open a buy offer but typing shows no results, check the chat panel.
NextGen 291 sends the search field and results inside the exchange interface.
The client draws them in the chat area and handles clicks there.

## Send this page to your agent

Copy the URL of this page and send it with this request.

> Follow this guide to fix NextGen 291 Grand Exchange search in my client.
> Check which client I use and what it already supports. Apply only the
> missing changes. Keep my local edits, login settings and OG 289 behavior.
> Run the tests, rebuild, and check that I can select Bronze sword in chat.
> Stop at the offer draft. Don't submit an offer or ask for my credentials.
> Tell me which checks passed and what I need to restart.

## For a WALL fork

Look for `src/client/shell/Client.ts` and `MarketSearchInput.ts`. The shared
[rs2b0t repository](https://github.com/rs2b2t/rs2b0t) is the source of this
fix. A plain `git pull` follows the current branch's configured remote branch,
which may point to your fork. Check with `git branch -vv`.

If the client already draws `SEARCH_CHAT` in `drawChat` and routes clicks there
in `buildMinimenu`, try rebuilding first. Otherwise, on a clean working branch,
inspect the [search commit](https://github.com/rs2b2t/rs2b0t/commit/a7e23f252009efd8216ce33a25574168632d0e94).

```sh
git status --short
fix=a7e23f252009efd8216ce33a25574168632d0e94
git fetch https://github.com/rs2b2t/rs2b0t.git "$fix"
git show --stat "$fix"
git show "$fix" | git apply --check
```

If the check passes, run `git show "$fix" | git apply` from the repository
root. This leaves the changes available for review. If the check fails,
compare the [client code](../../src/client/shell/Client.ts) and
[search input](../../src/client/shell/MarketSearchInput.ts) with your fork.
Port the missing parts using the steps below. Keep any unrelated edits.

```sh
bun test test/client/market.test.ts test/client/shell/MarketChat.test.ts
bun run typecheck
```

Rebuild with your usual launcher. Close the previous session, run
`sh tools/b0t-multi.sh 1` and select **NextGen** in WALL.

## For LostCity Client-TS and other clients

For LostCity Client-TS, port the changes to
[its Client.ts](https://github.com/LostCityRS/Client-TS/blob/635441bd2e2463356b00b080e3d579faccd97941/src/client/Client.ts).
Use [WALL's client](../../src/client/shell/Client.ts) and
[chat test](../../test/client/shell/MarketChat.test.ts) as references.
Keep these changes specific to NextGen. Use the
[connection guide](nextgen.md#connect-a-custom-nextgen-client) for revision 291.

1. Find the visible search panel by client code `30404` under the main
   interface. Skip hidden layers. Draw the panel once at local `(0, 0)` in
   chat. Translate clicks from the chat origin `(17, 357)` in game pixels.
   Skip that subtree during drawing and hit testing in the main viewport.
2. Route typing to field `30400` while visible. Give amount prompts priority.
   Handle Backspace, clear button `30401` and Escape. Restore chat when the
   panel closes. Wait 180 ms after the last edit before sending a query.
3. Send `MARKET_SEARCH` (opcode `243`) with the client's normal packet writer.
   Write a one-byte payload length of `query.length + 3`, the ASCII query
   (up to 48 characters), a newline byte and a big-endian unsigned 16-bit
   item ID. Use ID zero for searches. Clearing sends an empty query.
4. Draw visible results under `30405` in three columns with 38-pixel rows.
   Reset scrolling when the server acknowledges a different query or the
   first result changes.
5. For result index `i` from 0 to 11, pair button `30410 + i` with icon
   `30440 + i`. Read the first inventory ID and subtract one. Send the same
   query with that item ID only if the result is visible, the ID is positive
   and the server text at `30402` still matches the current query. Apply
   the same checks to Enter on the first result.

Run the fork's tests and typecheck, rebuild its NextGen bundle and reopen
the client. The server supplies the button art through the media cache.
Use the current `/crc` entry at index 4 to refresh stale media.

## Verify without placing a trade

Use a local test account or have the player check in their signed-in session.

1. Open an empty buy slot. Type `bronze sword`. The query stays out of
   public chat and the results appear in chat.
2. Click **Bronze sword**. The draft should select item `1277`. Back out
   before confirming.
3. Change the query and click a stale result before the new results arrive.
   The client should ignore it. Clear the field, then close the exchange.
4. Check that normal chat gets keyboard input again. Confirm that the OG
   client still opens with its usual settings.
