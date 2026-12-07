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

            VStack {
                hint
                Spacer()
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
        switch state.phase {
        case .searching: return "Move your iPhone slowly to find a table or the floor"
        case .readyToPlace: return "Tap a surface to place the molecule"
        case .placed: return replay.turns.last?.title ?? replay.title
        }
    }

    private var controls: some View {
        HStack(spacing: 12) {
            Button {
                replay.start()
            } label: {
                Label("Replay", systemImage: "arrow.counterclockwise")
            }
            .disabled(state.phase != .placed)

            Button {
                state.resetToken += 1
            } label: {
                Label("Reset placement", systemImage: "scope")
            }
        }
        .buttonStyle(.borderedProminent)
        .tint(.white.opacity(0.2))
        .foregroundStyle(.white)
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
