[Manual](../README.md) › [Live WALL](run-the-live-wall.md) › NextGen

# NextGen beta

The [NextGen rules](https://nextgen.rs2b2t.com/rules) allow bots. You can play
one NextGen character at a time across all your Discord profiles, including
manual and bot sessions. Your OG sessions and progress are separate.

1. Sign in to [Manage characters](https://rs2b2t.com/account/nextgen) with Discord.
2. Choose **Use for NextGen** on one character and click **Confirm selection**.
   You can't switch characters during the beta. The choice and progress reset at launch.
3. Wait for the login to sync. Close any other NextGen session, then open
   [NextGen WALL](https://v1.rs2b2t.com/rs2b0t/wall). Click **+ add NextGen character**.
   If prompted, create or unlock your local vault. Enter the selected character's
   name and usual game password. Pick a script and click **Start**.

You can also use the [single bot client](https://v1.rs2b2t.com/rs2b0t/) or
[play manually](https://v1.rs2b2t.com/client). The one-character limit applies
across all three. Never paste your Discord or website cookies into a bot.

## Run either game from source

Complete the [OG setup](run-the-live-wall.md#run-og-wall-from-source) once. Run both games from
the same checkout and terminal.

```sh
sh tools/b0t-multi.sh 1           # OG
sh tools/b0t-multi.sh 1 nextgen   # NextGen
```

Use the game tabs to switch without stopping scripts. NextGen downloads the
public v1 login key and verifies the revision 291 assets. You can keep one
NextGen character open. OG keeps its own profiles and worlds.

Click **Save** under **Global settings** to remember your login. WALL fills
a single saved NextGen profile on startup when your device can unlock the
vault. Click **Log in** to connect. Ctrl+C stops the launcher and its proxy.

Run `sh tools/b0t-multi.sh 1 nextgen --check` with NextGen closed to test
both clients in a temporary Chrome profile without signing in.

## Connect a custom NextGen client

If you can open the Grand Exchange but can't search for items, send your
agent the [custom client search guide](nextgen-ge-search.md).

A standalone client needs revision **291**. Use the v1 game files at
`https://v1.rs2b2t.com`, including `/crc` and `/client/client.js`. Open
`wss://v1.rs2b2t.com/rs2b0t/socket` for game and cache connections. The
native endpoint accepts clients without browser Origin or Cookie headers.
Use the normal game login for your selected character. Account restrictions
and login limits still apply.

**WebSocket 403** occurs before game login. Browser clients use the hosted
v1 origin and its root socket. If you're running a browser UI locally, use
the NextGen launcher above. Changing the OG server URL alone leaves the client
on revision 289.
