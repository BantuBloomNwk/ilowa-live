// Just enough of Node's Buffer for live.mjs, so the client runs in a browser with no polyfill.
export class Buffer extends Uint8Array {
  static from(x) { return typeof x === 'string' ? new Buffer(new TextEncoder().encode(x)) : new Buffer(x); }
  static alloc(n) { return new Buffer(n); }
  static concat(parts) { const out = new Buffer(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }
  get #v() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }
  subarray(a, b) { const s = super.subarray(a, b); return new Buffer(s.buffer, s.byteOffset, s.length); }
  readUInt16LE(o) { return this.#v.getUint16(o, true); }
  readUInt32LE(o) { return this.#v.getUint32(o, true); }
  readBigUInt64LE(o) { return this.#v.getBigUint64(o, true); }
  readBigInt64LE(o) { return this.#v.getBigInt64(o, true); }
  writeUInt16LE(n, o = 0) { this.#v.setUint16(o, n, true); }
  writeUInt32LE(n, o = 0) { this.#v.setUint32(o, n, true); }
  writeBigUInt64LE(n, o = 0) { this.#v.setBigUint64(o, n, true); }
  writeBigInt64LE(n, o = 0) { this.#v.setBigInt64(o, n, true); }
}
