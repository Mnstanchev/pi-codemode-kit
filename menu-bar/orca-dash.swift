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

final class DashWindowController: NSWindowController, NSTableViewDataSource, NSTableViewDelegate {
    let table = NSTableView()
    var stats: Stats = Stats(total: 0, reqs: 0, cacheTok: 0, cacheSaved: 0, keptPct: "0", keptChars: "0k", per: [])
    let heroToday = NSTextField(labelWithString: "")
    let heroSaved = NSTextField(labelWithString: "")
    let heroKept = NSTextField(labelWithString: "")
    let footer = NSTextField(labelWithString: "")

    convenience init() {
        let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 660, height: 520),
                           styleMask: [.titled, .closable, .resizable, .miniaturizable],
                           backing: .buffered, defer: false)
        win.title = "OrcaDash — agent spend & savings"
        win.isReleasedWhenClosed = false
        self.init(window: win)
        buildUI()
    }

    private func hero(_ value: NSTextField, big: String, label: String, color: NSColor) -> NSView {
        let v = NSTextField(labelWithString: big)
        v.font = NSFont.systemFont(ofSize: 26, weight: .bold); v.textColor = color; v.alignment = .center
        let l = NSTextField(labelWithString: label)
        l.font = NSFont.systemFont(ofSize: 11); l.textColor = .secondaryLabelColor; l.alignment = .center
        let stack = NSStackView(views: [v, l]); stack.orientation = .vertical; stack.alignment = .centerX
        return stack
    }

    private func buildUI() {
        guard let win = window, let content = win.contentView else { return }
        let heroRow = NSStackView(views: [
            hero(heroToday, big: "$0.00", label: "TODAY'S SPEND", color: .labelColor),
            hero(heroSaved, big: "$0.00", label: "SAVED TODAY — CACHE", color: .systemGreen),
            hero(heroKept, big: "0%", label: "KEPT OUT OF CONTEXT — ALL-TIME", color: .controlAccentColor)])
        heroRow.orientation = .horizontal; heroRow.distribution = .fillEqually; heroRow.edgeInsets = NSEdgeInsets(top: 18, left: 18, bottom: 10, right: 18)

        for id in ["ws", "cost", "reqs", "model"] {
            let col = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(id))
            col.width = id == "ws" ? 240 : id == "model" ? 160 : (id == "cost" ? 110 : 80)
            table.addTableColumn(col)
        }
        table.dataSource = self; table.delegate = self
        table.rowHeight = 26; table.usesAlternatingRowBackgroundColors = true
        let scroll = NSScrollView(); scroll.documentView = table; scroll.hasVerticalScroller = true
        scroll.translatesAutoresizingMaskIntoConstraints = false
        footer.font = NSFont.systemFont(ofSize: 11); footer.textColor = .secondaryLabelColor
        footer.translatesAutoresizingMaskIntoConstraints = false

        content.addSubview(heroRow)
        content.addSubview(scroll)
        content.addSubview(footer)
        NSLayoutConstraint.activate([
            heroRow.topAnchor.constraint(equalTo: content.topAnchor),
            heroRow.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            heroRow.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: heroRow.bottomAnchor, constant: 8),
            scroll.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 12),
            scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -12),
            scroll.bottomAnchor.constraint(equalTo: footer.topAnchor, constant: -10),
            footer.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 14),
            footer.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -14),
            footer.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -12),
        ])
    }

    func reload(_ s: Stats) {
        stats = s
        heroToday.stringValue = "$" + String(format: "%.2f", s.total)
        heroSaved.stringValue = "$" + String(format: "%.2f", s.cacheSaved)
        heroKept.stringValue = s.keptPct + "%"
        footer.stringValue = "Models today: \(Set(s.per.flatMap { $0.models.split(separator: ",").map(String.init) }).sorted().joined(separator: ", ")) · \(s.reqs) requests"
        table.reloadData()
    }

    func numberOfRows(in tableView: NSTableView) -> Int { stats.per.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        guard row < stats.per.count, let col = tableColumn?.identifier.rawValue else { return nil }
        let w = stats.per[row]
        let cell = NSTableCellView()
        let tf = NSTextField(labelWithString: "")
        tf.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        tf.lineBreakMode = .byTruncatingTail
        switch col {
        case "ws": tf.stringValue = w.name
        case "cost": tf.stringValue = "$" + String(format: "%.3f", w.cost); tf.alignment = .right
        case "reqs": tf.stringValue = "\(w.reqs)"; tf.alignment = .right
        case "model": tf.stringValue = w.models
        default: break
        }
        cell.addSubview(tf)
        tf.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([tf.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 4),
                                     tf.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -4),
                                     tf.centerYAnchor.constraint(equalTo: cell.centerYAnchor)])
        return cell
    }

    func show() {
        guard let win = window else { return }
        win.center(); win.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    var dash: DashWindowController?
    var stats: Stats = Stats(total: 0, reqs: 0, cacheTok: 0, cacheSaved: 0, keptPct: "0", keptChars: "0k", per: [])

    func applicationDidFinishLaunching(_ n: Notification) {
        item.button?.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        refresh()
        Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.refresh() }
    }

    @objc func refreshMenu() { refresh() }
    @objc func openDashboard() {
        if dash == nil { dash = DashWindowController() }
        dash?.reload(stats); dash?.show()
    }

    func refresh() {
        stats = compute()
        // bar: spend + saved, with the saved number in green — both visible in the island
        let font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        let t = NSMutableAttributedString()
        t.append(NSAttributedString(string: " ⚡$\(String(format: "%.2f", stats.total)) ",
                   attributes: [.font: font, .foregroundColor: NSColor.labelColor]))
        t.append(NSAttributedString(string: "↓saved $\(String(format: "%.0f", stats.cacheSaved)) ",
                   attributes: [.font: font, .foregroundColor: NSColor.systemGreen]))
        item.button?.attributedTitle = t
        if let d = dash, d.window?.isVisible == true { d.reload(stats) }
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
        let dashItem = NSMenuItem(title: "Open Dashboard", action: #selector(openDashboard), keyEquivalent: "d")
        dashItem.target = self; m.addItem(dashItem)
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
