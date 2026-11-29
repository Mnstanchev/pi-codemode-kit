// orca-dash.swift — OrcaDash: agent-spend & savings, menu bar app.
// Bar: ⚡ icon only (SF Symbol, template-tinted like every native item).
// Click: native popover — today's spend + saved in one glance, workspaces below.
// Popover footer: Open Dashboard (full native window) · Refresh · Quit.
// Data: the kit's append-only ledgers; 60s refresh, tail-read (mmap).
// Design rules (impeccable): one job per surface, hero numbers first, semantic
// color (green = saved only), monospaced digits for money, native materials.
import AppKit

struct Ws { let name: String; let cost: Double; let reqs: Int; let models: String; let cwds: Set<String> }
struct Stats { let total: Double; let reqs: Int; let cacheSaved: Double; let keptPct: String; let keptChars: String; let per: [Ws] }

func readTail(_ path: String, bytes: Int = 4_000_000) -> String {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path), options: .alwaysMapped) else { return "" }
    return String(decoding: data.suffix(bytes), as: UTF8.self)
}

func compute() -> Stats {
    let home = NSHomeDirectory()
    let today = ISO8601DateFormatter().string(from: Date()).prefix(10)
    var per: [String: (cost: Double, reqs: Int, models: Set<String>, cwds: Set<String>)] = [:]
    var total = 0.0, reqs = 0, cacheTok = 0
    for line in readTail(home + "/.pi/openrouter-workspace-cost/usage.jsonl").split(separator: "\n") {
        guard line.contains(today), let d = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
        let cwd = (d["cwd"] as? String) ?? "?"
        let key = cwd.contains("/orca/") ? cwd.split(separator: "/").suffix(2).joined(separator: "/") : (cwd as NSString).lastPathComponent
        let t = d["tokens"] as? [String: Any] ?? [:]
        let cost = (d["costUsd"] as? Double) ?? 0
        let cache = (t["cacheRead"] as? Int) ?? 0
        let model = ((d["model"] as? String) ?? "?").split(separator: "/").last.map(String.init) ?? "?"
        var e = per[key] ?? (0, 0, [], [])
        e.cost += cost; e.reqs += 1; e.models.insert(model); e.cwds.insert(cwd)
        per[key] = e
        total += cost; reqs += 1; cacheTok += cache
    }
    let cacheSaved = Double(cacheTok) * 0.81 / 1_000_000   // cache-read 0.09 vs fresh 0.90 $/Mtok
    var kept = 0, cc = 0
    for line in readTail(home + "/.pi/codemode-savings/savings.jsonl", bytes: 8_000_000).split(separator: "\n") {
        guard let d = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
        kept += (d["keptOutChars"] as? Int) ?? 0
        cc += (d["childChars"] as? Int) ?? 0
    }
    let list = per.map { Ws(name: $0.key, cost: $0.value.cost, reqs: $0.value.reqs,
                            models: $0.value.models.sorted().joined(separator: ", "), cwds: $0.value.cwds) }
                   .sorted { $0.cost > $1.cost }
    return Stats(total: total, reqs: reqs, cacheSaved: cacheSaved,
                 keptPct: cc > 0 ? String(format: "%.1f", Double(kept) * 100 / Double(cc)) : "0",
                 keptChars: cc > 1_000_000 ? String(format: "%.1fM", Double(cc) / 1e6) : "\(cc / 1000)k",
                 per: list)
}

func money(_ v: Double, fmt: String = "%.2f") -> NSAttributedString {
    NSAttributedString(string: "$" + String(format: fmt, v),
                       attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 28, weight: .bold),
                                    .foregroundColor: NSColor.labelColor])
}

// ---------- popover ----------
final class PopoverVC: NSViewController {
    var stats: Stats = Stats(total: 0, reqs: 0, cacheSaved: 0, keptPct: "0", keptChars: "0k", per: [])
    var onOpenDashboard: (() -> Void)?
    var onRefresh: (() -> Void)?
    private let heroSpend = NSTextField(labelWithString: "$0.00")
    private let heroSaved = NSTextField(labelWithString: "$0.00")
    private let rowsStack = NSStackView()
    private let keptChip = NSTextField(labelWithString: "")
    private let moreRow = NSTextField(labelWithString: "")
    private let footModels = NSTextField(labelWithString: "")

    override func loadView() {
        let effect = NSVisualEffectView()
        effect.material = .hudWindow
        effect.blendingMode = .behindWindow
        effect.state = .active
        effect.frame = NSRect(x: 0, y: 0, width: 340, height: 420)
        view = effect

        let title = NSStackView(views: [
            NSImageView(image: NSImage(systemSymbolName: "bolt.fill", accessibilityDescription: "agent spend")!),
            NSTextField(labelWithString: "AGENT SPEND — TODAY")])
        (title.views[1] as? NSTextField)?.font = NSFont.systemFont(ofSize: 11, weight: .semibold)
        (title.views[1] as? NSTextField)?.textColor = .secondaryLabelColor

        let savedRow = NSStackView(views: [
            NSImageView(image: NSImage(systemSymbolName: "arrow.down.circle.fill", accessibilityDescription: "saved")!),
            heroSaved])
        (savedRow.views[0] as? NSImageView)?.contentTintColor = .systemGreen
        heroSaved.font = NSFont.monospacedDigitSystemFont(ofSize: 19, weight: .semibold)
        heroSaved.textColor = .systemGreen

        keptChip.font = NSFont.systemFont(ofSize: 11, weight: .medium)
        keptChip.textColor = .secondaryLabelColor
        keptChip.wantsLayer = true
        keptChip.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.06).cgColor
        keptChip.layer?.cornerRadius = 9

        let hero = NSStackView(views: [heroSpend, savedRow])
        hero.orientation = .horizontal; hero.alignment = .firstBaseline; hero.spacing = 14

        rowsStack.orientation = .vertical; rowsStack.spacing = 3; rowsStack.alignment = .leading

        // footer buttons
        let dash = NSButton(title: "Full Dashboard", target: nil, action: nil)
        dash.bezelStyle = .rounded; dash.controlSize = .small
        dash.target = self; dash.action = #selector(openDash)
        let refresh = NSButton(image: NSImage(systemSymbolName: "arrow.clockwise", accessibilityDescription: "refresh")!,
                               target: self, action: #selector(doRefresh))
        refresh.bezelStyle = .accessoryBarAction; refresh.controlSize = .small
        let quit = NSButton(image: NSImage(systemSymbolName: "power", accessibilityDescription: "quit")!,
                            target: NSApp, action: #selector(NSApplication.terminate(_:)))
        quit.bezelStyle = .accessoryBarAction; quit.controlSize = .small
        footModels.font = NSFont.systemFont(ofSize: 10); footModels.textColor = .tertiaryLabelColor

        let footer = NSStackView(views: [footModels, NSView(), dash, refresh, quit])
        footer.orientation = .horizontal; footer.spacing = 8
        (footer.views[1] as? NSView)?.setContentHuggingPriority(.init(1), for: .horizontal)

        let divider = NSBox(); divider.boxType = .separator
        let outer = NSStackView(views: [title, hero, keptChip, divider, rowsStack, moreRow, footer])
        outer.orientation = .vertical; outer.alignment = .leading; outer.spacing = 10
        outer.edgeInsets = NSEdgeInsets(top: 14, left: 16, bottom: 12, right: 16)
        outer.translatesAutoresizingMaskIntoConstraints = false
        effect.addSubview(outer)
        NSLayoutConstraint.activate([
            outer.topAnchor.constraint(equalTo: effect.topAnchor),
            outer.leadingAnchor.constraint(equalTo: effect.leadingAnchor),
            outer.trailingAnchor.constraint(equalTo: effect.trailingAnchor),
            outer.bottomAnchor.constraint(equalTo: effect.bottomAnchor),
            effect.widthAnchor.constraint(equalToConstant: 340),
        ])
        rowsStack.translatesAutoresizingMaskIntoConstraints = false
        rowsStack.widthAnchor.constraint(equalTo: outer.widthAnchor, constant: -0).isActive = true
    }

    func reload(_ s: Stats) {
        stats = s
        heroSpend.attributedStringValue = money(s.total)
        heroSaved.stringValue = "$" + String(format: "%.2f", s.cacheSaved)
        keptChip.stringValue = " ⚡ \(s.keptPct)% of payload kept out of context "
        (view.subviews.first as? NSVisualEffectView)?.subviews.first.map { stack in
            // keep the chip text fresh
            for v in stack.subviews where v is NSStackView {}
        }
        rowsStack.arrangedSubviews.forEach { if $0.identifier?.rawValue == "row" { $0.removeFromSuperview() } }
        for w in s.per.prefix(8) {
            let name = NSTextField(labelWithString: w.name.count > 26 ? String(w.name.prefix(25)) + "…" : w.name)
            name.font = NSFont.systemFont(ofSize: 12.5); name.textColor = .labelColor
            name.identifier = NSUserInterfaceItemIdentifier("rowName")
            let cost = NSTextField(labelWithString: "$" + String(format: "%.2f", w.cost))
            cost.font = NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .medium)
            cost.textColor = .secondaryLabelColor
            let row = NSStackView(views: [name, NSView(), cost])
            row.orientation = .horizontal; row.spacing = 8
            (row.views[1] as? NSView)?.setContentHuggingPriority(.init(1), for: .horizontal)
            row.widthAnchor.constraint(equalToConstant: 308).isActive = true
            row.identifier = NSUserInterfaceItemIdentifier("row")
            rowsStack.addArrangedSubview(row)
        }
        moreRow.stringValue = s.per.count > 8 ? "+\(s.per.count - 8) more workspaces" : ""
        moreRow.font = NSFont.systemFont(ofSize: 11); moreRow.textColor = .tertiaryLabelColor
        footModels.stringValue = "\(s.reqTotalString()) reqs today"
    }

    @objc func openDash() { onOpenDashboard?() }
    @objc func doRefresh() { onRefresh?() }
}

extension Stats { func reqTotalString() -> String { "\(reqs)" } }

// ---------- dashboard window ----------
final class DashWindowController: NSWindowController, NSTableViewDataSource, NSTableViewDelegate {
    let table = NSTableView()
    var stats: Stats = Stats(total: 0, reqs: 0, cacheSaved: 0, keptPct: "0", keptChars: "0k", per: [])
    private let heroToday = NSTextField(labelWithString: "$0.00")
    private let heroSaved = NSTextField(labelWithString: "$0.00")
    private let heroKept = NSTextField(labelWithString: "0%")
    private let footer = NSTextField(labelWithString: "")

    convenience init() {
        let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 680, height: 520),
                           styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
                           backing: .buffered, defer: false)
        win.title = "OrcaDash — Agent Spend & Savings"
        win.isReleasedWhenClosed = false
        win.titlebarAppearsTransparent = true
        self.init(window: win)
        buildUI()
    }

    private func hero(_ big: String, _ label: String, color: NSColor) -> NSView {
        let v = NSTextField(labelWithString: big)
        v.font = NSFont.monospacedDigitSystemFont(ofSize: 30, weight: .bold); v.textColor = color
        let l = NSTextField(labelWithString: label)
        l.font = NSFont.systemFont(ofSize: 11, weight: .semibold); l.textColor = .secondaryLabelColor; l.alignment = .center
        let s = NSStackView(views: [v, l]); s.orientation = .vertical; s.alignment = .centerX
        return s
    }

    private func buildUI() {
        guard let win = window, let content = win.contentView else { return }
        let today = hero("$0.00", "TODAY", color: .labelColor)
        let saved = hero("$0.00", "SAVED TODAY", color: .systemGreen)
        let kept = hero("0%", "KEPT OUT — ALL-TIME", color: .controlAccentColor)
        let heroRow = NSStackView(views: [today, saved, kept])
        heroRow.orientation = .horizontal; heroRow.distribution = .fillEqually
        heroRow.edgeInsets = NSEdgeInsets(top: 26, left: 18, bottom: 12, right: 18)

        for id in ["ws", "cost", "reqs", "model"] {
            let col = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(id))
            col.width = id == "ws" ? 260 : id == "model" ? 170 : (id == "cost" ? 110 : 80)
            table.addTableColumn(col)
        }
        table.dataSource = self; table.delegate = self
        table.rowHeight = 28; table.usesAlternatingRowBackgroundColors = true
        table.style = .inset
        let scroll = NSScrollView(); scroll.documentView = table; scroll.hasVerticalScroller = true
        scroll.translatesAutoresizingMaskIntoConstraints = false
        footer.font = NSFont.systemFont(ofSize: 11); footer.textColor = .secondaryLabelColor
        footer.translatesAutoresizingMaskIntoConstraints = false

        content.addSubview(heroRow)
        content.addSubview(scroll)
        content.addSubview(footer)
        NSLayoutConstraint.activate([
            heroRow.topAnchor.constraint(equalTo: content.safeAreaLayoutGuide.topAnchor),
            heroRow.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            heroRow.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: heroRow.bottomAnchor, constant: 10),
            scroll.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 14),
            scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -14),
            scroll.bottomAnchor.constraint(equalTo: footer.topAnchor, constant: -10),
            footer.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            footer.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            footer.bottomAnchor.constraint(equalTo: content.safeAreaLayoutGuide.bottomAnchor, constant: -12),
        ])
    }

    func reload(_ s: Stats) {
        stats = s
        heroToday.attributedStringValue = money(s.total)
        heroSaved.stringValue = "$" + String(format: "%.2f", s.cacheSaved)
        heroKept.stringValue = s.keptPct + "%"
        footer.stringValue = "Models: \(Set(s.per.flatMap { $0.models.split(separator: ", ").map(String.init) }).sorted().joined(separator: ", ")) · \(s.reqs) requests today"
        table.reloadData()
    }

    func numberOfRows(in tableView: NSTableView) -> Int { stats.per.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        guard row < stats.per.count, let col = tableColumn?.identifier.rawValue else { return nil }
        let w = stats.per[row]
        let cell = NSTableCellView()
        let tf = NSTextField(labelWithString: "")
        tf.font = NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .regular)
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

// ---------- app ----------
final class AppDelegate: NSObject, NSApplicationDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    let popover = NSPopover()
    let popVC = PopoverVC()
    var dash: DashWindowController?
    var stats: Stats = Stats(total: 0, reqs: 0, cacheSaved: 0, keptPct: "0", keptChars: "0k", per: [])

    func applicationDidFinishLaunching(_ n: Notification) {
        if let b = item.button {
            b.image = NSImage(systemSymbolName: "bolt.fill", accessibilityDescription: "Agent spend & savings")
            b.image?.size = NSSize(width: 16, height: 16)
        }
        popover.behavior = .transient
        popover.contentSize = NSSize(width: 340, height: 420)
        popover.contentViewController = popVC
        popVC.onOpenDashboard = { [weak self] in self?.openDashboard() }
        popVC.onRefresh = { [weak self] in self?.refresh(true) }
        refresh(false)
        Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.refresh(false) }
    }

    @objc func openDashboard() {
        if dash == nil { dash = DashWindowController() }
        dash?.reload(stats); dash?.show(); popover.performClose(nil)
    }

    @objc func refreshMenu() { refresh(true) }

    func refresh(_ rebuild: Bool) {
        stats = compute()
        popVC.reload(stats)
        if let d = dash, d.window?.isVisible == true { d.reload(stats) }
        if rebuild { buildMenu() }
    }

    let rightMenu = NSMenu()
    func buildMenu() {
        rightMenu.removeAllItems()
        let r = NSMenuItem(title: "Refresh now", action: #selector(refreshMenu), keyEquivalent: "r")
        r.target = self; rightMenu.addItem(r)
        let q = NSMenuItem(title: "Quit OrcaDash", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        q.target = NSApp; rightMenu.addItem(q)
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

// left-click opens the popover; right-click opens the refresh/quit menu
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
_ = delegate.item.button // exists by now
delegate.item.button?.action = #selector(AppDelegate.togglePopover(_:))
delegate.item.button?.target = delegate
delegate.buildMenu()
app.run()
