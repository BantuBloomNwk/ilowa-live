// Live Line client: instruction builders and account readers, shared by the tests, the keeper and the app.
import { address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, AccountRole } from '@solana/kit';

export const LIVE_PROGRAM = address('3YApBY2HdUBvVXKe5BaQXLESo1WM4BWmJdmiQb1mS5YC');
export const TOKEN_PROGRAM = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const SYSTEM_PROGRAM = address('11111111111111111111111111111111');
export const PRICE_SCALE = 1_000_000;
export const LONG = 0, SHORT = 1;
export const HOME = 0, DRAW = 1, AWAY = 2;
export const STATE = ['open', 'suspended', 'settled'];

const enc = getAddressEncoder(), dec = getAddressDecoder();
const Buffer = globalThis.Buffer ?? (await import('./buffer-lite.mjs')).Buffer;
// Anchor's instruction tags: the first 8 bytes of sha256('global:<name>'), precomputed so this runs in a browser too
const DISC = {initialize: [175,175,109,31,13,152,155,237], set_settings: [123,181,85,122,226,162,130,249], fund_pool: [36,57,233,176,181,20,87,159], defund_pool: [44,253,54,72,217,237,230,225], create_market: [103,226,97,235,200,188,251,254], post_mark: [224,48,77,105,2,74,42,145], settle: [175,42,185,87,144,131,102,212], deposit: [242,35,198,137,82,225,242,182], withdraw: [183,18,70,156,148,109,161,34], set_session: [156,135,126,111,184,206,194,141], open: [228,220,155,71,199,189,60,45], close: [98,165,201,177,108,65,206,96], claim: [62,198,214,193,213,159,108,210], liquidate: [223,179,226,125,48,46,39,74]};
const disc = (name) => Uint8Array.from(DISC[name]);
const u8 = (n) => Buffer.from([n]);
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const i64 = (n) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const data = (name, ...parts) => new Uint8Array(Buffer.concat([disc(name), ...parts]));
const ro = (a) => ({ address: a, role: AccountRole.READONLY });
const rw = (a) => ({ address: a, role: AccountRole.WRITABLE });
const roSigner = (s) => ({ address: s.address, role: AccountRole.READONLY_SIGNER, signer: s });
const rwSigner = (s) => ({ address: s.address, role: AccountRole.WRITABLE_SIGNER, signer: s });
const pda = async (seeds) => (await getProgramDerivedAddress({ programAddress: LIVE_PROGRAM, seeds })).at(0);
const ix = (accounts, d) => ({ programAddress: LIVE_PROGRAM, accounts, data: d });

export const configPda = () => pda([Buffer.from('config')]);
export const vaultPda = () => pda([Buffer.from('vault')]);
export const marketPda = (fixtureId, outcome) => pda([Buffer.from('market'), u64(fixtureId), u8(outcome)]);
export const traderPda = (owner) => pda([Buffer.from('trader'), enc.encode(owner)]);
export const positionPda = (market, owner) => pda([Buffer.from('position'), enc.encode(market), enc.encode(owner)]);

/** Probability (0 to 1) as the program's integer price. */
export const P = (p) => Math.round(p * PRICE_SCALE);

const settingsBytes = (s) => Buffer.concat([Buffer.from(enc.encode(s.keeper)), u8(s.maxLeverage), u16(s.feeBps), u16(s.maintenanceBps),
  u16(s.liquidationRewardBps), u32(s.jump), u32(s.cooldownSecs), u32(s.maxMarkAgeSecs)]);

export async function initializeIx({ admin, usdcMint, settings }) {
  return ix([rwSigner(admin), rw(await configPda()), ro(usdcMint), rw(await vaultPda()), ro(TOKEN_PROGRAM), ro(SYSTEM_PROGRAM)], data('initialize', settingsBytes(settings)));
}
export async function setSettingsIx({ admin, settings }) {
  return ix([roSigner(admin), rw(await configPda())], data('set_settings', settingsBytes(settings)));
}
const poolIx = async (name, { admin, usdcMint, adminUsdc, amount }) =>
  ix([roSigner(admin), rw(await configPda()), ro(usdcMint), rw(await vaultPda()), rw(adminUsdc), ro(TOKEN_PROGRAM)], data(name, u64(amount)));
export const fundPoolIx = (a) => poolIx('fund_pool', a);
export const defundPoolIx = (a) => poolIx('defund_pool', a);

export async function createMarketIx({ admin, fixtureId, outcome, kickoff = 0 }) {
  return ix([rwSigner(admin), ro(await configPda()), rw(await marketPda(fixtureId, outcome)), ro(SYSTEM_PROGRAM)],
    data('create_market', u64(fixtureId), u8(outcome), i64(kickoff)));
}
/** A mark: price and band as probabilities (0 to 1), or as integers if over 1. */
export async function postMarkIx({ keeper, fixtureId, outcome, price, low, high, clockSecs = 0, seq, suspended = false, reason = 0 }) {
  const n = (x) => (x <= 1 ? P(x) : x);
  return ix([roSigner(keeper), ro(await configPda()), rw(await marketPda(fixtureId, outcome))],
    data('post_mark', u32(n(price)), u32(n(low ?? price)), u32(n(high ?? price)), u32(clockSecs), u64(seq), u8(suspended ? 1 : 0), u8(reason)));
}
export async function settleIx({ keeper, fixtureId, outcome, happened }) {
  return ix([roSigner(keeper), ro(await configPda()), rw(await marketPda(fixtureId, outcome))], data('settle', u8(happened ? 1 : 0)));
}
export async function depositIx({ owner, usdcMint, ownerUsdc, amount }) {
  return ix([rwSigner(owner), ro(await configPda()), rw(await traderPda(owner.address)), ro(usdcMint), rw(await vaultPda()), rw(ownerUsdc), ro(TOKEN_PROGRAM), ro(SYSTEM_PROGRAM)],
    data('deposit', u64(amount)));
}
export async function withdrawIx({ owner, usdcMint, ownerUsdc, amount, traderOwner }) {
  return ix([roSigner(owner), ro(await configPda()), rw(await traderPda(traderOwner ?? owner.address)), ro(usdcMint), rw(await vaultPda()), rw(ownerUsdc), ro(TOKEN_PROGRAM)],
    data('withdraw', u64(amount)));
}
export async function setSessionIx({ owner, session, expiresAt }) {
  return ix([roSigner(owner), rw(await traderPda(owner.address))], data('set_session', Buffer.from(enc.encode(session)), i64(expiresAt)));
}
const tradeAccounts = async ({ signer, owner, fixtureId, outcome }) => {
  const market = await marketPda(fixtureId, outcome);
  return [rwSigner(signer), rw(await configPda()), rw(market), rw(await traderPda(owner)), rw(await positionPda(market, owner)), ro(SYSTEM_PROGRAM)];
};
/** `signer` is the owner or their session key; `owner` is the trader's address. */
export async function openIx({ signer, owner, fixtureId, outcome, side, size, leverage }) {
  return ix(await tradeAccounts({ signer, owner: owner ?? signer.address, fixtureId, outcome }), data('open', u8(side), u64(size), u8(leverage)));
}
export async function closeIx({ signer, owner, fixtureId, outcome }) {
  return ix(await tradeAccounts({ signer, owner: owner ?? signer.address, fixtureId, outcome }), data('close'));
}
export async function claimIx({ signer, owner, fixtureId, outcome }) {
  return ix(await tradeAccounts({ signer, owner: owner ?? signer.address, fixtureId, outcome }), data('claim'));
}
export async function liquidateIx({ liquidator, owner, fixtureId, outcome }) {
  const market = await marketPda(fixtureId, outcome);
  return ix([roSigner(liquidator), rw(await configPda()), rw(market), rw(await traderPda(owner)), rw(await positionPda(market, owner)), rw(await traderPda(liquidator.address))],
    data('liquidate'));
}

// readers: offsets follow the field order in lib.rs, after the 8-byte tag
export function readConfig(bytes) {
  const b = Buffer.from(bytes); const k = (o) => dec.decode(b.subarray(o, o + 32));
  return { admin: k(8), keeper: k(40), usdcMint: k(72), maxLeverage: b[136], feeBps: b.readUInt16LE(137), maintenanceBps: b.readUInt16LE(139),
    liquidationRewardBps: b.readUInt16LE(141), jump: b.readUInt32LE(143), cooldownSecs: b.readUInt32LE(147), maxMarkAgeSecs: b.readUInt32LE(151),
    pool: b.readBigUInt64LE(155), locked: b.readBigUInt64LE(163) };
}
export function readMarket(bytes) {
  const b = Buffer.from(bytes); let o = 8;
  const r = {}; const g = (k, f, n) => { r[k] = b[f](o); o += n; };
  g('fixtureId', 'readBigUInt64LE', 8); r.outcome = b[o]; o += 1; g('kickoff', 'readBigInt64LE', 8); r.state = STATE[b[o]]; o += 1;
  g('price', 'readUInt32LE', 4); g('low', 'readUInt32LE', 4); g('high', 'readUInt32LE', 4); g('clockSecs', 'readUInt32LE', 4);
  g('seq', 'readBigUInt64LE', 8); g('markTs', 'readBigInt64LE', 8); g('suspendedUntil', 'readBigInt64LE', 8); g('finalPrice', 'readUInt32LE', 4);
  g('longSize', 'readBigUInt64LE', 8); g('longCost', 'readBigUInt64LE', 8); g('shortSize', 'readBigUInt64LE', 8); g('shortCost', 'readBigUInt64LE', 8);
  g('longMargin', 'readBigUInt64LE', 8); g('shortMargin', 'readBigUInt64LE', 8); g('poolNeed', 'readBigUInt64LE', 8);
  return r;
}
export function readTrader(bytes) {
  const b = Buffer.from(bytes);
  return { owner: dec.decode(b.subarray(8, 40)), balance: b.readBigUInt64LE(40), session: dec.decode(b.subarray(48, 80)), sessionExpires: b.readBigInt64LE(80) };
}
export function readPosition(bytes) {
  const b = Buffer.from(bytes);
  return { market: dec.decode(b.subarray(8, 40)), owner: dec.decode(b.subarray(40, 72)), side: b[72], size: b.readBigUInt64LE(73), entry: b.readUInt32LE(81), margin: b.readBigUInt64LE(85) };
}
