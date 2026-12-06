# Ilowa Live

Go long or short your team while the match is on, with up to 3x leverage, and cash out any minute. Trading pauses
itself for goals and VAR, so nobody gets wiped out by a goal that doesn't stand.

Built for the Solana Foundation Perps and Prediction Markets hackathon (1 to 8 December 2026). Try it at
[app.ilowa.app/live](https://app.ilowa.app/live) (devnet, test dollars from the in-app faucet).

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

## What's here

| Path | What it is |
|---|---|
| `programs/live-line` | The Anchor program (devnet `3YApBY2HdUBvVXKe5BaQXLESo1WM4BWmJdmiQb1mS5YC`) |
| `tests/live.mjs` | 66 tests in LiteSVM, played out on the real numbers of Arsenal v Man City (29 Nov 2026) |
| `client/live.mjs` | Instruction builders and account readers (@solana/kit), browser-safe |
| `keeper/keeper.mjs` | Reads TxLINE, posts prices, pauses on goals and VAR, settles, and serves the app's prices, faucet, RPC door and match log |
| `app/` | A standalone match page used during development |
| `ilowa-app/` | The Live screen and its client as they sit inside the Ilowa app (they import Ilowa's theme and components, so they don't build on their own) |
| `scripts/` | Devnet deploy and setup, and a check that the browser client builds byte-identical instructions |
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

## What existed before the hackathon

Ilowa already had prediction markets settled from TxLINE, its keeper infrastructure and the app itself. Everything
in this repo was written during the hackathon.

MIT licence.
