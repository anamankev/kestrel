/** Live prices from Yahoo Finance's public price stream (the one its own web pages use): no key, no account.
 *  Each message carries one protobuf-encoded quote. Field numbers follow the layout yfinance documents.
 *  Mirrors KestrelCore/YahooStream.swift. */
import type { Quote } from "./market";

export const STREAM_URL = "wss://streamer.finance.yahoo.com/?version=2";
export const subscribeMessage = (symbols: string[]) => JSON.stringify({ subscribe: symbols });

export interface LiveTick {
  symbol: string; price: number; time: number;
  change?: number; changePercent?: number; dayHigh?: number; dayLow?: number; dayVolume?: number; open?: number; bid?: number; ask?: number;
}

/** Decodes one base64 protobuf quote; undefined for anything malformed. Never throws. */
export function decodeTick(b64: string): LiveTick | undefined {
  let u: Uint8Array;
  try { u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch { return undefined; }
  if (u.length > 4096) return undefined;
  const dv = new DataView(u.buffer);
  let i = 0;
  const varint = (): bigint => {
    let r = 0n, s = 0n;
    for (let k = 0; k < 10; k++) {
      if (i >= u.length) throw new Error("eof");
      const b = u[i++];
      r |= BigInt(b & 0x7f) << s;
      if (!(b & 0x80)) return r;
      s += 7n;
    }
    throw new Error("varint");
  };
  const f: Record<number, number | string> = {};
  try {
    while (i < u.length) {
      const key = Number(varint()), field = key >> 3, wire = key & 7;
      if (wire === 0) { const v = varint(); f[field] = Number((v >> 1n) ^ -(v & 1n)); }      // sint64 (zigzag)
      else if (wire === 5) { if (i + 4 > u.length) return undefined; f[field] = dv.getFloat32(i, true); i += 4; }
      else if (wire === 1) { if (i + 8 > u.length) return undefined; f[field] = dv.getFloat64(i, true); i += 8; }
      else if (wire === 2) { const n = Number(varint()); if (i + n > u.length) return undefined; f[field] = new TextDecoder().decode(u.subarray(i, i + n)); i += n; }
      else return undefined;
    }
  } catch { return undefined; }
  const num = (k: number) => (typeof f[k] === "number" && Number.isFinite(f[k]) ? (f[k] as number) : undefined);
  const symbol = typeof f[1] === "string" ? (f[1] as string) : "", price = num(2), time = num(3);
  if (!/^[A-Z0-9^=.&-]{1,24}$/.test(symbol) || price == null || !(price > 0) || time == null) return undefined;
  return { symbol, price, time, changePercent: num(8), dayVolume: num(9), dayHigh: num(10), dayLow: num(11), change: num(12), open: num(15), bid: num(23), ask: num(25) };
}

/** A stream frame: `{"type":"pricing","message":"<base64>"}`. */
export function decodeFrame(data: string): LiveTick | undefined {
  try {
    const j = JSON.parse(data) as { type?: unknown; message?: unknown };
    return j?.type === "pricing" && typeof j.message === "string" ? decodeTick(j.message) : undefined;
  } catch { return undefined; }
}

/** Merges a live tick into the quote Kestrel already has (previous close comes from the day's change). */
export function applyTick(prev: Quote | undefined, t: LiveTick): Quote {
  return {
    ...prev,
    last: t.price,
    previousClose: t.change != null ? t.price - t.change : prev?.previousClose,
    high: t.dayHigh ?? prev?.high, low: t.dayLow ?? prev?.low,
    volume: t.dayVolume != null && t.dayVolume > 0 ? t.dayVolume : prev?.volume,
    bid: t.bid ?? prev?.bid, ask: t.ask ?? prev?.ask,
    time: t.time,
  };
}
