// Opens Live markets (home win, draw, away win) for every covered match in the next DAYS days, from TxLINE's
// fixture list. Skips markets that already exist, so it's safe to run any time. Needs the admin key.
//
//   RPC_URL=<devnet rpc> TXLINE_TOKEN_FILE=<path> [ADMIN_KEYPAIR=~/.config/solana/id.json] [DAYS=10] \
//   [COMPETITIONS=8] node scripts/open-markets.mjs [--dry-run]
//
// COMPETITIONS is TxLINE competition ids (8 = Premier League). Only competitions in the TxLINE plan have odds.
import fs from 'node:fs';
import {
  appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc, createTransactionMessage, pipe,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  getBase64EncodedWireTransaction, getSignatureFromTransaction,
} from '@solana/kit';
import { HOME, DRAW, AWAY, marketPda, createMarketIx } from '../client/live.mjs';

const DRY = process.argv.includes('--dry-run');
const DAYS = Number(process.env.DAYS || 10);
const COMPETITIONS = (process.env.COMPETITIONS || '8').split(',').map(Number);
const home = (p) => p.replace(/^~/, process.env.HOME);
const token = (fs.readFileSync(home(process.env.TXLINE_TOKEN_FILE || ''), 'utf8').match(/txoracle_api_[0-9a-f]+/) || [])[0];
if (!token) throw new Error('set TXLINE_TOKEN_FILE to a file holding the TxLINE token');
const rpc = createSolanaRpc(process.env.RPC_URL);
const admin = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(fs.readFileSync(home(process.env.ADMIN_KEYPAIR || '~/.config/solana/id.json'), 'utf8'))));

const TX = process.env.TXLINE_BASE || 'https://txline-dev.txodds.com';
const jwt = (await (await fetch(`${TX}/auth/guest/start`, { method: 'POST' })).json()).token;
const rows = await (await fetch(`${TX}/api/fixtures/snapshot?startEpochDay=${Math.floor(Date.now() / 86400000)}`,
  { headers: { Authorization: `Bearer ${jwt}`, 'X-Api-Token': token } })).json();
const now = Date.now();
const fixtures = [...new Map(rows
  .filter((f) => COMPETITIONS.includes(f.CompetitionId) && f.StartTime > now - 2 * 3600e3 && f.StartTime < now + DAYS * 86400e3)
  .map((f) => [f.FixtureId, f])).values()].sort((a, b) => a.StartTime - b.StartTime);

const exists = async (a) => !!(await rpc.getAccountInfo(a, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }).send()).value;
async function send(ixs) {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const msg = pipe(createTransactionMessage({ version: 0 }), (m) => setTransactionMessageFeePayerSigner(admin, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m), (m) => appendTransactionMessageInstructions(ixs, m));
  const signed = await signTransactionMessageWithSigners(msg);
  await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }).send();
  return getSignatureFromTransaction(signed);
}

let opened = 0;
for (const f of fixtures) {
  const [h, a] = f.Participant1IsHome ? [f.Participant1, f.Participant2] : [f.Participant2, f.Participant1];
  const when = new Date(f.StartTime).toISOString().slice(0, 16).replace('T', ' ');
  const ixs = [];
  for (const o of [HOME, DRAW, AWAY]) if (!(await exists(await marketPda(f.FixtureId, o)))) {
    ixs.push(await createMarketIx({ admin, fixtureId: f.FixtureId, outcome: o, kickoff: Math.floor(f.StartTime / 1000) }));
  }
  if (!ixs.length) { console.log(`${when}  ${h} v ${a}: already open`); continue; }
  if (DRY) { console.log(`${when}  ${h} v ${a}: would open ${ixs.length}`); continue; }
  const sig = await send(ixs);
  opened += ixs.length;
  console.log(`${when}  ${h} v ${a}: opened ${ixs.length}  ${sig.slice(0, 12)}`);
}
console.log(`${fixtures.length} matches in the next ${DAYS} days; ${DRY ? 'dry run' : `${opened} markets opened`}`);
