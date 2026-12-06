// Sets Live Line up on devnet after the program is deployed: a test dollar mint, the config, a funded pool,
// and the three markets (home, draw, away) for each fixture. Safe to run again: it skips what exists.
//
//   RPC_URL=<helius devnet> ADMIN_KEYPAIR=~/.config/solana/id.json KEEPER=<keeper address> \
//   FIXTURES=18146972,18146926,18147071 node scripts/devnet-setup.mjs
//
// Writes the mint address to scripts/devnet.json so the keeper and the app use the same one.
import fs from 'node:fs';
import {
  appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc, createTransactionMessage, generateKeyPairSigner, pipe,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners, getBase64EncodedWireTransaction,
  getSignatureFromTransaction, address,
} from '@solana/kit';
import { getCreateAccountInstruction } from '@solana-program/system';
import { TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, getCreateAssociatedTokenIdempotentInstructionAsync, getInitializeMint2Instruction, getMintSize, getMintToInstruction, getSetAuthorityInstruction, AuthorityType } from '@solana-program/token';
import { P, HOME, DRAW, AWAY, configPda, marketPda, initializeIx, fundPoolIx, createMarketIx } from '../client/live.mjs';

const mask = (s) => String(s).replace(/api-key=[^&"\s)]*/g, 'api-key=***');
const home = (p) => p.replace(/^~/, process.env.HOME);
const rpc = createSolanaRpc(process.env.RPC_URL);
const admin = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(fs.readFileSync(home(process.env.ADMIN_KEYPAIR || '~/.config/solana/id.json'), 'utf8'))));
// the keeper's address, read from its key file (default ~/.live-line-keeper.json); KEEPER=<address> still works
const KEEPER = process.env.KEEPER && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(process.env.KEEPER.trim())
  ? address(process.env.KEEPER.trim())
  : (await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(fs.readFileSync(home(process.env.KEEPER_KEYPAIR || '~/.live-line-keeper.json'), 'utf8'))))).address;
console.log(`keeper ${KEEPER}`);
const FIXTURES = (process.env.FIXTURES || '18146972,18146926,18147071').split(',').map(Number).filter(Boolean);
const STATE = new URL('./devnet.json', import.meta.url).pathname;
const saved = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
const exists = async (a) => !!(await rpc.getAccountInfo(a, { encoding: 'base64' }).send()).value;

async function send(ixs, label, extra = []) {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const msg = pipe(createTransactionMessage({ version: 0 }), (m) => setTransactionMessageFeePayerSigner(admin, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m), (m) => appendTransactionMessageInstructions(ixs, m));
  const signed = await signTransactionMessageWithSigners(msg);
  await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }).send();
  const sig = getSignatureFromTransaction(signed);
  for (let i = 0; i < 40; i++) { const st = (await rpc.getSignatureStatuses([sig]).send()).value[0]; if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') break; await new Promise((r) => setTimeout(r, 1000)); }
  console.log(`${label}: ${sig.slice(0, 16)}`);
}

// 1. a test dollar mint (6 decimals), admin is the mint authority so it can hand testers dollars
let mint = saved.mint ? address(saved.mint) : null;
if (!mint || !(await exists(mint))) {
  const m = await generateKeyPairSigner();
  const space = BigInt(getMintSize());
  const rent = await rpc.getMinimumBalanceForRentExemption(space).send();
  await send([
    getCreateAccountInstruction({ payer: admin, newAccount: m, lamports: rent, space, programAddress: TOKEN_PROGRAM_ADDRESS }),
    getInitializeMint2Instruction({ mint: m.address, decimals: 6, mintAuthority: admin.address }),
  ], 'test dollar mint created');
  mint = m.address;
  fs.writeFileSync(STATE, JSON.stringify({ ...saved, mint }, null, 2));
}
console.log(`mint ${mint}`);

// 2. the config and vault
const SETTINGS = { keeper: KEEPER, maxLeverage: 3, feeBps: 30, maintenanceBps: 4000, liquidationRewardBps: 500, jump: P(0.15), cooldownSecs: 90, maxMarkAgeSecs: 30 };
if (!(await exists(await configPda()))) await send([await initializeIx({ admin, usdcMint: mint, settings: SETTINGS })], 'Live Line initialised');

// 3. a funded pool: mint test dollars to the admin and move them in
const [adminUsdc] = await findAssociatedTokenPda({ mint, owner: admin.address, tokenProgram: TOKEN_PROGRAM_ADDRESS });
const POOL = BigInt(process.env.POOL_DOLLARS || 20000) * 1_000_000n;
if (!saved.pooled) {
  await send([
    await getCreateAssociatedTokenIdempotentInstructionAsync({ payer: admin, owner: admin.address, mint }),
    getMintToInstruction({ mint, token: adminUsdc, mintAuthority: admin, amount: POOL }),
    await fundPoolIx({ admin, usdcMint: mint, adminUsdc, amount: POOL }),
  ], `pool funded with ${POOL / 1_000_000n} test dollars`);
  fs.writeFileSync(STATE, JSON.stringify({ ...JSON.parse(fs.readFileSync(STATE, 'utf8')), pooled: true }, null, 2));
}

// 3b. the keeper becomes the mint authority, so its faucet can hand testers dollars
if (!saved.faucet) {
  await send([getSetAuthorityInstruction({ owned: mint, owner: admin, authorityType: AuthorityType.MintTokens, newAuthority: KEEPER })], 'faucet: keeper can now mint test dollars');
  fs.writeFileSync(STATE, JSON.stringify({ ...JSON.parse(fs.readFileSync(STATE, 'utf8')), faucet: true }, null, 2));
}

// 4. three markets per fixture
for (const f of FIXTURES) {
  const ixs = [];
  for (const o of [HOME, DRAW, AWAY]) if (!(await exists(await marketPda(f, o)))) ixs.push(await createMarketIx({ admin, fixtureId: f, outcome: o }));
  if (ixs.length) await send(ixs, `fixture ${f}: ${ixs.length} markets opened`);
}
console.log(mask('done'));
