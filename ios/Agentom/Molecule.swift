import RealityKit
import UIKit

/// Draws the conversation like the web viewer's AtomScene, in the room.
///
///   nucleus       bright core + halos (fake bloom), label underneath
///   lattice       two geodesic shells, lines + vertex points
///   agents/tools  orbs snapped to lattice vertices, with halos and labels
///   bonds         nucleus→agent, agent→tool
///   pulses        a line with a travelling spark while agents talk
///   turn bonds    follow-up turns linked to the turn they follow
///
/// Layout comes from `AtomLayout` (a port of the web's atom.ts) in model pixels,
/// scaled here to meters so the molecule is about 30 cm across at zoom 1.
@MainActor
final class Molecule {
    /// Placed under an anchor. Carries the lift above the surface and the zoom.
    let holder = Entity()
    /// Spins slowly inside the holder.
    private let root = Entity()

    var zoom: Float = 1 {
        didSet { holder.scale = SIMD3(repeating: zoom) }
    }

    static let lift: Float = 0.1
    /// meters per model pixel
    private static let s: Float = 0.0002
    /// orbs read better a little larger in a real room than on a monitor
    private static let orbBoost: Float = 1.3

    private static func m(_ p: SIMD3<Float>) -> SIMD3<Float> { [p.x * s, -p.y * s, p.z * s] }

    // MARK: entity bookkeeping

    @MainActor private final class NodeView {
        let entity = Entity()
        let core: ModelEntity
        let halo: ModelEntity
        let label = OrbLabel()
        let isAgent: Bool
        var status = ""
        var target = SIMD3<Float>(repeating: 0)
        init(core: ModelEntity, halo: ModelEntity, isAgent: Bool) {
            self.core = core
            self.halo = halo
            self.isAgent = isAgent
        }
    }

    @MainActor private final class BondView {
        let rod: ModelEntity
        let fromId: String?   // nil = nucleus
        let toId: String
        var key = ""
        init(rod: ModelEntity, fromId: String?, toId: String) {
            self.rod = rod
            self.fromId = fromId
            self.toId = toId
        }
    }

    @MainActor private final class PulseView {
        let rod: ModelEntity
        let spark: ModelEntity
        var from = SIMD3<Float>(repeating: 0)
        var to = SIMD3<Float>(repeating: 0)
        var fromId = "", toId = ""
        init(rod: ModelEntity, spark: ModelEntity) {
            self.rod = rod
            self.spark = spark
        }
    }

    @MainActor private final class TurnView {
        let entity = Entity()
        let shells = Entity()      // rotates; the nucleus stays still so it reads
        let core: ModelEntity
        let halo: ModelEntity
        let bloom: ModelEntity
        let label = OrbLabel()
        var nodes: [String: NodeView] = [:]
        var bonds: [String: BondView] = [:]
        var pulses: [String: PulseView] = [:]
        var status = ""
        var labelKey = ""
        var target = SIMD3<Float>(repeating: 0)
        var link: ModelEntity?
        var parentId: String?
        init(core: ModelEntity, halo: ModelEntity, bloom: ModelEntity) {
            self.core = core
            self.halo = halo
            self.bloom = bloom
        }
    }

    private var turns: [String: TurnView] = [:]
    private var time: Float = 0
    private static let unitBox = MeshResource.generateBox(size: 1)
    private static let unitSphere = MeshResource.generateSphere(radius: 1)

    init() {
        holder.position = [0, Self.lift, 0]
        holder.addChild(root)
    }

    func reset() {
        for child in Array(root.children) { child.removeFromParent() }
        turns = [:]
    }

    // MARK: sync from replay state

    func sync(_ state: [Turn]) {
        let origins = AtomLayout.layoutTurns(state)
        for turn in state {
            let view = turns[turn.id] ?? makeTurn(turn)
            view.target = Self.m(origins[turn.id] ?? .zero)
            let atom = AtomLayout.build(turn)

            if view.status != atom.nucleusStatus {
                view.status = atom.nucleusStatus
                let color = Palette.status(atom.nucleusStatus)
                view.core.model?.materials = [core(color, intensity: 1.6)]
                view.halo.model?.materials = [glow(color, opacity: 0.22)]
                view.bloom.model?.materials = [glow(color, opacity: 0.07)]
            }
            let title = shortTitle(turn.title, 22)
            let key = "\(title)|\(turn.rootLabel)|\(atom.nucleusStatus)"
            if view.labelKey != key {
                view.labelKey = key
                view.label.set(title: title, subtitle: turn.rootLabel, accent: Palette.status(atom.nucleusStatus), size: 0.0042)
            }

            for node in atom.nodes { syncNode(node, turnId: turn.id, in: view) }
            for bond in atom.bonds { syncBond(bond, in: view) }
            syncPulses(atom.pulses, in: view)
        }
        updateTurnLinks()
    }

    private func syncNode(_ node: AtomLayout.Node, turnId: String, in turn: TurnView) {
        let isAgent = node.kind == .agent
        let view = turn.nodes[node.id] ?? {
            let r = (isAgent ? 15 : 9) * Self.s * Self.orbBoost
            let core = ModelEntity(mesh: Self.unitSphere, materials: [])
            core.scale = SIMD3(repeating: r)
            core.name = isAgent ? "agent:\(turnId):\(node.id)" : "tool:\(turnId):\(node.id.replacingOccurrences(of: "tool:", with: ""))"
            core.collision = CollisionComponent(shapes: [.generateSphere(radius: 2.4)])  // in unit-sphere space
            let halo = ModelEntity(mesh: Self.unitSphere, materials: [])
            halo.scale = SIMD3(repeating: r * 2.4)
            noShadow(halo)
            let v = NodeView(core: core, halo: halo, isAgent: isAgent)
            v.entity.addChild(core)
            v.entity.addChild(halo)
            v.label.entity.position = [0, r * 2.6, 0]
            v.entity.addChild(v.label.entity)
            v.entity.position = Self.m(node.position) * 0.6   // grow out from the nucleus
            turn.shells.addChild(v.entity)
            turn.nodes[node.id] = v
            return v
        }()
        view.target = Self.m(node.position)

        let color = isAgent ? Palette.status(node.status) : Palette.tool(status: node.status, kind: node.toolKind ?? .other)
        if view.status != node.status {
            view.status = node.status
            view.core.model?.materials = [core(color, intensity: isAgent ? 1.3 : 1.0)]
            view.halo.model?.materials = [glow(color, opacity: node.status == "error" ? 0.3 : 0.14)]
            if isAgent {
                view.label.set(title: node.label, subtitle: node.status, accent: color, size: 0.0032)
            } else {
                view.label.set(title: node.label, subtitle: nil, accent: color, size: 0.0026)
            }
        }
        view.label.entity.isEnabled = node.labeled
    }

    private func syncBond(_ bond: AtomLayout.Bond, in turn: TurnView) {
        let view = turn.bonds[bond.id] ?? {
            let rod = ModelEntity(mesh: Self.unitBox, materials: [])
            noShadow(rod)
            turn.shells.addChild(rod)
            let v = BondView(rod: rod, fromId: bond.fromId, toId: bond.toId)
            turn.bonds[bond.id] = v
            return v
        }()
        let key = "\(bond.status)"
        if view.key != key {
            view.key = key
            let color = bond.isAgent ? Palette.status(bond.status) : Palette.tool(status: bond.status, kind: bond.toolKind ?? .other)
            view.rod.model?.materials = [glow(color, opacity: bond.isAgent ? 0.45 : 0.3)]
        }
    }

    private func syncPulses(_ pulses: [AtomLayout.Pulse], in turn: TurnView) {
        for pulse in pulses {
            let view = turn.pulses[pulse.id] ?? {
                let rod = ModelEntity(mesh: Self.unitBox, materials: [glow(Palette.pulse, opacity: 0.7)])
                let spark = ModelEntity(mesh: Self.unitSphere, materials: [core(Palette.spark, intensity: 2.5)])
                spark.scale = SIMD3(repeating: 0.0016)
                noShadow(rod)
                noShadow(spark)
                turn.shells.addChild(rod)
                turn.shells.addChild(spark)
                let v = PulseView(rod: rod, spark: spark)
                let ends = pulse.id.split(separator: "|").map(String.init)
                // ids of the two ends; the nucleus has the turn's id and no node
                v.fromId = ends.first ?? ""
                v.toId = ends.last ?? ""
                turn.pulses[pulse.id] = v
                return v
            }()
            view.from = Self.m(pulse.from)
            view.to = Self.m(pulse.to)
            view.rod.isEnabled = pulse.active
            view.spark.isEnabled = pulse.active
        }
    }

    private func updateTurnLinks() {
        for view in turns.values {
            guard let parentId = view.parentId, view.link == nil, turns[parentId] != nil else { continue }
            let link = ModelEntity(mesh: Self.unitBox, materials: [glow(Palette.turnBond, opacity: 0.55)])
            noShadow(link)
            root.addChild(link)
            view.link = link
        }
    }

    // MARK: per frame

    /// Spin, glide toward layout targets, breathe busy nodes, keep labels facing the camera.
    func tick(_ dt: Float, camera: SIMD3<Float>?) {
        time += dt
        root.orientation = simd_quatf(angle: time * 0.1, axis: [0, 1, 0])
        let ease = min(1, dt * 4)

        for turn in turns.values {
            turn.entity.position += (turn.target - turn.entity.position) * ease
            turn.shells.orientation = simd_quatf(angle: time * 0.035, axis: [0, 1, 0])

            let busy = turn.status == "running" || turn.status == "calling" || turn.status == "thinking"
            let breathe: Float = busy ? 1 + 0.14 * sin(time * 2.4) : 1
            turn.halo.scale = SIMD3(repeating: AtomLayout.nucleusRadius * Self.s * breathe)
            turn.bloom.scale = SIMD3(repeating: AtomLayout.nucleusRadius * Self.s * 1.9 * breathe)

            for node in turn.nodes.values {
                node.entity.position += (node.target - node.entity.position) * ease
                let r = (node.isAgent ? 15 : 9) * Self.s * Self.orbBoost
                switch node.status {
                case "error":
                    let blink = 0.5 + 0.5 * sin(time * 7)
                    node.halo.scale = SIMD3(repeating: r * 2.4 * (1 + 0.45 * blink))
                case "running", "calling", "thinking":
                    node.halo.scale = SIMD3(repeating: r * 2.4 * (1 + 0.18 * sin(time * 3)))
                default:
                    node.halo.scale = SIMD3(repeating: r * 2.4)
                }
            }

            func pos(_ id: String?) -> SIMD3<Float> {
                guard let id, let n = turn.nodes[id] else { return .zero }
                return n.entity.position
            }
            for bond in turn.bonds.values {
                let a = pos(bond.fromId), b = pos(bond.toId)
                let near = simd_length(b - a) > 0 ? simd_normalize(b - a) * (AtomLayout.nucleusRadius * Self.s * 0.5) : .zero
                place(bond.rod, from: bond.fromId == nil ? near : a, to: b,
                      thickness: turn.nodes[bond.toId]?.isAgent == true ? 0.00035 : 0.00022)
            }
            for pulse in turn.pulses.values where pulse.rod.isEnabled {
                let a = turn.nodes[pulse.fromId].map { $0.entity.position } ?? .zero
                let b = turn.nodes[pulse.toId].map { $0.entity.position } ?? .zero
                place(pulse.rod, from: a, to: b, thickness: 0.0005)
                let t = (time.truncatingRemainder(dividingBy: 1.4)) / 1.4
                pulse.spark.position = a + (b - a) * t
            }

            if let link = turn.link, let parentId = turn.parentId, let parent = turns[parentId] {
                place(link, from: parent.entity.position, to: turn.entity.position, thickness: 0.0006)
            }
        }

        if let camera { faceCamera(camera) }
    }

    /// Labels always turn toward you, like the web's HTML labels.
    private func faceCamera(_ camera: SIMD3<Float>) {
        func face(_ e: Entity) {
            guard e.isEnabled, e.isEnabledInHierarchy else { return }
            let p = e.position(relativeTo: nil)
            let dir = camera - p
            guard simd_length(dir) > 0.001 else { return }
            let flat = simd_normalize(dir)
            // +Z of the label toward the camera, keep it upright
            let yaw = atan2(flat.x, flat.z)
            let pitch = -asin(max(-1, min(1, flat.y)))
            let q = simd_quatf(angle: yaw, axis: [0, 1, 0]) * simd_quatf(angle: pitch, axis: [1, 0, 0])
            e.setOrientation(q, relativeTo: nil)
        }
        for turn in turns.values {
            face(turn.label.entity)
            for node in turn.nodes.values { face(node.label.entity) }
        }
    }

    // MARK: building

    private func makeTurn(_ turn: Turn) -> TurnView {
        let r = AtomLayout.nucleusRadius * Self.s
        let core = ModelEntity(mesh: Self.unitSphere, materials: [])
        core.scale = SIMD3(repeating: r * 0.52 * 1.15)
        core.name = "turn:\(turn.id)"
        core.collision = CollisionComponent(shapes: [.generateSphere(radius: 1.8)])
        let halo = ModelEntity(mesh: Self.unitSphere, materials: [])
        let bloom = ModelEntity(mesh: Self.unitSphere, materials: [])
        noShadow(halo)
        noShadow(bloom)

        let view = TurnView(core: core, halo: halo, bloom: bloom)
        view.parentId = turn.parentId
        view.entity.addChild(core)
        view.entity.addChild(halo)
        view.entity.addChild(bloom)
        view.label.entity.position = [0, -r * 2.2, 0]
        view.entity.addChild(view.label.entity)

        view.shells.addChild(Self.lattice(AtomLayout.shells.inner, lineOpacity: 0.32, pointOpacity: 0.7))
        view.shells.addChild(Self.lattice(AtomLayout.shells.outer, lineOpacity: 0.18, pointOpacity: 0.45))
        view.entity.addChild(view.shells)

        // a follow-up starts at its parent so it visibly branches off it
        if let parentId = turn.parentId, let parent = turns[parentId] {
            view.entity.position = parent.entity.position
        }
        root.addChild(view.entity)
        turns[turn.id] = view
        return view
    }

    /// Thin box stretched from one point to another.
    private func place(_ rod: ModelEntity, from a: SIMD3<Float>, to b: SIMD3<Float>, thickness: Float) {
        let d = b - a
        let len = simd_length(d)
        guard len > 0.0001 else { rod.isEnabled = false; return }
        rod.isEnabled = true
        rod.position = (a + b) / 2
        rod.scale = [thickness, thickness, len]
        rod.orientation = simd_quatf(from: [0, 0, 1], to: d / len)
    }

    // MARK: lattice mesh

    private static var latticeMeshes: [String: (lines: MeshResource, points: MeshResource)] = [:]

    /// One shell's geodesic lattice: every edge a thin prism, every vertex a tiny
    /// octahedron, merged into two meshes so it costs two draw calls.
    private static func lattice(_ shell: AtomLayout.Shell, lineOpacity: Float, pointOpacity: Float) -> Entity {
        let key = "\(shell.radius):\(shell.detail)"
        let meshes = latticeMeshes[key] ?? {
            let ico = AtomLayout.icosphere(shell)
            let verts = ico.vertices.map { m($0) }
            let made = (lines: prisms(verts, ico.edges, thickness: 0.00022),
                        points: octahedra(verts, radius: 0.00055))
            latticeMeshes[key] = made
            return made
        }()
        let e = Entity()
        var lineMat = UnlitMaterial(color: Palette.lattice)
        lineMat.blending = .transparent(opacity: .init(floatLiteral: lineOpacity))
        var pointMat = UnlitMaterial(color: Palette.latticePoint)
        pointMat.blending = .transparent(opacity: .init(floatLiteral: pointOpacity))
        let lines = ModelEntity(mesh: meshes.lines, materials: [lineMat])
        let points = ModelEntity(mesh: meshes.points, materials: [pointMat])
        noShadowStatic(lines)
        noShadowStatic(points)
        e.addChild(lines)
        e.addChild(points)
        return e
    }

    private static func prisms(_ v: [SIMD3<Float>], _ edges: [(Int, Int)], thickness: Float) -> MeshResource {
        var pos: [SIMD3<Float>] = []
        var idx: [UInt32] = []
        pos.reserveCapacity(edges.count * 6)
        for (a, b) in edges {
            let p = v[a], q = v[b]
            let d = simd_normalize(q - p)
            let helper: SIMD3<Float> = abs(d.y) < 0.9 ? [0, 1, 0] : [1, 0, 0]
            let u = simd_normalize(simd_cross(d, helper)) * thickness
            let w = simd_normalize(simd_cross(d, u)) * thickness
            let ring = [u, -u * 0.5 + w * 0.866, -u * 0.5 - w * 0.866]
            let base = UInt32(pos.count)
            for o in ring { pos.append(p + o) }
            for o in ring { pos.append(q + o) }
            for i in 0..<UInt32(3) {
                let j = (i + 1) % 3
                idx += [base + i, base + j, base + 3 + i, base + j, base + 3 + j, base + 3 + i]
            }
        }
        return mesh(pos, idx, name: "lattice-lines")
    }

    private static func octahedra(_ v: [SIMD3<Float>], radius r: Float) -> MeshResource {
        let dirs: [SIMD3<Float>] = [[r, 0, 0], [-r, 0, 0], [0, r, 0], [0, -r, 0], [0, 0, r], [0, 0, -r]]
        let faces: [UInt32] = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5]
        var pos: [SIMD3<Float>] = []
        var idx: [UInt32] = []
        for p in v {
            let base = UInt32(pos.count)
            for d in dirs { pos.append(p + d) }
            idx += faces.map { $0 + base }
        }
        return mesh(pos, idx, name: "lattice-points")
    }

    private static func mesh(_ pos: [SIMD3<Float>], _ idx: [UInt32], name: String) -> MeshResource {
        var desc = MeshDescriptor(name: name)
        desc.positions = MeshBuffer(pos)
        desc.primitives = .triangles(idx)
        return (try? MeshResource.generate(from: [desc])) ?? .generateSphere(radius: 0.0001)
    }

    // MARK: materials

    /// White-hot core tinted by its color, like the web's emissive orbs under bloom.
    private func core(_ color: UIColor, intensity: Float) -> PhysicallyBasedMaterial {
        var m = PhysicallyBasedMaterial()
        m.baseColor = .init(tint: color.mixed(with: .white, 0.55))
        m.emissiveColor = .init(color: color)
        m.emissiveIntensity = intensity
        m.roughness = 0.2
        m.metallic = 0.0
        m.clearcoat = 1.0
        return m
    }

    /// See-through glow shell.
    private func glow(_ color: UIColor, opacity: Float) -> UnlitMaterial {
        var m = UnlitMaterial(color: color)
        m.blending = .transparent(opacity: .init(floatLiteral: opacity))
        return m
    }

    private func noShadow(_ e: Entity) { Self.noShadowStatic(e) }

    private static func noShadowStatic(_ e: Entity) {
        if #available(iOS 18.0, *) {
            e.components.set(DynamicLightShadowComponent(castsShadow: false))
        }
    }

    private func shortTitle(_ text: String, _ max: Int) -> String {
        let line = text.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n").first ?? ""
        return line.count > max ? String(line.prefix(max)) + "…" : line
    }
}

/// A floating label: dark plate, colored bar on the left, bold title and a dim second line.
@MainActor
final class OrbLabel {
    let entity = Entity()
    private var key = ""
    private static var meshCache: [String: MeshResource] = [:]

    func set(title: String, subtitle: String?, accent: UIColor, size: CGFloat) {
        let k = "\(title)|\(subtitle ?? "")|\(accent.description)|\(size)"
        guard k != key else { return }
        key = k
        for c in Array(entity.children) { c.removeFromParent() }

        let titleMesh = Self.text(title, size: size, weight: .semibold)
        let titleBounds = titleMesh.bounds
        var width = titleBounds.extents.x
        var height = titleBounds.extents.y
        var subMesh: MeshResource?
        if let subtitle, !subtitle.isEmpty {
            let m = Self.text(subtitle, size: size * 0.78, weight: .regular)
            subMesh = m
            width = max(width, m.bounds.extents.x)
            height += m.bounds.extents.y + Float(size) * 0.25
        }
        let pad = Float(size) * 0.6
        let plateW = width + pad * 2, plateH = height + pad * 1.4
        let top = plateH / 2 - pad * 0.7

        var plateMat = UnlitMaterial(color: UIColor(red: 0.02, green: 0.04, blue: 0.09, alpha: 1))
        plateMat.blending = .transparent(opacity: 0.72)
        let plate = ModelEntity(mesh: .generatePlane(width: plateW, height: plateH, cornerRadius: Float(size) * 0.3),
                                materials: [plateMat])
        entity.addChild(plate)

        let bar = ModelEntity(mesh: .generatePlane(width: Float(size) * 0.18, height: plateH * 0.86),
                              materials: [UnlitMaterial(color: accent)])
        bar.position = [-plateW / 2 + Float(size) * 0.2, 0, 0.00005]
        entity.addChild(bar)

        let t = ModelEntity(mesh: titleMesh, materials: [UnlitMaterial(color: .white)])
        t.position = [-plateW / 2 + pad - titleBounds.min.x, top - titleBounds.max.y, 0.0001]
        entity.addChild(t)

        if let subMesh {
            let b = subMesh.bounds
            let s = ModelEntity(mesh: subMesh, materials: [UnlitMaterial(color: accent.mixed(with: .white, 0.3))])
            s.position = [-plateW / 2 + pad - b.min.x, top - titleBounds.extents.y - Float(size) * 0.25 - b.max.y, 0.0001]
            entity.addChild(s)
        }
        if #available(iOS 18.0, *) {
            for c in entity.children { c.components.set(DynamicLightShadowComponent(castsShadow: false)) }
        }
    }

    private static func text(_ string: String, size: CGFloat, weight: UIFont.Weight) -> MeshResource {
        let k = "\(string)|\(size)|\(weight.rawValue)"
        if let hit = meshCache[k] { return hit }
        let m = MeshResource.generateText(string, extrusionDepth: 0.00005,
                                          font: .systemFont(ofSize: size, weight: weight),
                                          containerFrame: .zero, alignment: .left, lineBreakMode: .byTruncatingTail)
        meshCache[k] = m
        return m
    }
}

private extension UIColor {
    func mixed(with other: UIColor, _ t: CGFloat) -> UIColor {
        var r1: CGFloat = 0, g1: CGFloat = 0, b1: CGFloat = 0, a1: CGFloat = 0
        var r2: CGFloat = 0, g2: CGFloat = 0, b2: CGFloat = 0, a2: CGFloat = 0
        getRed(&r1, green: &g1, blue: &b1, alpha: &a1)
        other.getRed(&r2, green: &g2, blue: &b2, alpha: &a2)
        return UIColor(red: r1 + (r2 - r1) * t, green: g1 + (g2 - g1) * t, blue: b1 + (b2 - b1) * t, alpha: 1)
    }
}
