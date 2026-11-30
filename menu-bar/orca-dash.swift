// orca-dash.swift — OrcaDash v10.3: agent spend & savings menu bar app.
// v10.3: design port of the browser mockup (design/orcadash-redesign.html):
// Barlow Condensed tracked lettering (bundled OFL) · domain-true worker state
// labels (ready/running/done/failed/stopped — no flight metaphor) · LCD with
// labeled token rows (in/cached/out) · "Credits left · OpenRouter" · plain
// token lines · clean popover footer + bottom clearance · Model rates / History tabs.
// v10.2: real 7-day history (spend+saved per day) · non-blocking network layer
// (prices + lifetime usage fetched on background queue) · yesterday vs today ·
// native red anomaly tint (no emoji) · Esc goes back · Copy Summary menu item ·
// --selftest mode for verification.
// REALTIME (FSEvents on both ledgers) · real OpenRouter prices (input_cache_read)
// · projects vs worktrees (Orca layout) · per-model token split · Orca worker
// feed · burn rate · hourly sparkline · drill-down details · collapsible
// sections · expandable worktree lists · manual refresh + full dashboard modal.
// Design (impeccable): native hudWindow material, semantic color (green=saved),
// monospaced digits for money, uppercase section headers, generous spacing.
import AppKit
import ServiceManagement

struct Use { var inFresh = 0; var cached = 0; var out = 0; var cost = 0.0; var reqs = 0; var models = Set<String>() }
struct Worktree { let name: String; var use = Use() }
struct Project { let name: String; var use = Use(); var worktrees: [Worktree] = [] }
struct ModelUse { let name: String; var use = Use() }
struct Bucket { let hour: Int; let cost: Double }
struct DayRow { let date: String; let spend: Double; let saved: Double; let reqs: Int }
struct WorkerInfo { let state: String; let taskId: String; let wsKey: String }
struct Stats {
    let projects: [Project]; let models: [ModelUse]
    let total: Double; let reqs: Int; let fires: Int
    let burnPerHour: Double; let hourly: [Bucket]
    let cacheSaved: Double
    let keptPct: String; let keptChars: String
    let cacheWriteTok: Int; let history: [DayRow]; let yesterday: Double
    let updatedAt: Date
    let lifetimeUsage: Double?; let counterfactual: (model: String, cost: Double)?
    var totalIn: Int { projects.reduce(0, { $0 + $1.use.inFresh }) }
    var totalCached: Int { projects.reduce(0) { $0 + $1.use.cached } }
    var totalOut: Int { projects.reduce(0) { $0 + $1.use.out } }
    static let zero = Stats(projects: [], models: [], total: 0, reqs: 0, fires: 0, burnPerHour: 0, hourly: [],
                            cacheSaved: 0, keptPct: "0", keptChars: "0k", cacheWriteTok: 0, history: [],
                            yesterday: 0, updatedAt: Date(timeIntervalSince1970: 0),
                            lifetimeUsage: nil, counterfactual: nil)
}

func readTail(_ path: String, bytes: Int = 4_000_000) -> String {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path), options: .alwaysMapped) else { return "" }
    return String(data: Data(data.suffix(bytes)), encoding: .utf8) ?? ""
}

func resolvePath(_ cwd: String) -> (project: String, worktree: String) {
    let parts = cwd.split(separator: "/").map(String.init)
    if let i = parts.firstIndex(of: "workspaces"), i + 2 < parts.count { return (parts[i + 1], parts[i + 2]) }
    if let i = parts.firstIndex(of: "projects"), i + 1 < parts.count { return (parts[i + 1], "root · master") }
    if cwd == NSHomeDirectory() { return ("personal", "home") }
    return (parts.last ?? "?", "(root)")
}

final class PriceBook {
    static var prices: [String: (inP: Double, inCache: Double, outP: Double)] = [:]
    static var fetched = Date.distantPast
    static var onChange: (() -> Void)?  // called on main after a background fetch lands
    private static var fetching = false
    /// Non-blocking: returns cached prices, schedules a background refresh when stale.
    static func get() -> [String: (Double, Double, Double)] {
        if Date().timeIntervalSince(fetched) < 1800 && !prices.isEmpty { return prices }
        fetchInBackground()
        return prices
    }
    static func fetchInBackground() {
        guard !fetching else { return }
        fetching = true
        DispatchQueue.global(qos: .utility).async {
            defer { DispatchQueue.main.async { PriceBook.fetching = false } }
            guard let url = URL(string: "https://openrouter.ai/api/v1/models"),
                  let data = try? String(contentsOf: url, encoding: .utf8).data(using: .utf8),
                  let api = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let list = api["data"] as? [[String: Any]] else { return }
            var p = prices
            for x in list {
                guard let id = x["id"] as? String, let pr = x["pricing"] as? [String: Any] else { continue }
                let pin = Double(pr["prompt"] as? String ?? "") ?? 0
                let pcr = Double(pr["input_cache_read"] as? String ?? "") ?? pin * 0.1
                let pout = Double(pr["completion"] as? String ?? "") ?? pin * 3
                p[id] = (pin, pcr, pout)
                p[id.split(separator: "/").last.map(String.init) ?? id] = (pin, pcr, pout)
            }
            DispatchQueue.main.async {
                prices = p; fetched = Date()
                onChange?()
            }
        }
    }
}

final class OpenRouterClient {
    static var key: String? = ProcessInfo.processInfo.environment["OPENROUTER_API_KEY"]
    static var lifetime: Double? = nil
    static var limit: Double? = nil  // total_credits on the account
    static var fetched = Date.distantPast
    static var onChange: (() -> Void)?
    private static var fetching = false
    static func discoverKey() -> String? {
        if key != nil { return key }
        let p = NSHomeDirectory() + "/.pi/agent/auth.json"
        guard let data = try? JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: p))) as? [String: Any] else { return nil }
        func search(_ o: Any) -> String? {
            if let d = o as? [String: Any] {
                for (k, v) in d {
                    if k.lowercased().contains("openrouter") {
                        if let sv = v as? String, sv.count > 20 { return sv }
                        if let inner = search(v) { return inner }
                    } else if let inner = search(v) { return inner }
                }
            }
            return nil
        }
        key = search(data); return key
    }
    /// Non-blocking cached read; refresh happens in background via refreshLifetime().
    static func lifetimeUsage() -> Double? { return lifetime }
    static func refreshLifetime() {
        guard !fetching, Date().timeIntervalSince(fetched) > 600,
              let k = discoverKey() else { return }
        fetching = true
        var req = URLRequest(url: URL(string: "https://openrouter.ai/api/v1/credits")!)
        req.setValue("Bearer " + k, forHTTPHeaderField: "Authorization")
        req.timeoutInterval = 15
        URLSession.shared.dataTask(with: req) { d, _, _ in
            var v: Double?; var lim: Double?
            if let j = try? JSONSerialization.jsonObject(with: d ?? Data()) as? [String: Any],
               let dd = j["data"] as? [String: Any] {
                v = dd["total_usage"] as? Double
                lim = dd["total_credits"] as? Double
            }
            DispatchQueue.main.async {
                fetching = false
                if let v = v { lifetime = v; fetched = Date(); onChange?() }
                if let lim = lim { limit = lim }
            }
        }.resume()
    }
}

final class WorkerFeed {
    static var items: [WorkerInfo] = []
    static var fetched = Date.distantPast
    static func get() -> [WorkerInfo] {
        if Date().timeIntervalSince(fetched) < 30 { return items }
        defer { fetched = Date() }
        let bin = ["/usr/local/bin/orca", "/opt/homebrew/bin/orca", "orca"].first { FileManager.default.isExecutableFile(atPath: $0) }!
        let proc = Process(); proc.executableURL = URL(fileURLWithPath: bin)
        proc.arguments = ["orchestration", "worker-list", "--json"]
        let pipe = Pipe(); proc.standardOutput = pipe; proc.standardError = Pipe()
        do { try proc.run() } catch { return items }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        guard let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = ((j["result"] as? [String: Any])?["workers"] as? [[String: Any]]) else { return items }
        var out: [WorkerInfo] = []
        for x in list {
            let ws = (x["workspace"] as? String) ?? ""
            out.append(WorkerInfo(state: (x["state"] as? String) ?? "?",
                                  taskId: (x["taskId"] as? String) ?? "",
                                  wsKey: ws.contains("/orca/") ? ws.split(separator: "/").suffix(2).joined(separator: "/") : ws))
        }
        items = out; return out
    }
}

func compute() -> Stats {
    let home = NSHomeDirectory()
    let today = String(ISO8601DateFormatter().string(from: Date()).prefix(10))
    var daySet: Set<String> = [today]
    for i in 1...6 { daySet.insert(String(ISO8601DateFormatter().string(from: Date().addingTimeInterval(Double(-i) * 86400)).prefix(10))) }
    let prices = PriceBook.get()
    var projects: [String: Use] = [:]
    var worktrees: [String: [String: Use]] = [:]
    var models: [String: Use] = [:]
    var buckets: [Bucket] = []
    var total = 0.0, reqs = 0, cacheTok = 0, cacheW = 0
    var dayCost: [String: Double] = [:]
    var totalFires = 0
    var guardFires: [String: Int] = [:]
    var dayReqs: [String: Int] = [:]
    var dayCached: [String: [String: Int]] = [:]
    for line in readTail(home + "/.pi/openrouter-workspace-cost/usage.jsonl").split(separator: "\n") {
        guard daySet.contains(where: { line.contains($0) }),
              let d = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
        let day = String(((d["timestamp"] as? String) ?? "").prefix(10))
        guard daySet.contains(day) else { continue }
        let cwd = (d["cwd"] as? String) ?? "?"
        let (proj, wt) = resolvePath(cwd)
        let t = d["tokens"] as? [String: Any] ?? [:]
        let inF = (t["input"] as? Int) ?? 0
        let cached = (t["cacheRead"] as? Int) ?? 0
        let out = (t["output"] as? Int) ?? 0
        let cost = (d["costUsd"] as? Double) ?? 0
        let model = ((d["model"] as? String) ?? "?").split(separator: "/").last.map(String.init) ?? "?"
        dayCost[day, default: 0] += cost
        dayReqs[day, default: 0] += 1
        if cached > 0 { dayCached[day, default: [:]][model, default: 0] += cached }
        if day == today {
            var u = projects[proj] ?? Use(); u.inFresh += inF; u.cached += cached; u.out += out
            u.cost += cost; u.reqs += 1; u.models.insert(model); projects[proj] = u
            var inner = worktrees[proj] ?? [:]
            var w = inner[wt] ?? Use()
            w.inFresh += inF; w.cached += cached; w.out += out; w.cost += cost; w.reqs += 1
            w.models.insert(model); inner[wt] = w; worktrees[proj] = inner
            var mu = models[model] ?? Use(); mu.inFresh += inF; mu.cached += cached; mu.out += out
            mu.cost += cost; mu.reqs += 1; models[model] = mu
            total += cost; reqs += 1; cacheTok += cached; cacheW += (t["cacheWrite"] as? Int) ?? 0
            if let hh = Int(((d["timestamp"] as? String) ?? "").dropFirst(11).prefix(2)) {
                buckets.append(Bucket(hour: hh, cost: cost))
            }
            // item 48: guard-fire indicator (ladderFired/guardFired rows) — a
            // runaway worker is visible from the menu bar before it becomes a $4 session
            if d["ladderFired"] != nil || d["guardFired"] != nil {
                var g = guardFires[proj] ?? 0
                g += 1
                guardFires[proj] = g
                totalFires += 1
            }
        }
    }
    var cacheSaved = 0.0
    for (m, u) in models {
        if let p = prices[m] { cacheSaved += Double(u.cached) * max(p.0 - p.1, 0) }
    }
    var kept = 0, cc = 0
    for line in readTail(home + "/.pi/codemode-savings/savings.jsonl", bytes: 8_000_000).split(separator: "\n") {
        guard let d = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
        kept += (d["keptOutChars"] as? Int) ?? 0
        cc += (d["childChars"] as? Int) ?? 0
    }
    let history: [DayRow] = daySet.sorted().compactMap { day in
        guard let spend = dayCost[day] else { return nil }
        var saved = 0.0
        for (m, c) in dayCached[day] ?? [:] {
            if let p = prices[m] { saved += Double(c) * max(p.0 - p.1, 0) }
        }
        return DayRow(date: day, spend: spend, saved: saved, reqs: dayReqs[day] ?? 0)
    }
    let yesterday = history.last { $0.date < today }?.spend ?? 0
    var merged: [Int: Double] = [:]
    for b in buckets { merged[b.hour, default: 0] += b.cost }
    let hourly = (0...23).map { h in Bucket(hour: h, cost: merged[h] ?? 0) }
    let hourNow = Calendar.current.component(.hour, from: Date())
    let burn = (merged[hourNow] ?? 0) / max(Double(Calendar.current.component(.minute, from: Date())), 1) * 60
    // counterfactual: same tokens on a premium model at REAL OpenRouter prices
    let tIn = projects.values.reduce(0, { $0 + $1.inFresh })
    let tCa = projects.values.reduce(0, { $0 + $1.cached })
    let tOut = projects.values.reduce(0, { $0 + $1.out })
    var counterfactual: (String, Double)? = nil
    for ref in ["openai/gpt-5.6-terra", "openai/gpt-5.2", "anthropic/claude-4.5-sonnet"] {
        if let p = prices[ref] {
            counterfactual = (ref.split(separator: "/").last.map(String.init) ?? ref,
                              Double(tIn) * p.0 + Double(tCa) * p.0 + Double(tOut) * p.2)
            break
        }
    }
    let plist = worktrees.keys.sorted().map { proj -> Project in
        let wts = (worktrees[proj] ?? [:]).map { Worktree(name: $0.key, use: $0.value) }.sorted { $0.use.cost > $1.use.cost }
        return Project(name: proj, use: projects[proj] ?? Use(), worktrees: wts)
    }.sorted { $0.use.cost > $1.use.cost }
    let mlist = models.map { ModelUse(name: $0.key, use: $0.value) }.sorted { $0.use.cost > $1.use.cost }
    return Stats(projects: plist, models: mlist, total: total, reqs: reqs, fires: totalFires, burnPerHour: burn,
                 hourly: hourly, cacheSaved: cacheSaved,
                 keptPct: cc > 0 ? String(format: "%.1f", Double(kept) * 100 / Double(cc)) : "0",
                 keptChars: cc > 1_000_000 ? String(format: "%.1fM", Double(cc) / 1e6) : "\(cc / 1000)k",
                 cacheWriteTok: cacheW, history: history, yesterday: yesterday, updatedAt: Date(),
                 lifetimeUsage: OpenRouterClient.lifetimeUsage(), counterfactual: counterfactual)
}

func sym(_ name: String) -> NSImage {
    NSImage(systemSymbolName: name, accessibilityDescription: nil)
        ?? NSImage(systemSymbolName: "circle.dotted", accessibilityDescription: nil) ?? NSImage()
}

// Departure Board world: amber is the board's money color
let boardAmber = NSColor(red: 1.0, green: 0.69, blue: 0.0, alpha: 1)

// Barlow Condensed — the board's tracked lettering (OFL, bundled in Resources)
func loadBoardFonts() {
    for n in ["BarlowCondensed-SemiBold", "BarlowCondensed-Medium"] {
        if let u = Bundle.main.url(forResource: n, withExtension: "ttf") {
            CTFontManagerRegisterFontsForURL(u as CFURL, .process, nil)
        }
    }
}

func displayFont(_ size: CGFloat, _ weight: NSFont.Weight = .semibold) -> NSFont {
    let ps = weight.rawValue >= 0.3 ? "BarlowCondensed-SemiBold" : "BarlowCondensed-Medium"
    return NSFont(name: ps, size: size)
        ?? NSFont(name: "Barlow Condensed SemiBold", size: size)
        ?? NSFont.systemFont(ofSize: size, weight: weight)
}

func tracked(_ s: String, _ size: CGFloat, _ color: NSColor, _ weight: NSFont.Weight = .semibold) -> NSAttributedString {
    NSAttributedString(string: s.uppercased(), attributes: [
        .font: displayFont(size, weight),
        .foregroundColor: color, .kern: size * 0.12])
}

func stateTag(_ state: String) -> (String, NSColor) {
    switch state {
    case "ready": return ("● READY", .systemGreen)
    case "running": return ("● RUNNING", .systemGreen)
    case "succeeded": return ("✓ DONE", .secondaryLabelColor)
    case "failed": return ("✗ FAILED", .systemRed)
    case "stopped": return ("■ STOPPED", .secondaryLabelColor)
    default: return ("· \(state.uppercased())", .secondaryLabelColor)
    }
}

/// split-flap: swap the value with a quick flip-down when it actually changes
func flap(_ field: NSTextField, to new: NSAttributedString) {
    if field.attributedStringValue == new { return }
    field.attributedStringValue = new
    guard field.wantsLayer, let l = field.layer else { return }
    let a = CABasicAnimation(keyPath: "transform.rotation.x")
    a.fromValue = -1.1; a.toValue = 0; a.duration = 0.26
    a.timingFunction = CAMediaTimingFunction(name: .easeOut)
    l.add(a, forKey: "flap")
}

func money(_ v: Double) -> NSAttributedString {
    NSAttributedString(string: "$" + String(format: "%.2f", v),
                       attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 16, weight: .bold),
                                    .foregroundColor: boardAmber])
}

func tokF(_ n: Int) -> String {
    if n >= 100_000_000 { return "\(n / 1_000_000)M" }  // no decimals over 100M so hero columns never truncate
    return n > 1_000_000 ? String(format: "%.1fM", Double(n) / 1e6) : n > 1_000 ? "\(n / 1000)k" : "\(n)"
}

func secHead(_ text: String) -> NSTextField {
    let t = NSTextField()
    t.attributedStringValue = tracked(text, 10, boardAmber.withAlphaComponent(0.85))
    return t
}

func shortId(_ id: String) -> String { id.count > 12 ? String(id.prefix(10)) + "…" : id }

func tokLine(_ u: Use) -> String {
    return "\(tokF(u.inFresh)) in · \(tokF(u.cached)) cached · \(tokF(u.out)) out"
}

func workerTag(_ state: String) -> String {
    switch state {
    case "ready": return "● ready"
    case "running": return "● running"
    case "succeeded": return "✓ done"
    case "failed": return "✗ failed"
    case "stopped": return "■ stopped"
    default: return "· \(state)"
    }
}

// Lucide icons (https://lucide.dev) — polygon + generated-arc paths
func arcPoints(_ cx: CGFloat, _ cy: CGFloat, _ r: CGFloat, _ fromDeg: CGFloat, _ toDeg: CGFloat, steps: Int = 24) -> [(CGFloat, CGFloat)] {
    return (0...steps).map { i in
        let a = (fromDeg + (toDeg - fromDeg) * CGFloat(i) / CGFloat(steps)) * .pi / 180
        return (cx + r * cos(a), cy + r * sin(a))
    }
}

enum Lucide {
    static func polys(_ name: String) -> [[(CGFloat, CGFloat)]] {
        switch name {
        case "zap": return [[(13,2),(4,14),(11,14),(10,22),(20,10),(13,10),(13,2)]]
        case "trendingDown": return [[(22,17),(13.5,8.5),(8.5,13.5),(2,7)],[(15,17),(21,17),(21,11)]]
        case "flame": return [[(12,2),(12,8),(15,5),(17,9),(19,13),(17,20),(7,20),(5,13),(8,9),(10,6),(12,2)]]
        case "power": return [[(12,2),(12,12)], arcPoints(12, 13, 9.5, -40, 220)]
        case "refresh": return [[(21,3),(21,9),(15,9)], arcPoints(12, 12, 9, 0, 300)]
        case "dashboard": return [[(3,3),(13,3),(13,13),(3,13)],[(17,3),(21,3),(21,10),(17,10)],
                                  [(17,14),(21,14),(21,21),(17,21)],[(3,17),(13,17),(13,21),(3,21)]]
        case "chevronDown": return [[(6,9),(12,15),(18,9)]]
        case "chevronRight": return [[(9,6),(15,12),(9,18)]]
        case "chevronLeft": return [[(15,18),(9,12),(15,6)]]
        case "folder": return [[(3,7),(3,5),(8,5),(10,7),(21,7),(21,19),(3,19)]]
        case "gitBranch": return [[(6,3),(6,15)], arcPoints(6, 5.5, 2.4, 0, 360), arcPoints(6, 18.5, 2.4, 0, 360), [(17,8.5),(17,10)], arcPoints(17, 14.5, 4.5, 270, 90, steps: 16)]
        case "cpu": return [[(5,5),(19,5),(19,19),(5,19)],[(9,9),(15,9),(15,15),(9,15)],
                            [(9,2),(9,5)],[(12,2),(12,5)],[(15,2),(15,5)],[(9,19),(9,22)],[(12,19),(12,22)],[(15,19),(15,22)],
                            [(2,9),(5,9)],[(2,12),(5,12)],[(2,15),(5,15)],[(19,9),(22,9)],[(19,12),(22,12)],[(19,15),(22,15)]]
        default: return [[(12,12),(12.01,12)]]
        }
    }
    static func image(_ name: String, size: CGFloat = 14, color: NSColor = .labelColor, template: Bool = false) -> NSImage {
        let img = NSImage(size: NSSize(width: size, height: size))
        img.lockFocus()
        let scale = size / 24
        color.setStroke()
        for poly in polys(name) {
            let path = NSBezierPath()
            path.move(to: NSPoint(x: poly[0].0 * scale, y: size - poly[0].1 * scale))
            for pt in poly.dropFirst() { path.line(to: NSPoint(x: pt.0 * scale, y: size - pt.1 * scale)) }
            path.close()
            path.lineWidth = 1.9
            path.lineCapStyle = .round; path.lineJoinStyle = .round
            path.stroke()
        }
        img.unlockFocus()
        img.isTemplate = template
        return img
    }
}

final class LucideView: NSView {
    private var polys: [[(CGFloat, CGFloat)]]; private var color: NSColor
    init(_ kind: String, size: CGFloat = 18, color: NSColor = .controlAccentColor) {
        polys = Lucide.polys(kind)
        self.color = color
        super.init(frame: NSRect(x: 0, y: 0, width: size, height: size))
        wantsLayer = true
    }
    required init?(coder: NSCoder) { fatalError() }
    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let scale = min(bounds.width / 24, bounds.height / 24)
        ctx.saveGState()
        ctx.translateBy(x: 0, y: bounds.height); ctx.scaleBy(x: 1, y: -1); ctx.scaleBy(x: scale, y: scale)
        color.setStroke()
        for poly in polys {
            let path = CGMutablePath()
            path.move(to: CGPoint(x: poly[0].0, y: poly[0].1))
            for pt in poly.dropFirst() { path.addLine(to: CGPoint(x: pt.0, y: pt.1)) }
            path.closeSubpath()
            ctx.addPath(path)
            ctx.setLineWidth(1.9); ctx.setLineCap(.round); ctx.setLineJoin(.round)
            ctx.strokePath()
        }
        ctx.restoreGState()
    }
    func animate() {
        guard let l = layer else { return }
        let mask = CAShapeLayer()
        let path = CGMutablePath()
        let scale = min(bounds.width / 24, bounds.height / 24)
        for poly in polys {
            let p = CGMutablePath()
            p.move(to: CGPoint(x: poly[0].0 * scale, y: bounds.height - poly[0].1 * scale))
            for pt in poly.dropFirst() { p.addLine(to: CGPoint(x: pt.0 * scale, y: bounds.height - pt.1 * scale)) }
            p.closeSubpath()
            path.addPath(p)
        }
        mask.path = path; mask.fillColor = nil; mask.strokeColor = .black
        mask.lineWidth = 2.4; mask.fillMode = .removed
        l.mask = mask
        let a = CABasicAnimation(keyPath: "strokeEnd")
        a.fromValue = 0; a.toValue = 1; a.duration = 0.7
        a.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        mask.add(a, forKey: "draw")
    }
}

/// dotted leader between an LCD label and its value
/// flipped container so the scroll's origin (0,0) is the TOP — makes scroll-to-top deterministic
final class FlippedView: NSView { override var isFlipped: Bool { true } }

final class LeaderView: NSView {
    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.setStrokeColor(NSColor.labelColor.withAlphaComponent(0.16).cgColor)
        ctx.setLineWidth(1)
        ctx.setLineDash(phase: 0, lengths: [1, 3])
        ctx.move(to: CGPoint(x: 0, y: bounds.midY))
        ctx.addLine(to: CGPoint(x: bounds.width, y: bounds.midY))
        ctx.strokePath()
    }
}

final class BarsView: NSView {
    var buckets: [Bucket] = [] { didSet { needsDisplay = true } }
    override func draw(_ dirtyRect: NSRect) {
        guard !buckets.isEmpty else { return }
        // hairline baseline — bars sit on it, never float (mockup parity)
        NSColor.separatorColor.withAlphaComponent(0.5).setFill()
        NSRect(x: 0, y: 0, width: bounds.width, height: 1).fill()
        let maxC = max(buckets.map(\.cost).max() ?? 1, 0.0001)
        let barW = bounds.width / CGFloat(buckets.count)
        let nowH = Calendar.current.component(.hour, from: Date())
        for b in buckets {
            let h = CGFloat(b.cost / maxC) * (bounds.height - 2)
            if h < 0.5 { continue }
            let rect = NSRect(x: CGFloat(b.hour) * barW + 1, y: 0, width: max(barW - 2, 1.5), height: h)
            (b.hour == nowH ? boardAmber : boardAmber.withAlphaComponent(0.35)).setFill()
            NSBezierPath(roundedRect: rect, xRadius: 1.5, yRadius: 1.5).fill()
        }
    }
}

// collapsible section header (NSButton — reliable across realtime reloads)
final class SectionHead: NSView {
    let chevron = NSImageView(image: Lucide.image("chevronDown", size: 11, color: .tertiaryLabelColor))
    var onToggle: ((Bool) -> Void)?
    var expanded = true
    init(_ text: String, right: String? = nil) {
        super.init(frame: .zero)
        let btn = NSButton(title: "", target: self, action: #selector(toggle))
        btn.attributedTitle = tracked(text, 10, boardAmber.withAlphaComponent(0.85))
        btn.isBordered = false; btn.imagePosition = .imageLeading
        btn.image = Lucide.image("chevronDown", size: 11, color: boardAmber.withAlphaComponent(0.6))
        btn.font = displayFont(10.5)
        btn.contentTintColor = .secondaryLabelColor
        btn.translatesAutoresizingMaskIntoConstraints = false
        addSubview(btn)
        var cons = [btn.leadingAnchor.constraint(equalTo: leadingAnchor),
                    btn.topAnchor.constraint(equalTo: topAnchor, constant: 2),
                    btn.bottomAnchor.constraint(equalTo: bottomAnchor)]
        if let right = right {   // small gray annotation, e.g. "now 19h"
            let rl = NSTextField(labelWithString: "")
            rl.attributedStringValue = tracked(right, 8.5, .tertiaryLabelColor)
            rl.translatesAutoresizingMaskIntoConstraints = false
            addSubview(rl)
            cons.append(rl.trailingAnchor.constraint(equalTo: trailingAnchor))
            cons.append(rl.centerYAnchor.constraint(equalTo: centerYAnchor))
            rightLabel = rl
        }
        NSLayoutConstraint.activate(cons)
    }
    private var rightLabel: NSTextField?
    func setRight(_ text: String?) {
        guard let rl = rightLabel else { return }
        rl.attributedStringValue = tracked(text ?? "", 8.5, .tertiaryLabelColor)
        rl.isHidden = (text ?? "").isEmpty
    }
    required init?(coder: NSCoder) { fatalError() }
    @objc private func toggle() {
        expanded.toggle()
        chevron.image = Lucide.image(expanded ? "chevronDown" : "chevronRight", size: 11, color: .tertiaryLabelColor)
        onToggle?(expanded)
    }
}

final class RowClick: NSClickGestureRecognizer {
    let handler: () -> Void
    init(handler: @escaping () -> Void, target: AnyObject) {
        self.handler = handler
        super.init(target: target, action: #selector(PopoverVC.rowClicked(_:)))
    }
    required init?(coder: NSCoder) { fatalError() }
}

// ---------- popover ----------
final class PopoverVC: NSViewController {
    var stats: Stats = .zero
    var onOpenDashboard: (() -> Void)?
    var onRefresh: (() -> Void)?
    var onOpenEntity: ((String, String?) -> Void)?  // (project, worktree?) → dashboard modal focused on that entity
    // fixed header
    private let heroSpend = NSTextField(labelWithString: "$0.00")
    private let heroSaved = NSTextField(labelWithString: "$0.00")
    private let tokInVal = NSTextField(labelWithString: "")
    private let tokCachedVal = NSTextField(labelWithString: "")
    private let tokOutVal = NSTextField(labelWithString: "")
    private let keptChip = NSTextField(labelWithString: "")
    private let counterLine = NSTextField(labelWithString: "")
    private let burnText = NSTextField(labelWithString: "")
    private let deltaLine = NSTextField(labelWithString: "")
    private let bars = BarsView()
    private let footModels = NSTextField(labelWithString: "")
    private var openTotal = -1.0
    // drill-down
    private enum Mode { case main; case detail }
    private var mode: Mode = .main
    private var detailTitleStr = ""; private var detailKind = ""
    private var detailProject: Project?; private var detailWorktree: Worktree?; private var detailModel: ModelUse?
    private var sparkHead: SectionHead?
    // body
    private let bodyStack = NSStackView()
    private let scroll = NSScrollView()
    private let backBtn = NSButton(title: "Back", target: nil, action: nil)
    private let topTitle = NSTextField(labelWithString: "")
    private let popClock = NSTextField(labelWithString: "")
    private let balanceVal = NSTextField(labelWithString: "")
    private var balanceRow: NSView?
    private var heads: [SectionHead] = []
    private var sectionState: [String: Bool] = [:]
    private var expandedWorktrees: Set<String> = []

    override func loadView() {
        // matte board ground — the mockup's dark gradient, no vibrancy smear
        let board = NSView()
        board.wantsLayer = true
        let g = CAGradientLayer()
        g.colors = [NSColor(srgbRed: 0.094, green: 0.102, blue: 0.122, alpha: 1).cgColor,
                    NSColor(srgbRed: 0.059, green: 0.063, blue: 0.078, alpha: 1).cgColor]
        g.startPoint = CGPoint(x: 0.5, y: 0); g.endPoint = CGPoint(x: 0.5, y: 1)
        g.autoresizingMask = [.layerWidthSizable, .layerHeightSizable]
        board.layer = g
        board.frame = NSRect(x: 0, y: 0, width: 372, height: 580)
        view = board

        backBtn.isBordered = false
        backBtn.image = Lucide.image("chevronLeft", size: 13, color: .labelColor)
        backBtn.imagePosition = .imageLeading
        backBtn.font = NSFont.systemFont(ofSize: 12, weight: .semibold)
        backBtn.target = self; backBtn.action = #selector(goBack)
        backBtn.isHidden = true
        backBtn.keyEquivalent = "\u{1b}"
        backBtn.keyEquivalentModifierMask = []
        backBtn.setContentHuggingPriority(.init(400), for: .horizontal)

        // loadView must not clobber values a pre-view refresh() already set;
        // reload(stats) at the end writes every field from the current stats
        heroSaved.font = NSFont.monospacedDigitSystemFont(ofSize: 16, weight: .bold)
        heroSaved.textColor = .systemGreen
        for f in [tokInVal, tokCachedVal, tokOutVal] {
            f.font = NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .semibold); f.textColor = .labelColor
        }
        keptChip.font = NSFont.systemFont(ofSize: 10.5, weight: .medium)
        // FIDS LCD band: dot-leader rows on a black inset panel — the board's primary read
        func lcdRow(_ label: String, _ v: NSTextField) -> NSView {
            let l = NSTextField(labelWithString: ""); l.attributedStringValue = tracked(label, 10, .secondaryLabelColor)
            v.wantsLayer = true
            let lead = LeaderView()
            let row = NSStackView(views: [l, lead, v]); row.spacing = 8
            lead.heightAnchor.constraint(equalToConstant: 6).isActive = true
            lead.widthAnchor.constraint(greaterThanOrEqualToConstant: 16).isActive = true
            lead.centerYAnchor.constraint(equalTo: row.centerYAnchor, constant: -2).isActive = true
            row.views[1].setContentHuggingPriority(.init(1), for: .horizontal)
            row.widthAnchor.constraint(equalToConstant: 312).isActive = true
            return row
        }
        let lcdSep = NSBox(); lcdSep.boxType = .separator
        let balanceRow = lcdRow("Credits left · OpenRouter", balanceVal)
        self.balanceRow = balanceRow
        let lcd = NSStackView(views: [lcdRow("Today", heroSpend), lcdRow("Saved — cache", heroSaved),
                                      lcdRow("Tokens in", tokInVal), lcdRow("Tokens cached", tokCachedVal),
                                      lcdRow("Tokens out", tokOutVal), balanceRow, lcdSep, keptChip, counterLine])
        lcd.orientation = .vertical; lcd.spacing = 6; lcd.alignment = .leading
        lcd.edgeInsets = NSEdgeInsets(top: 9, left: 14, bottom: 9, right: 14)
        lcd.wantsLayer = true
        lcd.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.5).cgColor
        lcd.layer?.cornerRadius = 8
        lcd.layer?.borderWidth = 1
        lcd.layer?.borderColor = NSColor.black.withAlphaComponent(0.55).cgColor
        keptChip.textColor = .secondaryLabelColor; keptChip.wantsLayer = true
        keptChip.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.06).cgColor
        keptChip.layer?.cornerRadius = 9
        counterLine.font = NSFont.systemFont(ofSize: 11); counterLine.textColor = .secondaryLabelColor
        counterLine.widthAnchor.constraint(equalToConstant: 312).isActive = true  // wrap inside the panel, never overflow
        counterLine.lineBreakMode = .byWordWrapping
        // burn row — explicit constraints: [🔥 burn $x/h] left · [▲ delta] right
        // (stack gravity mis-centered the group — see 19:56 capture)
        let burnIcon = LucideView("flame", size: 12, color: .systemOrange)
        burnIcon.translatesAutoresizingMaskIntoConstraints = false
        burnText.translatesAutoresizingMaskIntoConstraints = false
        deltaLine.translatesAutoresizingMaskIntoConstraints = false
        let burnRow = NSView()
        burnRow.translatesAutoresizingMaskIntoConstraints = false
        burnRow.addSubview(burnIcon); burnRow.addSubview(burnText); burnRow.addSubview(deltaLine)
        NSLayoutConstraint.activate([
            burnRow.heightAnchor.constraint(equalToConstant: 18),
            burnIcon.leadingAnchor.constraint(equalTo: burnRow.leadingAnchor),
            burnIcon.centerYAnchor.constraint(equalTo: burnRow.centerYAnchor),
            burnIcon.widthAnchor.constraint(equalToConstant: 12),
            burnIcon.heightAnchor.constraint(equalToConstant: 12),
            burnText.leadingAnchor.constraint(equalTo: burnIcon.trailingAnchor, constant: 6),
            burnText.centerYAnchor.constraint(equalTo: burnRow.centerYAnchor),
            burnText.trailingAnchor.constraint(lessThanOrEqualTo: deltaLine.leadingAnchor, constant: -12),
            deltaLine.trailingAnchor.constraint(equalTo: burnRow.trailingAnchor),
            deltaLine.centerYAnchor.constraint(equalTo: burnRow.centerYAnchor),
        ])
        burnText.font = NSFont.systemFont(ofSize: 11); burnText.textColor = .secondaryLabelColor
        deltaLine.font = NSFont.systemFont(ofSize: 11); deltaLine.textColor = .secondaryLabelColor
        bars.heightAnchor.constraint(equalToConstant: 26).isActive = true
        bars.widthAnchor.constraint(equalToConstant: 336).isActive = true

        footModels.font = NSFont.systemFont(ofSize: 10); footModels.textColor = .tertiaryLabelColor
        // board buttons — dark flat with hairline border (mockup parity), no native bezels
        func boardBtn(_ b: NSButton) {
            b.isBordered = false; b.wantsLayer = true
            b.layer?.backgroundColor = NSColor.white.withAlphaComponent(0.08).cgColor
            b.layer?.borderColor = NSColor.white.withAlphaComponent(0.1).cgColor
            b.layer?.borderWidth = 1; b.layer?.cornerRadius = 6
            b.contentTintColor = .labelColor
            b.font = NSFont.systemFont(ofSize: 11.5)
        }
        let dashBtn = NSButton(title: "Full Dashboard", target: self, action: #selector(openDash))
        dashBtn.controlSize = .small; dashBtn.keyEquivalent = "\r"
        dashBtn.image = Lucide.image("dashboard", size: 12, color: .labelColor); dashBtn.imagePosition = .imageLeading
        boardBtn(dashBtn)
        let refreshBtn = NSButton(title: "Refresh", target: self, action: #selector(doRefresh))
        refreshBtn.controlSize = .small
        refreshBtn.image = Lucide.image("refresh", size: 12, color: .labelColor); refreshBtn.imagePosition = .imageLeading
        boardBtn(refreshBtn)
        let quit = NSButton(image: Lucide.image("power", size: 13, color: .secondaryLabelColor),
                            target: NSApp, action: #selector(NSApplication.terminate(_:)))
        quit.isBordered = false
        quit.controlSize = .small
        let footer = NSStackView(views: [footModels, NSView(), dashBtn, refreshBtn, quit]); footer.spacing = 6
        footer.views[1].setContentHuggingPriority(.init(1), for: .horizontal)

        bodyStack.orientation = .vertical; bodyStack.alignment = .leading; bodyStack.spacing = 2
        bodyStack.edgeInsets = NSEdgeInsets(top: 2, left: 2, bottom: 14, right: 2)
        bodyStack.translatesAutoresizingMaskIntoConstraints = false
        let flip = FlippedView()
        flip.translatesAutoresizingMaskIntoConstraints = false
        flip.addSubview(bodyStack)
        NSLayoutConstraint.activate([
            bodyStack.topAnchor.constraint(equalTo: flip.topAnchor),
            bodyStack.leadingAnchor.constraint(equalTo: flip.leadingAnchor),
            bodyStack.trailingAnchor.constraint(equalTo: flip.trailingAnchor),
            bodyStack.bottomAnchor.constraint(equalTo: flip.bottomAnchor),
        ])
        scroll.documentView = flip; scroll.hasVerticalScroller = true
        scroll.drawsBackground = false
        scroll.translatesAutoresizingMaskIntoConstraints = false

        let headerRow = NSStackView(views: [backBtn, topTitle, NSView(), popClock]); headerRow.spacing = 10

        // the spark is PINNED (mockup): section head + bars live between the burn row and the scroll
        let sparkHeadView = SectionHead("spend by hour", right: "")
        sparkHeadView.translatesAutoresizingMaskIntoConstraints = false
        sparkHeadView.onToggle = { [weak self] on in self?.bars.isHidden = !on }
        sparkHead = sparkHeadView
        bars.isHidden = false
        // the LCD band carries the numbers
        let footerSep = NSBox(); footerSep.boxType = .separator  // mockup pop-foot border-top
        let outer = NSStackView(views: [headerRow, lcd, burnRow, sparkHeadView, bars, scroll, footerSep, footer])
        outer.orientation = .vertical; outer.alignment = .leading; outer.spacing = 9
        outer.edgeInsets = NSEdgeInsets(top: 12, left: 14, bottom: 12, right: 14)
        outer.setCustomSpacing(9, after: lcd)        // lcd → burn (mockup: burn margin-top 9, no divider)
        outer.setCustomSpacing(10, after: burnRow)   // burn → spark
        outer.setCustomSpacing(7, after: sparkHeadView) // head → bars
        outer.setCustomSpacing(10, after: bars)      // spark → scroll
        outer.setCustomSpacing(10, after: scroll)    // scroll → footer rule
        outer.setCustomSpacing(9, after: footerSep)
        outer.translatesAutoresizingMaskIntoConstraints = false
        board.addSubview(outer)
        burnRow.widthAnchor.constraint(equalTo: scroll.widthAnchor).isActive = true  // burn row spans full content width
        sparkHeadView.widthAnchor.constraint(equalTo: bars.widthAnchor).isActive = true  // spark head aligns with bars
        footerSep.widthAnchor.constraint(equalTo: scroll.widthAnchor).isActive = true
        NSLayoutConstraint.activate([
            outer.topAnchor.constraint(equalTo: board.topAnchor, constant: 12),
            outer.leadingAnchor.constraint(equalTo: board.leadingAnchor, constant: 14),
            outer.trailingAnchor.constraint(equalTo: board.trailingAnchor, constant: -14),
            outer.bottomAnchor.constraint(equalTo: board.bottomAnchor, constant: -12),  // CRITICAL: popover sizes to content — without this the window keeps the stale 580pt frame and clips the footer
            board.widthAnchor.constraint(equalToConstant: 372),
            scroll.heightAnchor.constraint(equalToConstant: 240),
            scroll.leadingAnchor.constraint(equalTo: outer.leadingAnchor, constant: -2),
            scroll.trailingAnchor.constraint(equalTo: outer.trailingAnchor, constant: 2),
        ])
        reload(stats)
    }

    /// scroll the postings list to its TOP — the document view is flipped, so
    /// origin (0,0) IS the top; no stale-clip math, no race with re-renders.
    private func scrollBodyToTop() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let doc = self.scroll.documentView else { return }
            self.scroll.contentView.setBoundsOrigin(NSPoint(x: 0, y: doc.isFlipped ? 0 : doc.frame.height - self.scroll.contentView.frame.height))
        }
    }

    private func statRow(_ label: String, _ value: String, _ color: NSColor = .labelColor) -> NSView {
        let l = NSTextField(labelWithString: label)
        l.font = NSFont.systemFont(ofSize: 12); l.textColor = .secondaryLabelColor
        let v = NSTextField(labelWithString: value)
        v.font = NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .semibold); v.textColor = color
        let row = NSStackView(views: [l, NSView(), v]); row.spacing = 8
        row.views[1].setContentHuggingPriority(.init(1), for: .horizontal)
        row.widthAnchor.constraint(equalToConstant: 336).isActive = true
        return row
    }

    private func makeHead(_ text: String, right: String? = nil, target: NSView?) -> SectionHead {
        let h = SectionHead(text, right: right)
        // design .sec-head margin: 13 above / 7 below — more space above the heading
        if let last = bodyStack.arrangedSubviews.last { bodyStack.setCustomSpacing(13, after: last) }
        let on = sectionState[text] ?? true
        h.expanded = on
        h.chevron.image = Lucide.image(on ? "chevronDown" : "chevronRight", size: 11, color: .tertiaryLabelColor)
        h.onToggle = { [weak self, weak target] on in
            self?.sectionState[text] = on
            target?.isHidden = !on
        }
        target?.isHidden = !on
        heads.append(h)
        return h
    }
    /// add a section head with the design's 7pt below (13pt above is set in makeHead)
    private func addHead(_ h: SectionHead) {
        bodyStack.addArrangedSubview(h)
        bodyStack.setCustomSpacing(7, after: h)
    }

    private func clickable(_ view: NSView, _ handler: @escaping () -> Void) -> NSView {
        view.addGestureRecognizer(RowClick(handler: handler, target: self))
        return view
    }
    @objc func rowClicked(_ g: RowClick) { g.handler() }

    // ---------- main ----------
    private func renderMain() {
        mode = .main; backBtn.isHidden = true
        topTitle.attributedStringValue = tracked("Spend — today", 10.5, boardAmber.withAlphaComponent(0.85))
        heads.removeAll(keepingCapacity: true)
        bodyStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        bodyStack.spacing = 8

        if stats.projects.isEmpty {
            let t = NSTextField(labelWithString: "")
            t.attributedStringValue = tracked("no activity — ledger empty", 11, boardAmber.withAlphaComponent(0.7))
            t.alignment = .center
            t.widthAnchor.constraint(equalToConstant: 336).isActive = true
            bodyStack.addArrangedSubview(t)
            scrollBodyToTop()
            footModels.stringValue = "0 requests today"
            return
        }

        let hourNow = Calendar.current.component(.hour, from: Date())
        sparkHead?.setRight("now \(hourNow)h")
        // deltaLine stays in the fixed burn row — a re-render must not steal it out of there

        addHead(makeHead("projects & worktrees", target: nil))
        let workers = WorkerFeed.get()
        for p in stats.projects {
            let anomalous = p.use.cost > 1.0 || p.use.reqs > 300
            let picon = NSImageView(image: Lucide.image("folder", size: 13, color: .secondaryLabelColor))
            let name = NSTextField(labelWithString: p.name)
            name.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
            _ = anomalous  // mockup popover: white names, gray folders — heat lives in the dashboard BUSY state
            let cost = NSTextField(labelWithString: "$" + String(format: "%.2f", p.use.cost))
            cost.font = NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .semibold)
            cost.textColor = boardAmber
            let row = NSStackView(views: [picon, name, NSView(), cost]); row.spacing = 7
            row.views[1].setContentHuggingPriority(.init(1), for: .horizontal)
            row.widthAnchor.constraint(equalToConstant: 336).isActive = true
            let pn = p.name
            bodyStack.addArrangedSubview(clickable(row, { [weak self] in
                self?.onOpenEntity?(pn, nil)
            }))
            let toks = NSTextField(labelWithString: "        " + tokLine(p.use))
            toks.font = NSFont.systemFont(ofSize: 10); toks.textColor = .tertiaryLabelColor
            bodyStack.addArrangedSubview(toks)
            // FIDS order: boarding flights first, cancelled last
            let flightOrder = ["ready": 0, "running": 0, "stopped": 1, "succeeded": 2, "failed": 3]
            let ordered = p.worktrees.sorted(by: { a, b in
                let sa = workers.first { wk in wk.wsKey == pn + "/" + a.name }?.state ?? ""
                let sb = workers.first { wk in wk.wsKey == pn + "/" + b.name }?.state ?? ""
                return (flightOrder[sa] ?? 9) < (flightOrder[sb] ?? 9)
            })
            let shown = expandedWorktrees.contains(pn) ? ordered : Array(ordered.prefix(6))
            for w in shown {
                let wi = workers.first { $0.wsKey == pn + "/" + w.name }
                let wn = NSTextField(labelWithString: "    ↳ \(w.name)")
                wn.font = NSFont.systemFont(ofSize: 11)
                wn.textColor = .secondaryLabelColor  // mockup: gray worktree names
                if let wi = wi {
                    let (tag, col) = stateTag(wi.state)
                    let asv = NSMutableAttributedString(attributedString: wn.attributedStringValue)
                    asv.append(NSAttributedString(string: "  \(shortId(wi.taskId)) \(tag)",
                        attributes: [.font: displayFont(9), .foregroundColor: col]))
                    wn.attributedStringValue = asv
                }
                let wc = NSTextField(labelWithString: "$" + String(format: "%.2f", w.use.cost))
                wc.font = NSFont.monospacedDigitSystemFont(ofSize: 11, weight: .regular); wc.textColor = boardAmber.withAlphaComponent(0.8)
                let wr = NSStackView(views: [wn, NSView(), wc]); wr.spacing = 8
                wr.views[1].setContentHuggingPriority(.init(1), for: .horizontal)
                wr.widthAnchor.constraint(equalToConstant: 336).isActive = true
                let wname = w.name
                bodyStack.addArrangedSubview(clickable(wr, { [weak self] in
                    self?.onOpenEntity?(pn, wname)
                }))
            }
            if p.worktrees.count > 6 && !expandedWorktrees.contains(pn) {
                let more = NSButton(title: "+\(p.worktrees.count - 6) more worktrees — click to expand",
                                    target: self, action: #selector(expandWorktrees(_:)))
                more.isBordered = false
                more.font = NSFont.systemFont(ofSize: 11, weight: .medium)
                more.contentTintColor = boardAmber
                more.identifier = NSUserInterfaceItemIdentifier(pn)
                bodyStack.addArrangedSubview(more)
            }
            bodyStack.setCustomSpacing(14, after: toks)
        }

        addHead(makeHead("models", target: nil))
        for m in stats.models {
            let share = m.use.cost / max(stats.models.first?.use.cost ?? 1, 0.0001)
            let micon = NSImageView(image: Lucide.image("cpu", size: 12, color: .secondaryLabelColor))
            let name = NSTextField(labelWithString: m.name)
            name.font = NSFont.systemFont(ofSize: 12)
            let pct = NSTextField(labelWithString: String(format: "%.0f%%", share * 100))
            pct.font = NSFont.systemFont(ofSize: 11, weight: .medium); pct.textColor = .secondaryLabelColor
            let cost = NSTextField(labelWithString: "$" + String(format: "%.2f", m.use.cost))
            cost.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
            let row = NSStackView(views: [micon, pct, name, NSView(), cost]); row.spacing = 7
            row.views[2].setContentHuggingPriority(.init(1), for: .horizontal)
            row.widthAnchor.constraint(equalToConstant: 336).isActive = true
            let mn = m.name
            bodyStack.addArrangedSubview(clickable(row, { [weak self] in
                guard let self = self else { return }
                self.detailModel = self.stats.models.first { $0.name == mn }
                self.detailProject = nil; self.detailWorktree = nil
                self.detailKind = "model"; self.detailTitleStr = mn; self.renderDetail()
            }))
        }
        scrollBodyToTop()  // re-render must not leave the scroll mid-content
        footModels.stringValue = "\(stats.reqs) requests today\(stats.fires > 0 ? " · ⚠\(stats.fires) guard fires" : "")"
    }

    @objc private func expandWorktrees(_ sender: NSButton) {
        if let pn = sender.identifier?.rawValue { expandedWorktrees.insert(pn); renderMain() }
    }

    // ---------- detail ----------
    private func renderDetail() {
        mode = .detail; backBtn.isHidden = false
        topTitle.attributedStringValue = tracked(detailTitleStr, 10.5, .labelColor)
        heads.removeAll(keepingCapacity: true)
        bodyStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        func avgRow(_ u: Use) {
            bodyStack.addArrangedSubview(statRow("avg / request",
                "$" + String(format: "%.4f", u.cost / Double(max(u.reqs, 1))), .secondaryLabelColor))
        }
        bodyStack.spacing = 10

        if detailKind == "project", let p = detailProject {
            bodyStack.addArrangedSubview(statRow("cost today", "$" + String(format: "%.2f", p.use.cost), boardAmber))
            bodyStack.addArrangedSubview(statRow("requests", "\(p.use.reqs)"))
            avgRow(p.use)
            let t = NSTextField(labelWithString: tokLine(p.use) + "  ·  models: \(p.use.models.sorted().joined(separator: ", "))")
            t.font = NSFont.systemFont(ofSize: 11); t.textColor = .secondaryLabelColor
            bodyStack.addArrangedSubview(t)
            let d1 = NSBox(); d1.boxType = .separator; bodyStack.addArrangedSubview(d1)
            bodyStack.addArrangedSubview(secHead("worktrees (\(p.worktrees.count))"))
            for w in p.worktrees {
                bodyStack.addArrangedSubview(statRow("↳ " + w.name, "$" + String(format: "%.2f", w.use.cost), .secondaryLabelColor))
                let tt = NSTextField(labelWithString: "      \(tokLine(w.use))")
                tt.font = NSFont.systemFont(ofSize: 10); tt.textColor = .tertiaryLabelColor
                bodyStack.addArrangedSubview(tt)
            }
        }
        if detailKind == "worktree", let w = detailWorktree, let p = detailProject {
            bodyStack.addArrangedSubview(statRow("project", p.name, .secondaryLabelColor))
            bodyStack.addArrangedSubview(statRow("cost today", "$" + String(format: "%.2f", w.use.cost), boardAmber))
            bodyStack.addArrangedSubview(statRow("requests", "\(w.use.reqs)"))
            avgRow(w.use)
            let t = NSTextField(labelWithString: tokLine(w.use))
            t.font = NSFont.systemFont(ofSize: 11); t.textColor = .secondaryLabelColor
            bodyStack.addArrangedSubview(t)
            bodyStack.addArrangedSubview(statRow("models", w.use.models.sorted().joined(separator: ", "), .secondaryLabelColor))
            let wi = WorkerFeed.get().first { $0.wsKey == p.name + "/" + w.name }
            if let wi = wi {
                let d1 = NSBox(); d1.boxType = .separator; bodyStack.addArrangedSubview(d1)
                bodyStack.addArrangedSubview(secHead("worker record"))
                bodyStack.addArrangedSubview(statRow("task", shortId(wi.taskId), .secondaryLabelColor))
                bodyStack.addArrangedSubview(statRow("state", workerTag(wi.state),
                    wi.state == "ready" ? .systemGreen : wi.state == "failed" ? .systemRed : .secondaryLabelColor))
            }
        }
        if detailKind == "model", let m = detailModel {
            bodyStack.addArrangedSubview(statRow("cost today", "$" + String(format: "%.2f", m.use.cost), boardAmber))
            bodyStack.addArrangedSubview(statRow("requests", "\(m.use.reqs)"))
            avgRow(m.use)
            let t = NSTextField(labelWithString: tokLine(m.use))
            t.font = NSFont.systemFont(ofSize: 11); t.textColor = .secondaryLabelColor
            bodyStack.addArrangedSubview(t)
            let d1 = NSBox(); d1.boxType = .separator; bodyStack.addArrangedSubview(d1)
            bodyStack.addArrangedSubview(secHead("openrouter real prices (per mtok)"))
            if let p = PriceBook.get()[m.name] {
                bodyStack.addArrangedSubview(statRow("input", "$" + String(format: "%.4f", p.0)))
                bodyStack.addArrangedSubview(statRow("cached read", "$" + String(format: "%.4f", p.1), .systemGreen))
                bodyStack.addArrangedSubview(statRow("output", "$" + String(format: "%.4f", p.2)))
            } else {
                bodyStack.addArrangedSubview(statRow("(price not in book)", "—", .tertiaryLabelColor))
            }
        }
        scrollBodyToTop()
    }

    @objc private func goBack() { renderMain() }

    func reload(_ s: Stats) {
        stats = s
        flap(heroSpend, to: money(s.total))
        flap(heroSaved, to: NSAttributedString(string: "$" + String(format: "%.2f", s.cacheSaved),
            attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 16, weight: .bold), .foregroundColor: NSColor.systemGreen]))
        let tokAttr: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .semibold), .foregroundColor: NSColor.labelColor]
        flap(tokInVal, to: NSAttributedString(string: tokF(s.totalIn), attributes: tokAttr))
        flap(tokCachedVal, to: NSAttributedString(string: tokF(s.totalCached), attributes: tokAttr))
        flap(tokOutVal, to: NSAttributedString(string: tokF(s.totalOut), attributes: tokAttr))
        if let lu = s.lifetimeUsage, let lim = OpenRouterClient.limit {
            balanceVal.attributedStringValue = NSAttributedString(string: "$" + String(format: "%.2f", lim - lu),
                attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .semibold), .foregroundColor: NSColor.labelColor])
            balanceRow?.isHidden = false
        } else { balanceRow?.isHidden = true }
        keptChip.stringValue = "\(s.keptPct)% of payload kept out · \(String(format: "%.1fM", Double(s.cacheWriteTok) / 1e6)) tokens written to cache"
        counterLine.stringValue = ""
        if let cf = s.counterfactual {
            counterLine.stringValue = "for reference: same tokens on \(cf.model) would be $" + String(format: "%.2f", cf.cost)
        }
        burnText.stringValue = s.burnPerHour > 0.0001 ? "burn $\(String(format: "%.2f", s.burnPerHour))/h" : "idle"
        if openTotal < 0 { openTotal = s.total }
        var delta = "▲ $\(String(format: "%.2f", s.total - openTotal)) since open"
        if s.yesterday > 0.0001 { delta += " · yesterday $\(String(format: "%.2f", s.yesterday))" }
        deltaLine.stringValue = delta
        bars.buckets = s.hourly
        if mode == .main { renderMain() } else { renderDetail() }
        footModels.stringValue = "\(s.reqs) requests today"
    }

    func updateClock() {
        let f = DateFormatter(); f.dateFormat = "HH:mm:ss"
        popClock.attributedStringValue = tracked("clock " + f.string(from: Date()), 9, .secondaryLabelColor)
    }

    func animateLucide() {
        func scan(_ v: NSView) { (v as? LucideView)?.animate(); v.subviews.forEach(scan) }
        scan(view)
    }
    @objc func openDash() { onOpenDashboard?() }
    @objc func doRefresh() { onRefresh?() }
}

// 7-day spend chart — one accent bar per day, day-of-month labels
final class DayBarsView: NSView {
    var rows: [DayRow] = [] { didSet { needsDisplay = true } }
    override var isFlipped: Bool { true }  // deterministic: day labels top, bars anchored to the baseline
    override func draw(_ dirtyRect: NSRect) {
        guard !rows.isEmpty else { return }
        let maxC = max(rows.map(\.spend).max() ?? 1, 0.0001)
        let n = CGFloat(rows.count)
        let slot = bounds.width / n
        let barW = min(slot - 14, 34)
        let today = String(ISO8601DateFormatter().string(from: Date()).prefix(10))
        // labels BELOW the baseline rule, bars sitting ON it (mockup parity)
        let ruleY = bounds.height - 13
        for (i, r) in rows.enumerated() {
            let x = slot * CGFloat(i) + (slot - barW) / 2
            let h = max(CGFloat(r.spend / maxC) * (bounds.height - 30), 2)
            (r.date == today ? boardAmber : boardAmber.withAlphaComponent(0.45)).setFill()
            NSBezierPath(roundedRect: NSRect(x: x, y: ruleY - h, width: barW, height: h), xRadius: 2, yRadius: 2).fill()
            let day = NSAttributedString(string: String(r.date.suffix(2)), attributes: [
                .font: displayFont(9.5, .medium),
                .foregroundColor: r.date == today ? boardAmber : NSColor.secondaryLabelColor])
            day.draw(at: NSPoint(x: x + (barW - day.size().width) / 2, y: ruleY + 3))
        }
        // baseline rule drawn last, on top
        NSColor.separatorColor.withAlphaComponent(0.5).setFill()
        NSRect(x: 0, y: ruleY, width: bounds.width, height: 1).fill()
    }
}

// ---------- dashboard window (the detail modal) ----------
final class DashWindowController: NSWindowController, NSTableViewDataSource, NSTableViewDelegate {
    enum Tab: Int { case projects = 0, models = 1, history = 2 }
    let table = NSTableView()
    let histTable = NSTableView()
    private var tab: Tab = .projects
    var stats: Stats = .zero
    private var rows: [(label: String, indent: Bool, use: Use, bold: Bool, state: String, rate: Double?)] = []
    private let heroToday = NSTextField(labelWithString: "$0.00")
    private let heroSaved = NSTextField(labelWithString: "$0.00")
    private let heroKept = NSTextField(labelWithString: "0%")
    private let heroTok = NSTextField(labelWithString: "")
    private let footer = NSTextField(labelWithString: "")
    private let dayChart = DayBarsView()
    private let dashClock = NSTextField(labelWithString: "")
    // focused-entity mode: clicking a project/worktree in the popover opens this modal
    // scoped to that entity instead of the global main stats
    var focus: (project: String, worktree: String?)? = nil
    private let focusBack = NSTextField(labelWithString: "")
    private let focusTitle = NSTextField(labelWithString: "")
    private let focusSub = NSTextField(labelWithString: "")
    private let focusModels = NSTextField(labelWithString: "")
    private var focusStackView: NSStackView?
    private var heroRowView: NSStackView?
    private var tabBarView: NSStackView?
    private var tabRuleView: NSBox?
    private var chartCardView: NSStackView?
    private var scrollTopGlobal: NSLayoutConstraint?
    private var scrollTopFocus: NSLayoutConstraint?
    private var scrollViewChild: NSScrollView?

    func updateClock() {
        let f = DateFormatter(); f.dateFormat = "HH:mm:ss"
        dashClock.attributedStringValue = tracked("clock " + f.string(from: Date()), 9, .secondaryLabelColor)
    }

    convenience init() {
        let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 800, height: 560),
                           styleMask: [.titled, .closable, .resizable, .miniaturizable],
                           backing: .buffered, defer: false)
        win.title = "OrcaDash — Live Spend"
        win.titlebarAppearsTransparent = true
        win.titleVisibility = .hidden
        win.styleMask.insert(.fullSizeContentView)
        win.minSize = NSSize(width: 720, height: 480)
        win.backgroundColor = NSColor(srgbRed: 0.035, green: 0.04, blue: 0.045, alpha: 1)  // matte board black — FIDS, not vibrancy
        win.isReleasedWhenClosed = false
        self.init(window: win)
        buildUI()
    }



    private func buildUI() {
        guard let win = window, let content = win.contentView else { return }
        // FIDS structure: board header band, then a ticker band of inline pairs
        let boardTitle = NSTextField(labelWithString: ""); boardTitle.attributedStringValue = tracked("Orcadash ✦ Live spend", 11, boardAmber)
        let headerBand = NSStackView(views: [boardTitle, NSView(), dashClock]); headerBand.spacing = 8
        headerBand.views[1].setContentHuggingPriority(.init(1), for: .horizontal)
        headerBand.edgeInsets = NSEdgeInsets(top: 14, left: 20, bottom: 6, right: 20)
        func tick(_ label: String, _ v: NSTextField, _ color: NSColor) -> NSView {
            let l = NSTextField(labelWithString: ""); l.attributedStringValue = tracked(label, 9, .secondaryLabelColor)
            v.wantsLayer = true
            v.font = NSFont.monospacedDigitSystemFont(ofSize: 16, weight: .bold); v.textColor = color
            let s = NSStackView(views: [l, v]); s.spacing = 7; s.alignment = .centerY
            return s
        }
        let dotSep: () -> NSView = { let d = NSTextField(labelWithString: "·"); d.textColor = .tertiaryLabelColor; return d }
        let heroRow = NSStackView(views: [tick("Today", heroToday, boardAmber), dotSep(),
                                          tick("Saved — cache", heroSaved, .systemGreen), dotSep(),
                                          tick("Kept out", heroKept, .labelColor), dotSep(),
                                          tick("Tokens in · cached · out", heroTok, .labelColor)])
        heroRow.orientation = .horizontal; heroRow.spacing = 22
        heroRow.edgeInsets = NSEdgeInsets(top: 6, left: 20, bottom: 6, right: 20)

        // FIDS tab bar — tracked condensed labels, amber rule under the active tab
        let tabTitles = ["Projects", "Model rates", "History (7d)"]
        var btns: [NSView] = []
        tabButtons.removeAll(); tabUnderlines.removeAll()
        for (i, _) in tabTitles.enumerated() {
            let b = NSButton(title: "", target: self, action: #selector(switchTabBtn(_:)))
            b.isBordered = false
            b.identifier = NSUserInterfaceItemIdentifier(String(i))
            b.translatesAutoresizingMaskIntoConstraints = false
            b.wantsLayer = true
            let rule = CALayer(); rule.backgroundColor = boardAmber.cgColor; rule.isHidden = true
            b.layer?.addSublayer(rule)
            tabButtons.append(b); tabUnderlines.append(rule)
            let wrap = NSView(); wrap.translatesAutoresizingMaskIntoConstraints = false
            wrap.addSubview(b)
            NSLayoutConstraint.activate([
                b.leadingAnchor.constraint(equalTo: wrap.leadingAnchor, constant: 14),
                b.trailingAnchor.constraint(equalTo: wrap.trailingAnchor, constant: -14),
                b.topAnchor.constraint(equalTo: wrap.topAnchor),
                b.bottomAnchor.constraint(equalTo: wrap.bottomAnchor),])
            btns.append(wrap)
        }
        let tabBar = NSStackView(views: btns)
        tabBar.spacing = 2; tabBar.translatesAutoresizingMaskIntoConstraints = false
        let tabRule = NSBox(); tabRule.boxType = .separator; tabRule.translatesAutoresizingMaskIntoConstraints = false
        styleTabs()
        DispatchQueue.main.async { [weak self] in self?.styleTabs() }  // underline frames after layout

        for id in ["name", "state", "cost", "reqs", "in", "cached", "out"] {
            let col = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(id))
            col.title = id == "name" ? "Project / Worktree" : id == "in" ? "In tok" : id == "cached" ? "Cached tok" : id == "out" ? "Out tok" : id.capitalized
            col.width = id == "name" ? 240 : id == "state" ? 112 : (id == "cost" ? 100 : 82)
            table.addTableColumn(col)
        }
        table.dataSource = self; table.delegate = self
        table.rowHeight = 30; table.style = .inset
        table.usesAlternatingRowBackgroundColors = false
        table.backgroundColor = .clear
        table.gridStyleMask = .solidHorizontalGridLineMask
        table.gridColor = NSColor.separatorColor.withAlphaComponent(0.25)
        let scroll = NSScrollView(); scroll.documentView = table; scroll.hasVerticalScroller = true
        scroll.translatesAutoresizingMaskIntoConstraints = false

        for id in ["day", "spend", "saved", "reqs", "run"] {
            let col = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(id))
            col.title = id == "day" ? "Day" : id == "spend" ? "Spent" : id == "saved" ? "Saved (cache)"
                     : id == "run" ? "Running total" : "Reqs"
            col.width = id == "day" ? 150 : id == "run" ? 130 : 110
            histTable.addTableColumn(col)
        }
        histTable.dataSource = self; histTable.delegate = self
        histTable.rowHeight = 30; histTable.style = .inset
        histTable.usesAlternatingRowBackgroundColors = false
        histTable.backgroundColor = .clear
        histTable.gridStyleMask = .solidHorizontalGridLineMask
        histTable.gridColor = NSColor.separatorColor.withAlphaComponent(0.25)
        let histScroll = NSScrollView(); histScroll.documentView = histTable; histScroll.hasVerticalScroller = true
        histScroll.isHidden = true
        histScroll.translatesAutoresizingMaskIntoConstraints = false

        let footSep = NSBox(); footSep.boxType = .separator
        footSep.translatesAutoresizingMaskIntoConstraints = false
        footer.font = NSFont.systemFont(ofSize: 11); footer.textColor = .secondaryLabelColor
        footer.translatesAutoresizingMaskIntoConstraints = false
        dayChart.translatesAutoresizingMaskIntoConstraints = false
        dayChart.heightAnchor.constraint(equalToConstant: 52).isActive = true
        let chartCard = NSStackView(views: [dayChart]); chartCard.edgeInsets = NSEdgeInsets(top: 4, left: 24, bottom: 0, right: 24)
        chartCard.translatesAutoresizingMaskIntoConstraints = false

        // focus-mode header — replaces hero + tabs while a project/worktree is focused
        focusBack.attributedStringValue = tracked("← ALL PROJECTS", 10.5, boardAmber)
        focusBack.addGestureRecognizer(NSClickGestureRecognizer(target: self, action: #selector(clearFocus(_:))))
        focusBack.isHidden = true
        focusTitle.font = NSFont.monospacedDigitSystemFont(ofSize: 20, weight: .bold)
        focusTitle.textColor = .labelColor
        focusSub.font = NSFont.systemFont(ofSize: 12); focusSub.textColor = .secondaryLabelColor
        focusModels.font = NSFont.systemFont(ofSize: 11); focusModels.textColor = .tertiaryLabelColor
        let focusStack = NSStackView(views: [focusBack, focusTitle, focusSub, focusModels])
        focusStack.orientation = .vertical; focusStack.alignment = .leading; focusStack.spacing = 4
        focusStack.edgeInsets = NSEdgeInsets(top: 8, left: 20, bottom: 6, right: 20)
        focusStack.translatesAutoresizingMaskIntoConstraints = false
        focusStack.isHidden = true
        focusStackView = focusStack
        heroRowView = heroRow; tabBarView = tabBar; tabRuleView = tabRule; chartCardView = chartCard
        scrollViewChild = scroll
        let scTopG = scroll.topAnchor.constraint(equalTo: chartCard.bottomAnchor, constant: 8)
        scrollTopGlobal = scTopG

        content.addSubview(headerBand); content.addSubview(heroRow); content.addSubview(tabBar)
        content.addSubview(tabRule); content.addSubview(chartCard)
        content.addSubview(focusStack)
        content.addSubview(scroll); content.addSubview(histScroll)
        content.addSubview(footSep); content.addSubview(footer)
        NSLayoutConstraint.activate([
            headerBand.topAnchor.constraint(equalTo: content.safeAreaLayoutGuide.topAnchor),
            headerBand.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            headerBand.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            heroRow.topAnchor.constraint(equalTo: headerBand.bottomAnchor, constant: 8),
            heroRow.leadingAnchor.constraint(greaterThanOrEqualTo: content.leadingAnchor, constant: 20),
            heroRow.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            tabBar.topAnchor.constraint(equalTo: heroRow.bottomAnchor, constant: 10),
            tabBar.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 10),
            tabBar.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -10),
            tabRule.topAnchor.constraint(equalTo: tabBar.bottomAnchor),
            tabRule.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            tabRule.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            chartCard.topAnchor.constraint(equalTo: tabRule.bottomAnchor, constant: 14),
            chartCard.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 10),
            chartCard.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -10),
            focusStack.topAnchor.constraint(equalTo: headerBand.bottomAnchor, constant: 4),
            focusStack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 10),
            focusStack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -10),
            focusStack.bottomAnchor.constraint(lessThanOrEqualTo: footSep.topAnchor, constant: -10),
            scTopG,
            scroll.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            scroll.bottomAnchor.constraint(equalTo: footSep.topAnchor, constant: -10),
            histScroll.topAnchor.constraint(equalTo: chartCard.bottomAnchor, constant: 8),
            histScroll.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            histScroll.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            histScroll.bottomAnchor.constraint(equalTo: footSep.topAnchor, constant: -10),
            footSep.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            footSep.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            footSep.bottomAnchor.constraint(equalTo: footer.topAnchor, constant: -8),
            footer.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 20),
            footer.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -20),
            footer.bottomAnchor.constraint(equalTo: content.safeAreaLayoutGuide.bottomAnchor, constant: -12),
        ])
    }

    private var tabButtons: [NSButton] = []
    private var tabUnderlines: [CALayer] = []

    @objc private func clearFocus(_ sender: Any) {
        focus = nil
        applyFocusMode(); rebuildRows(); table.reloadData()
    }

    private func applyFocusMode() {
        let focused = focus != nil
        heroRowView?.isHidden = focused
        tabBarView?.isHidden = focused
        tabRuleView?.isHidden = focused
        chartCardView?.isHidden = focused
        focusStackView?.isHidden = !focused
        focusBack.isHidden = !focused
        histTable.enclosingScrollView?.isHidden = focused || tab != .history
        guard focused, let f = focus, let p = stats.projects.first(where: { $0.name == f.project }) else {
            scrollTopGlobal?.isActive = true; scrollTopFocus?.isActive = false
            return
        }
        scrollTopGlobal?.isActive = false
        scrollTopFocus = scrollTopFocus ?? scrollViewChild!.topAnchor.constraint(equalTo: focusStackView!.bottomAnchor, constant: 10)
        scrollTopFocus?.isActive = true
        let u: Use = f.worktree.flatMap { wn in p.worktrees.first { $0.name == wn }?.use } ?? p.use
        let title = f.worktree.map { f.project + " ↳ " + $0 } ?? f.project
        let wf = WorkerFeed.get().first { $0.wsKey == p.name + "/" + (f.worktree ?? "") }
        focusTitle.attributedStringValue = tracked(title, 19, .labelColor, .bold)
        func fs(_ n: Int) -> String { n > 1_000_000 ? String(format: "%.1fM", Double(n) / 1e6) : n > 1000 ? String(format: "%.0fk", Double(n) / 1000) : "\(n)" }
        var sub = "today $\(String(format: "%.2f", u.cost)) · \(u.reqs) requests · avg $\(String(format: "%.4f", u.reqs > 0 ? u.cost / Double(u.reqs) : 0))/req · \(tokLine(u))"
        if let wf = wf { sub += " · worker: \(wf.state)" }
        focusSub.attributedStringValue = tracked(sub, 11.5, .secondaryLabelColor, .regular)
        focusModels.attributedStringValue = tracked("models: " + u.models.sorted().joined(separator: ", "), 11, .tertiaryLabelColor, .regular)
    }

    @objc private func switchTabBtn(_ b: NSButton) { switchTab(index: Int(b.identifier?.rawValue ?? "0") ?? 0) }

    private func switchTab(index: Int) {
        tab = Tab(rawValue: index) ?? .projects
        // the shared table carries BOTH projects and models — hide it only for history;
        // hiding the bare table leaves its scroll floating over the other tab's content
        table.enclosingScrollView?.isHidden = tab == .history
        histTable.enclosingScrollView?.isHidden = tab != .history
        rebuildRows(); table.reloadData(); histTable.reloadData()
        resetScroll(tableView: table)
        resetScroll(tableView: histTable)
        styleTabs()
    }

    private func styleTabs() {
        let titles = ["Projects", "Model rates", "History (7d)"]
        for (i, b) in tabButtons.enumerated() {
            b.attributedTitle = tracked(titles[i], 10.5, i == tab.rawValue ? boardAmber : .tertiaryLabelColor)
            let rule = tabUnderlines[i]
            rule.isHidden = i != tab.rawValue
            CATransaction.begin(); CATransaction.setDisableActions(true)
            rule.frame = CGRect(x: 14, y: 0, width: max(b.bounds.width - 28, 10), height: 2)
            CATransaction.commit()
        }
    }

    private func resetScroll(tableView: NSTableView) {
        tableView.scrollRowToVisible(0)
        tableView.scrollColumnToVisible(0)
    }

    /// --tab=N test hook: preselect a tab so automated screenshots can verify it renders.
    func showTabForTest(_ raw: Int) {
        guard let t = Tab(rawValue: raw) else { return }
        tab = t
        table.enclosingScrollView?.isHidden = t == .history
        histTable.enclosingScrollView?.isHidden = t != .history
        rebuildRows()
        (t == .history ? histTable : table).reloadData()
        resetScroll(tableView: t == .history ? histTable : table)
        styleTabs()
    }

    private func rebuildRows() {
        rows = []
        // focused entity: only that project (or single worktree) is listed
        if let f = focus, let p = stats.projects.first(where: { $0.name == f.project }) {
            let workers = WorkerFeed.get()
            if let wn = f.worktree, let w = p.worktrees.first(where: { $0.name == wn }) {
                let st = workers.first { $0.wsKey == p.name + "/" + w.name }.map { stateTag($0.state).0 } ?? ""
                rows.append(("    ↳ " + w.name, true, w.use, false, st, nil))
            } else {
                rows.append((p.name, false, p.use, true, "", nil))
                for w in p.worktrees.sorted(by: { $0.use.cost > $1.use.cost }) {
                    let st = workers.first { $0.wsKey == p.name + "/" + w.name }.map { stateTag($0.state).0 } ?? ""
                    rows.append(("    ↳ " + w.name, true, w.use, false, st, nil))
                }
            }
            return
        }
        let prices = PriceBook.get()
        if tab == .projects {
            let workers = WorkerFeed.get()
            for p in stats.projects {
                let pws = workers.filter { $0.wsKey.hasPrefix(p.name + "/") }
                var pst = ""
                if pws.contains(where: { $0.state == "ready" || $0.state == "running" }) { pst = "● ACTIVE" }
                else if pws.contains(where: { $0.state == "failed" }) { pst = "✗ FAILED" }
                else if pws.contains(where: { $0.state == "succeeded" }) { pst = "✓ DONE" }
                else if p.use.cost > 1.0 || p.use.reqs > 300 { pst = "⚠ BUSY" }
                rows.append((p.name, false, p.use, true, pst, nil))
                // FIDS order: boarding flights first, cancelled last
                let flightOrder = ["ready": 0, "running": 0, "stopped": 1, "succeeded": 2, "failed": 3]
                for w in p.worktrees.sorted(by: { a, b in
                    let sa = workers.first { wk in wk.wsKey == p.name + "/" + a.name }?.state ?? ""
                    let sb = workers.first { wk in wk.wsKey == p.name + "/" + b.name }?.state ?? ""
                    return (flightOrder[sa] ?? 9) < (flightOrder[sb] ?? 9)
                }) {
                    let st = workers.first { $0.wsKey == p.name + "/" + w.name }.map { stateTag($0.state).0 } ?? ""
                    rows.append(("    ↳ " + w.name, true, w.use, false, st, nil))
                }
            }
        } else if tab == .models {
            for m in stats.models {
                rows.append((m.name, false, m.use, true, "", prices[m.name]?.0))
            }
        }
    }

    func reload(_ s: Stats) {
        stats = s
        applyFocusMode()
        flap(heroToday, to: money(s.total))
        flap(heroSaved, to: NSAttributedString(string: "$" + String(format: "%.2f", s.cacheSaved),
            attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 16, weight: .bold), .foregroundColor: NSColor.systemGreen]))
        flap(heroKept, to: NSAttributedString(string: s.keptPct + "%",
            attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 16, weight: .bold), .foregroundColor: NSColor.labelColor]))
        func f(_ n: Int) -> String { n > 1_000_000 ? String(format: "%.1fM", Double(n) / 1e6) : "\(n / 1000)k" }
        flap(heroTok, to: NSAttributedString(string: "\(f(s.totalIn)) · \(f(s.totalCached)) · \(f(s.totalOut))",
            attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 16, weight: .bold), .foregroundColor: NSColor.labelColor]))
        dayChart.rows = s.history
        rebuildRows(); table.reloadData(); histTable.reloadData()
        var foot = "\(s.reqs) requests · \(s.projects.count) projects · \(s.models.count) models · realtime (FSEvents)"
        if let lu = s.lifetimeUsage {
            foot += " · lifetime billed on OpenRouter: $\(String(format: "%.2f", lu))"
            if let lim = OpenRouterClient.limit, lim > 0 { foot += " — $\(String(format: "%.2f", lim - lu)) left" }
        }
        if tab == .projects { foot += "   ·   ● active ✓ done ✗ failed" }
        footer.stringValue = foot
    }

    func numberOfRows(in tableView: NSTableView) -> Int {
        tableView === histTable ? stats.history.count : rows.count
    }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let cell = NSTableCellView()
        let tf = NSTextField(labelWithString: "")
        tf.font = NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .regular)
        tf.lineBreakMode = .byTruncatingTail
        if tableView === histTable {
            guard row < stats.history.count, let col = tableColumn?.identifier.rawValue else { return nil }
            let d = stats.history[row]
            switch col {
            case "day": tf.stringValue = d.date
            case "spend": tf.stringValue = "$" + String(format: "%.2f", d.spend); tf.alignment = .right; tf.textColor = boardAmber
            case "saved": tf.stringValue = "$" + String(format: "%.2f", d.saved); tf.alignment = .right; tf.textColor = .systemGreen
            case "reqs": tf.stringValue = "\(d.reqs)"; tf.alignment = .right
            case "run":
                var sum = 0.0
                for i in 0...row where i < stats.history.count { sum += stats.history[i].spend }
                tf.stringValue = "$" + String(format: "%.2f", sum); tf.alignment = .right
                tf.font = NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .semibold)
            default: break
            }
        } else {
            guard row < rows.count, let col = tableColumn?.identifier.rawValue else { return nil }
            let r = rows[row]; let u = r.use
            switch col {
            case "name": tf.stringValue = r.label; tf.textColor = r.bold ? .labelColor : .secondaryLabelColor
            case "state":
                tf.stringValue = r.state
                tf.font = displayFont(10)
                tf.textColor = r.state.contains("ACTIVE") || r.state.contains("READY") || r.state.contains("RUNNING") ? .systemGreen
                    : r.state.contains("FAILED") ? .systemRed
                    : r.state.contains("BUSY") ? .systemOrange : .secondaryLabelColor
            case "rate":
                tf.stringValue = r.rate.map { "$" + String(format: "%.2f", $0) + "/M" } ?? ""
                tf.alignment = .right; tf.textColor = .secondaryLabelColor
            case "cost": tf.stringValue = "$" + String(format: "%.2f", u.cost); tf.alignment = .right; tf.textColor = boardAmber
            case "reqs": tf.stringValue = "\(u.reqs)"; tf.alignment = .right
            case "in": tf.stringValue = tok(u.inFresh); tf.alignment = .right; tf.textColor = .secondaryLabelColor
            case "cached": tf.stringValue = tok(u.cached); tf.alignment = .right; tf.textColor = .controlAccentColor
            case "out": tf.stringValue = tok(u.out); tf.alignment = .right; tf.textColor = .secondaryLabelColor
            default: break
            }
        }
        cell.addSubview(tf); tf.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([tf.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 4),
                                     tf.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -4),
                                     tf.centerYAnchor.constraint(equalTo: cell.centerYAnchor)])
        return cell
    }

    private func tok(_ n: Int) -> String { n > 1_000_000 ? String(format: "%.1fM", Double(n) / 1e6) : n > 1_000 ? "\(n / 1000)k" : "\(n)" }

    func show() {
        guard let win = window else { return }
        win.center(); win.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
    }
}

// ---------- app ----------
final class AppDelegate: NSObject, NSApplicationDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    let popover = NSPopover()
    let popVC = PopoverVC()
    var popTestWindow: NSWindow?  // --pop test hook: hosts the popover view in a normal window
    var dash: DashWindowController?
    var stats: Stats = .zero
    let rightMenu = NSMenu()

    func applicationDidFinishLaunching(_ n: Notification) {
        loadBoardFonts()
        if let b = item.button { b.image = Lucide.image("zap", size: 16, template: true) }
        popover.behavior = .transient
        popover.contentSize = NSSize(width: 372, height: 580)
        popover.contentViewController = popVC
        popVC.onOpenDashboard = { [weak self] in self?.openDashboard() }
        popVC.onOpenEntity = { [weak self] p, w in self?.openDashboard(p, worktree: w) }
        popVC.onRefresh = { [weak self] in self?.refresh(true) }
        PriceBook.onChange = { [weak self] in self?.refresh(true) }
        OpenRouterClient.onChange = { [weak self] in self?.refresh(false) }
        if SMAppService.mainApp.status != .enabled { try? SMAppService.mainApp.register() }
        buildRightMenu()
        refresh(false)
        Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.refresh(false) }
        // board clock ticks every second — visible only while a surface is on screen
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            if self.popover.isShown { self.popVC.updateClock() }
            if let d = self.dash, d.window?.isVisible == true { d.updateClock() }
        }
        startLedgerWatch()
        NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            if self?.popover.isShown == true { self?.popover.performClose(nil) }
        }
        if CommandLine.arguments.contains("--show") {  // test hook: open dashboard at launch
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
                // optional first positional arg = project name to focus ("OrcaDash --show example-app")
                let proj = CommandLine.arguments.first { !$0.hasPrefix("-") && $0 != CommandLine.arguments[0] }
                self?.openDashboard(proj)
                if let t = CommandLine.arguments.first(where: { $0.hasPrefix("--tab=") }).flatMap({ Int($0.dropFirst(6)) }) {
                    self?.dash?.showTabForTest(t)
                }
            }
        }
        if CommandLine.arguments.contains("--realpop") {  // test hook: show the REAL NSPopover at launch
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
                guard let self = self else { return }
                self.popover.behavior = .applicationDefined  // stay open for capture
                NSApp.activate(ignoringOtherApps: true)
                self.item.button?.performClick(nil)
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                    FileHandle.standardError.write(Data("popover.isShown=\(self.popover.isShown)\n".utf8))
                }
            }
        }
        if CommandLine.arguments.contains("--pop") {  // test hook: render popover view in a plain window
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
                guard let self = self else { return }
                let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 372, height: 700),
                                 styleMask: [.titled, .closable], backing: .buffered, defer: false)
                w.title = "popover test"
                w.backgroundColor = .clear
                w.center()
                w.contentView = self.popVC.view
                w.makeKeyAndOrderFront(nil)
                NSApp.activate(ignoringOtherApps: true)
                self.popTestWindow = w
            }
        }
    }

    @objc func toggleLogin(_ sender: NSMenuItem?) {
        let s = SMAppService.mainApp
        if s.status == .enabled { try? s.unregister() } else { try? s.register() }
        buildRightMenu()
    }

    private var pendingDebounce: DispatchWorkItem?
    private func startLedgerWatch() {
        let home = NSHomeDirectory()
        let paths = [home + "/.pi/openrouter-workspace-cost", home + "/.pi/codemode-savings"] as NSArray
        let selfCB: FSEventStreamCallback = { _, infoPtr, _, _, _, _ in
            DispatchQueue.main.async {
                guard let infoPtr = infoPtr else { return }
                let me = Unmanaged<AppDelegate>.fromOpaque(infoPtr).takeUnretainedValue()
                me.pendingDebounce?.cancel()
                let w = DispatchWorkItem { [weak me] in me?.refresh(true) }
                me.pendingDebounce = w
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: w)
            }
        }
        var fseCtx = FSEventStreamContext(version: 0, info: Unmanaged.passRetained(self).toOpaque(),
                                          retain: nil, release: nil, copyDescription: nil)
        guard let stream = FSEventStreamCreate(kCFAllocatorDefault, selfCB, &fseCtx, paths,
                                               FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.2,
                                               FSEventStreamCreateFlags(kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagNoDefer)) else { return }
        FSEventStreamSetDispatchQueue(stream, DispatchQueue.main)
        FSEventStreamStart(stream)
    }

    @objc func openDashboard(_ project: String? = nil, worktree: String? = nil) {
        if dash == nil { dash = DashWindowController() }
        dash?.focus = project.map { ($0, worktree) }
        dash?.reload(stats); dash?.show(); popover.performClose(nil)
    }

    func buildRightMenu() {
        rightMenu.removeAllItems()
        let login = NSMenuItem(title: "Start at Login", action: #selector(toggleLogin(_:)), keyEquivalent: "")
        login.target = self; login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        let r = NSMenuItem(title: "Refresh now", action: #selector(refreshMenu), keyEquivalent: "r"); r.target = self
        let cp = NSMenuItem(title: "Copy Summary", action: #selector(copySummary), keyEquivalent: ""); cp.target = self
        let rel = NSMenuItem(title: "Relaunch", action: #selector(relaunchApp), keyEquivalent: ""); rel.target = self
        let q = NSMenuItem(title: "Quit OrcaDash", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"); q.target = NSApp
        rightMenu.addItem(login); rightMenu.addItem(r); rightMenu.addItem(cp); rightMenu.addItem(rel); rightMenu.addItem(q)
    }

    @objc func refreshMenu() { refresh(true) }

    @objc func copySummary() {
        let s = stats
        let day = String(ISO8601DateFormatter().string(from: Date()).prefix(10))
        let text = "OrcaDash \(day) — spend $\(String(format: "%.2f", s.total)), " +
            "saved $\(String(format: "%.2f", s.cacheSaved)), \(s.reqs) reqs, " +
            "\u{2191}\(s.totalIn) \u{26a1}\(s.totalCached) \u{2193}\(s.totalOut) tok"
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    @objc func relaunchApp() {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        task.arguments = ["-n", Bundle.main.bundleURL.path]
        try? task.run()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { NSApp.terminate(nil) }
    }

    func refresh(_ rebuild: Bool) {
        stats = compute()
        OpenRouterClient.refreshLifetime()
        popVC.reload(stats)
        if let d = dash, d.window?.isVisible == true { d.reload(stats) }
        if rebuild { buildRightMenu() }
    }

    @objc func togglePopover(_ sender: Any?) {
        if let e = NSApp.currentEvent, e.type == .rightMouseUp || e.modifierFlags.contains(.option) {
            item.menu = rightMenu
            item.button?.performClick(nil)
            item.menu = nil
            return
        }
        if popover.isShown { popover.performClose(nil) }
        else if let b = item.button { popover.show(relativeTo: b.bounds, of: b, preferredEdge: .minY) }
    }
}

if CommandLine.arguments.contains("--stdout") {  // headless check: print what compute() sees
    let s = compute()
    print("today=\(String(ISO8601DateFormatter().string(from: Date()).prefix(10)))")
    print("cost=$\(String(format: "%.4f", s.total)) reqs=\(s.reqs)")
    print("tokensIn=\(s.totalIn) tokensCached=\(s.totalCached) tokensOut=\(s.totalOut)")
    print("savedCache=$\(String(format: "%.4f", s.cacheSaved)) keptPct=\(s.keptPct)")
    _ = PriceBook.get()  // trigger background fetch
    for _ in 0..<100 where PriceBook.prices.isEmpty { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
    let s2 = compute()
    print("after price fetch: savedCache=$\(String(format: "%.4f", s2.cacheSaved)) priceCount=\(PriceBook.prices.count)")
    for mu in s2.models {
        let p = PriceBook.prices[mu.name]
        print("  model \(mu.name): cached=\(mu.use.cached) priceHit=\(p != nil)")
    }
    exit(0)
}

if CommandLine.arguments.contains("--selftest") {
    let vc = PopoverVC()
    let v = vc.view
    v.layoutSubtreeIfNeeded()
    print("popover fitting size:", v.fittingSize)
    for sub in (v.subviews[0] as? NSStackView)?.arrangedSubviews ?? [] {
        print("  outer item:", type(of: sub), "h=\(sub.frame.height)")
    }
    let s = compute()
    print("reqs=\(s.reqs) today=$\(String(format: "%.2f", s.total)) yesterday=$\(String(format: "%.2f", s.yesterday)) historyDays=\(s.history.count)")
    for h in s.history { print("\(h.date)\t$\(String(format: "%.2f", h.spend))\t$\(String(format: "%.2f", h.saved))\t\(h.reqs)") }
    exit(0)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
delegate.item.button?.action = #selector(AppDelegate.togglePopover(_:))
delegate.item.button?.target = delegate
delegate.buildRightMenu()
app.run()
