import UIKit

/// What kind of work a tool call does. Drives the color of its orb.
/// Same mapping as the web viewer (`src/entities/toolLabel.ts`).
enum ToolKind: String {
    case read, edit, run, search, web, agent, other

    init(toolName: String) {
        if toolName.hasPrefix("mcp__") { self = .other; return }
        switch toolName {
        case "Read", "NotebookRead": self = .read
        case "Edit", "MultiEdit", "Write", "NotebookEdit": self = .edit
        case "Bash", "BashOutput", "PowerShell": self = .run
        case "Grep", "Glob", "LS": self = .search
        case "WebFetch", "WebSearch": self = .web
        case "Agent", "Task": self = .agent
        default:
            let n = toolName.lowercased()
            func has(_ words: [String]) -> Bool { words.contains { n.contains($0) } }
            if has(["search", "grep", "glob", "find"]) { self = .search }
            else if has(["fetch", "web", "http", "url", "browse"]) { self = .web }
            else if has(["read", "open", "load"]) { self = .read }
            else if has(["write", "edit", "patch", "save", "compose"]) { self = .edit }
            else if has(["run", "exec", "shell", "bash", "test"]) { self = .run }
            else { self = .other }
        }
    }
}

/// Short label for a tool orb: "Read · Settings.tsx".
func describeCall(_ toolName: String, _ input: ToolInput?) -> String {
    let parts = toolName.components(separatedBy: "__")
    if toolName.hasPrefix("mcp__"), parts.count >= 3 {
        return "\(parts[1]) · \(clip(parts[2...].joined(separator: "__")))"
    }
    let i = input
    var target: String
    switch toolName {
    case "Read", "Edit", "MultiEdit", "Write": target = fileName(i?.file_path)
    case "NotebookRead", "NotebookEdit": target = fileName(i?.notebook_path)
    case "Bash", "PowerShell": target = shortCommand(i?.command ?? "")
    case "Grep", "Glob": target = i?.pattern ?? ""
    case "LS": target = fileName(i?.path)
    case "WebFetch": target = hostOf(i?.url ?? "")
    case "WebSearch": target = i?.query ?? ""
    case "Agent", "Task": target = nonEmpty(i?.subagent_type) ?? i?.description ?? ""
    default:
        target = i?.file_path.map { fileName($0) } ?? nonEmpty(i?.description) ?? nonEmpty(i?.query) ?? i?.url ?? ""
    }
    target = target.trimmingCharacters(in: .whitespacesAndNewlines)
    return target.isEmpty ? toolName : "\(toolName) · \(clip(target))"
}

private func nonEmpty(_ s: String?) -> String? { (s?.isEmpty ?? true) ? nil : s }

private func fileName(_ path: String?) -> String {
    (path ?? "").split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
}

/// "cd web && npm test -- --run" -> "npm test -- --run"
private func shortCommand(_ command: String) -> String {
    let line = command.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n").first ?? ""
    let steps = line.components(separatedBy: "&&").flatMap { $0.components(separatedBy: ";") }
        .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    let skip = ["cd", "export", "set", "source"]
    let meaningful = steps.filter { step in !skip.contains { step == $0 || step.hasPrefix($0 + " ") } }
    return meaningful.first ?? steps.first ?? ""
}

private func hostOf(_ url: String) -> String {
    guard let host = URL(string: url)?.host else { return url }
    return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
}

private func clip(_ text: String, _ max: Int = 24) -> String {
    text.count > max ? String(text.prefix(max)) + "…" : text
}

/// Colors from the web viewer's AtomScene.
enum Palette {
    static func hex(_ v: UInt32) -> UIColor {
        UIColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255,
                blue: CGFloat(v & 0xff) / 255, alpha: 1)
    }

    static let error = hex(0xff5f80)
    static let lattice = hex(0x2f7fd0)
    static let latticePoint = hex(0x8fc4ff)
    static let turnBond = hex(0x4f8fd8)
    static let pulse = hex(0x6fb6ff)
    static let spark = hex(0x9fd0ff)

    /// Agent / nucleus color by status.
    static func status(_ s: String) -> UIColor {
        switch s {
        case "running": return hex(0x3f9dff)
        case "thinking": return hex(0x9fb9ff)
        case "calling": return hex(0x7b74ff)
        case "done", "ok": return hex(0x45dcff)
        case "error": return error
        default: return hex(0x8ea6cc)
        }
    }

    static func kind(_ k: ToolKind) -> UIColor {
        switch k {
        case .read: return hex(0x45dcff)
        case .edit: return hex(0x5dffa8)
        case .run: return hex(0xc08bff)
        case .search: return hex(0x7fa8ff)
        case .web: return hex(0xff8fd0)
        case .agent: return hex(0xffd35c)
        case .other: return hex(0x9fb4d6)
        }
    }

    /// A failure overrides the kind color with red.
    static func tool(status: String, kind: ToolKind) -> UIColor {
        status == "error" ? error : self.kind(kind)
    }
}
