import ARKit
import Combine
import RealityKit
import SwiftUI

/// What the user tapped, shown in a small sheet.
struct Selection: Identifiable {
    let id = UUID()
    let title: String
    let kind: String
    let status: String
    let tools: Int
    let detail: String
}

/// Shared between the SwiftUI overlay and the AR view.
@MainActor
final class ARState: ObservableObject {
    enum Phase { case searching, readyToPlace, placed }
    @Published var phase: Phase = .searching
    @Published var selection: Selection?
    /// Bumped to ask the AR view to drop the current placement.
    @Published var resetToken = 0
    /// The molecule follows your open hand instead of staying on the surface.
    @Published var palmMode = false
    /// Fingertips and wrist of the hand the camera sees, for the overlay dots.
    @Published var handPoints: [CGPoint] = []
    @Published var zoom: Float = 1
}

struct ARMoleculeView: UIViewRepresentable {
    @ObservedObject var replay: Replay
    @ObservedObject var state: ARState

    func makeCoordinator() -> Coordinator { Coordinator(replay: replay, state: state) }

    func makeUIView(context: Context) -> ARView {
        let view = ARView(frame: .zero, cameraMode: .ar, automaticallyConfigureSession: false)
        view.environment.background = .cameraFeed()
        view.renderOptions.insert(.disableMotionBlur)

        let config = ARWorldTrackingConfiguration()
        config.planeDetection = [.horizontal]
        config.environmentTexturing = .automatic   // real reflections on the glossy balls
        view.session.delegate = context.coordinator
        view.session.run(config)

        let coaching = ARCoachingOverlayView()
        coaching.session = view.session
        coaching.goal = .horizontalPlane
        coaching.activatesAutomatically = true
        coaching.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(coaching)

        view.addGestureRecognizer(UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped(_:))))
        context.coordinator.attach(to: view)
        return view
    }

    func updateUIView(_ view: ARView, context: Context) {
        context.coordinator.applyReset(token: state.resetToken)
        context.coordinator.applyPalmMode(state.palmMode)
    }

    @MainActor
    final class Coordinator: NSObject, ARSessionDelegate {
        private let replay: Replay
        private let state: ARState
        private weak var view: ARView?
        private var anchor: AnchorEntity?
        private let molecule = Molecule()
        private let hands = HandTracker()
        private var subscriptions: Set<AnyCancellable> = []
        private var updateSub: Cancellable?
        private var lastReset = 0
        private var palmMode = false

        // hand gesture state
        private var smoothedSpread: Float?
        private var gestureBase: (spread: Float, zoom: Float)?
        private var lastHandSeen = Date.distantPast
        private var palmTarget: SIMD3<Float>?

        init(replay: Replay, state: ARState) {
            self.replay = replay
            self.state = state
        }

        func attach(to view: ARView) {
            self.view = view
            replay.$turns
                .receive(on: RunLoop.main)
                .sink { [weak self] turns in
                    guard let self else { return }
                    if turns.isEmpty { self.molecule.reset() }
                    self.molecule.sync(turns)
                }
                .store(in: &subscriptions)
            updateSub = view.scene.subscribe(to: SceneEvents.Update.self) { [weak self] event in
                self?.frameUpdate(Float(event.deltaTime))
            }
        }

        private func frameUpdate(_ dt: Float) {
            molecule.tick(dt, camera: view?.cameraTransform.translation)
            // glide toward the hand instead of jumping with every detection
            if palmMode, let target = palmTarget, anchor != nil {
                let current = molecule.holder.position(relativeTo: nil)
                molecule.holder.setPosition(current + (target - current) * min(1, dt * 8), relativeTo: nil)
            }
        }

        func applyReset(token: Int) {
            guard token != lastReset else { return }
            lastReset = token
            anchor?.removeFromParent()
            anchor = nil
            replay.clear()
            molecule.reset()
            molecule.holder.position = [0, Molecule.lift, 0]
            molecule.zoom = 1
            gestureBase = nil
            state.phase = hasPlane ? .readyToPlace : .searching
        }

        func applyPalmMode(_ on: Bool) {
            guard on != palmMode else { return }
            palmMode = on
            palmTarget = nil
            if on {
                // no need to find a surface first: start right away in front of the camera
                if anchor == nil { placeInFront() }
            } else {
                molecule.holder.position = [0, Molecule.lift, 0]
            }
        }

        private var hasPlane: Bool {
            view?.session.currentFrame?.anchors.contains { $0 is ARPlaneAnchor } ?? false
        }

        // MARK: placing

        @objc func tapped(_ gesture: UITapGestureRecognizer) {
            guard let view else { return }
            let point = gesture.location(in: view)

            // tapping a nucleus or an agent orb opens its sheet
            if let hit = view.entity(at: point), let selection = describe(hit.name) {
                state.selection = selection
                return
            }
            guard anchor == nil else { return }

            if let result = view.raycast(from: point, allowing: .estimatedPlane, alignment: .horizontal).first {
                place(at: result.worldTransform.translation, onSurface: true)
            } else {
                // no surface found yet: float it half a meter in front of you
                placeInFront()
            }
        }

        private func placeInFront() {
            guard let camera = view?.session.currentFrame?.camera.transform else { return }
            let forward = -SIMD3<Float>(camera.columns.2.x, camera.columns.2.y, camera.columns.2.z)
            let flat = simd_normalize(SIMD3<Float>(forward.x, 0, forward.z) + SIMD3(0.0001, 0, 0))
            let p = camera.translation + flat * 0.5 - SIMD3<Float>(0, Molecule.lift, 0)
            place(at: p, onSurface: false)
        }

        private func place(at position: SIMD3<Float>, onSurface: Bool) {
            guard let view else { return }
            let anchor = AnchorEntity(world: position)
            anchor.addChild(molecule.holder)
            addLighting(to: anchor, shadowCatcher: onSurface)
            view.scene.addAnchor(anchor)
            self.anchor = anchor
            state.phase = .placed
            replay.start()
        }

        /// A key light for shading, and on a real surface an invisible floor
        /// that catches the molecule's shadow so it sits in the room.
        private func addLighting(to anchor: AnchorEntity, shadowCatcher: Bool) {
            let light = DirectionalLight()
            light.light.intensity = 2500
            light.shadow = DirectionalLightComponent.Shadow(maximumDistance: 1.5, depthBias: 2)
            anchor.addChild(light)
            light.look(at: [0, 0, 0], from: [0.25, 1.0, 0.35], relativeTo: anchor)

            if shadowCatcher {
                let floor = ModelEntity(mesh: .generatePlane(width: 1.2, depth: 1.2),
                                        materials: [OcclusionMaterial(receivesDynamicLighting: true)])
                anchor.addChild(floor)
            }
        }

        // MARK: hand

        nonisolated func session(_ session: ARSession, didUpdate frame: ARFrame) {
            MainActor.assumeIsolated {
                guard let view = self.view else { return }
                self.hands.process(frame, viewSize: view.bounds.size) { [weak self] reading in
                    self?.handle(reading)
                }
            }
        }

        private func handle(_ reading: HandReading?) {
            guard let reading else {
                if !state.handPoints.isEmpty { state.handPoints = [] }
                // a short dropout keeps the gesture going; a longer one ends it
                if Date().timeIntervalSince(lastHandSeen) > 0.6 {
                    gestureBase = nil
                    smoothedSpread = nil
                }
                return
            }
            lastHandSeen = Date()
            state.handPoints = reading.points

            // bunch the fingertips, then spread them → zoom in (and the reverse)
            let s = smoothedSpread.map { $0 + (reading.spread - $0) * 0.35 } ?? reading.spread
            smoothedSpread = s
            if anchor != nil {
                if let base = gestureBase {
                    let z = base.zoom * pow(s / base.spread, 1.3)
                    let clamped = min(4, max(0.3, z))
                    molecule.zoom = clamped
                    state.zoom = clamped
                } else {
                    gestureBase = (s, molecule.zoom)
                }
            }

            // in palm mode, float a little above the hand
            if palmMode, let view, let ray = view.ray(through: reading.palm) {
                let lift = SIMD3<Float>(0, 0.06 + 0.03 * molecule.zoom, 0)
                palmTarget = ray.origin + ray.direction * reading.distance + lift
            }
        }

        // MARK: info sheet

        private func describe(_ name: String) -> Selection? {
            let parts = name.split(separator: ":").map(String.init)
            guard parts.count >= 2, let turn = replay.turns.first(where: { $0.id == parts[1] }) else { return nil }
            switch parts[0] {
            case "turn":
                return Selection(title: turn.title, kind: turn.parentId == nil ? "Turn" : "Follow-up turn",
                                 status: turn.status, tools: turn.allToolCount, detail: turn.summary)
            case "agent" where parts.count >= 3:
                guard let agent = turn.agents.first(where: { $0.id == parts[2] }) else { return nil }
                return Selection(title: agent.label, kind: "Agent · \(agent.role)", status: agent.status,
                                 tools: turn.toolCount(for: agent.id), detail: agent.summary)
            case "tool" where parts.count >= 3:
                guard let tool = turn.tools.first(where: { $0.id == parts[2] }) else { return nil }
                let owner = tool.agentId == turn.id ? turn.rootLabel
                    : turn.agents.first(where: { $0.id == tool.agentId })?.label ?? tool.agentId
                return Selection(title: tool.label, kind: "Tool call · \(tool.kind.rawValue)", status: tool.status,
                                 tools: 1, detail: "Called by \(owner)")
            default:
                return nil
            }
        }

        nonisolated func session(_ session: ARSession, didAdd anchors: [ARAnchor]) {
            guard anchors.contains(where: { $0 is ARPlaneAnchor }) else { return }
            Task { @MainActor in
                if self.state.phase == .searching { self.state.phase = .readyToPlace }
            }
        }
    }
}

private extension simd_float4x4 {
    var translation: SIMD3<Float> { [columns.3.x, columns.3.y, columns.3.z] }
}
