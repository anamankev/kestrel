import Foundation

/// Live prices from Yahoo Finance's public price stream (the one its own web pages use): no key, no account.
/// Each message carries one protobuf-encoded quote; field numbers follow the layout yfinance documents.
/// Mirrors web/src/core/yahooStream.ts.
public enum YahooStream {
    public static let url = URL(string: "wss://streamer.finance.yahoo.com/?version=2")!

    public static func subscribeMessage(_ symbols: [String]) -> String {
        (try? String(decoding: JSONEncoder().encode(["subscribe": symbols]), as: UTF8.self)) ?? "{}"
    }

    public struct Tick: Sendable, Equatable {
        public var symbol: String, price: Double, time: Date
        public var change, changePercent, dayHigh, dayLow, dayVolume, open, bid, ask: Double?
    }

    /// Decodes one base64 protobuf quote; nil for anything malformed. Never traps.
    public static func decodeTick(_ b64: String) -> Tick? {
        guard let u = Data(base64Encoded: b64).map(Array.init), u.count <= 4096 else { return nil }
        var i = 0
        func varint() -> UInt64? {
            var r: UInt64 = 0, s: UInt64 = 0
            for _ in 0..<10 {
                guard i < u.count else { return nil }
                let b = u[i]; i += 1
                r |= UInt64(b & 0x7f) << s
                if b & 0x80 == 0 { return r }
                s += 7
            }
            return nil
        }
        var f: [Int: Double] = [:]
        var strings: [Int: String] = [:]
        while i < u.count {
            guard let key = varint() else { return nil }
            let field = Int(key >> 3), wire = key & 7
            switch wire {
            case 0:
                guard let v = varint() else { return nil }
                f[field] = Double(Int64(bitPattern: (v >> 1) ^ (0 &- (v & 1))))          // sint64 (zigzag)
            case 5:
                guard i + 4 <= u.count else { return nil }
                f[field] = Double(Float(bitPattern: UInt32(u[i]) | UInt32(u[i + 1]) << 8 | UInt32(u[i + 2]) << 16 | UInt32(u[i + 3]) << 24)); i += 4
            case 1:
                guard i + 8 <= u.count else { return nil }
                var bits: UInt64 = 0
                for k in 0..<8 { bits |= UInt64(u[i + k]) << (8 * UInt64(k)) }
                f[field] = Double(bitPattern: bits); i += 8
            case 2:
                guard let n = varint(), n <= UInt64(u.count - i) else { return nil }
                strings[field] = String(decoding: u[i..<(i + Int(n))], as: UTF8.self); i += Int(n)
            default:
                return nil
            }
        }
        func num(_ k: Int) -> Double? { f[k].flatMap { $0.isFinite ? $0 : nil } }
        guard let symbol = strings[1], symbol.range(of: #"^[A-Z0-9^=.&-]{1,24}$"#, options: .regularExpression) != nil,
              let price = num(2), price > 0, let ms = num(3) else { return nil }
        return Tick(symbol: symbol, price: price, time: Date(timeIntervalSince1970: ms / 1000),
                    change: num(12), changePercent: num(8), dayHigh: num(10), dayLow: num(11), dayVolume: num(9),
                    open: num(15), bid: num(23), ask: num(25))
    }

    /// A stream frame: `{"type":"pricing","message":"<base64>"}`.
    public static func decodeFrame(_ text: String) -> Tick? {
        struct Frame: Decodable { let type: String?; let message: String? }
        guard text.utf8.count <= 8192, let fr = try? JSONDecoder().decode(Frame.self, from: Data(text.utf8)),
              fr.type == "pricing", let m = fr.message else { return nil }
        return decodeTick(m)
    }

    /// Merges a live tick into the quote Kestrel already has (previous close comes from the day's change).
    public static func apply(_ t: Tick, to prev: Quote?) -> Quote {
        var q = prev ?? Quote(last: t.price, time: t.time)
        q.last = t.price
        if let c = t.change { q.previousClose = t.price - c }
        if let h = t.dayHigh { q.high = h }
        if let l = t.dayLow { q.low = l }
        if let v = t.dayVolume, v > 0 { q.volume = v }
        if let b = t.bid { q.bid = b }
        if let a = t.ask { q.ask = a }
        q.time = t.time
        return q
    }
}
