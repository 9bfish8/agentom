import Foundation
import Combine

/// What the molecule shows, rebuilt from the replayed events.
struct Turn: Identifiable, Equatable {
    let id: String          // runId
    let parentId: String?   // parentRunId: the turn this one follows up
    let title: String
    var status: String = "running"   // running | ok | error
    var summary: String = ""
    var agents: [Agent] = []          // sub-agents only; the turn's own agent is the nucleus
    var tools: [Tool] = []
    /// Agent-to-agent messages, keyed by the pair of agent ids.
    var links: [String: MessageLink] = [:]
    /// Latest event time in this turn, in seconds (events' `ts`).
    var clock: Double = 0
    /// Label of the turn's own agent (the nucleus), e.g. "Claude".
    var rootLabel: String = "Claude"

    var allToolCount: Int { tools.count }
    func toolCount(for agentId: String) -> Int { tools.filter { $0.agentId == agentId }.count }
}

struct Agent: Identifiable, Equatable {
    let id: String
    let label: String
    let role: String
    var status: String = "running"
    var summary: String = ""
}

struct Tool: Identifiable, Equatable {
    let id: String      // callId
    let agentId: String
    let name: String
    let label: String   // "Read · Settings.tsx"
    let kind: ToolKind
    let startedAt: Double
    var finishedAt: Double?
    var status: String = "running"   // running | ok | error
}

struct MessageLink: Identifiable, Equatable {
    let id: String
    let from: String
    let to: String
    var lastTs: Double
    var count: Int
}

/// Replays a recorded session on a timer, by each message's `at` stamp.
@MainActor
final class Replay: ObservableObject {
    @Published private(set) var turns: [Turn] = []
    @Published private(set) var isPlaying = false

    private let session: RecordedSession?
    private var cursor = 0
    private var startedAt: Date?
    private var timer: Timer?

    init(session: RecordedSession? = RecordedSession.loadBundled()) {
        self.session = session
    }

    var title: String { session?.title ?? "No session" }
    var hasSession: Bool { session != nil }

    func start() {
        stop()
        turns = []
        cursor = 0
        startedAt = Date()
        isPlaying = true
        timer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.advance() }
        }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        isPlaying = false
    }

    func clear() {
        stop()
        turns = []
        cursor = 0
    }

    private func advance() {
        guard let session, let startedAt else { return }
        let elapsedMs = Date().timeIntervalSince(startedAt) * 1000
        var next = turns
        while cursor < session.messages.count, session.messages[cursor].at <= elapsedMs {
            apply(session.messages[cursor].msg, to: &next)
            cursor += 1
        }
        if next != turns { turns = next }
        if cursor >= session.messages.count { stop() }
    }

    private func apply(_ msg: LiveMessage, to turns: inout [Turn]) {
        switch msg {
        case let .open(runId, parentRunId, title):
            if !turns.contains(where: { $0.id == runId }) {
                turns.append(Turn(id: runId, parentId: parentRunId, title: title))
            }
        case let .done(runId):
            if let i = turns.firstIndex(where: { $0.id == runId }), turns[i].status == "running" {
                turns[i].status = "ok"
            }
        case let .event(runId, event):
            guard let i = turns.firstIndex(where: { $0.id == runId }) else { return }
            apply(event, to: &turns[i])
        case .unknown:
            break
        }
    }

    private func apply(_ e: AgentEvent, to turn: inout Turn) {
        if let ts = e.ts { turn.clock = max(turn.clock, ts) }
        switch e.type {
        case "agent.started":
            guard let id = e.agentId else { return }
            if id == turn.id { turn.rootLabel = e.label ?? turn.rootLabel; return }
            guard !turn.agents.contains(where: { $0.id == id }) else { return }
            turn.agents.append(Agent(id: id, label: e.label ?? id, role: e.role ?? "worker"))
        case "agent.thinking":
            guard let id = e.agentId, let summary = e.summary else { return }
            if id == turn.id { turn.summary = summary }
            else if let a = turn.agents.firstIndex(where: { $0.id == id }) { turn.agents[a].summary = summary }
        case "agent.finished":
            guard let id = e.agentId else { return }
            let status = e.status == "error" ? "error" : "ok"
            if id == turn.id {
                turn.status = status
                if let r = e.result { turn.summary = r }
            } else if let a = turn.agents.firstIndex(where: { $0.id == id }) {
                turn.agents[a].status = status
                if let r = e.result { turn.agents[a].summary = r }
            }
        case "tool.called":
            guard let callId = e.callId else { return }
            let name = e.toolName ?? "tool"
            turn.tools.append(Tool(id: callId, agentId: e.agentId ?? turn.id, name: name,
                                   label: describeCall(name, e.input), kind: ToolKind(toolName: name),
                                   startedAt: e.ts ?? turn.clock))
        case "tool.result":
            guard let callId = e.callId, let t = turn.tools.firstIndex(where: { $0.id == callId }) else { return }
            turn.tools[t].status = (e.error != nil || e.status == "error") ? "error" : "ok"
            turn.tools[t].finishedAt = e.ts ?? turn.clock
        case "message.sent":
            guard let from = e.from, let to = e.to, from != to else { return }
            let key = [from, to].sorted().joined(separator: "|")
            var link = turn.links[key] ?? MessageLink(id: key, from: from, to: to, lastTs: 0, count: 0)
            link.lastTs = e.ts ?? turn.clock
            link.count += 1
            turn.links[key] = link
        default:
            break
        }
    }
}
