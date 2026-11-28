// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FLOW",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "FLOW", targets: ["FlowApp"])],
    targets: [
        .target(name: "FlowCore"),
        .executableTarget(name: "FlowApp", dependencies: ["FlowCore"]),
        .testTarget(name: "FlowCoreTests", dependencies: ["FlowCore"])
    ]
)
