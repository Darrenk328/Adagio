// swift-tools-version:5.9
// Lets the pure logic in src/ be unit-tested on a Mac, with no simulator:
//
//   cd mobile/modules/adagio-core/ios && swift test
//
// The app itself builds these files through AdagioCore.podspec, not this file.
import PackageDescription

let package = Package(
    name: "AdagioCore",
    platforms: [.macOS(.v12), .iOS(.v15), .watchOS(.v9)],
    products: [.library(name: "AdagioCore", targets: ["AdagioCore"])],
    targets: [
        .target(name: "AdagioCore", path: "src"),
        .testTarget(name: "AdagioCoreTests", dependencies: ["AdagioCore"], path: "Tests/AdagioCoreTests"),
    ]
)
