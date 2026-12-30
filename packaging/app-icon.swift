// Run from the project root with: swift packaging/app-icon.swift
// Export the shared square artwork, then apply the macOS mask once at each scale.
import AppKit

let files = FileManager.default
let root = URL(fileURLWithPath: files.currentDirectoryPath)
let output = root.appendingPathComponent("assets/brand")
let temp = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
let iconset = temp.appendingPathComponent("SampleGate.iconset")
try files.createDirectory(at: iconset, withIntermediateDirectories: true)
defer { try? files.removeItem(at: temp) }
try files.createDirectory(at: output, withIntermediateDirectories: true)
guard let artwork = NSImage(contentsOf: root.appendingPathComponent("web/src/wifi.svg")) else {
    fatalError("Cannot load the Sample Gate vector artwork")
}

func render(_ pixels: Int, mac: Bool, to url: URL) throws {
    let side = CGFloat(pixels)
    let inset = mac ? (side * 0.10).rounded() : 0
    let rect = CGRect(x: inset, y: inset, width: side - 2 * inset, height: side - 2 * inset)
    guard let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
            bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
        fatalError("Cannot create icon canvas")
    }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    if mac {
        let radius = rect.width * 0.22
        let mask = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
        mask.addClip()
    }
    artwork.draw(in: rect, from: .zero, operation: .copy, fraction: 1)
    NSGraphicsContext.restoreGraphicsState()
    guard let image = context.makeImage(),
          let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
        fatalError("Cannot encode icon")
    }
    try png.write(to: url, options: .atomic)
}

try render(1024, mac: false, to: output.appendingPathComponent("SampleGate.png"))
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let name = "icon_\(size)x\(size)\(suffix).png"
        try render(size * scale, mac: true, to: iconset.appendingPathComponent(name))
    }
}
let tool = Process()
tool.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
tool.arguments = ["-c", "icns", iconset.path, "-o", output.appendingPathComponent("SampleGate.icns").path]
try tool.run()
tool.waitUntilExit()
exit(tool.terminationStatus)
