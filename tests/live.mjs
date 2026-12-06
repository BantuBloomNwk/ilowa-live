// Live Line, proved on the real numbers of Arsenal v Manchester City (29 Nov 2026), in an in-memory chain.
//   npm test
import {
  appendTransactionMessageInstructions, createTransactionMessage, generateKeyPairSigner, lamports, none, pipe,
  setTransactionMessageFeePayerSigner, signTransactionMessageWithSigners,
} from '@solana/kit';
import { getMintEncoder, getTokenDecoder, getTokenEncoder } from '@solana-program/token';
import { LiteSVM } from 'litesvm';
import {
  LIVE_PROGRAM, TOKEN_PROGRAM, LONG, SHORT, HOME, P, configPda, vaultPda, marketPda, traderPda, positionPda,
  initializeIx, setSettingsIx, fundPoolIx, defundPoolIx, createMarketIx, postMarkIx, settleIx, depositIx, withdrawIx, setSessionIx,
  openIx, closeIx, claimIx, liquidateIx, readConfig, readMarket, readTrader, readPosition,
} from '../client/live.mjs';

let pass = 0, fail = 0;
const check = (label, ok, extra = '') => { console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '   ' + extra : ''}`); ok ? pass++ : fail++; };
const section = (s) => console.log(`\n${s}`);
const refused = (label, r, why) => check(label, !r.ok && r.logs.includes(why), r.ok ? 'it went through' : (r.logs.includes(why) ? '' : `wanted ${why}, got:\n${r.logs.slice(-500)}`));
const went = (label, r) => check(label, r.ok, r.ok ? '' : r.logs.slice(-700));
const $ = (n) => BigInt(Math.round(n * 1e6));
const fmt = (v) => `$${(Number(v) / 1e6).toFixed(2)}`;

// ---- an in-memory chain with Live Line loaded
const svm = new LiteSVM();
svm.addProgramFromFile(LIVE_PROGRAM, new URL('../target/deploy/live_line.so', import.meta.url).pathname);
const setTime = (t) => { const c = svm.getClock(); c.unixTimestamp = BigInt(t); svm.setClock(c); };
const now = () => Number(svm.getClock().unixTimestamp);
let T = 1_796_000_000; setTime(T);
const tick = (secs) => { T += secs; setTime(T); };
const person = async () => { const s = await generateKeyPairSigner(); svm.airdrop(s.address, lamports(10_000_000_000n)); return s; };
const send = async (payer, ixs) => {
  const msg = pipe(createTransactionMessage({ version: 0 }), (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => svm.setTransactionMessageLifetimeUsingLatestBlockhash(m), (m) => appendTransactionMessageInstructions(ixs, m));
  const r = svm.sendTransaction(await signTransactionMessageWithSigners(msg));
  svm.expireBlockhash();
  const failed = typeof r.err === 'function'; const meta = failed ? r.meta() : r;
  return { ok: !failed, logs: meta.logs().join('\n') + (failed ? '\n' + r.toString() : '') };
};
const put = (addr, data, owner) => svm.setAccount({ address: addr, data, executable: false, programAddress: owner, space: BigInt(data.length),
  lamports: lamports(svm.minimumBalanceForRentExemption(BigInt(data.length))) });
const mintAcct = async () => { const m = (await generateKeyPairSigner()).address; put(m, new Uint8Array(getMintEncoder().encode({ mintAuthority: none(), supply: 0n, decimals: 6, isInitialized: true, freezeAuthority: none() })), TOKEN_PROGRAM); return m; };
const tokenAcct = async (mint, owner, amount = 0n) => { const a = (await generateKeyPairSigner()).address; put(a, new Uint8Array(getTokenEncoder().encode({ mint, owner, amount, delegate: none(), state: 1, isNative: none(), delegatedAmount: 0n, closeAuthority: none() })), TOKEN_PROGRAM); return a; };
const bal = (a) => getTokenDecoder().decode(svm.getAccount(a).data).amount;
const config = async () => readConfig(svm.getAccount(await configPda()).data);
const market = async (f, o) => readMarket(svm.getAccount(await marketPda(f, o)).data);
const trader = async (owner) => readTrader(svm.getAccount(await traderPda(owner)).data);
const position = async (f, o, owner) => { const a = svm.getAccount(await positionPda(await marketPda(f, o), owner)); return a && a.data.length ? readPosition(a.data) : null; };

const USDC = await mintAcct();
const admin = await person(), keeper = await person(), stranger = await person();
const adminUsdc = await tokenAcct(USDC, admin.address, $(100_000));
const SETTINGS = { keeper: keeper.address, maxLeverage: 3, feeBps: 30, maintenanceBps: 4000, liquidationRewardBps: 500, jump: P(0.15), cooldownSecs: 90, maxMarkAgeSecs: 30 };
const ARS = 18146967; // Arsenal v Manchester City, TxLINE fixture id
let seq = 0;
const mark = (price, low, high, extra = {}) => postMarkIx({ keeper, fixtureId: ARS, outcome: HOME, price, low, high, seq: ++seq, ...extra });

// every dollar in the vault is the pool's, a trader's free balance, or a margin held against a position
const traders = [];
const conserved = async (label) => {
  const c = await config(); const m = await market(ARS, HOME);
  let free = 0n; for (const t of traders) { const a = svm.getAccount(await traderPda(t.address)); if (a && a.data.length) free += readTrader(a.data).balance; }
  const held = m.longMargin + m.shortMargin;
  const v = bal(await vaultPda());
  check(`${label}: every dollar in the vault is accounted for`, v === c.pool + free + held, `vault ${fmt(v)} = pool ${fmt(c.pool)} + balances ${fmt(free)} + margins ${fmt(held)}`);
};

section('Setting up');
refused('settings over the hard limits are refused (5x leverage)', await send(admin, [await initializeIx({ admin, usdcMint: USDC, settings: { ...SETTINGS, maxLeverage: 5 } })]), 'BadSettings');
went('the admin sets up Live Line', await send(admin, [await initializeIx({ admin, usdcMint: USDC, settings: SETTINGS })]));
went('and funds the pool with $10,000', await send(admin, [await fundPoolIx({ admin, usdcMint: USDC, adminUsdc, amount: $(10_000) })]));
refused('only the admin opens markets', await send(stranger, [await createMarketIx({ admin: stranger, fixtureId: ARS, outcome: HOME })]), 'NotAdmin');
went('the admin opens "Arsenal to win"', await send(admin, [await createMarketIx({ admin, fixtureId: ARS, outcome: HOME, kickoff: T })]));

section('Kickoff: Arsenal 46.6%');
refused('only the keeper posts prices', await send(stranger, [await postMarkIx({ keeper: stranger, fixtureId: ARS, outcome: HOME, price: 0.466, seq: 99 })]), 'NotKeeper');
refused('a price outside its own band is refused', await send(keeper, [await postMarkIx({ keeper, fixtureId: ARS, outcome: HOME, price: 0.5, low: 0.4, high: 0.45, seq: 1 })]), 'BadMark');
went('the keeper posts TxLINE\'s kickoff price and band (46.2% to 47.0%)', await send(keeper, [await mark(0.466, 0.462, 0.470)]));
refused('an older price can\'t replace a newer one', await send(keeper, [await postMarkIx({ keeper, fixtureId: ARS, outcome: HOME, price: 0.466, seq: 1 })]), 'StaleSequence');

const ada = await person(), bola = await person(), liq = await person();
traders.push(ada, bola, liq);
const adaUsdc = await tokenAcct(USDC, ada.address, $(1_000)), bolaUsdc = await tokenAcct(USDC, bola.address, $(1_000)), liqUsdc = await tokenAcct(USDC, liq.address, $(100));
went('Ada (an Arsenal fan) deposits $500', await send(ada, [await depositIx({ owner: ada, usdcMint: USDC, ownerUsdc: adaUsdc, amount: $(500) })]));
went('Bola (a City fan) deposits $500', await send(bola, [await depositIx({ owner: bola, usdcMint: USDC, ownerUsdc: bolaUsdc, amount: $(500) })]));
went('a liquidator keeps $10 in Live Line for rewards', await send(liq, [await depositIx({ owner: liq, usdcMint: USDC, ownerUsdc: liqUsdc, amount: $(10) })]));

refused('leverage above 3x is refused', await send(ada, [await openIx({ signer: ada, fixtureId: ARS, outcome: HOME, side: LONG, size: $(300), leverage: 4 })]), 'BadLeverage');
went('Ada backs Arsenal: long 300 units at 3x', await send(ada, [await openIx({ signer: ada, fixtureId: ARS, outcome: HOME, side: LONG, size: $(300), leverage: 3 })]));
let p = await position(ARS, HOME, ada.address);
check('she buys at the top of the band, 47.0%', p.entry === P(0.470), `entry ${p.entry}`);
check('her margin is her most possible loss ($141) over 3: $47', p.margin === $(47), fmt(p.margin));
check('fee 0.3% of $141 = $0.42; her balance is $500 - $47 - $0.42', (await trader(ada.address)).balance === $(500) - $(47) - 423000n, fmt((await trader(ada.address)).balance));
went('Bola fades Arsenal: short 200 units at 2x', await send(bola, [await openIx({ signer: bola, fixtureId: ARS, outcome: HOME, side: SHORT, size: $(200), leverage: 2 })]));
p = await position(ARS, HOME, bola.address);
check('he sells at the bottom of the band, 46.2%, margin (200 x 53.8%) / 2 = $53.80', p.entry === P(0.462) && p.margin === $(53.8), `entry ${p.entry}, margin ${fmt(p.margin)}`);
refused('Bola can\'t add a long to his short', await send(bola, [await openIx({ signer: bola, fixtureId: ARS, outcome: HOME, side: LONG, size: $(10), leverage: 1 })]), 'OppositeSide');
await conserved('after the opens');
let m = await market(ARS, HOME);
check('the market locks what the pool would owe in the worse result', (await config()).locked === m.poolNeed && m.poolNeed > 0n, `locked ${fmt(m.poolNeed)}`);

section('Minute 40: City "score", Arsenal crashes to 20.4%');
tick(25 * 60);
refused('a price older than 30 seconds can\'t be traded on', await send(ada, [await closeIx({ signer: ada, fixtureId: ARS, outcome: HOME })]), 'StaleMark');
went('the keeper posts 20.4% (a 26-point jump) without flagging anything', await send(keeper, [await mark(0.204, 0.200, 0.210)]));
m = await market(ARS, HOME);
check('the program suspends the market by itself on the jump', m.state === 'suspended' && Number(m.suspendedUntil) === now() + 90, `state ${m.state}, until +${Number(m.suspendedUntil) - now()}s`);
refused('Ada is underwater at 20%, but nobody can liquidate her while it\'s suspended', await send(liq, [await liquidateIx({ liquidator: liq, owner: ada.address, fixtureId: ARS, outcome: HOME })]), 'Suspended');
refused('and nobody can trade on what they saw on TV first', await send(bola, [await closeIx({ signer: bola, fixtureId: ARS, outcome: HOME })]), 'Suspended');
tick(20);
went('VAR: the keeper flags the review from the score feed', await send(keeper, [await mark(0.204, 0.200, 0.210, { suspended: true, reason: 3 })]));
tick(40);
went('the goal doesn\'t stand: back to 40.7%, review over', await send(keeper, [await mark(0.407, 0.403, 0.411)]));
check('still suspended: the swing back is a jump too, so the 90-second cooldown restarts even though the keeper says all clear', (await market(ARS, HOME)).state === 'suspended');
refused('so liquidation is still refused', await send(liq, [await liquidateIx({ liquidator: liq, owner: ada.address, fixtureId: ARS, outcome: HOME })]), 'Suspended');
tick(91);
went('after the cooldown, a normal price reopens the market', await send(keeper, [await mark(0.407, 0.403, 0.411)]));
check('open again', (await market(ARS, HOME)).state === 'open');
refused('Ada is healthy at 40.3%: margin $47, loss $20.10, equity $26.90 above the $18.80 line', await send(liq, [await liquidateIx({ liquidator: liq, owner: ada.address, fixtureId: ARS, outcome: HOME })]), 'Healthy');
check('a goal that didn\'t count liquidated no one', (await position(ARS, HOME, ada.address)).size === $(300));

section('Session keys: sign once, trade with one tap');
const session = await person();
went('Ada names a session key for 2 hours', await send(ada, [await setSessionIx({ owner: ada, session: session.address, expiresAt: now() + 7200 })]));
went('the session key adds 50 more units to her long, no wallet popup', await send(session, [await openIx({ signer: session, owner: ada.address, fixtureId: ARS, outcome: HOME, side: LONG, size: $(50), leverage: 3 })]));
check('her position grew, average entry recalculated', (await position(ARS, HOME, ada.address)).size === $(350));
const sessUsdc = await tokenAcct(USDC, session.address);
refused('the session key can\'t withdraw her money', await send(session, [await withdrawIx({ owner: session, usdcMint: USDC, ownerUsdc: sessUsdc, amount: $(1), traderOwner: ada.address })]), 'ConstraintSeeds');
refused('a stranger can\'t trade on her account', await send(stranger, [await openIx({ signer: stranger, owner: ada.address, fixtureId: ARS, outcome: HOME, side: LONG, size: $(10), leverage: 1 })]), 'NotYours');
await conserved('after the session trade');

section('Second half: City score, and it stands. Arsenal 15.3%');
tick(10);
went('the keeper flags the goal while it\'s confirmed', await send(keeper, [await mark(0.153, 0.149, 0.158, { suspended: true, reason: 1 })]));
refused('no trading while the goal is confirmed', await send(ada, [await closeIx({ signer: ada, fixtureId: ARS, outcome: HOME })]), 'Suspended');
tick(95);
went('confirmed: trading reopens at 15.3%', await send(keeper, [await mark(0.153, 0.149, 0.158)]));
const bolaBefore = (await trader(bola.address)).balance;
went('Bola cashes out his short at 15.8% (the top of the band)', await send(bola, [await closeIx({ signer: bola, fixtureId: ARS, outcome: HOME })]));
const bolaGain = (await trader(bola.address)).balance - bolaBefore;
check('he gets back $53.80 margin + $60.80 profit, less a $0.09 fee', bolaGain === $(53.8) + $(60.8) - 94800n, `paid ${fmt(bolaGain)}`);
await conserved('after Bola cashes out');
const liqBefore = (await trader(liq.address)).balance;
went('Ada is now under her maintenance line, so anyone may liquidate her', await send(liq, [await liquidateIx({ liquidator: liq, owner: ada.address, fixtureId: ARS, outcome: HOME })]));
check('her position is closed', (await position(ARS, HOME, ada.address)).size === 0n);
check('the liquidator\'s reward comes only from what she had left, here nothing', (await trader(liq.address)).balance === liqBefore);
await conserved('after the liquidation');

section('The pool can always pay');
const whale = await person(); traders.push(whale);
const whaleUsdc = await tokenAcct(USDC, whale.address, $(100_000));
await send(whale, [await depositIx({ owner: whale, usdcMint: USDC, ownerUsdc: whaleUsdc, amount: $(90_000) })]);
refused('a position the pool couldn\'t cover at settlement is refused', await send(whale, [await openIx({ signer: whale, fixtureId: ARS, outcome: HOME, side: LONG, size: $(80_000), leverage: 1 })]), 'PoolFull');
went('a smaller long fits', await send(whale, [await openIx({ signer: whale, fixtureId: ARS, outcome: HOME, side: LONG, size: $(5_000), leverage: 1 })]));
const c = await config();
refused('the admin can\'t take out pool money that backs open positions', await send(admin, [await defundPoolIx({ admin, usdcMint: USDC, adminUsdc, amount: c.pool - c.locked + 1n })]), 'PoolCommitted');
went('but can take out what\'s free', await send(admin, [await defundPoolIx({ admin, usdcMint: USDC, adminUsdc, amount: $(1) })]));
await conserved('after the pool checks');

section('Full time: 2-2. "Arsenal to win" didn\'t happen, so it settles at 0');
refused('only the keeper settles', await send(stranger, [await settleIx({ keeper: stranger, fixtureId: ARS, outcome: HOME, happened: false })]), 'NotKeeper');
went('the keeper settles: Arsenal didn\'t win', await send(keeper, [await settleIx({ keeper, fixtureId: ARS, outcome: HOME, happened: false })]));
refused('no new positions after full time', await send(ada, [await openIx({ signer: ada, fixtureId: ARS, outcome: HOME, side: SHORT, size: $(10), leverage: 1 })]), 'Settled');
refused('no prices after full time', await send(keeper, [await mark(0.1, 0.1, 0.1)]), 'Settled');
const poolBefore = (await config()).pool;
went('the whale\'s long claims at 0', await send(whale, [await claimIx({ signer: whale, fixtureId: ARS, outcome: HOME })]));
check('the pool keeps the losing long\'s whole margin', (await config()).pool - poolBefore === $(5_000) * BigInt(P(0.158)) / 1_000_000n, fmt((await config()).pool - poolBefore));
check('nothing is locked once every position has settled', (await config()).locked === 0n, fmt((await config()).locked));
await conserved('at the end');

section('Money out');
const adaBal = (await trader(ada.address)).balance;
went('Ada withdraws what\'s left to her own account', await send(ada, [await withdrawIx({ owner: ada, usdcMint: USDC, ownerUsdc: adaUsdc, amount: adaBal })]));
refused('nobody withdraws more than they have', await send(bola, [await withdrawIx({ owner: bola, usdcMint: USDC, ownerUsdc: bolaUsdc, amount: $(10_000) })]), 'Insufficient');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
