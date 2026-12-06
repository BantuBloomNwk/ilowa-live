// Trading from the match screen: a key kept on this device (no wallet popups), test dollars from the keeper's
// faucet, and open / cash out / claim through Live Line. RPC goes through the keeper, so no API key is in the page.
import {
  appendTransactionMessageInstructions, createKeyPairSignerFromPrivateKeyBytes, createSolanaRpc, createTransactionMessage, pipe,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  getBase64EncodedWireTransaction, getSignatureFromTransaction, address,
} from '@solana/kit';
import { depositIx, openIx, closeIx, claimIx, traderPda, positionPda, marketPda, readTrader, readPosition, configPda, readConfig } from '../client/live.mjs';

export const API = new URLSearchParams(location.search).get('api') || import.meta.env.VITE_API || location.origin;
const rpc = createSolanaRpc(`${API}/rpc`);
const ATA_PROGRAM = address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');

let me;
/** This device's key, made once and kept in local storage. Devnet test money only. */
export async function device() {
  if (me) return me;
  let seed = localStorage.getItem('live-line-key');
  if (!seed) { seed = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))); localStorage.setItem('live-line-key', seed); }
  me = await createKeyPairSignerFromPrivateKeyBytes(Uint8Array.from(atob(seed), (c) => c.charCodeAt(0)));
  return me;
}

const account = async (a) => { const r = await rpc.getAccountInfo(a, { encoding: 'base64' }).send(); return r.value ? Uint8Array.from(atob(r.value.data[0]), (c) => c.charCodeAt(0)) : null; };
let mint;
async function usdc() {
  mint ||= (readConfig(await account(await configPda()))).usdcMint;
  const { getProgramDerivedAddress, getAddressEncoder } = await import('@solana/kit');
  const e = getAddressEncoder();
  const [ata] = await getProgramDerivedAddress({ programAddress: ATA_PROGRAM, seeds: [e.encode((await device()).address), e.encode(address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')), e.encode(mint)] });
  return { mint, ata };
}

async function send(ixs) {
  const signer = await device();
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const msg = pipe(createTransactionMessage({ version: 0 }), (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m), (m) => appendTransactionMessageInstructions(ixs, m));
  const signed = await signTransactionMessageWithSigners(msg);
  await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }).send();
  const sig = getSignatureFromTransaction(signed);
  for (let i = 0; i < 30; i++) {
    const st = (await rpc.getSignatureStatuses([sig]).send()).value[0];
    if (st?.err) throw new Error(explain(st.err));
    if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') return sig;
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error('The network is slow. Check again in a moment.');
}

// the program's own messages, by error number (6000 onwards, in lib.rs order)
const ERRORS = ['math overflow', 'amount must be more than zero', 'only the admin', 'only the keeper', 'only the owner or their session key', 'bad settings',
  'bad outcome', 'bad side', 'leverage outside the allowed range', 'bad mark', 'old mark', 'Trading is paused while a decision is confirmed.',
  'The price is a little old. Try again in a second.', 'This match has settled.', "This match hasn't settled yet.", 'Not enough balance.',
  "The pool can't take a position that size right now.", 'pool committed', 'No position here.', 'Close your other side first.', 'healthy', 'The price leaves no room to trade.'];
function explain(err) {
  const code = err?.InstructionError?.[1]?.Custom;
  return code >= 6000 && ERRORS[code - 6000] ? ERRORS[code - 6000] : 'That didn\'t go through. Try again.';
}

/** Balances: dollars in the wallet, dollars in Live Line, and the position on one outcome. */
export async function state(fixtureId, outcome) {
  const who = (await device()).address;
  const t = await account(await traderPda(who));
  let wallet = 0n;
  try { const { ata } = await usdc(); wallet = BigInt((await rpc.getTokenAccountBalance(ata).send()).value.amount); } catch {}
  const p = fixtureId != null ? await account(await positionPda(await marketPda(fixtureId, outcome), who)) : null;
  return { address: who, wallet, balance: t ? readTrader(t).balance : 0n, position: p ? readPosition(p) : null };
}

export async function faucet() {
  const r = await fetch(`${API}/faucet`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: (await device()).address }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error === 'once an hour' ? 'Test dollars are once an hour.' : 'The faucet is resting. Try again soon.');
  return j;
}

/** Moves wallet dollars into Live Line if needed, then opens. `stake` and `size` are in micro-dollars. */
export async function open({ fixtureId, outcome, side, size, leverage, stake, balance, wallet }) {
  const owner = await device();
  const ixs = [];
  const need = stake + stake / 100n; // the margin plus room for the fee
  if (balance < need) {
    const top = need - balance;
    if (wallet < top) throw new Error('Not enough test dollars. Tap "Get 100 test dollars".');
    const { mint, ata } = await usdc();
    ixs.push(await depositIx({ owner, usdcMint: mint, ownerUsdc: ata, amount: wallet }));
  }
  ixs.push(await openIx({ signer: owner, fixtureId, outcome, side, size, leverage }));
  return send(ixs);
}
export async function cashOut({ fixtureId, outcome, settled }) {
  const signer = await device();
  return send([settled ? await claimIx({ signer, fixtureId, outcome }) : await closeIx({ signer, fixtureId, outcome })]);
}
