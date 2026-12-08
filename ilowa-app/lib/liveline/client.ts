// Live Line, Ilowa's live match markets: long or short an outcome's live win probability with up to 3x
// leverage, cash out any minute, settles at the final whistle. The program and its tests live in
// /live-line; this is the slice of its client the app needs, on web3.js.
//
// Trades are signed by a trading key kept on this device (devnet test money only), so there is no wallet
// popup per trade. Everything goes through Ilowa's own address (/live-line/*), which forwards to the keeper:
// prices, the test-dollar faucet and a read-and-send RPC limited to what this screen uses.
import { Buffer } from 'buffer';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { Platform } from 'react-native';

export const LIVE_PROGRAM = new PublicKey('3YApBY2HdUBvVXKe5BaQXLESo1WM4BWmJdmiQb1mS5YC');
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const LONG = 0, SHORT = 1;
export const HOME = 0, DRAW = 1, AWAY = 2;

/** Ilowa's own address for Live Line; the web build uses the page's origin so it works on previews too. */
export const LIVE_API = Platform.OS === 'web' && typeof window !== 'undefined'
  ? `${window.location.origin}/live-line`
  : 'https://app.ilowa.app/live-line';

// Anchor instruction tags (first 8 bytes of sha256('global:<name>'))
const DISC: Record<string, number[]> = {
  deposit: [242, 35, 198, 137, 82, 225, 242, 182], open: [228, 220, 155, 71, 199, 189, 60, 45],
  close: [98, 165, 201, 177, 108, 65, 206, 96], claim: [62, 198, 214, 193, 213, 159, 108, 210],
};
const u8 = (n: number) => Buffer.from([n]);
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const data = (name: string, ...parts: Buffer[]) => Buffer.concat([Buffer.from(DISC[name]), ...parts]);
const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, LIVE_PROGRAM)[0];

export const configPda = () => pda([Buffer.from('config')]);
export const vaultPda = () => pda([Buffer.from('vault')]);
export const marketPda = (fixtureId: number, outcome: number) => pda([Buffer.from('market'), u64(BigInt(fixtureId)), u8(outcome)]);
export const traderPda = (owner: PublicKey) => pda([Buffer.from('trader'), owner.toBuffer()]);
export const positionPda = (market: PublicKey, owner: PublicKey) => pda([Buffer.from('position'), market.toBuffer(), owner.toBuffer()]);
const ata = (owner: PublicKey, mint: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];

const meta = (pubkey: PublicKey, isSigner: boolean, isWritable: boolean) => ({ pubkey, isSigner, isWritable });
const ix = (keys: ReturnType<typeof meta>[], d: Buffer) => new TransactionInstruction({ programId: LIVE_PROGRAM, keys, data: d });

function tradeKeys(signer: PublicKey, owner: PublicKey, fixtureId: number, outcome: number) {
  const market = marketPda(fixtureId, outcome);
  return [meta(signer, true, true), meta(configPda(), false, true), meta(market, false, true), meta(traderPda(owner), false, true),
    meta(positionPda(market, owner), false, true), meta(SystemProgram.programId, false, false)];
}

export type Position = { side: number; size: bigint; entry: number; margin: bigint };
export const readTraderBalance = (b: Buffer) => b.readBigUInt64LE(40);
export const readPosition = (b: Buffer): Position => ({ side: b[72], size: b.readBigUInt64LE(73), entry: b.readUInt32LE(81), margin: b.readBigUInt64LE(85) });
const readMint = (b: Buffer) => new PublicKey(b.subarray(72, 104));

// ---- the device's trading key
const KEY = 'ilowa-live-line-key';
async function storage() {
  if (Platform.OS === 'web') return { get: async (k: string) => localStorage.getItem(k), set: async (k: string, v: string) => localStorage.setItem(k, v) };
  const AS = (await import('@react-native-async-storage/async-storage')).default;
  return { get: (k: string) => AS.getItem(k), set: (k: string, v: string) => AS.setItem(k, v) };
}
let me: Keypair | null = null;
export async function tradingKey(): Promise<Keypair> {
  if (me) return me;
  const s = await storage();
  let seed = await s.get(KEY);
  if (!seed) { const k = Keypair.generate(); seed = Buffer.from(k.secretKey.subarray(0, 32)).toString('base64'); await s.set(KEY, seed); }
  me = Keypair.fromSeed(Uint8Array.from(Buffer.from(seed, 'base64')));
  return me;
}

// ---- reads and sends, all through the keeper's limited RPC
const rpc = () => new Connection(`${LIVE_API}/rpc`, { commitment: 'confirmed', disableRetryOnRateLimit: true });
let mint: PublicKey | null = null;
async function usdcMint() {
  if (mint) return mint;
  const c = await rpc().getAccountInfo(configPda());
  if (!c) throw new Error('Live Line is not reachable right now.');
  mint = readMint(c.data as Buffer);
  return mint;
}

export type Account = { address: string; wallet: bigint; balance: bigint; position: Position | null; positions: (Position | null)[] };
export async function account(fixtureId?: number, outcome?: number): Promise<Account> {
  const k = await tradingKey();
  const conn = rpc();
  const m = await usdcMint();
  // the trader, their dollars, and their position on each of the match's three outcomes, in one read
  const pos = fixtureId != null ? [0, 1, 2].map((o) => positionPda(marketPda(fixtureId, o), k.publicKey)) : [];
  const [t, w, ...ps] = await conn.getMultipleAccountsInfo([traderPda(k.publicKey), ata(k.publicKey, m), ...pos]);
  const positions = ps.map((p) => (p && p.data.length ? readPosition(p.data as Buffer) : null)).map((p) => (p && p.size > 0n ? p : null));
  return {
    address: k.publicKey.toBase58(),
    balance: t ? readTraderBalance(t.data as Buffer) : 0n,
    wallet: w ? (w.data as Buffer).readBigUInt64LE(64) : 0n,
    position: outcome != null ? positions[outcome] ?? null : null,
    positions,
  };
}

// the program's own messages, by error number (6000 onwards, in lib.rs order)
const ERRORS = ['math overflow', 'Amount must be more than zero.', 'only the admin', 'only the keeper', 'Only the owner can do that.', 'bad settings',
  'bad outcome', 'bad side', 'Leverage must be 1x to 3x.', 'bad mark', 'old mark', 'Trading is paused while a decision is confirmed.',
  'The price is a little old. Try again in a second.', 'This match has settled.', "This match hasn't settled yet.", 'Not enough balance.',
  "The pool can't take a position that size right now.", 'pool committed', 'No position here.', 'Close your other side first.', 'healthy', 'The price leaves no room to trade.'];
const explain = (err: any) => { const code = err?.InstructionError?.[1]?.Custom; return code >= 6000 && ERRORS[code - 6000] ? ERRORS[code - 6000] : "That didn't go through. Try again."; };

async function send(ixs: TransactionInstruction[]) {
  const k = await tradingKey();
  const conn = rpc();
  const { blockhash } = await conn.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: k.publicKey, recentBlockhash: blockhash }).add(...ixs);
  tx.sign(k);
  const sig = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: 'confirmed' }).catch((e) => {
    const m = String(e?.message || e).match(/custom program error: 0x([0-9a-f]+)/i);
    throw new Error(m ? explain({ InstructionError: [0, { Custom: parseInt(m[1], 16) }] }) : "That didn't go through. Try again.");
  });
  for (let i = 0; i < 30; i++) {
    const st = (await conn.getSignatureStatuses([sig])).value[0];
    if (st?.err) throw new Error(explain(st.err));
    if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') return sig;
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error('The network is slow. Check again in a moment.');
}

export async function faucet() {
  const k = await tradingKey();
  const r = await fetch(`${LIVE_API}/faucet`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: k.publicKey.toBase58() }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error === 'once an hour' ? 'Test dollars are once an hour.' : 'The faucet is resting. Try again soon.');
}

/** Moves wallet dollars in if needed, then opens. Amounts are in micro-dollars. */
export async function open(o: { fixtureId: number; outcome: number; side: number; size: bigint; leverage: number; stake: bigint; balance: bigint; wallet: bigint }) {
  const k = await tradingKey();
  const ixs: TransactionInstruction[] = [];
  const need = o.stake + o.stake / 100n;
  if (o.balance < need) {
    if (o.wallet < need - o.balance) throw new Error('Not enough test dollars. Tap "Get 100 test dollars".');
    const m = await usdcMint();
    ixs.push(ix([meta(k.publicKey, true, true), meta(configPda(), false, false), meta(traderPda(k.publicKey), false, true), meta(m, false, false),
      meta(vaultPda(), false, true), meta(ata(k.publicKey, m), false, true), meta(TOKEN_PROGRAM, false, false), meta(SystemProgram.programId, false, false)],
      data('deposit', u64(o.wallet))));
  }
  ixs.push(ix(tradeKeys(k.publicKey, k.publicKey, o.fixtureId, o.outcome), data('open', u8(o.side), u64(o.size), u8(o.leverage))));
  return send(ixs);
}
export async function cashOut(fixtureId: number, outcome: number, settled: boolean) {
  const k = await tradingKey();
  return send([ix(tradeKeys(k.publicKey, k.publicKey, fixtureId, outcome), data(settled ? 'claim' : 'close'))]);
}

// ---- proof on chain: every trade, price and settlement is a devnet transaction on the Live program
export const LIVE_PROGRAM_ID = '3YApBY2HdUBvVXKe5BaQXLESo1WM4BWmJdmiQb1mS5YC';
export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const explorerProgram = () => `https://explorer.solana.com/address/${LIVE_PROGRAM_ID}?cluster=devnet`;

// ---- the keeper's live prices
export type Band = { price: number; low: number; high: number };
export type LiveMatch = {
  fixtureId: number; clock?: number; reason?: number; updated?: number;
  /** from TxLINE's fixture list, via the keeper */
  home?: string; away?: string; kickoff?: number; competition?: string;
  /** each outcome's last price before kickoff: the closing line */
  closing?: Record<string, number> | null;
  /** the settlement transaction at full time */
  settleSig?: string | null;
  /** the Elder's call, read from Ilowa's Elder board before kickoff and frozen from five minutes out */
  elder?: { outcome: number; probability: number; probs: Record<string, number>; at: number; source: string } | null;
  /** the match's story from TxLINE's score events */
  momentum?: { m: number; h: number; a: number }[]; phase?: { kind: string; side: 'home' | 'away'; at: number } | null;
  timeline?: { minute: number; kind: string; side: 'home' | 'away' | null; at: number; player?: { name: string; number: string } }[];
  /** the starters from TxLINE's line-up event: shirt number, name and position (G, D, M, F) */
  /** counted by the keeper from TxLINE events: stats, play-by-play, period, added time, 'possible' alerts, conditions */
  stats?: import('../../components/live/MatchPanels').MatchStats | null;
  feed?: import('../../components/live/MatchPanels').FeedLine[];
  match?: import('../../components/live/MatchPanels').MatchState;
  lineups?: { home: { number: string; name: string; short: string; pos: string }[]; away: { number: string; name: string; short: string; pos: string }[] } | null;
  score?: { home: number; away: number }; started?: boolean;
  prices?: Record<string, Band>; history: { t: number; clock: number; home: number; draw: number; away: number; reason: number }[];
  final?: { home: number; away: number }; result?: number;
};
export async function liveMatches(): Promise<LiveMatch[]> {
  const r = await fetch(`${LIVE_API}/live.json`, { cache: 'no-store' } as RequestInit);
  if (!r.ok) throw new Error('Live prices are not reachable right now.');
  const list: LiveMatch[] = await r.json();
  // in play first, then a match that has just finished, then the rest by kickoff
  const rank = (m: LiveMatch) => (m.final ? 1 : m.started ? 0 : 2);
  return list.sort((a, b) => rank(a) - rank(b) || (a.kickoff ?? KICKOFF[a.fixtureId] ?? 0) - (b.kickoff ?? KICKOFF[b.fixtureId] ?? 0));
}

/** Every finished match the keeper has kept, newest first. */
export async function results(): Promise<LiveMatch[]> {
  const r = await fetch(`${LIVE_API}/history.json`, { cache: 'no-store' } as RequestInit);
  if (!r.ok) throw new Error('Results are not reachable right now.');
  return r.json();
}

/** Team names for the fixtures the keeper is tracking. */
export const TEAMS: Record<number, [string, string]> = {
  18146972: ['Chelsea', 'Liverpool'], 18146926: ['Brentford', 'Man City'], 18147071: ['Tottenham', 'Arsenal'], 18146967: ['Arsenal', 'Man City'],
};
/** Kickoff times (UTC) for ordering. */
const KICKOFF: Record<number, number> = {
  18146972: Date.UTC(2026, 11, 5, 12, 30), 18146926: Date.UTC(2026, 11, 5, 20, 0), 18147071: Date.UTC(2026, 11, 6, 16, 30),
};
export const PAUSE_REASON = ['', 'Goal being confirmed', 'Incident under review', 'VAR check', 'Event withdrawn'];

// ---- the public match log: trades read back from the program's own events, and every pause
export type LogEntry = { t: number; sig: string; kind: 'open' | 'close' | 'claim' | 'liquidated'; who: string; fixtureId: number; outcome: number; side: number; size: number; price: number; practice?: boolean };
export type Stats = { traders: number; trades: number; volume: number; pauses: { t: number; fixtureId: number; reason: number; minute: number }[]; recent: LogEntry[];
  /** per trader per match: average probability points better (+) or worse (-) than the kickoff line */
  clv?: { fixtureId: number; who: string; trades: number; points: number }[] };
export async function liveStats(): Promise<Stats | null> {
  try { const r = await fetch(`${LIVE_API}/stats.json`, { cache: 'no-store' } as RequestInit); return r.ok ? await r.json() : null; } catch { return null; }
}

/** Team names: from the feed, else the built-in list. */
export const teamsOf = (m: LiveMatch): [string, string] => (m.home && m.away ? [m.home, m.away] : TEAMS[m.fixtureId] ?? ['Home', 'Away']);
/** "Sat 13 Dec, 15:00" in the viewer's own time zone. */
export const kickoffLabel = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
