import AppKit
import ImageIO

// Run from the repository root. iOS masks the square master and requires opaque pixels.
let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let catalog = root.appendingPathComponent("bin/mobile/ios/Assets.xcassets")
let icons = catalog.appendingPathComponent("AppIcon.appiconset")
try FileManager.default.createDirectory(at: icons, withIntermediateDirectories: true)
let info = #"{"info":{"author":"xcode","version":1}}"#
let app = #"{"images":[{"filename":"AppIcon.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}"#
try Data(info.utf8).write(to: catalog.appendingPathComponent("Contents.json"))
try Data(app.utf8).write(to: icons.appendingPathComponent("Contents.json"))
guard let source = CGImageSourceCreateWithURL(root.appendingPathComponent("assets/brand/SampleGate.png") as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
      let context = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8, bytesPerRow: 0,
                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
      let target = CGImageDestinationCreateWithURL(icons.appendingPathComponent("AppIcon.png") as CFURL,
                                                    "public.png" as CFString, 1, nil) else {
    fatalError("Cannot create iOS icon")
}
let bounds = CGRect(x: 0, y: 0, width: 1024, height: 1024)
context.setFillColor(red: 191/255, green: 251/255, blue: 13/255, alpha: 1)
context.fill(bounds)
context.draw(image, in: bounds)
CGImageDestinationAddImage(target, context.makeImage()!, nil)
guard CGImageDestinationFinalize(target) else { fatalError("Cannot write iOS icon") }
