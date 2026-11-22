import { describe, expect, it } from "vitest";
import { applyTick, decodeFrame, decodeTick, subscribeMessage } from "./yahooStream";

// A real frame captured from the stream on 2026-11-22.
const BTC = "CgdCVEMtVVNEFeFLbkcYsNWww8BoIgNVU0QqA0NDQzApOAFFhMvcP0iAoNea2AFV8pBvR103OGVHZWBOgUR9Ar1qR7ABgKDXmtgB2AEE4AGAoNea2AHoAYCg15rYAfIBA0JUQ4ECAAAAoBcvc0GJAgAAwiC74XFC9QJgToFE/QKEy9w/";

describe("Yahoo live stream", () => {
  it("decodes a real quote", () => {
    const t = decodeTick(BTC)!;
    expect(t.symbol).toBe("BTC-USD");
    expect(t.price).toBeCloseTo(61003.879, 2);
    expect(t.time).toBe(1795366983000);
    expect(t.change).toBeCloseTo(1034.449, 2);
    expect(t.changePercent).toBeCloseTo(1.725, 3);
    expect(t.dayHigh).toBeCloseTo(61328.95, 1);
    expect(t.dayLow).toBeCloseTo(58680.21, 1);
    expect(t.open).toBeCloseTo(60093.01, 1);
  });
  it("reads the frame and builds a quote", () => {
    const t = decodeFrame(JSON.stringify({ type: "pricing", message: BTC }))!;
    const q = applyTick({ last: 1, previousClose: 2, high52: 70000, time: 0 }, t);
    expect(q.last).toBeCloseTo(61003.879, 2);
    expect(q.previousClose).toBeCloseTo(61003.879 - 1034.449, 1);
    expect(q.high52).toBe(70000);   // kept from the richer quote
    expect(subscribeMessage(["AAPL", "EURUSD=X"])).toBe('{"subscribe":["AAPL","EURUSD=X"]}');
  });
  it("rejects anything malformed without throwing", () => {
    for (const bad of ["", "!!!", "CgdC", btoa("\x0a\xff"), BTC.slice(0, 20)]) expect(decodeTick(bad)).toBeUndefined();
    expect(decodeFrame("not json")).toBeUndefined();
    expect(decodeFrame(JSON.stringify({ type: "other", message: BTC }))).toBeUndefined();
    // A symbol with characters a URL could abuse is refused.
    const evil = btoa(String.fromCharCode(0x0a, 5, ...[..."../x"].map((c) => c.charCodeAt(0)), 0x20, 0x15, 0, 0, 0x80, 0x3f, 0x18, 2));
    expect(decodeTick(evil)).toBeUndefined();
  });
});
