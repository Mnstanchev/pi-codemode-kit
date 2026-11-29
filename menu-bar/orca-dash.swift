// orca-dash.swift — macOS menu bar app: live agent-spend dashboard.
// Bar title: ⚡$<today>. Click: per-workspace cost, models, worktrees, savings.
// Data: the kit's append-only ledgers (openrouter usage + codemode savings),
// re-read every 60s; today's rows come from the file tail (append-only guarantee).
// Build: see build.sh — LSUIElement app, no Dock icon. MIT.
import AppKit

struct Ws { let name: String; let cost: Double; let reqs: Int; let models: String; let cwds: Set<String> }
struct Stats { let total: Double; let reqs: Int; let cacheTok: Int; let cacheSaved: Double; let keptPct: String; let keptChars: String; let per: [Ws] }

func readTail(_ path: String, bytes: Int = 4_000_000) -> String {
    // mmap, not FileHandle: a FileHandle close/retain trap killed the app at
    // launch (orca-dash .ips, 2026-11-29). Mapped data slicing is cheap and
    // never touches the whole file.
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path), options: .alwaysMapped) else { return "" }
    return String(decoding: data.suffix(bytes), as: UTF8.self)
}

func compute() -> Stats {
    let home = NSHomeDirectory()
    let today = ISO8601DateFormatter().string(from: Date()).prefix(10)
    var per: [String: (cost: Double, reqs: Int, cache: Int, models: Set<String>, cwds: Set<String>)] = [:]
    var total = 0.0, reqs = 0, cacheTok = 0
    for line in readTail(home + "/.pi/openrouter-workspace-cost/usage.jsonl").split(separator: "\n") {
        guard line.contains(today), let d = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
        let cwd = (d["cwd"] as? String) ?? "?"
        let key = cwd.contains("/orca/") ? cwd.split(separator: "/").suffix(2).joined(separator: "/") : (cwd as NSString).lastPathComponent
        let t = d["tokens"] as? [String: Any] ?? [:]
        let cost = (d["costUsd"] as? Double) ?? 0
        let cache = (t["cacheRead"] as? Int) ?? 0
        let model = ((d["model"] as? String) ?? "?").split(separator: "/").last.map(String.init) ?? "?"
        var e = per[key] ?? (0, 0, 0, [], [])
        e.cost += cost; e.reqs += 1; e.cache += cache; e.models.insert(model); e.cwds.insert(cwd)
        per[key] = e
        total += cost; reqs += 1; cacheTok += cache
    }
    // saved: cache-read billed at cache price (~0.09) instead of fresh input (~0.90) $/Mtok
    let cacheSaved = Double(cacheTok) * 0.81 / 1_000_000
    var kept = 0, cc = 0
    for line in readTail(home + "/.pi/codemode-savings/savings.jsonl", bytes: 8_000_000).split(separator: "\n") {
        guard let d = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
        kept += (d["keptOutChars"] as? Int) ?? 0
        cc += (d["childChars"] as? Int) ?? 0
    }
    let keptPct = cc > 0 ? String(format: "%.1f", Double(kept) * 100 / Double(cc)) : "0"
    let keptChars = cc > 1_000_000 ? String(format: "%.1fM", Double(cc) / 1e6) : String(cc / 1000) + "k"
    let list = per.map { Ws(name: $0.key, cost: $0.value.cost, reqs: $0.value.reqs,
                            models: $0.value.models.sorted().joined(separator: ","), cwds: $0.value.cwds) }
                   .sorted { $0.cost > $1.cost }
    return Stats(total: total, reqs: reqs, cacheTok: cacheTok, cacheSaved: cacheSaved,
                 keptPct: keptPct, keptChars: keptChars, per: list)
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    var stats: Stats = Stats(total: 0, reqs: 0, cacheTok: 0, cacheSaved: 0, keptPct: "0", keptChars: "0k", per: [])

    func applicationDidFinishLaunching(_ n: Notification) {
        item.button?.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        refresh()
        Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.refresh() }
    }

    @objc func refreshMenu() { refresh() }

    func refresh() {
        stats = compute()
        item.button?.title = " ⚡$\(String(format: "%.2f", stats.total)) "
        buildMenu()
    }

    func buildMenu() {
        let m = NSMenu()
        let title = NSMenuItem(title: "⚡ Agent spend — today", action: nil, keyEquivalent: "")
        title.isEnabled = false; m.addItem(title)
        if stats.per.isEmpty { m.addItem(NSMenuItem(title: "  (no ledger activity today)", action: nil, keyEquivalent: "")) }
        for w in stats.per.prefix(12) {
            m.addItem(NSMenuItem(title: "\(w.name) — $\(String(format: "%.3f", w.cost)) · \(w.reqs) reqs · \(w.models)", action: nil, keyEquivalent: ""))
        }
        if stats.per.count > 12 {
            let rest = stats.per.dropFirst(12).reduce(0.0) { $0 + $1.cost }
            m.addItem(NSMenuItem(title: "… +\(stats.per.count - 12) more — $\(String(format: "%.2f", rest))", action: nil, keyEquivalent: ""))
        }
        m.addItem(.separator())
        m.addItem(NSMenuItem(title: "Models today: \(Set(stats.per.flatMap { $0.models.split(separator: ",") .map(String.init) }).sorted().joined(separator: ", "))", action: nil, keyEquivalent: ""))
        let wts = Array(Set(stats.per.flatMap { $0.cwds })).sorted().map { $0.split(separator: "/").suffix(2).joined(separator: "/") }
        let wtLine = wts.joined(separator: " · ")
        let wtItem = NSMenuItem(title: wtLine.count > 90 ? String(wtLine.prefix(87)) + "…" : wtLine, action: nil, keyEquivalent: "")
        wtItem.isEnabled = false; m.addItem(wtItem)
        m.addItem(.separator())
        m.addItem(NSMenuItem(title: "Saved today (cache discipline): ≈$\(String(format: "%.2f", stats.cacheSaved))", action: nil, keyEquivalent: ""))
        m.addItem(NSMenuItem(title: "Code mode all-time: \(stats.keptPct)% of \(stats.keptChars) chars kept out of context", action: nil, keyEquivalent: ""))
        m.addItem(.separator())
        let refreshItem = NSMenuItem(title: "Refresh now", action: #selector(refreshMenu), keyEquivalent: "r")
        refreshItem.target = self; m.addItem(refreshItem)
        let quit = NSMenuItem(title: "Quit OrcaDash", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        quit.target = NSApp; m.addItem(quit)
        item.menu = m
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)   // no Dock icon
app.run()
