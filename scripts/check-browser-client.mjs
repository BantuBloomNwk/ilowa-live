// Builds the same instructions and decodes the same bytes with Node's Buffer and with buffer-lite; they must match.
const run = async () => {
  const L = await import(`../client/live.mjs?${Math.random()}`);
  const { generateKeyPairSigner, createKeyPairSignerFromPrivateKeyBytes } = await import('@solana/kit');
  const k = await createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(7));
  const ixs = [await L.openIx({ signer: k, fixtureId: 18147071, outcome: 2, side: 1, size: 123456789n, leverage: 3 }),
    await L.postMarkIx({ keeper: k, fixtureId: 18147071, outcome: 0, price: 0.412, low: 0.4, high: 0.42, clockSecs: 2400, seq: 99n, suspended: true, reason: 3 }),
    await L.initializeIx({ admin: k, usdcMint: k.address, settings: { keeper: k.address, maxLeverage: 3, feeBps: 30, maintenanceBps: 4000, liquidationRewardBps: 500, jump: 150000, cooldownSecs: 90, maxMarkAgeSecs: 30 } })];
  const raw = new Uint8Array(172); for (let i = 0; i < raw.length; i++) raw[i] = (i * 37) & 255;
  return JSON.stringify([ixs.map((i) => [i.accounts.map((a) => a.address), [...i.data]]), L.readMarket(raw), L.readTrader(raw), L.readPosition(raw), L.readConfig(raw)], (_, v) => typeof v === 'bigint' ? v.toString() : v);
};
const withNode = await run();
const saved = globalThis.Buffer; globalThis.Buffer = undefined;
const withLite = await run();
globalThis.Buffer = saved;
console.log(withNode === withLite ? 'browser client matches byte for byte' : 'MISMATCH');
process.exit(withNode === withLite ? 0 : 1);
