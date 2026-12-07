import RealityKit
import UIKit

/// Builds and updates the RealityKit entities for the molecule.
///
///   nucleus     the turn (white, glowing)
///   orbit ring  one per sub-agent, the agent's orb rides on it
///   outer shell the turn's tool calls, colored by kind
///   link        thin line from a follow-up turn to the turn it follows
///
/// Sizes are in meters; the whole molecule stays about 30 cm across.
@MainActor
final class Molecule {
    let root = Entity()          // spins slowly; parented under the placed anchor

    private enum Size {
        static let nucleus: Float = 0.012
        static let glow: Float = 0.02
        static let orbit: Float = 0.032
        static let orb: Float = 0.0055
        static let shell: Float = 0.05
        static let dot: Float = 0.0025
        static let turnSpacing: Float = 0.12
        static let lift: Float = 0.12     // above the surface
    }

    @MainActor private final class TurnNode {
        let entity = Entity()
        let nucleus: ModelEntity
        let glow: ModelEntity
        var agents: [String: AgentNode] = [:]
        var tools: [String: ModelEntity] = [:]
        var toolStatus: [String: String] = [:]
        var link: ModelEntity?
        var status = ""
        var target = SIMD3<Float>(repeating: 0)
        init(nucleus: ModelEntity, glow: ModelEntity) {
            self.nucleus = nucleus
            self.glow = glow
        }
    }

    @MainActor private final class AgentNode {
        let ring: Entity
        let orb: ModelEntity
        let speed: Float
        var angle: Float
        var status = ""
        init(ring: Entity, orb: ModelEntity, speed: Float, angle: Float) {
            self.ring = ring
            self.orb = orb
            self.speed = speed
            self.angle = angle
        }
    }

    private var turns: [String: TurnNode] = [:]
    private var time: Float = 0

    init() {
        root.position = [0, Size.lift, 0]
    }

    func reset() {
        for child in Array(root.children) { child.removeFromParent() }
        turns = [:]
    }

    // MARK: sync from replay state

    func sync(_ state: [Turn]) {
        let positions = layout(state)
        for turn in state {
            let node = turns[turn.id] ?? makeTurn(turn)
            node.target = positions[turn.id] ?? .zero

            if node.status != turn.status {
                node.status = turn.status
                let color = turn.status == "error" ? Palette.failed : UIColor.white
                node.nucleus.model?.materials = [glowMaterial(color, opacity: 1)]
                node.glow.model?.materials = [glowMaterial(color, opacity: 0.18)]
            }

            for (i, agent) in turn.agents.enumerated() {
                let a = node.agents[agent.id] ?? makeAgent(agent, index: i, in: node, turnId: turn.id)
                if a.status != agent.status {
                    a.status = agent.status
                    let color = agent.status == "error" ? Palette.failed : Palette.agent(index: i)
                    a.orb.model?.materials = [glowMaterial(color, opacity: agent.status == "running" ? 1 : 0.75)]
                }
            }

            for (i, tool) in turn.tools.enumerated() {
                let dot = node.tools[tool.id] ?? makeTool(tool, index: i, in: node)
                if node.toolStatus[tool.id] != tool.status {
                    node.toolStatus[tool.id] = tool.status
                    let color = tool.status == "error" ? Palette.failed : Palette.tool(tool.name)
                    dot.model?.materials = [glowMaterial(color, opacity: tool.status == "running" ? 1 : 0.85)]
                }
            }
        }
        updateLinks(state)
    }

    /// Per-frame animation: spin, orbits, pulses for running work, gliding turns.
    func tick(_ dt: Float) {
        time += dt
        root.orientation = simd_quatf(angle: time * 0.25, axis: [0, 1, 0])

        for node in turns.values {
            node.entity.position += (node.target - node.entity.position) * min(1, dt * 4)
            let breathe: Float = node.status == "running" ? 1 + 0.12 * sin(time * 4) : 1
            node.glow.scale = SIMD3(repeating: breathe)

            for a in node.agents.values {
                a.angle += a.speed * dt * (a.status == "running" ? 1 : 0.35)
                a.orb.position = [Size.orbit * cos(a.angle), 0, Size.orbit * sin(a.angle)]
                let s: Float = a.status == "running" ? 1 + 0.25 * sin(time * 6) : 1
                a.orb.scale = SIMD3(repeating: s)
            }
            for (id, dot) in node.tools {
                let running = node.toolStatus[id] == "running"
                dot.scale = SIMD3(repeating: running ? 1.4 + 0.5 * sin(time * 10) : 1)
            }
        }
        // links follow the gliding turns
        for node in turns.values {
            guard let link = node.link, let parentId = link.name.split(separator: ":").last.map(String.init),
                  let parent = turns[parentId] else { continue }
            place(link, from: parent.entity.position, to: node.entity.position)
        }
    }

    // MARK: building

    private func makeTurn(_ turn: Turn) -> TurnNode {
        let nucleus = ModelEntity(mesh: .generateSphere(radius: Size.nucleus), materials: [glowMaterial(.white, opacity: 1)])
        nucleus.name = "turn:\(turn.id)"
        nucleus.collision = CollisionComponent(shapes: [.generateSphere(radius: Size.nucleus * 1.8)])

        let glow = ModelEntity(mesh: .generateSphere(radius: Size.glow), materials: [glowMaterial(.white, opacity: 0.18)])

        // faint outer shell so the tool dots read as one structure
        let shell = ModelEntity(mesh: .generateSphere(radius: Size.shell), materials: [glowMaterial(.white, opacity: 0.04)])

        let node = TurnNode(nucleus: nucleus, glow: glow)
        node.entity.addChild(nucleus)
        node.entity.addChild(glow)
        node.entity.addChild(shell)
        // a new turn starts at its parent so it visibly branches off it
        if let parentId = turn.parentId, let parent = turns[parentId] {
            node.entity.position = parent.entity.position
        }
        root.addChild(node.entity)
        turns[turn.id] = node
        return node
    }

    private func makeAgent(_ agent: Agent, index i: Int, in node: TurnNode, turnId: String) -> AgentNode {
        let ring = Entity()
        // every ring gets its own tilt so the orbits cross like an atom diagram
        let tilt = simd_quatf(angle: 0.9 + Float(i) * 0.55, axis: [1, 0, 0])
        let turnAround = simd_quatf(angle: Float(i) * 2.1, axis: [0, 1, 0])
        ring.orientation = turnAround * tilt

        let torus = ModelEntity(mesh: Self.ringMesh(radius: Size.orbit, thickness: 0.0006),
                                materials: [glowMaterial(Palette.agent(index: i), opacity: 0.35)])
        ring.addChild(torus)

        let orb = ModelEntity(mesh: .generateSphere(radius: Size.orb), materials: [glowMaterial(Palette.agent(index: i), opacity: 1)])
        orb.name = "agent:\(turnId):\(agent.id)"
        orb.collision = CollisionComponent(shapes: [.generateSphere(radius: Size.orb * 2.2)])
        ring.addChild(orb)
        node.entity.addChild(ring)

        let a = AgentNode(ring: ring, orb: orb, speed: 1.2 + Float(i % 3) * 0.3, angle: Float(i) * 1.7)
        node.agents[agent.id] = a
        return a
    }

    private func makeTool(_ tool: Tool, index i: Int, in node: TurnNode) -> ModelEntity {
        let dot = ModelEntity(mesh: .generateSphere(radius: Size.dot), materials: [glowMaterial(Palette.tool(tool.name), opacity: 1)])
        dot.position = Self.shellPoint(i) * Size.shell
        node.entity.addChild(dot)
        node.tools[tool.id] = dot
        return dot
    }

    private func updateLinks(_ state: [Turn]) {
        for turn in state {
            guard let parentId = turn.parentId, let node = turns[turn.id], node.link == nil,
                  turns[parentId] != nil else { continue }
            let link = ModelEntity(mesh: .generateBox(size: 1), materials: [glowMaterial(.white, opacity: 0.45)])
            link.name = "link:\(parentId)"
            root.addChild(link)
            node.link = link
        }
    }

    /// Thin box stretched from one point to another.
    private func place(_ link: ModelEntity, from a: SIMD3<Float>, to b: SIMD3<Float>) {
        let d = b - a
        let len = simd_length(d)
        guard len > 0.0001 else { link.isEnabled = false; return }
        link.isEnabled = true
        link.position = (a + b) / 2
        link.scale = [0.0008, 0.0008, len]
        link.orientation = simd_quatf(from: [0, 0, 1], to: d / len)
    }

    /// Turns sit in a row from the first one, each follow-up one step on,
    /// zig-zagging a little so the links are visible from above too.
    private func layout(_ state: [Turn]) -> [String: SIMD3<Float>] {
        var depth: [String: Int] = [:]
        for turn in state {
            depth[turn.id] = turn.parentId.flatMap { depth[$0] }.map { $0 + 1 } ?? 0
        }
        // siblings at the same depth fan out sideways
        var seen: [Int: Int] = [:]
        var raw: [String: SIMD3<Float>] = [:]
        for turn in state {
            let d = depth[turn.id] ?? 0
            let k = seen[d, default: 0]
            seen[d] = k + 1
            let side: Float = (k == 0 ? 0 : Float((k + 1) / 2) * (k % 2 == 0 ? -1 : 1)) * Size.turnSpacing
            raw[turn.id] = [Float(d) * Size.turnSpacing, (d % 2 == 0 ? 0 : 0.025), side + (d % 2 == 0 ? 0 : 0.03)]
        }
        guard !raw.isEmpty else { return raw }
        let center = raw.values.reduce(SIMD3<Float>(repeating: 0), +) / Float(raw.count)
        return raw.mapValues { $0 - SIMD3(center.x, 0, center.z) }
    }

    /// Spread points over a unit sphere (golden spiral, fixed slots).
    private static func shellPoint(_ i: Int) -> SIMD3<Float> {
        let slots = 26
        let k = i % slots
        let y = 1 - 2 * (Float(k) + 0.5) / Float(slots)
        let r = sqrt(max(0, 1 - y * y))
        let theta = Float(k) * 2.399963 + Float(i / slots) * 0.3
        return [r * cos(theta), y, r * sin(theta)]
    }

    /// A thin torus built by hand (RealityKit on iOS 17 has no torus primitive).
    private static func ringMesh(radius R: Float, thickness r: Float, segments: Int = 64, sides: Int = 6) -> MeshResource {
        var positions: [SIMD3<Float>] = []
        var normals: [SIMD3<Float>] = []
        var indices: [UInt32] = []
        for i in 0...segments {
            let u = Float(i) / Float(segments) * 2 * .pi
            let center = SIMD3<Float>(R * cos(u), 0, R * sin(u))
            let out = SIMD3<Float>(cos(u), 0, sin(u))
            for j in 0...sides {
                let v = Float(j) / Float(sides) * 2 * .pi
                let n = out * cos(v) + SIMD3<Float>(0, 1, 0) * sin(v)
                positions.append(center + n * r)
                normals.append(n)
            }
        }
        let row = UInt32(sides + 1)
        for i in 0..<UInt32(segments) {
            for j in 0..<UInt32(sides) {
                let a = i * row + j, b = (i + 1) * row + j
                indices += [a, b, a + 1, b, b + 1, a + 1]
            }
        }
        var desc = MeshDescriptor(name: "ring")
        desc.positions = MeshBuffer(positions)
        desc.normals = MeshBuffer(normals)
        desc.primitives = .triangles(indices)
        return (try? MeshResource.generate(from: [desc])) ?? .generateSphere(radius: r)
    }

    private func glowMaterial(_ color: UIColor, opacity: Float) -> UnlitMaterial {
        var m = UnlitMaterial(color: color)
        if opacity < 1 { m.blending = .transparent(opacity: .init(floatLiteral: opacity)) }
        return m
    }
}

/// Colors matching the web viewer's tool kinds.
enum Palette {
    static let failed = UIColor(red: 1.0, green: 0.27, blue: 0.3, alpha: 1)

    static func tool(_ name: String) -> UIColor {
        switch name {
        case "Read", "NotebookRead", "LS":
            return UIColor(red: 0.2, green: 0.9, blue: 1.0, alpha: 1)        // cyan
        case "Edit", "MultiEdit", "Write", "NotebookEdit":
            return UIColor(red: 0.3, green: 1.0, blue: 0.5, alpha: 1)        // green
        case "Bash", "PowerShell":
            return UIColor(red: 0.7, green: 0.45, blue: 1.0, alpha: 1)       // purple
        case "Grep", "Glob":
            return UIColor(red: 0.3, green: 0.55, blue: 1.0, alpha: 1)       // blue
        case "WebFetch", "WebSearch":
            return UIColor(red: 1.0, green: 0.45, blue: 0.8, alpha: 1)       // pink
        case "Agent", "Task":
            return UIColor(red: 1.0, green: 0.75, blue: 0.2, alpha: 1)       // amber
        default:
            return UIColor(white: 0.8, alpha: 1)
        }
    }

    private static let agents: [UIColor] = [
        UIColor(red: 0.35, green: 0.85, blue: 1.0, alpha: 1),
        UIColor(red: 1.0, green: 0.6, blue: 0.3, alpha: 1),
        UIColor(red: 0.6, green: 1.0, blue: 0.5, alpha: 1),
        UIColor(red: 0.85, green: 0.55, blue: 1.0, alpha: 1),
        UIColor(red: 1.0, green: 0.9, blue: 0.4, alpha: 1),
    ]

    static func agent(index: Int) -> UIColor { agents[index % agents.count] }
}
