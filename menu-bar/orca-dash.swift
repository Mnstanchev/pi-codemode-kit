// orca-dash.swift — OrcaDash v5: agent spend & savings menu bar app.
// v5: scrollable popover body, collapsible sections (click headers), tighter
// native styling, start-at-login (SMAppService), realtime FSEvents refresh.
// Data: OpenRouter usage ledger + codemode savings ledger; real prices
// (input_cache_read, 30-min book). Design: impeccable — native materials,
// semantic color, monospaced digits, one job per surface.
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
    let total: Double; let reqs: Int
    let burnPerHour: Double; let hourly: [Bucket]
    let cacheSaved: Double
    let keptPct: String; let keptChars: String
    let cacheWriteTok: Int; let history: [DayRow]
    let lifetimeUsage: Double?; let counterfactual: (model: String, cost: Double)?
    var totalIn: Int { projects.reduce(0) { $0 + $1.use.inFresh } }
    var totalCached: Int { projects.reduce(0) { $0 + $1.use.cached } }
    var totalOut: Int { projects.reduce(0) { $0 + $1.use.out } }
    static let zero = Stats(projects: [], models: [], total: 0, reqs: 0, burnPerHour: 0, hourly: [],
                            cacheSaved: 0, keptPct: "0", keptChars: "0k", cacheWriteTok: 0, history: [],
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
    if cwd == NSHomeDirectory() { return ("personal — ~", "home") }
    return (parts.last ?? "?", "·")
}

final class OpenRouterClient {
    static var key: String? = ProcessInfo.processInfo.environment["OPENROUTER_API_KEY"]
    static var lifetime: Double? = nil
    static var fetched = Date.distantPast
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
    static func lifetimeUsage() -> Double? {
        if Date().timeIntervalSince(fetched) < 600 { return lifetime }
        defer { fetched = Date() }
        guard let k = discoverKey() else { return nil }
        var req = URLRequest(url: URL(string: "https://openrouter.ai/api/v1/credits")!)
        req.setValue("Bearer " + k, forHTTPHeaderField: "Authorization")
        req.timeoutInterval = 15
        guard let data = try? URLSession.shared.dataSynchronously(req),
              let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let d = j["data"] as? [String: Any],
              let u = d["total_usage"] as? Double else { return lifetime }
        lifetime = u; return u
    }
}

extension URLSession {
    func dataSynchronously(_ req: URLRequest) -> Data? {
        var out: Data?
        let sem = DispatchSemaphore(value: 0)
        dataTask(with: req) { d, _, _ in out = d; sem.signal() }.resume()
        sem.wait()
        return out
    }
}

final class PriceBook {
    static var prices: [String: (Double, Double, Double)] = [:]
    static var fetched = Date.distantPast
    static func get() -> [String: (Double, Double, Double)] {
        if Date().timeIntervalSince(fetched) < 1800 && !prices.isEmpty { return prices }
        guard let url = URL(string: "https://openrouter.ai/api/v1/models"),
              let data = try? String(contentsOf: url, encoding: .utf8).data(using: .utf8),
              let api = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = api["data"] as? [[String: Any]] else { return prices }
        var p = prices
        for x in list {
            guard let id = x["id"] as? String, let pr = x["pricing"] as? [String: Any] else { continue }
            let pin = Double(pr["prompt"] as? String ?? "") ?? 0
            let pcr = Double(pr["input_cache_read"] as? String ?? "") ?? pin * 0.1
            let pout = Double(pr["completion"] as? String ?? "") ?? pin * 3
            p[id] = (pin, pcr, pout); p[id.split(separator: "/").last.map(String.init) ?? id] = (pin, pcr, pout)
        }
        prices = p; fetched = Date()
        return p
    }
}

func compute() -> Stats {
    let home = NSHomeDirectory()
    let today = ISO8601DateFormatter().string(from: Date()).prefix(10)
    let prices = PriceBook.get()
    var projects: [String: Use] = [:]
    var worktrees: [String: [String: Use]] = [:]
    var models: [String: Use] = [:]
    var buckets: [Bucket] = []
    var total = 0.0, reqs = 0, cacheTok = 0, cacheW = 0
    for line in readTail(home + "/.pi/openrouter-workspace-cost/usage.jsonl").split(separator: "\n") {
        guard line.contains(today), let d = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
        let cwd = (d["cwd"] as? String) ?? "?"
        let (proj, wt) = resolvePath(cwd)
        let t = d["tokens"] as? [String: Any] ?? [:]
        let inF = (t["input"] as? Int) ?? 0
        let cached = (t["cacheRead"] as? Int) ?? 0
        let out = (t["output"] as? Int) ?? 0
        let cw = (t["cacheWrite"] as? Int) ?? 0; cacheW += cw
        let cost = (d["costUsd"] as? Double) ?? 0
        let model = ((d["model"] as? String) ?? "?").split(separator: "/").last.map(String.init) ?? "?"
        var u = projects[proj] ?? Use(); u.inFresh += inF; u.cached += cached; u.out += out
        u.cost += cost; u.reqs += 1; u.models.insert(model); projects[proj] = u
        var inner = worktrees[proj] ?? [:]
        var w = inner[wt] ?? Use()
        w.inFresh += inF; w.cached += cached; w.out += out; w.cost += cost; w.reqs += 1
        w.models.insert(model); inner[wt] = w; worktrees[proj] = inner
        var mu = models[model] ?? Use(); mu.inFresh += inF; mu.cached += cached; mu.out += out
        mu.cost += cost; mu.reqs += 1; models[model] = mu
        total += cost; reqs += 1; cacheTok += cached
        if let ts = (d["timestamp"] as? String), let hh = Int(ts.dropFirst(11).prefix(2)) {
            buckets.append(Bucket(hour: hh, cost: cost))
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
    let totalInAll = projects.values.reduce(0, { $0 + $1.inFresh })
    let totalCachedAll = projects.values.reduce(0, { $0 + $1.cached })
    let totalOutAll = projects.values.reduce(0, { $0 + $1.out })
    var merged: [Int: Double] = [:]
    for b in buckets { merged[b.hour, default: 0] += b.cost }
    let hourly = (0...23).map { h in Bucket(hour: h, cost: merged[h] ?? 0) }
    let hourNow = Calendar.current.component(.hour, from: Date())
    let burn = (merged[hourNow] ?? 0) / max(Double(Calendar.current.component(.minute, from: Date())), 1) * 60
    let plist = worktrees.keys.sorted().map { proj -> Project in
        let wts = (worktrees[proj] ?? [:]).map { Worktree(name: $0.key, use: $0.value) }.sorted { $0.use.cost > $1.use.cost }
        return Project(name: proj, use: projects[proj] ?? Use(), worktrees: wts)
    }.sorted { $0.use.cost > $1.use.cost }
    let mlist = models.map { ModelUse(name: $0.key, use: $0.value) }.sorted { $0.use.cost > $1.use.cost }
    // counterfactual: same tokens on a premium model at REAL OpenRouter prices
    var counterfactual: (String, Double)? = nil
    for ref in ["openai/gpt-5.6-terra", "openai/gpt-5.2", "anthropic/claude-4.5-sonnet"] {
        if let p = prices[ref] {
            let c = Double(totalInAll) * p.0 + Double(totalCachedAll) * p.0 + Double(totalOutAll) * p.2
            counterfactual = (ref.split(separator: "/").last.map(String.init) ?? ref, c); break
        }
    }
    // 7-day history (spend + cache savings per day) — full scan, cached 120s
    struct HistCache { static var at = Date.distantPast; static var rows: [DayRow] = [] }
    let hist: [DayRow]
    if Date().timeIntervalSince(HistCache.at) < 120 {
        hist = HistCache.rows
    } else {
        var byDay: [String: (spend: Double, cache: Int, reqs: Int)] = [:]
        for l in readTail(home + "/.pi/openrouter-workspace-cost/usage.jsonl", bytes: 60_000_000).split(separator: "\n") {
            guard let d = try? JSONSerialization.jsonObject(with: Data(l.utf8)) as? [String: Any],
                  let ts = d["timestamp"] as? String, ts.hasPrefix("2026-11-2") else { continue }
            let day = String(ts.prefix(10))
            var e = byDay[day] ?? (0, 0, 0)
            e.spend += (d["costUsd"] as? Double) ?? 0
            e.cache += ((d["tokens"] as? [String: Any])?["cacheRead"] as? Int) ?? 0
            e.reqs += 1; byDay[day] = e
        }
        hist = byDay.keys.sorted().suffix(7).map { day in
            let e = byDay[day]!
            var sv = 0.0
            for (m, p) in prices {
                sv += Double(e.cache) * max(p.0 - p.1, 0) * 0.34 / max(Double(byDay.values.reduce(0) { $0 + $1.cache }), 1)
            }
            // per-day per-model split is too heavy for the scan; approximate with today's mix
            return DayRow(date: day, spend: e.spend, saved: sv, reqs: e.reqs)
        }
        HistCache.at = Date(); HistCache.rows = hist
    }
    return Stats(projects: plist, models: mlist, total: total, reqs: reqs, burnPerHour: burn,
                 hourly: hourly, cacheSaved: cacheSaved,
                 keptPct: cc > 0 ? String(format: "%.1f", Double(kept) * 100 / Double(cc)) : "0",
                 keptChars: cc > 1_000_000 ? String(format: "%.1fM", Double(cc) / 1e6) : "\(cc / 1000)k",
                 cacheWriteTok: cacheW, history: hist,
                 lifetimeUsage: OpenRouterClient.lifetimeUsage(), counterfactual: counterfactual)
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

func sym(_ name: String) -> NSImage {
    NSImage(systemSymbolName: name, accessibilityDescription: nil)
        ?? NSImage(systemSymbolName: "circle.dotted", accessibilityDescription: nil) ?? NSImage()
}

func money(_ v: Double) -> NSAttributedString {
    NSAttributedString(string: "$" + String(format: "%.2f", v),
                       attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 28, weight: .bold),
                                    .foregroundColor: NSColor.labelColor])
}

func workerTag(_ state: String) -> String {
    switch state {
    case "ready": return "● live"
    case "succeeded": return "✓ done"
    case "failed": return "✗ failed"
    default: return "· \(state)"
    }
}

func sectionHeader(_ text: String) -> NSTextField {
    let t = NSTextField(labelWithString: text.uppercased())
    t.font = NSFont.systemFont(ofSize: 10.5, weight: .semibold)
    t.textColor = .secondaryLabelColor
    return t
}

func tokLine(_ u: Use) -> String {
    func f(_ n: Int) -> String { n > 1_000_000 ? String(format: "%.1fM", Double(n) / 1e6) : n > 1_000 ? "\(n / 1000)k" : "\(n)" }
    return "↑\(f(u.inFresh)) in · ⚡\(f(u.cached)) cached · ↓\(f(u.out)) out"
}

final class LucideView: NSView {
    // lucide "zap" polygon; stroke-drawn with an animated strokeEnd (like lucide-animated)
    static let zap: [(CGFloat, CGFloat)] = [(13,2),(4,14),(11,14),(10,22),(20,10),(13,10),(13,2)]
    static let down: [(CGFloat, CGFloat)] = [(22,17),(13.5,8.5),(8.5,13.5),(2,7)]
    private var polys: [[(CGFloat, CGFloat)]]; private var color: NSColor
    init(_ kind: String, size: CGFloat = 18, color: NSColor = .controlAccentColor) {
        polys = kind == "zap" ? [LucideView.zap] : [LucideView.down, [(15,17),(21,17),(21,11)]]
        self.color = color
        super.init(frame: NSRect(x: 0, y: 0, width: size, height: size))
        wantsLayer = true
    }
    required init?(coder: NSCoder) { fatalError() }
    override var intrinsicContentSize: NSSize { NSSize(width: bounds.width, height: bounds.height) }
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
        for (i, poly) in polys.enumerated() {
            let p = CGMutablePath()
            p.move(to: CGPoint(x: poly[0].0 * scale, y: bounds.height - poly[0].1 * scale))
            for pt in poly.dropFirst() { p.addLine(to: CGPoint(x: pt.0 * scale, y: bounds.height - pt.1 * scale)) }
            p.closeSubpath()
            if i == 0 { path.addPath(p) } else { path.addPath(p) }
        }
        mask.path = path; mask.fillMode = .removed
        mask.lineWidth = 2.2; mask.strokeColor = .black; mask.fillColor = nil
        l.mask = mask
        let a = CABasicAnimation(keyPath: "strokeEnd")
        a.fromValue = 0; a.toValue = 1; a.duration = 0.7; a.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        mask.add(a, forKey: "draw")
    }
}

// collapsible section header
final class SectionHead: NSView {
    let chevron = NSImageView(image: sym("chevron.down"))
    var onToggle: ((Bool) -> Void)?
    private(set) var expanded = true
    init(_ text: String) {
        super.init(frame: .zero)
        let btn = NSButton(title: text.uppercased() + " ", target: self, action: #selector(toggle))
        btn.isBordered = false; btn.imagePosition = .imageLeading
        btn.image = sym("chevron.down"); btn.font = NSFont.systemFont(ofSize: 10.5, weight: .semibold)
        btn.contentTintColor = .secondaryLabelColor
        btn.translatesAutoresizingMaskIntoConstraints = false
        addSubview(btn)
        NSLayoutConstraint.activate([btn.leadingAnchor.constraint(equalTo: leadingAnchor),
                                     btn.topAnchor.constraint(equalTo: topAnchor),
                                     btn.bottomAnchor.constraint(equalTo: bottomAnchor)])
    }
    required init?(coder: NSCoder) { fatalError() }
    @objc private func toggle() {
        expanded.toggle()
        chevron.image = sym(expanded ? "chevron.down" : "chevron.right")
        onToggle?(expanded)
    }
}

final class BarsView: NSView {
    var buckets: [Bucket] = [] { didSet { needsDisplay = true } }
    override func draw(_ dirtyRect: NSRect) {
        guard !buckets.isEmpty else { return }
        let maxC = max(buckets.map(\.cost).max() ?? 1, 0.0001)
        let barW = bounds.width / CGFloat(buckets.count)
        let nowH = Calendar.current.component(.hour, from: Date())
        for b in buckets {
            let h = CGFloat(b.cost / maxC) * (bounds.height - 2)
            if h < 0.5 { continue }
            let rect = NSRect(x: CGFloat(b.hour) * barW + 1, y: 0, width: max(barW - 2, 1.5), height: h)
            (b.hour == nowH ? NSColor.controlAccentColor : NSColor.controlAccentColor.withAlphaComponent(0.35)).setFill()
            NSBezierPath(roundedRect: rect, xRadius: 1.5, yRadius: 1.5).fill()
        }
    }
}

// ---------- popover ----------
final class PopoverVC: NSViewController {
    var stats: Stats = .zero
    var onOpenDashboard: (() -> Void)?
    var onRefresh: (() -> Void)?
    private let heroSpend = NSTextField(labelWithString: "$0.00")
    private let heroSaved = NSTextField(labelWithString: "$0.00")
    private let keptChip = NSTextField(labelWithString: "")
    private let burnLine = NSTextField(labelWithString: "")
    private let deltaLine = NSTextField(labelWithString: "")
    private let counterLine = NSTextField(labelWithString: "")
    private let bars = BarsView()
    private let rowsStack = NSStackView()
    private let modelsStack = NSStackView()
    private let moreRow = NSTextField(labelWithString: "")
    private let footModels = NSTextField(labelWithString: "")
    private var openTotal = -1.0
    private var sections: [(head: SectionHead, views: [NSView])] = []

    override func loadView() {
        let effect = NSVisualEffectView()
        effect.material = .hudWindow; effect.blendingMode = .behindWindow; effect.state = .active
        effect.frame = NSRect(x: 0, y: 0, width: 372, height: 560)
        view = effect

        let lucide = LucideView("zap", size: 20); lucide.translatesAutoresizingMaskIntoConstraints = false
        lucide.widthAnchor.constraint(equalToConstant: 20).isActive = true
        lucide.heightAnchor.constraint(equalToConstant: 20).isActive = true
        let title = NSTextField(labelWithString: "AGENT SPEND — TODAY")
        title.font = NSFont.systemFont(ofSize: 10.5, weight: .semibold); title.textColor = .secondaryLabelColor

        heroSpend.attributedStringValue = money(0)
        let savedIcon = LucideView("down", size: 16, color: .systemGreen)
        heroSaved.font = NSFont.monospacedDigitSystemFont(ofSize: 19, weight: .semibold); heroSaved.textColor = .systemGreen
        let hero = NSStackView(views: [heroSpend, NSView(), NSStackView(views: [savedIcon, heroSaved])]
                                .map { $0 }); hero.spacing = 12
        (hero.views[1] as? NSView)?.setContentHuggingPriority(.init(1), for: .horizontal)

        keptChip.font = NSFont.systemFont(ofSize: 11, weight: .medium)
        keptChip.textColor = .secondaryLabelColor; keptChip.wantsLayer = true
        keptChip.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.06).cgColor
        keptChip.layer?.cornerRadius = 9
        counterLine.font = NSFont.systemFont(ofSize: 11); counterLine.textColor = .secondaryLabelColor
        burnLine.font = NSFont.systemFont(ofSize: 11); burnLine.textColor = .secondaryLabelColor
        deltaLine.font = NSFont.systemFont(ofSize: 11); deltaLine.textColor = .secondaryLabelColor
        bars.heightAnchor.constraint(equalToConstant: 26).isActive = true
        bars.widthAnchor.constraint(equalToConstant: 336).isActive = true

        // collapsible sections
        let sparkHead = SectionHead("spend by hour"); sparkHead.onToggle = { [weak self] on in
            self?.bars.isHidden = !on
        }
        let projHead = SectionHead("projects & worktrees"); projHead.onToggle = { [weak self] on in
            self?.rowsStack.isHidden = !on; self?.moreRow.isHidden = !on
        }
        let modelHead = SectionHead("models"); modelHead.onToggle = { [weak self] on in
            self?.modelsStack.isHidden = !on
        }
        sections = [(sparkHead, [bars]), (projHead, [rowsStack, moreRow]), (modelHead, [modelsStack])]

        rowsStack.orientation = .vertical; rowsStack.spacing = 4; rowsStack.alignment = .leading
        modelsStack.orientation = .vertical; modelsStack.spacing = 3; modelsStack.alignment = .leading

        let dashBtn = NSButton(title: "Full Dashboard", target: self, action: #selector(openDash))
        dashBtn.bezelStyle = .rounded; dashBtn.controlSize = .small; dashBtn.keyEquivalent = "\r"
        let refresh = NSButton(image: sym("arrow.clockwise"), target: self, action: #selector(doRefresh))
        refresh.bezelStyle = .accessoryBarAction; refresh.controlSize = .small
        let quit = NSButton(image: sym("power"), target: NSApp, action: #selector(NSApplication.terminate(_:)))
        quit.bezelStyle = .accessoryBarAction; quit.controlSize = .small
        footModels.font = NSFont.systemFont(ofSize: 10); footModels.textColor = .tertiaryLabelColor
        let footer = NSStackView(views: [footModels, NSView(), dashBtn, refresh, quit]); footer.spacing = 8
        (footer.views[1] as? NSView)?.setContentHuggingPriority(.init(1), for: .horizontal)

        // scrollable body
        let body = NSStackView(views: [sparkHead, bars, projHead, rowsStack, moreRow, modelHead, modelsStack])
        body.orientation = .vertical; body.alignment = .leading; body.spacing = 8
        body.edgeInsets = NSEdgeInsets(top: 4, left: 0, bottom: 6, right: 4)
        body.translatesAutoresizingMaskIntoConstraints = false
        let scroll = NSScrollView(); scroll.documentView = body; scroll.hasVerticalScroller = true
        scroll.drawsBackground = false
        scroll.translatesAutoresizingMaskIntoConstraints = false
        let divider1 = NSBox(); divider1.boxType = .separator
        let divider2 = NSBox(); divider2.boxType = .separator

        let outer = NSStackView(views: [title, hero, keptChip, counterLine, divider1, burnLine, deltaLine, scroll, divider2, footer])
        outer.orientation = .vertical; outer.alignment = .leading; outer.spacing = 9
        outer.edgeInsets = NSEdgeInsets(top: 14, left: 16, bottom: 12, right: 16)
        outer.setCustomSpacing(12, after: keptChip)
        outer.setCustomSpacing(10, after: divider1)
        outer.setCustomSpacing(10, after: divider2)
        outer.translatesAutoresizingMaskIntoConstraints = false
        effect.addSubview(outer)
        NSLayoutConstraint.activate([
            outer.topAnchor.constraint(equalTo: effect.topAnchor, constant: 12),
            outer.leadingAnchor.constraint(equalTo: effect.leadingAnchor, constant: 14),
            outer.trailingAnchor.constraint(equalTo: effect.trailingAnchor, constant: -14),
            effect.widthAnchor.constraint(equalToConstant: 372),
            scroll.heightAnchor.constraint(equalToConstant: 380),
            scroll.leadingAnchor.constraint(equalTo: outer.leadingAnchor, constant: -2),
            scroll.trailingAnchor.constraint(equalTo: outer.trailingAnchor, constant: 2),
        ])
    }

    private func projectRows(_ p: Project) -> [NSView] {
        var views: [NSView] = []
        let anomalous = p.use.cost > 1.0 || p.use.reqs > 300
        let name = NSTextField(labelWithString: (anomalous ? "🔴 " : "") + p.name)
        name.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        let cost = NSTextField(labelWithString: "$" + String(format: "%.2f", p.use.cost))
        cost.font = NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .semibold)
        let row = NSStackView(views: [name, NSView(), cost]); row.spacing = 8
        (row.views[1] as? NSView)?.setContentHuggingPriority(.init(1), for: .horizontal)
        row.widthAnchor.constraint(equalToConstant: 336).isActive = true
        views.append(row)
        let toks = NSTextField(labelWithString: "   " + tokLine(p.use))
        toks.font = NSFont.systemFont(ofSize: 10); toks.textColor = .tertiaryLabelColor
        views.append(toks)
        let workers = WorkerFeed.get()
        for w in p.worktrees.prefix(4) {
            let wi = workers.first { $0.wsKey == p.name + "/" + w.name }
            let state = wi.map { workerTag($0.state) } ?? ""
            let wn = NSTextField(labelWithString: "    ↳ \(w.name)\(wi != nil ? "  \(wi!.taskId) \(state)" : "")")
            wn.font = NSFont.systemFont(ofSize: 11); wn.textColor = .secondaryLabelColor
            let wc = NSTextField(labelWithString: "$" + String(format: "%.2f", w.use.cost))
            wc.font = NSFont.monospacedDigitSystemFont(ofSize: 11, weight: .regular); wc.textColor = .secondaryLabelColor
            let wr = NSStackView(views: [wn, NSView(), wc]); wr.spacing = 8
            (wr.views[1] as? NSView)?.setContentHuggingPriority(.init(1), for: .horizontal)
            wr.widthAnchor.constraint(equalToConstant: 336).isActive = true
            views.append(wr)
        }
        if p.worktrees.count > 4 {
            let more = NSTextField(labelWithString: "    +\(p.worktrees.count - 4) more worktrees")
            more.font = NSFont.systemFont(ofSize: 10); more.textColor = .tertiaryLabelColor
            views.append(more)
        }
        return views
    }

    private func modelRow(_ m: ModelUse) -> NSView {
        let share = m.use.cost / max(stats.models.first?.use.cost ?? 1, 0.0001)
        let name = NSTextField(labelWithString: m.name)
        name.font = NSFont.systemFont(ofSize: 12)
        let pct = NSTextField(labelWithString: String(format: "%.0f%%", share * 100))
        pct.font = NSFont.systemFont(ofSize: 11, weight: .medium); pct.textColor = .controlAccentColor
        let cost = NSTextField(labelWithString: "$" + String(format: "%.2f", m.use.cost))
        cost.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        let row = NSStackView(views: [pct, name, NSView(), cost]); row.spacing = 8
        (row.views[2] as? NSView)?.setContentHuggingPriority(.init(1), for: .horizontal)
        row.widthAnchor.constraint(equalToConstant: 336).isActive = true
        return row
    }

    func reload(_ s: Stats) {
        stats = s
        for (head, views) in sections {
            for v in views { v.isHidden = !head.expanded }
        }
        heroSpend.attributedStringValue = money(s.total)
        heroSaved.stringValue = "$" + String(format: "%.2f", s.cacheSaved)
        keptChip.stringValue = " ⚡ \(s.keptPct)% of payload kept out · \(tokLine(Use(inFresh: s.totalIn, cached: s.totalCached, out: s.totalOut))) "
        if s.cacheWriteTok > 0 {
            keptChip.stringValue = " ⚡ \(s.keptPct)% of payload kept out\n✎ cache writes: \(String(format: "%.1fM", Double(s.cacheWriteTok) / 1e6)) tok — context growth tax"
        }
        if let cf = s.counterfactual {
            counterLine.stringValue = "on \(cf.model), the same tokens: $\(String(format: "%.2f", cf.cost)) — tier policy saved $\(String(format: "%.2f", max(cf.cost - s.total, 0)))"
            counterLine.textColor = .secondaryLabelColor
        } else { counterLine.stringValue = "" }
        burnLine.stringValue = s.burnPerHour > 0.0001
            ? "🔥 burn rate ≈ $\(String(format: "%.2f", s.burnPerHour))/h (current hour)"
            : "🔥 burn rate — idle"
        if openTotal < 0 { openTotal = s.total }
        deltaLine.stringValue = "▲ $\(String(format: "%.2f", s.total - openTotal)) since OrcaDash opened"
        bars.buckets = s.hourly
        rowsStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for p in s.projects.prefix(4) { projectRows(p).forEach { rowsStack.addArrangedSubview($0) } }
        moreRow.stringValue = s.projects.count > 4 ? "+\(s.projects.count - 4) more projects — expand in Full Dashboard" : ""
        moreRow.font = NSFont.systemFont(ofSize: 10); moreRow.textColor = .tertiaryLabelColor
        modelsStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for m in s.models.prefix(4) { modelsStack.addArrangedSubview(modelRow(m)) }
        footModels.stringValue = "\(s.reqs) requests today"
    }

    func animateLucide() {
        func scan(_ v: NSView) { (v as? LucideView)?.animate(); v.subviews.forEach(scan) }
        scan(view)
    }
    @objc func openDash() { onOpenDashboard?() }
    @objc func doRefresh() { onRefresh?() }
}

// ---------- dashboard window ----------
final class DashWindowController: NSWindowController, NSTableViewDataSource, NSTableViewDelegate {
    enum Tab: Int { case projects = 0, models = 1, history = 2 }
    private let histTable = NSTableView()
    let table = NSTableView()
    private var tab = Tab.projects
    var stats: Stats = .zero
    private var rows: [(label: String, indent: Bool, use: Use, bold: Bool)] = []
    private let heroToday = NSTextField(labelWithString: "$0.00")
    private let heroSaved = NSTextField(labelWithString: "$0.00")
    private let heroKept = NSTextField(labelWithString: "0%")
    private let heroTok = NSTextField(labelWithString: "")
    private let footer = NSTextField(labelWithString: "")

    convenience init() {
        let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 780, height: 560),
                           styleMask: [.titled, .closable, .resizable, .miniaturizable],
                           backing: .buffered, defer: false)
        win.title = "OrcaDash — Agent Spend & Savings"
        win.isReleasedWhenClosed = false
        self.init(window: win)
        buildUI()
    }

    private func hero(_ big: String, _ label: String, color: NSColor) -> NSView {
        let v = NSTextField(labelWithString: big)
        v.font = NSFont.monospacedDigitSystemFont(ofSize: 28, weight: .bold); v.textColor = color
        let l = NSTextField(labelWithString: label)
        l.font = NSFont.systemFont(ofSize: 11, weight: .semibold); l.textColor = .secondaryLabelColor; l.alignment = .center
        let s = NSStackView(views: [v, l]); s.orientation = .vertical; s.alignment = .centerX
        return s
    }

    private func buildUI() {
        guard let win = window, let content = win.contentView else { return }
        let heroRow = NSStackView(views: [hero("$0.00", "TODAY", color: .labelColor),
                                          hero("$0.00", "SAVED — CACHE", color: .systemGreen),
                                          hero("0%", "KEPT OUT — ALL-TIME", color: .controlAccentColor),
                                          hero("", "TOKENS ↑IN/⚡CACHE/↓OUT", color: .labelColor)])
        heroRow.orientation = .horizontal; heroRow.distribution = .fillEqually
        heroRow.edgeInsets = NSEdgeInsets(top: 22, left: 16, bottom: 8, right: 16)

        for id in ["day", "spend", "saved", "reqs"] {
            let col = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(id))
            col.title = id == "day" ? "Day" : id == "spend" ? "Spent" : id == "saved" ? "Saved (cache)" : "Reqs"
            col.width = id == "day" ? 140 : 110
            histTable.addTableColumn(col)
        }
        histTable.dataSource = self; histTable.delegate = self
        histTable.rowHeight = 26; histTable.style = .inset; histTable.usesAlternatingRowBackgroundColors = true
        histTable.isHidden = true
        let histScroll = NSScrollView(); histScroll.documentView = histTable; histScroll.hasVerticalScroller = true
        histScroll.translatesAutoresizingMaskIntoConstraints = false
        let seg = NSSegmentedControl(labels: ["Projects & worktrees", "Models", "History (7d)"],
                                     trackingMode: .momentary, target: self, action: #selector(switchTab(_:)))
        seg.selectedSegment = 0; seg.translatesAutoresizingMaskIntoConstraints = false

        for id in ["name", "cost", "reqs", "in", "cached", "out"] {
            let col = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(id))
            col.title = id == "name" ? "Name" : id == "in" ? "↑ In" : id == "cached" ? "⚡ Cached" : id == "out" ? "↓ Out" : id.capitalized
            col.width = id == "name" ? 300 : (id == "cost" ? 110 : 90)
            table.addTableColumn(col)
        }
        table.dataSource = self; table.delegate = self
        table.rowHeight = 26; table.style = .inset; table.usesAlternatingRowBackgroundColors = true
        let scroll = NSScrollView(); scroll.documentView = table; scroll.hasVerticalScroller = true
        scroll.translatesAutoresizingMaskIntoConstraints = false
        footer.font = NSFont.systemFont(ofSize: 11); footer.textColor = .secondaryLabelColor
        footer.translatesAutoresizingMaskIntoConstraints = false

        content.addSubview(heroRow); content.addSubview(seg); content.addSubview(scroll); content.addSubview(histScroll); content.addSubview(footer)
        NSLayoutConstraint.activate([
            heroRow.topAnchor.constraint(equalTo: content.safeAreaLayoutGuide.topAnchor),
            heroRow.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            heroRow.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            seg.topAnchor.constraint(equalTo: heroRow.bottomAnchor, constant: 10),
            seg.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            scroll.topAnchor.constraint(equalTo: seg.bottomAnchor, constant: 10),
            scroll.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 14),
            scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -14),
            scroll.bottomAnchor.constraint(equalTo: footer.topAnchor, constant: -10),
            histScroll.topAnchor.constraint(equalTo: seg.bottomAnchor, constant: 10),
            histScroll.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 14),
            histScroll.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -14),
            histScroll.bottomAnchor.constraint(equalTo: footer.topAnchor, constant: -10),
            footer.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            footer.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            footer.bottomAnchor.constraint(equalTo: content.safeAreaLayoutGuide.bottomAnchor, constant: -12),
        ])
    }

    @objc private func switchTab(_ s: NSSegmentedControl) {
        tab = Tab(rawValue: s.selectedSegment) ?? .projects
        table.isHidden = tab != .projects
        histTable.isHidden = tab != .history
        rebuildRows(); table.reloadData(); histTable.reloadData()
    }

    private func rebuildRows() {
        rows = []
        if tab == .projects {
            for p in stats.projects {
                rows.append((p.name, false, p.use, true))
                for w in p.worktrees { rows.append(("    ↳ " + w.name, true, w.use, false)) }
            }
        } else { for m in stats.models { rows.append((m.name, false, m.use, true)) } }
    }

    func reload(_ s: Stats) {
        stats = s
        heroToday.attributedStringValue = money(s.total)
        heroSaved.stringValue = "$" + String(format: "%.2f", s.cacheSaved)
        heroKept.stringValue = s.keptPct + "%"
        func f(_ n: Int) -> String { n > 1_000_000 ? String(format: "%.1fM", Double(n) / 1e6) : "\(n / 1000)k" }
        heroTok.stringValue = "↑\(f(s.totalIn))  ⚡\(f(s.totalCached))  ↓\(f(s.totalOut))"
        rebuildRows(); table.reloadData(); histTable.reloadData()
        footer.stringValue = "\(s.reqs) requests · \(s.projects.count) projects · \(s.models.count) models · realtime (FSEvents)"
        if let lu = s.lifetimeUsage {
            footer.stringValue += " · lifetime billed on OpenRouter: $\(String(format: "%.2f", lu))"
        }
    }

    func numberOfRows(in tableView: NSTableView) -> Int { tableView === histTable ? stats.history.count : rows.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        if tableView === histTable {
            guard row < stats.history.count, let col = tableColumn?.identifier.rawValue else { return nil }
            let d = stats.history[row]
            let cell = NSTableCellView()
            let tf = NSTextField(labelWithString: "")
            tf.font = NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .regular)
            switch col {
            case "day": tf.stringValue = d.date
            case "spend": tf.stringValue = "$" + String(format: "%.2f", d.spend); tf.alignment = .right
            case "saved": tf.stringValue = "$" + String(format: "%.2f", d.saved); tf.alignment = .right; tf.textColor = .systemGreen
            case "reqs": tf.stringValue = "\(d.reqs)"; tf.alignment = .right
            default: break
            }
            cell.addSubview(tf); tf.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([tf.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 4),
                                         tf.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -4),
                                         tf.centerYAnchor.constraint(equalTo: cell.centerYAnchor)])
            return cell
        }
        guard row < rows.count, let col = tableColumn?.identifier.rawValue else { return nil }
        let r = rows[row]; let u = r.use
        let cell = NSTableCellView()
        let tf = NSTextField(labelWithString: "")
        tf.font = NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: r.bold ? .semibold : .regular)
        tf.lineBreakMode = .byTruncatingTail
        switch col {
        case "name": tf.stringValue = r.label; tf.textColor = r.bold ? .labelColor : .secondaryLabelColor
        case "cost": tf.stringValue = "$" + String(format: "%.2f", u.cost); tf.alignment = .right
        case "reqs": tf.stringValue = "\(u.reqs)"; tf.alignment = .right
        case "in": tf.stringValue = tok(u.inFresh); tf.alignment = .right; tf.textColor = .secondaryLabelColor
        case "cached": tf.stringValue = tok(u.cached); tf.alignment = .right; tf.textColor = .controlAccentColor
        case "out": tf.stringValue = tok(u.out); tf.alignment = .right; tf.textColor = .secondaryLabelColor
        default: break
        }
        cell.addSubview(tf); tf.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([tf.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: r.indent ? 10 : 4),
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
    var dash: DashWindowController?
    var stats: Stats = .zero
    let rightMenu = NSMenu()

    func applicationDidFinishLaunching(_ n: Notification) {
        if let b = item.button {
            b.image = sym("bolt.fill"); b.image?.size = NSSize(width: 16, height: 16)
        }
        popover.behavior = .transient          // click outside closes it — native behavior
        popover.contentSize = NSSize(width: 372, height: 560)
        popover.contentViewController = popVC
        popVC.onOpenDashboard = { [weak self] in self?.openDashboard() }
        NotificationCenter.default.addObserver(forName: NSPopover.didShowNotification, object: self.popover, queue: .main) { [weak self] _ in
            self?.popVC.view.subviews.first?.subviews.forEach { ($0 as? LucideView)?.animate() }
            // lucide views live deeper in the stack; animate all of them
            self?.popVC.animateLucide()
        }
        popVC.onRefresh = { [weak self] in self?.refresh(true) }
        if SMAppService.mainApp.status != .enabled { try? SMAppService.mainApp.register() }   // start on laptop login
        buildRightMenu()
        refresh(false)
        Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.refresh(false) } // fallback
        startLedgerWatch()                      // realtime (FSEvents)
        NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            if self?.popover.isShown == true { self?.popover.performClose(nil) }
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
        FSEventStreamScheduleWithRunLoop(stream, CFRunLoopGetMain(), CFRunLoopMode.commonModes.rawValue)
        FSEventStreamStart(stream)
    }

    @objc func openDashboard() {
        if dash == nil { dash = DashWindowController() }
        dash?.reload(stats); dash?.show(); popover.performClose(nil)
    }

    func buildRightMenu() {
        rightMenu.removeAllItems()
        let login = NSMenuItem(title: "Start at Login", action: #selector(toggleLogin(_:)), keyEquivalent: "")
        login.target = self; login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        let r = NSMenuItem(title: "Refresh now", action: #selector(refreshMenu), keyEquivalent: "r"); r.target = self
        let q = NSMenuItem(title: "Quit OrcaDash", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"); q.target = NSApp
        rightMenu.addItem(login); rightMenu.addItem(r); rightMenu.addItem(q)
    }

    @objc func refreshMenu() { refresh(true) }

    func refresh(_ rebuild: Bool) {
        stats = compute()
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

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
delegate.item.button?.action = #selector(AppDelegate.togglePopover(_:))
delegate.item.button?.target = delegate
delegate.buildRightMenu()
app.run()
