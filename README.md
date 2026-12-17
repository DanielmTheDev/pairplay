# wizard duel

**Play in the browser: https://wizard-duel.dadamuck.workers.dev** (`web/`). The Claude Code mod described below is legacy: it still works and shares rooms with the browser, but gets no new features.

Two-player co-op link between Claude Code sessions. Each player runs their own
Claude Code; the mod connects them through a room code and shows a live pane
with presence and chat. The game itself is built on top of this link (coming).

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install wizard-duel --marketplace DanielmTheDev/wizard-duel
```

Answer `y` to add the marketplace, pick the user scope. From a shell instead:

```
claude plugin install wizard-duel --marketplace DanielmTheDev/wizard-duel
```

Update later: `/plugin update wizard-duel`, then `/reload-plugins`.

Needs `curl` on the PATH (it holds the live connection to the relay).

Relay: the wizard duel Cloudflare Worker (`relay/`, deployed at
https://wizard-duel.dadamuck.workers.dev) by default. `/coop relay <url>`
switches, e.g. to `https://ntfy.sh` (which caps messages per IP per day) or your
own deploy (`relay/README.md`); the host's `/coop host` then copies a
`/coop join CODE <url>` line for the other player.

## Web

The duel also runs in a browser: https://wizard-duel.dadamuck.workers.dev
(`web/`, served by the relay worker). Host there and share the link, or join a
room a terminal player hosts: browser and Claude Code players share rooms.

In the browser: hosting copies the invite link, and 🔗 invite copies it again
(or opens the share sheet on a phone). There is no chat and no pass. `w`
chooses your wizard, `l` leaves, `e` opens the emotes (1–9, 0: 🖕 rude, 😂 laugh, 👏 good game, 😏 too
easy, 💤 bored, ❤️ respect, 👊 bring it on, 😢 sad, 🕺 victory dance, 👀 side eye). An emote puts a bubble over your wizard and moves
them (a hop, a lean, the staff raised) on both screens; it changes nothing in
the duel.

On a phone: tap the cards; the header shrinks to icons, and held sideways the stage sits beside the cards.

## Play

| Player 1 | Player 2 |
| --- | --- |
| `/coop host` → room code shown and copied | |
| send the code to player 2 | `/coop join ABCD-EFGH` |
| chat: type in the pane, or `/coop say hi` | same |
| duel: `/coop charge`, `/coop fire` … (or the pane cards) | `/coop shield` |

Mana duel (full rules: `mana-spec.md`, or the rulebook in the pane: the book at
the top, `b`, or `/coop rules`). 3 life, start with 1 mana, cap 3.

The duel starts once both are in the room. Both pick one action a round in
secret (changeable until the other has picked):

| Action | Cost | Effect | Key |
| --- | --- | --- | --- |
| charge (basic) | 0 | +1 mana (not at 3) | c |
| shield (basic) | 0 | blocks all damage and theft; 4-round cooldown (round 1 → back in round 6) | s |
| heal (basic) | 1 | +2 life (max 3), fizzles if hit; 7-round cooldown | h |
| fire / water / nature | 1 | 1 damage; water > fire > nature > water | 1-3 |
| drain | 1 | 1 damage + steals 1 mana; loses to any element; 3-round cooldown | d |
| avatar | 1 | needs a full 3 mana. The Avatar State, for the next 5 rounds: every element costs 2 and hits for 1 more (at 1 mana it is cast plain, for 1), charge gives 2. Entering it takes any hit. Then 3 rounds cooldown | a |

**Chaos.** From round 3 on, the world strikes now and then (a 1 in 4 chance a
round, at least once by round 6, never two rounds running): the same for both
players and never a hit. Each plays its own animation after the round, then
what it does. A banner under the stage names the event and its effect from the
moment it strikes until its last round has played; the log keeps a line. While
a lasting one holds, the cards show it
(volcano: elements ablaze; earthquake: shield cracked) and glowing pips in the ground
count its rounds left. Each element card's bottom-right dot is the element it
beats:

| Event | Effect |
| --- | --- |
| ❄ Blizzard | both drop to 0 mana |
| ⚡ Lightning Storm | both at 3 mana |
| 🌋 Volcano Eruption | fire, water and nature hit for 1 more, for 2 rounds |
| 🌧 Healing Rain | both +1 life |
| 🌍 Earthquake | no shield that round |
| 🌀 Time Rift | every cooldown is reset (an Avatar State holds on) |
| 🌪 Tornado | the mana whirls together: both get the average, rounded up |

At most one player is hit per round. Each round, once it has played, goes to
the log (its last two lines right under the cards) and raises a system
notification: `notify-send` on Linux, `osascript` on macOS, a toast through
PowerShell on Windows; failing those, the terminal's notification, then a toast. At 0 life the other wins and the game's
stats (rounds, how often each action was picked, ⚠ over 40%) go to the log;
a rematch card (or `/coop rematch`) starts over. The host's session is the referee: it holds the
picks, rejects illegal ones, and decides every round. Each action has an
animated card in the pane with its mana cost; the one under the pointer lights
up, greyed cards are not allowed right now, and a red number on one counts the
rounds of cooldown left.

In a terminal the pane draws the duel under a night sky: two pixel-art wizards
(host left in blue, guest right in crimson), hearts for lives, mana crystals
in the ground, your own pick as an icon over your head (the other player sees a
rune). Each round plays out: fireballs, torrents, ground vines and violet drains
clash mid-stage (an avatar's blaze bigger), shields catch them, charges pull
in mana, heals sparkle, the winning spell hits home. An Avatar State enters with
a white flash and rocks breaking out of the ground; for its three rounds the
wizard floats, bobbing softly, eyes and arrow tattoo aglow inside a sphere of
water, fire, earth and air, and comes down when it ends. The last hit kills: the loser topples into a lot of blood, the winner
strikes a victory pose. Needs a truecolor terminal.

`/coop` opens the pane, `/coop leave` leaves the room. The status line shows
the room and how many peers are connected.

## How it works

Messages go through an [ntfy](https://ntfy.sh)-style relay: one `curl` stream per
player receives pushes, sends are plain HTTP POSTs (the web client holds a
WebSocket instead). On the wizard duel relay a room nobody acted in for 10
minutes goes idle: the status line says `idle`, the plugin checks back every
30 s, and anything you do (a cast, `/coop say`) brings it straight back. The topic is derived from
the room code (~40 bits), so whoever knows the code can read the room — don't
send secrets.

ntfy.sh limits free use per IP. If many players share one network and sends
fail with HTTP 429, run your own relay and point both players at it:

```
docker run -p 8080:80 binwiederhier/ntfy serve
cloudflared tunnel --url http://localhost:8080
```

Then `/config` → wizard-duel → Relay URL = the tunnel's `https://….trycloudflare.com`.

## Develop

Run from a checkout instead of the installed copy (disable that one first:
`claude plugin disable wizard-duel@wizard-duel`). Saving a file hot-reloads the mod.
To test both players on one machine, give each terminal its own name:

```
USER=alice claude --plugin-dir ~/git/wizard-duel
USER=bob claude --plugin-dir ~/git/wizard-duel
```

The name comes from the Player name option, else `$USER`.

Checks: `claude plugin validate .`, `claude plugin test .`, `tsc -p .`.

## License

MIT
