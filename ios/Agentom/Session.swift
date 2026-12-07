import Foundation

/// The recorded session file the web viewer replays (`public/demo-session.json`).
///
/// Each entry is a LiveMessage stamped with `at`, milliseconds since the start
/// of the recording. `open` starts a turn, `event` carries one agent event and
/// `done` ends the turn.
struct RecordedSession: Decodable {
    let title: String
    let duration: Double
    let messages: [Entry]

    struct Entry: Decodable {
        let at: Double
        let msg: LiveMessage
    }

    static func loadBundled(named name: String = "demo-session") -> RecordedSession? {
        guard let url = Bundle.main.url(forResource: name, withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        do {
            return try JSONDecoder().decode(RecordedSession.self, from: data)
        } catch {
            print("agentom: could not read \(name).json: \(error)")
            return nil
        }
    }
}

enum LiveMessage: Decodable {
    case open(runId: String, parentRunId: String?, title: String)
    case event(runId: String, event: AgentEvent)
    case done(runId: String)
    case unknown

    private enum Keys: String, CodingKey { case kind, runId, parentRunId, title, event }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        let runId = try c.decodeIfPresent(String.self, forKey: .runId) ?? ""
        switch kind {
        case "open":
            self = .open(
                runId: runId,
                parentRunId: try c.decodeIfPresent(String.self, forKey: .parentRunId),
                title: try c.decodeIfPresent(String.self, forKey: .title) ?? ""
            )
        case "event":
            self = .event(runId: runId, event: try c.decode(AgentEvent.self, forKey: .event))
        case "done":
            self = .done(runId: runId)
        default:
            self = .unknown
        }
    }
}

/// The subset of agent event fields the AR view needs. Unknown types decode fine
/// and are ignored by the replay.
struct AgentEvent: Decodable {
    let type: String
    let ts: Double?
    let agentId: String?
    let label: String?
    let role: String?
    let parentId: String?
    let callId: String?
    let toolName: String?
    let status: String?
    let error: String?
    let summary: String?
    let result: String?
}
