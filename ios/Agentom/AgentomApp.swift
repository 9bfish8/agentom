import SwiftUI

@main
struct AgentomApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
        }
    }
}

struct ContentView: View {
    @StateObject private var replay = Replay()
    @StateObject private var state = ARState()

    var body: some View {
        ZStack {
            ARMoleculeView(replay: replay, state: state)
                .ignoresSafeArea()

            HandDots(points: state.handPoints)
                .ignoresSafeArea()
                .allowsHitTesting(false)

            VStack {
                hint
                Spacer()
                if !state.handPoints.isEmpty && state.phase == .placed {
                    Text("✋ zoom \(String(format: "%.1f", state.zoom))×")
                        .font(.caption.monospacedDigit())
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(.ultraThinMaterial, in: Capsule())
                }
                controls
            }
            .padding()
        }
        .sheet(item: $state.selection) { selection in
            SelectionSheet(selection: selection)
                .presentationDetents([.height(220)])
                .presentationDragIndicator(.visible)
        }
    }

    private var hint: some View {
        Text(hintText)
            .font(.footnote.weight(.medium))
            .multilineTextAlignment(.center)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(.ultraThinMaterial, in: Capsule())
    }

    private var hintText: String {
        if !replay.hasSession { return "demo-session.json is missing from the app" }
        if state.palmMode && state.handPoints.isEmpty {
            return "Hold your open hand in front of the camera"
        }
        switch state.phase {
        case .searching: return "Point at a table or the floor and move slowly — or just tap to float it in front of you"
        case .readyToPlace: return "Tap the table or floor on screen to place the molecule"
        case .placed: return replay.turns.last?.title ?? replay.title
        }
    }

    private var controls: some View {
        HStack(spacing: 10) {
            Button {
                replay.start()
            } label: {
                Label("Replay", systemImage: "arrow.counterclockwise")
            }
            .disabled(state.phase != .placed)

            Button {
                state.palmMode.toggle()
            } label: {
                Label("Palm", systemImage: state.palmMode ? "hand.raised.fill" : "hand.raised")
            }
            .tint(state.palmMode ? .cyan.opacity(0.6) : .white.opacity(0.2))

            Button {
                state.palmMode = false
                state.zoom = 1
                state.resetToken += 1
            } label: {
                Label("Reset", systemImage: "scope")
            }
        }
        .buttonStyle(.borderedProminent)
        .tint(.white.opacity(0.2))
        .foregroundStyle(.white)
    }
}

/// Small dots on the fingertips the camera sees, so you can tell the hand is tracked.
struct HandDots: View {
    let points: [CGPoint]

    var body: some View {
        Canvas { context, _ in
            for p in points {
                let r: CGFloat = 6
                context.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)),
                             with: .color(.cyan.opacity(0.85)))
            }
        }
    }
}

struct SelectionSheet: View {
    let selection: Selection

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(selection.kind.uppercased())
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
            Text(selection.title)
                .font(.headline)
                .lineLimit(2)
            HStack(spacing: 16) {
                Label(selection.status, systemImage: statusIcon)
                    .foregroundStyle(statusColor)
                Label("\(selection.tools) tool call\(selection.tools == 1 ? "" : "s")", systemImage: "wrench.and.screwdriver")
            }
            .font(.subheadline)
            if !selection.detail.isEmpty {
                Text(selection.detail)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(3)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
    }

    private var statusIcon: String {
        switch selection.status {
        case "ok": return "checkmark.circle.fill"
        case "error": return "xmark.octagon.fill"
        default: return "circle.dotted"
        }
    }

    private var statusColor: Color {
        switch selection.status {
        case "ok": return .green
        case "error": return .red
        default: return .orange
        }
    }
}
