import ARKit
import Vision

/// One hand found in the camera image, in view coordinates.
struct HandReading {
    /// Fingertips (thumb → little) plus the wrist, for the on-screen dots.
    let points: [CGPoint]
    /// Middle of the palm, in view points.
    let palm: CGPoint
    /// How far apart the fingertips are, relative to the hand's size.
    /// Bunched together ≈ 0.3, spread wide ≈ 1 or more.
    let spread: Float
    /// Rough distance from the camera to the hand, in meters.
    let distance: Float
}

/// Runs Vision's hand pose detector on ARKit camera frames, one at a time on a
/// background queue so the AR view never waits for it.
@MainActor
final class HandTracker {
    private let queue = DispatchQueue(label: "agentom.hand", qos: .userInitiated)
    private var busy = false

    /// wrist → middle knuckle on an adult hand, in meters
    nonisolated private static let handLength: Float = 0.09

    func process(_ frame: ARFrame, viewSize: CGSize, completion: @escaping @MainActor (HandReading?) -> Void) {
        guard !busy, viewSize.width > 0 else { return }
        busy = true

        // Copy what we need; holding on to the ARFrame stalls ARKit.
        let pixels = PixelBox(buffer: frame.capturedImage)
        let toView = frame.displayTransform(for: .portrait, viewportSize: viewSize)
        let imageSize = CGSize(width: CVPixelBufferGetWidth(pixels.buffer), height: CVPixelBufferGetHeight(pixels.buffer))
        let focal = frame.camera.intrinsics[0][0]

        queue.async {
            let reading = Self.detect(pixels: pixels.buffer, toView: toView, viewSize: viewSize, imageSize: imageSize, focal: focal)
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    self.busy = false
                    completion(reading)
                }
            }
        }
    }

    nonisolated private static func detect(pixels: CVPixelBuffer, toView: CGAffineTransform, viewSize: CGSize,
                                           imageSize: CGSize, focal: Float) -> HandReading? {
        let request = VNDetectHumanHandPoseRequest()
        request.maximumHandCount = 1
        // The camera buffer is landscape; .right makes it upright for a portrait phone.
        let handler = VNImageRequestHandler(cvPixelBuffer: pixels, orientation: .right, options: [:])
        do { try handler.perform([request]) } catch { return nil }
        guard let hand = request.results?.first,
              let joints = try? hand.recognizedPoints(.all) else { return nil }

        func joint(_ name: VNHumanHandPoseObservation.JointName) -> CGPoint? {
            guard let p = joints[name], p.confidence > 0.3 else { return nil }
            // Vision: upright image, origin bottom-left → raw camera image, origin top-left
            return CGPoint(x: 1 - p.location.y, y: 1 - p.location.x)
        }

        let tipNames: [VNHumanHandPoseObservation.JointName] = [.thumbTip, .indexTip, .middleTip, .ringTip, .littleTip]
        let tips = tipNames.compactMap(joint)
        guard tips.count == 5, let wrist = joint(.wrist), let knuckle = joint(.middleMCP) else { return nil }

        // Measure in camera pixels so both axes use the same unit.
        func px(_ p: CGPoint) -> SIMD2<Float> { [Float(p.x * imageSize.width), Float(p.y * imageSize.height)] }
        let handPx = simd_distance(px(wrist), px(knuckle))
        guard handPx > 4 else { return nil }
        let center = tips.map(px).reduce(SIMD2<Float>(repeating: 0), +) / Float(tips.count)
        let spread = tips.map { simd_distance(px($0), center) }.reduce(0, +) / Float(tips.count) / handPx

        let distance = min(0.8, max(0.15, focal * handLength / handPx))

        func view(_ p: CGPoint) -> CGPoint {
            let n = p.applying(toView)
            return CGPoint(x: n.x * viewSize.width, y: n.y * viewSize.height)
        }
        let palmRaw = CGPoint(x: (wrist.x + knuckle.x) / 2, y: (wrist.y + knuckle.y) / 2)
        return HandReading(points: (tips + [wrist]).map(view), palm: view(palmRaw), spread: spread, distance: distance)
    }
}

/// Lets the camera buffer cross to the detection queue; ARKit doesn't touch it after handing it over.
private struct PixelBox: @unchecked Sendable {
    let buffer: CVPixelBuffer
}
