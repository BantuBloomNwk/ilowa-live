#!/usr/bin/env bash
# Builds and deploys Live Line to devnet, then sets it up for this weekend's matches. Run from anywhere:
#   RPC_URL=<devnet rpc> bash scripts/devnet-deploy.sh
# Uses ~/.config/solana/id.json (pays and is the admin), a dedicated keeper key at ~/.live-line-keeper.json
# (made here the first time), and an RPC URL in RPC_URL (keep any API key out of your shell history). Needs an
# Agave 4.x toolchain on PATH: new deploys must be sBPF v3.
set -euo pipefail
cd "$(dirname "$0")/.."
RPC="${RPC_URL:?set RPC_URL to a devnet RPC}"
mask() { sed -E 's/api-key=[^&" )]*/api-key=***/g'; }

echo "== building"
cargo-build-sbf --manifest-path programs/live-line/Cargo.toml --sbf-out-dir target/deploy 2>&1 | grep -E '^error|Finished' || true

echo "== deploying $(solana-keygen pubkey target/deploy/live_line-keypair.json)"
solana program deploy target/deploy/live_line.so --program-id target/deploy/live_line-keypair.json \
  --keypair ~/.config/solana/id.json -u "$RPC" --with-compute-unit-price 2000 2>&1 | mask | tail -2

[ -f ~/.live-line-keeper.json ] || { solana-keygen new --no-bip39-passphrase --silent -o ~/.live-line-keeper.json >/dev/null; chmod 600 ~/.live-line-keeper.json; }
KEEPER=$(solana-keygen pubkey ~/.live-line-keeper.json)
echo "== keeper $KEEPER (needs a little devnet SOL for marks)"
solana transfer "$KEEPER" 0.5 --keypair ~/.config/solana/id.json -u "$RPC" --allow-unfunded-recipient 2>&1 | mask | tail -1

echo "== setting up: test dollars, pool, markets for Chelsea v Liverpool, Brentford v Man City, Tottenham v Arsenal"
RPC_URL="$RPC" ADMIN_KEYPAIR=~/.config/solana/id.json KEEPER="$KEEPER" FIXTURES=18146972,18146926,18147071 \
  node scripts/devnet-setup.mjs 2>&1 | mask
solana balance --keypair ~/.config/solana/id.json -u "$RPC" 2>&1 | mask
