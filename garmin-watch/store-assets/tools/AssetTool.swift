// Store-asset helper for the Connect IQ listing. Uses only AppKit (no
// third-party image libraries). Run through make_store_assets.sh.
//
//   AssetTool resize     <in.png> <out.png> <size>   square resize
//   AssetTool storeicon  <in.png> <out.png>          500x500, opaque, ~10 px padding
//   AssetTool hero       <in.png> <out.png> [dark]   1440x720 banner around the icon
//   AssetTool screenshot <in.png> <out.png> <size>   simulator capture -> square watch image
//   AssetTool icon       <in.png> <out.png> <size> [bold] [zoom]
//        app icon at an exact size, opaque white background. bold = how many
//        source pixels (of 1024) to thicken the dark strokes by (0 = as drawn);
//        zoom > 1 crops in around the centre so the art fills more of a small icon.
import AppKit
import CoreImage

// Adagio palette (mobile/src/theme/colors.ts).
let yellow = NSColor(srgbRed: 0xE8 / 255, green: 0xF0 / 255, blue: 0x2A / 255, alpha: 1)
let lime = NSColor(srgbRed: 0xA6 / 255, green: 0xE2 / 255, blue: 0x2E / 255, alpha: 1)
let ink = NSColor(srgbRed: 0x1A / 255, green: 0x1A / 255, blue: 0x1A / 255, alpha: 1)

func load(_ path: String) -> NSImage {
    guard let img = NSImage(contentsOfFile: path) else { fatalError("Can't read \(path)") }
    return img
}

/// Draws into a fresh sRGB bitmap of exactly w x h pixels and writes a PNG.
func render(_ w: Int, _ h: Int, to path: String, _ draw: (NSRect) -> Void) {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = NSSize(width: w, height: h) // 1 point = 1 pixel
    NSGraphicsContext.saveGraphicsState()
    let ctx = NSGraphicsContext(bitmapImageRep: rep)!
    ctx.imageInterpolation = .high
    NSGraphicsContext.current = ctx
    draw(NSRect(x: 0, y: 0, width: w, height: h))
    NSGraphicsContext.restoreGraphicsState()
    let srgb = rep.converting(to: .sRGB, renderingIntent: .default) ?? rep
    guard let data = srgb.representation(using: .png, properties: [:]) else { fatalError("PNG encode failed") }
    try! data.write(to: URL(fileURLWithPath: path))
}

/// The image's real pixel size (NSImage.size can be in points).
func pixelSize(_ img: NSImage) -> NSSize {
    if let rep = img.representations.first, rep.pixelsWide > 0 {
        return NSSize(width: rep.pixelsWide, height: rep.pixelsHigh)
    }
    return img.size
}

let args = CommandLine.arguments
guard args.count >= 4 else {
    print("usage: AssetTool resize|storeicon|hero|screenshot <in> <out> [size]")
    exit(2)
}
let (mode, input, output) = (args[1], args[2], args[3])
let src = load(input)
// Work in real pixels (Retina PNGs report half-size points otherwise).
src.size = pixelSize(src)

switch mode {
case "resize":
    let s = Int(args[4])!
    render(s, s, to: output) { r in src.draw(in: r) }

case "storeicon":
    // Garmin: 500x500, sRGB, ~10 px padding, no black or transparent background.
    // The padding uses the icon's own yellow-to-lime gradient (top to bottom),
    // so the white track lines don't join a white frame.
    render(500, 500, to: output) { r in
        NSGradient(starting: yellow, ending: lime)!.draw(in: r, angle: -90)
        src.draw(in: r.insetBy(dx: 10, dy: 10))
    }

case "hero":
    // 1440x720: icon on the left, name + tagline on the right. Background is
    // the yellow/lime field, or near-black with "dark" (for a lime icon).
    let dark = args.count > 4 && args[4] == "dark"
    let textColor = dark ? NSColor.white : ink
    render(1440, 720, to: output) { r in
        if dark {
            ink.setFill(); r.fill()
        } else {
            NSGradient(starting: yellow, ending: lime)!.draw(in: r, angle: -20)
        }
        let iconSide: CGFloat = 400
        let iconRect = NSRect(x: 150, y: (r.height - iconSide) / 2, width: iconSide, height: iconSide)
        let clip = NSBezierPath(roundedRect: iconRect, xRadius: 88, yRadius: 88)
        NSGraphicsContext.saveGraphicsState()
        clip.addClip()
        src.draw(in: iconRect)
        NSGraphicsContext.restoreGraphicsState()

        let title = "Adagio" as NSString
        title.draw(at: NSPoint(x: 640, y: 372), withAttributes: [
            .font: NSFont.systemFont(ofSize: 132, weight: .heavy), .foregroundColor: textColor,
        ])
        let tagline = "Music matched to your running cadence" as NSString
        let para = NSMutableParagraphStyle(); para.lineBreakMode = .byWordWrapping
        tagline.draw(in: NSRect(x: 646, y: 196, width: 700, height: 170), withAttributes: [
            .font: NSFont.systemFont(ofSize: 54, weight: .semibold), .foregroundColor: textColor, .paragraphStyle: para,
        ])
    }

case "screenshot":
    // Connect IQ simulator window capture -> centered square of the watch,
    // without the window's title bar (top) and status bar (bottom).
    let s = Int(args[4])!
    let px = pixelSize(src)
    let titleBar = px.height * 0.05, statusBar = px.height * 0.055
    let usableH = px.height - titleBar - statusBar
    let side = min(px.width, usableH)
    let crop = NSRect(x: (px.width - side) / 2, y: statusBar + (usableH - side) / 2, width: side, height: side)
    render(s, s, to: output) { r in
        NSColor.white.setFill(); r.fill()
        src.draw(in: r, from: crop, operation: .sourceOver, fraction: 1)
    }

case "icon":
    let s = Int(args[4])!
    let bold = args.count > 5 ? Double(args[5])! : 0
    let zoom = args.count > 6 ? CGFloat(Double(args[6])!) : 1
    var image = src
    if bold > 0, let tiff = src.tiffRepresentation, let ci = CIImage(data: tiff) {
        // Dark lines on white: a minimum filter grows the dark strokes.
        let filter = CIFilter(name: "CIMorphologyMinimum")!
        filter.setValue(ci, forKey: kCIInputImageKey)
        filter.setValue(bold, forKey: kCIInputRadiusKey)
        if let out = filter.outputImage?.cropped(to: ci.extent) {
            let rep = NSCIImageRep(ciImage: out)
            let thick = NSImage(size: rep.size)
            thick.addRepresentation(rep)
            image = thick
        }
    }
    let px = pixelSize(src)
    let side = min(px.width, px.height) / zoom
    let crop = NSRect(x: (px.width - side) / 2, y: (px.height - side) / 2, width: side, height: side)
    render(s, s, to: output) { r in
        NSColor.white.setFill(); r.fill()
        image.draw(in: r, from: crop, operation: .sourceOver, fraction: 1)
    }

default:
    print("unknown mode \(mode)")
    exit(2)
}
