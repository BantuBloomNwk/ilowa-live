# Live Line

**Go long or short a team while the match is live, with up to 3x leverage, and cash out any minute. The
position follows the live win probability and settles itself at the final whistle.**

Built for the Solana Foundation Perps and Prediction Markets hackathon (submissions close 8 Dec 2026,
4pm ET). Everything in this folder was built during the hackathon, on top of Ilowa's existing markets,
TxLINE feed and keeper.

## What the data looks like

TxLINE (TxODDS) publishes in-play odds for every covered match, de-vigged, with a confidence band, and a
score feed that names goals, VAR reviews and withdrawn events. Arsenal v Manchester City, 29 Nov 2026
(final score 2-2), minutes after the scheduled kickoff:

| Minute | Arsenal | City | |
|---|---|---|---|
| 0 | 46.6% | 28.7% | kickoff |
| 40 | 20.4% | 53.3% | City score |
| 45 | 40.7% | 26.3% | the goal doesn't stand |
| 70 | 15.3% | 58.3% | City score in the second half, and it stands |
| 95 | 6.1% | 70.4% | City still ahead; a late Arsenal goal later makes it 2-2 |

A 27-point swing and back inside five minutes. A naive leveraged product would have liquidated every
Arsenal long on a goal that never counted. Live Line's rules are built around that moment.

## The instrument

- One market per match outcome (home win, draw, away win). The price is the outcome's probability, from 0
  to 1. One unit pays $1 if the outcome happens and $0 if it doesn't.
- **Long** profits as the probability rises; **short** profits as it falls. Backing your team is a long on
  its win market.
- Positions are bought at the top of TxLINE's confidence band and sold at the bottom, so the spread is the
  data provider's own uncertainty, not a number we made up.
- Leverage up to 3x on the most a position can lose (the price is bounded between 0 and 1).
- At the final whistle the price snaps to 1 or 0 and every open position settles.

This is a leveraged future that expires at full time. It needs no funding rate, because the price converges
to the result.

## The rules that make it fair

1. **Trading suspends around goals and VAR.** The keeper posts the score feed's state with every mark. On a
   goal, a `possible` incident or a VAR review, the market suspends: no opens, no closes, no liquidations,
   until the decision is confirmed. Bookmakers do the same. It also stops anyone watching a broadcast, which
   runs ahead of the feed, from trading on a decision before everyone else sees it.
2. **The program suspends on its own too.** If a single mark moves more than a set jump (15 points), the
   program suspends the market for a cooldown even if the keeper said nothing. A missed VAR event can't
   liquidate anyone.
3. **No trading on a stale price.** Every open, close and liquidation needs a mark younger than the limit.
4. **The pool can always pay.** The liquidity pool takes the other side. Every open is checked against the
   pool's worst case at settlement (the outcome happening, or not), and refused if the pool couldn't cover it.
5. **Liquidation only when it's real:** fresh mark, not suspended, and equity under the maintenance level.
   Anyone can run it, for a small reward.

## Trading without popups

Traders deposit dollars into their Live Line balance once. They can then name a **session key** with an
expiry. The session key can open and close positions, but money only ever leaves to the owner's own
account. Sign once per match; every trade after is one tap.

## Optional: one human, one loss limit

With World ID, a trader can link a verified-human nullifier to their account. Losses are then capped per
person, across every wallet that person links. Opening a second wallet doesn't get around the limit.

## Accounts

| Account | Seeds | Holds |
|---|---|---|
| Config | `config` | admin, keeper, USDC mint, risk settings, pool liquidity |
| Vault | `vault` | the USDC: pool liquidity, trader balances, margins |
| Market | `market`, fixture id, outcome | mark, band, freshness, suspension, open interest, final price |
| Trader | `trader`, owner | free balance, session key and expiry |
| Position | `position`, market, owner | side, size, entry price, margin |

## Instructions

| Instruction | Who | Does |
|---|---|---|
| initialize | admin | sets up config and vault |
| fund_pool / defund_pool | admin | adds or removes pool liquidity (never below what open positions need) |
| create_market | admin | one market per fixture outcome |
| post_mark | keeper | probability, band, match clock, suspension flag; auto-suspends on a jump |
| deposit / withdraw | owner | moves dollars in and out of the trader balance |
| set_session | owner | names a session key and expiry |
| open | owner or session | opens or adds to a position |
| close | owner or session | closes at the band and pays out to the balance |
| liquidate | anyone | closes an underwater position, with a reward |
| settle | keeper | snaps the price to 1 or 0 after the final whistle |
| claim | owner or session | settles a position at the final price |
