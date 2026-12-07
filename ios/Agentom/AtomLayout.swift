import simd

/// Swift port of the web viewer's atom model (`src/features/graph3d/atom.ts`).
///
/// One turn = one atom:
///   nucleus       the user's request
///   inner shell   agents, snapped to the vertices of a geodesic lattice
///   outer shell   tool calls, on the outer lattice in the same direction as their agent
///   bonds         nucleus→agent, agent→tool
///   pulses        messages between agents
///
/// Units are the web's model pixels; the renderer scales them to meters.
/// y points down here, like the web model; the renderer flips it.
enum AtomLayout {
    struct Node {
        let id: String
        let kind: Kind
        let label: String
        let status: String
        let toolKind: ToolKind?
        let position: SIMD3<Float>
        var labeled: Bool
        enum Kind { case agent, tool }
    }

    struct Bond {
        let id: String
        let fromId: String?   // nil = nucleus
        let toId: String
        let from: SIMD3<Float>
        let to: SIMD3<Float>
        let isAgent: Bool
        let status: String
        let toolKind: ToolKind?
    }

    struct Pulse {
        let id: String
        let from: SIMD3<Float>
        let to: SIMD3<Float>
        let active: Bool
    }

    struct Atom {
        let nucleusStatus: String
        let nodes: [Node]
        let bonds: [Bond]
        let pulses: [Pulse]
    }

    struct Shell {
        let radius: Float
        let detail: Int
    }

    static let shells = (inner: Shell(radius: 150, detail: 2), outer: Shell(radius: 235, detail: 3))
    static let nucleusRadius: Float = 46
    static let recentToolLabels = 5
    static let turnGapX: Float = 620
    static let turnGapZ: Float = 560

    /// What the web calls the run state's status: an agent waiting on a tool is "calling".
    static func displayStatus(_ status: String, busyWithTool: Bool) -> String {
        switch status {
        case "running": return busyWithTool ? "calling" : "running"
        case "ok": return "done"
        default: return status
        }
    }

    static func build(_ turn: Turn) -> Atom {
        let inner = icosphere(shells.inner).vertices
        let outer = icosphere(shells.outer).vertices
        let rootId = turn.id

        func busy(_ agentId: String) -> Bool {
            turn.tools.contains { $0.agentId == agentId && $0.status == "running" }
        }

        var nodes: [Node] = []
        var bonds: [Bond] = []
        var position: [String: SIMD3<Float>] = [rootId: .zero]

        // agents spread evenly over the inner shell, snapped to the nearest free lattice vertex
        var usedInner = Set<Int>()
        let dirs = spread(turn.agents.count)
        for (i, agent) in turn.agents.enumerated() {
            let p = snap(inner, dirs[i], &usedInner)
            position[agent.id] = p
            let status = displayStatus(agent.status, busyWithTool: busy(agent.id))
            nodes.append(Node(id: agent.id, kind: .agent, label: agent.label, status: status,
                              toolKind: nil, position: p, labeled: true))
            bonds.append(Bond(id: "link-\(agent.id)", fromId: nil, toId: agent.id, from: .zero, to: p, isAgent: true, status: status, toolKind: nil))
        }

        // tools sit on the outer shell in the same direction as their agent, so bonds run outward;
        // the nucleus's own tools spread over the whole shell or their labels pile up
        var usedOuter = Set<Int>()
        var finished: [(id: String, at: Double)] = []
        let owners = [rootId] + turn.agents.map(\.id)
        for owner in owners {
            let calls = turn.tools.filter { $0.agentId == owner }
            let anchor = position[owner] ?? .zero
            let atCenter = simd_length(anchor) < 1
            let outward = atCenter ? SIMD3<Float>(0, 1, 0) : simd_normalize(anchor)
            let around = atCenter ? spread(calls.count) : []

            for (j, call) in calls.enumerated() {
                let dir = atCenter ? around[j] : jitter(outward, j, calls.count)
                let p = snap(outer, dir, &usedOuter)
                let id = "tool:\(call.id)"
                position[id] = p
                nodes.append(Node(id: id, kind: .tool, label: call.label, status: call.status,
                                  toolKind: call.kind, position: p, labeled: call.status != "ok"))
                if call.status == "ok" { finished.append((id, call.finishedAt ?? call.startedAt)) }
                bonds.append(Bond(id: "link-\(id)", fromId: owner == rootId ? nil : owner, toId: id, from: anchor, to: p, isAgent: false,
                                  status: call.status, toolKind: call.kind))
            }
        }

        let recent = Set(finished.sorted { $0.at > $1.at }.prefix(recentToolLabels).map(\.id))
        for i in nodes.indices where recent.contains(nodes[i].id) { nodes[i].labeled = true }

        let pulses: [Pulse] = turn.links.values.sorted { $0.id < $1.id }.compactMap { link in
            let a = position[link.from] ?? .zero
            let b = position[link.to] ?? .zero
            guard simd_length(b - a) > 1 else { return nil }
            return Pulse(id: link.id, from: a, to: b, active: turn.clock - link.lastTs <= 2)
        }

        let nucleus = displayStatus(turn.status, busyWithTool: busy(rootId))
        return Atom(nucleusStatus: nucleus, nodes: nodes, bonds: bonds, pulses: pulses)
    }

    // MARK: turns → positions (tidy tree, like layoutTurns on the web)

    static func layoutTurns(_ turns: [Turn]) -> [String: SIMD3<Float>] {
        guard !turns.isEmpty else { return [:] }
        let ids = Set(turns.map(\.id))
        var children: [String: [String]] = [:]
        var roots: [String] = []
        for t in turns {
            if let p = t.parentId, ids.contains(p) { children[p, default: []].append(t.id) }
            else { roots.append(t.id) }
        }
        var lane: [String: Float] = [:]
        var depth: [String: Int] = [:]
        var nextLane: Float = 0

        func walk(_ id: String, _ d: Int) -> Float {
            depth[id] = d
            let kids = children[id] ?? []
            if kids.isEmpty {
                let own = nextLane
                nextLane += 1
                lane[id] = own
                return own
            }
            let lanes = kids.map { walk($0, d + 1) }
            let mean = lanes.reduce(0, +) / Float(lanes.count)
            lane[id] = mean
            return mean
        }
        for r in roots { _ = walk(r, 0) }

        let lanes = Array(lane.values), depths = depth.values.map(Float.init)
        let centerLane = ((lanes.min() ?? 0) + (lanes.max() ?? 0)) / 2
        let centerDepth = ((depths.min() ?? 0) + (depths.max() ?? 0)) / 2
        var out: [String: SIMD3<Float>] = [:]
        for t in turns {
            out[t.id] = [(Float(depth[t.id] ?? 0) - centerDepth) * turnGapX,
                         (centerLane - (lane[t.id] ?? 0)) * turnGapZ,
                         0]
        }
        return out
    }

    // MARK: placement helpers

    /// n points spread evenly over a sphere (Fibonacci spiral)
    static func spread(_ n: Int) -> [SIMD3<Float>] {
        if n == 0 { return [] }
        if n == 1 { return [[0, 0, 1]] }
        let golden = Float.pi * (3 - sqrt(5))
        return (0..<n).map { i in
            let y = 1 - Float(i) / Float(n - 1) * 2
            let r = sqrt(max(0, 1 - y * y))
            let theta = golden * Float(i)
            return [cos(theta) * r, y, sin(theta) * r]
        }
    }

    /// Fan out around one direction so one agent's tools don't overlap.
    static func jitter(_ dir: SIMD3<Float>, _ index: Int, _ count: Int) -> SIMD3<Float> {
        if count <= 1 { return dir }
        let helper: SIMD3<Float> = abs(dir.y) < 0.9 ? [0, 1, 0] : [1, 0, 0]
        let u = simd_normalize(simd_cross(dir, helper))
        let v = simd_normalize(simd_cross(dir, u))
        let angle = Float(index) / Float(count) * 2 * .pi
        return simd_normalize(dir + (u * cos(angle) + v * sin(angle)) * 0.42)
    }

    /// The nearest lattice vertex not used yet, so nodes sit in the structure and never overlap.
    static func snap(_ vertices: [SIMD3<Float>], _ dir: SIMD3<Float>, _ used: inout Set<Int>) -> SIMD3<Float> {
        let d = simd_normalize(dir)
        var best = -1
        var bestDot = -Float.infinity
        for (i, v) in vertices.enumerated() where !used.contains(i) {
            let dot = simd_dot(v, d) / max(simd_length(v), 1e-6)
            if dot > bestDot { bestDot = dot; best = i }
        }
        guard best >= 0 else { return d * simd_length(vertices.first ?? [1, 0, 0]) }
        used.insert(best)
        return vertices[best]
    }

    // MARK: geodesic sphere

    struct Icosphere {
        let vertices: [SIMD3<Float>]
        let edges: [(Int, Int)]
    }

    private static var cache: [String: Icosphere] = [:]

    /// Subdivided icosahedron with shared vertices and unique edges.
    static func icosphere(_ shell: Shell) -> Icosphere {
        let key = "\(shell.radius):\(shell.detail)"
        if let hit = cache[key] { return hit }

        let t = Float((1 + sqrt(5.0)) / 2)
        var vertices: [SIMD3<Float>] = [
            [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
            [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
            [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
        ].map { simd_normalize($0) }
        var faces: [(Int, Int, Int)] = [
            (0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11),
            (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
            (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9),
            (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1),
        ]

        for _ in 0..<shell.detail {
            var mids: [Int: Int] = [:]
            func mid(_ a: Int, _ b: Int) -> Int {
                let k = min(a, b) * 100_000 + max(a, b)
                if let seen = mids[k] { return seen }
                vertices.append(simd_normalize(vertices[a] + vertices[b]))
                mids[k] = vertices.count - 1
                return vertices.count - 1
            }
            var next: [(Int, Int, Int)] = []
            for (a, b, c) in faces {
                let ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
                next += [(a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)]
            }
            faces = next
        }

        var seen = Set<Int>()
        var edges: [(Int, Int)] = []
        for (a, b, c) in faces {
            for (p, q) in [(a, b), (b, c), (c, a)] {
                let k = min(p, q) * 100_000 + max(p, q)
                if seen.insert(k).inserted { edges.append((p, q)) }
            }
        }
        let result = Icosphere(vertices: vertices.map { $0 * shell.radius }, edges: edges)
        cache[key] = result
        return result
    }
}
