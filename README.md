# Ilowa Live

Go long or short your team while the match is on, with up to 3x leverage, and cash out any minute. Trading pauses
itself for goals and VAR, so nobody gets wiped out by a goal that doesn't stand.

Built for the Solana Foundation Perps and Prediction Markets hackathon (1 to 8 December 2026). Try it at
[app.ilowa.app/live](https://app.ilowa.app/live) (devnet, test dollars from the in-app faucet).

<p>
<img src="docs/screens/goalcheck.webp" width="250" alt="In play, Everton v Fulham: the live price for each outcome and the chart with the match moments">
<img src="docs/screens/ticket.webp" width="250" alt="The trade ticket: long Tottenham at 2x, with the entry, units, payout and the most you can lose">
<img src="docs/screens/ft-totars.webp" width="250" alt="Full time, Everton 2 Fulham 2: settled on Solana, with a replay and a story to share">
</p>

## How it works

Every match has three markets: home win, draw, away win. Each is priced at its live probability from
[TxLINE](https://txline.txodds.com), TxODDS's licensed in-play data, so the price sits between 0 and 1 and moves
with the game. One unit pays $1 if the outcome happens.

- **Long** gains as the probability rises, **short** as it falls.
- You buy at the top of TxLINE's confidence range and sell at the bottom. The spread is the data provider's own
  uncertainty, not a number we picked.
- Leverage is up to 3x on the most a position can lose, which is bounded because the price can't leave 0 to 1.
- At the final whistle the price snaps to 1 or 0 and everything settles. No funding rate needed: the price
  converges to the result.

## The rules that make it fair

All three are enforced by the program, not the app.

1. **Pauses for goals and VAR.** The keeper reads TxLINE's score feed. A goal, an incident under review, a VAR
   check or a withdrawn event marks the market paused: no opens, no closes, no liquidations until it's decided.
2. **The program pauses on its own.** If one price update moves more than 15 points, the market pauses for 90
   seconds whatever the keeper says, including the swing back. A missed VAR event still can't liquidate anyone.
3. **No stale prices.** Nothing trades on a price older than 30 seconds, which also stops anyone watching a
   broadcast that runs ahead of the data from trading on it first.

The liquidity pool takes the other side of every trade, and each new position is checked against the pool's exact
worst case at full time. If the pool couldn't pay it, the trade is refused.

## Watching the match

The Live screen is built to feel like watching the game: a broadcast-style scoreboard with both crests and the live
score, a chart you can drag to read any minute, and the match's moments drawn over it. A VAR check brings up the
referee's screen and freezes the price, the decision lands as a stamp, and a goal sweeps in from the scorer's side in
their colours. Your entry is drawn on the chart, and every position shows its live profit or loss.

Around that: a pitch with both real starting elevens from TxLINE's lineups, a stats panel the keeper counts as
the match goes, play by play, and a pre-match view with the countdown and team sheets. Each position shows its
closing line value, how your entry compares with the price at kickoff, so you can tell a good read from a lucky one.
The Elder, Ilowa's analyst, posts a call before kickoff that you can follow with one tap. Finished matches stay in a
Results tab, and every match can be turned into a short vertical video of its goals and how the line moved, to
replay or share.

Every trade, from everyone, is read back from the program's own events into a public match log, with every pause and
why. Markets open by themselves for every covered match in the next ten days (`scripts/open-markets.mjs`), and the
keeper finds them on chain, names them from TxLINE's fixture list and paces itself: every few seconds in play, every
20 seconds while someone's watching, every 10 minutes otherwise.

<table>
<tr>
<td><img src="docs/screens/pitch.webp" width="250" alt="The pitch with both starting elevens from TxLINE, and the momentum strip"><br><sub>Both elevens on the pitch, and momentum</sub></td>
<td><img src="docs/screens/lineups.webp" width="250" alt="Before kickoff: the countdown and both team sheets"><br><sub>Before kickoff: countdown and team sheets</sub></td>
<td><img src="docs/screens/fulltime.webp" width="250" alt="In play, Tottenham v Arsenal: the Elder posts a call you can follow with one tap"><br><sub>The Elder's call, one tap to follow</sub></td>
</tr>
<tr>
<td><img src="docs/screens/scores.webp" width="250" alt="In play: the live price for each outcome and who is on the ball"><br><sub>Live prices and who is on the ball</sub></td>
<td><img src="docs/screens/matchlog.webp" width="250" alt="Leverage and the public match log, every trade read back from the program"><br><sub>Every trade, read back from the program</sub></td>
<td><img src="docs/screens/momentum.webp" width="250" alt="Full time, Tottenham 1 Arsenal 1: settled on Solana, the Elder's call marked as missed"><br><sub>Full time: every call stays on the record</sub></td>
</tr>
</table>

## What's here

| Path | What it is |
|---|---|
| `programs/live-line` | The Anchor program (devnet `3YApBY2HdUBvVXKe5BaQXLESo1WM4BWmJdmiQb1mS5YC`) |
| `tests/live.mjs` | 66 tests in LiteSVM, played out on the real numbers of Arsenal v Man City (29 Nov 2026) |
| `client/live.mjs` | Instruction builders and account readers (@solana/kit), browser-safe |
| `keeper/keeper.mjs` | Finds open markets on chain, reads TxLINE (prices, score, goals and VAR), posts prices, pauses, settles, and serves the app's prices, faucet, RPC door and match log |
| `app/` | A standalone match page used during development |
| `ilowa-app/` | The Live screen (`app/live.tsx`), its parts in `components/live/` (scoreboard, chart, pitch, stats, VAR and goal moments, results, the goal story video) and the client and club colours in `lib/liveline/`, as they sit inside the Ilowa app. They import Ilowa's theme and components, so they don't build on their own. Club crests are the clubs' trademarks and aren't included; without them the badges fall back to each club's colours and code |
| `scripts/` | Devnet deploy and setup, opening markets for upcoming matches, and a check that the browser client builds byte-identical instructions |
| `SPEC.md` | The design |

## Run the tests

```
cargo-build-sbf --manifest-path programs/live-line/Cargo.toml --sbf-out-dir target/deploy
npm install
npm test
```

Building needs an Agave 4.x toolchain (new deploys must be sBPF v3) and Rust 1.89.

## Run the keeper

```
RPC_URL=<devnet rpc> KEEPER_KEYPAIR=<path> TXLINE_TOKEN_FILE=<path> FIXTURES=<TxLINE fixture ids> \
  node keeper/keeper.mjs --dry-run
```

`--dry-run` reads TxLINE and prints what it would post without sending anything. Add `PORT=8840` to serve
`/live.json`, `/stats.json`, `/faucet` and `/rpc`.

## Honest limits

It runs on devnet with test dollars. Leveraged trading on sports is regulated almost everywhere, so a real-money
launch needs licensing or a sweepstakes structure first, and the Ilowa app blocks Live wherever its prediction
markets are blocked. The pool is one liquidity vault for now.

So the markets aren't empty for judges, the keeper runs a few practice traders with its own wallets. Every one of
their trades is marked `practice: true` in `/stats.json` and tagged in the match log, so they're never counted as
real users.

## What existed before the hackathon

Ilowa already had prediction markets settled from TxLINE, its keeper infrastructure and the app itself. Everything
in this repo was written during the hackathon.

MIT licence.
