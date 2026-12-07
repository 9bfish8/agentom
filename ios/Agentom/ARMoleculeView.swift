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
        config.environmentTexturing = .none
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
    }

    @MainActor
    final class Coordinator: NSObject, ARSessionDelegate {
        private let replay: Replay
        private let state: ARState
        private weak var view: ARView?
        private var anchor: AnchorEntity?
        private let molecule = Molecule()
        private var subscriptions: Set<AnyCancellable> = []
        private var updateSub: Cancellable?
        private var lastReset = 0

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
                self?.molecule.tick(Float(event.deltaTime))
            }
        }

        func applyReset(token: Int) {
            guard token != lastReset else { return }
            lastReset = token
            anchor?.removeFromParent()
            anchor = nil
            replay.clear()
            molecule.reset()
            state.phase = hasPlane ? .readyToPlace : .searching
        }

        private var hasPlane: Bool {
            view?.session.currentFrame?.anchors.contains { $0 is ARPlaneAnchor } ?? false
        }

        @objc func tapped(_ gesture: UITapGestureRecognizer) {
            guard let view else { return }
            let point = gesture.location(in: view)

            // tapping a nucleus or an agent orb opens its sheet
            if let hit = view.entity(at: point), let selection = describe(hit.name) {
                state.selection = selection
                return
            }
            guard anchor == nil else { return }

            guard let result = view.raycast(from: point, allowing: .estimatedPlane, alignment: .horizontal).first else { return }
            let anchor = AnchorEntity(world: result.worldTransform)
            anchor.addChild(molecule.root)
            view.scene.addAnchor(anchor)
            self.anchor = anchor
            state.phase = .placed
            replay.start()
        }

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
