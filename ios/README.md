# agentom AR (iOS)

A first iPhone version of agentom's 3D view. It finds a table or the floor,
lets you tap to place the molecule there, and replays the bundled sample
session (`Agentom/demo-session.json`, a copy of `public/demo-session.json`) so
the atoms grow in your room. No server connection yet.

What you see, about 30 cm across, slowly turning:

- **Nucleus**: one glowing white sphere per turn (one user request).
- **Agent orbs**: each sub-agent rides its own thin orbit ring around the nucleus.
- **Tool dots**: each tool call sits on the outer shell, colored by kind:
  Read cyan, Edit/Write green, Bash purple, Grep/Glob blue, Web pink,
  Agent amber, failed red. Running calls blink.
- **Follow-up turns**: separate atoms, linked to the turn they follow by a thin line.

The balls are lit and glossy (with a glow), the rods between them make the
structure read in 3D, and on a real surface the molecule casts a shadow.

Tap a nucleus or an agent orb for its title, status and tool count.
If no surface has been found yet, a tap floats the molecule half a meter in front of you.

**Hand gestures** (Vision hand pose on the back camera; hold the phone in one
hand and show the other hand to the camera; cyan dots mark the tracked fingertips):

- bunch your fingertips together, then spread them → zoom in (bunch → zoom out)
- **Palm** button: the molecule floats above your open hand and follows it

**Replay** restarts the session; **Reset** puts it back to zoom 1 so you can place it again.

## Run it on your iPhone

Needs Xcode 16 or later (built with Xcode 26), an iPhone with iOS 17+, and an
Apple Developer team.

1. Open `ios/Agentom.xcodeproj` in Xcode.
2. Select the **Agentom** target → Signing & Capabilities → pick your Team
   (it's set to `K3ZKP9XCUT`; change the bundle id `com.9bfish8.agentom` if it
   clashes with your team).
3. Plug in the iPhone, pick it as the run destination, press ⌘R.

From the command line:

```bash
cd ios
xcodebuild -project Agentom.xcodeproj -scheme Agentom -destination 'platform=iOS,name=<your iPhone>' -allowProvisioningUpdates build
xcrun devicectl device install app --device <device id> <DerivedData>/Build/Products/Debug-iphoneos/Agentom.app
xcrun devicectl device process launch --device <device id> com.9bfish8.agentom
```

`xcrun devicectl list devices` shows the device id.

First run on a phone: if iOS says the developer isn't trusted, open
Settings → General → VPN & Device Management, tap the developer profile and
tap Trust. If it asks for Developer Mode, turn it on in Settings → Privacy &
Security → Developer Mode and restart the phone.

## Code

- `Session.swift`: decodes the recorded LiveMessages (`open`, `event`, `done`).
- `Replay.swift`: plays them back on a timer by each message's `at` (ms) and
  folds events (`agent.started`, `tool.called`, `tool.result`, `agent.finished`, ...)
  into turns, agents and tool calls.
- `Molecule.swift`: RealityKit entities (lit, emissive materials) and animation.
- `HandTracker.swift`: Vision hand pose on ARKit frames → fingertip spread, palm point, distance.
- `ARMoleculeView.swift`: ARView with horizontal plane detection, coaching overlay, taps, light and shadow, hand gestures.
- `AgentomApp.swift`: SwiftUI app, hint text, buttons and the info sheet.

The project uses a folder-synchronized group, so new files dropped into
`Agentom/` are picked up without editing the project file.
