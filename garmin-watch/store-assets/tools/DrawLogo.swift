import AppKit
// Redraws the Adagio logo (beamed eighth notes on four track lines) as smooth
// vector shapes. Geometry measured from the 1000x662 source logo, in its pixels.
// usage: swiftc -O -o .build/DrawLogo DrawLogo.swift && .build/DrawLogo ../adagio-icon-1024.png 1024 E8F02A A6E22E FFFFFF
// (source art: ../logo-source-1000x662.png; v1 icon = Adagio yellow-to-lime, white note and lines)
let a = CommandLine.arguments
let S = Double(a[2])!
func rgb(_ h: String) -> CGColor { let v = Int(h, radix: 16)!; return CGColor(srgbRed: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1) }
let cs = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CGContext(data: nil, width: Int(S), height: Int(S), bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
ctx.setShouldAntialias(true); ctx.interpolationQuality = .high
// Flip so y grows downward like the source measurements.
ctx.translateBy(x: 0, y: CGFloat(S)); ctx.scaleBy(x: 1, y: -1)
// Background: vertical gradient top -> bottom.
let grad = CGGradient(colorsSpace: cs, colors: [rgb(a[3]), rgb(a[4])] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(grad, start: .zero, end: CGPoint(x: 0, y: S), options: [])
ctx.setFillColor(rgb(a[5]))

let s = S / 662                       // source square height -> icon
// Track lines: centres in the source, evenly spaced; the set is centred.
let lineCentres = [108.0, 252.0, 396.0, 540.0], lineThick = 15.0
let staffMid = (lineCentres.first! + lineCentres.last!) / 2
for c in lineCentres {
  let y = S / 2 + (c - staffMid) * s
  ctx.fill(CGRect(x: 0, y: y - lineThick * s / 2, width: S, height: lineThick * s))
}
// Note, centred by its outline (source bbox x 302-698, y 109.7-551.5).
let noteMidX = 500.0, noteMidY = (109.7 + 551.5) / 2
func P(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: S / 2 + (x - noteMidX) * s, y: S / 2 + (y - noteMidY) * s) }
let rx = 74.4, ry = 67.0
let heads = [(376.3, 484.5), (623.6, 423.5)]
for (cx, cy) in heads {
  let o = P(cx - rx, cy - ry)
  ctx.fillEllipse(in: CGRect(x: o.x, y: o.y, width: rx * 2 * s, height: ry * 2 * s))
}
let stemW = 27.6
let k = 1 / 4.03                       // beam slope (rises to the right)
func beamTop(_ x: Double) -> Double { 178.2 - k * (x - 423) }
let beamThick = 90.8
for (cx, cy) in heads {
  let right = cx + rx, left = right - stemW
  let top = beamTop(left) + 1
  let r0 = P(left, top), r1 = P(right, cy)
  ctx.fill(CGRect(x: r0.x, y: r0.y, width: r1.x - r0.x, height: r1.y - r0.y))
}
let L = heads[0].0 + rx - stemW, R = heads[1].0 + rx
let beam = CGMutablePath()
beam.move(to: P(L, beamTop(L))); beam.addLine(to: P(R, beamTop(R)))
beam.addLine(to: P(R, beamTop(R) + beamThick)); beam.addLine(to: P(L, beamTop(L) + beamThick)); beam.closeSubpath()
ctx.addPath(beam); ctx.fillPath()

let img = ctx.makeImage()!
let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[1]) as CFURL, "public.png" as CFString, 1, nil)!
CGImageDestinationAddImage(dest, img, nil); CGImageDestinationFinalize(dest)
