import FlowCore
import SwiftUI

enum Theme {
    static let background = Color(hex: 0x0B1118)
    static let surface = Color(hex: 0x101923)
    static let raised = Color(hex: 0x15202B)
    static let border = Color(hex: 0x25333F)
    static let muted = Color(hex: 0x8596A8)
    static let subtle = Color(hex: 0x62778C)
    static let text = Color(hex: 0xEAF1F6)
    static let mint = Color(hex: 0x51D7A4)
    static let cyan = Color(hex: 0x58DDEB)
    static let blue = Color(hex: 0x6BA9FF)
    static let detour = Color(hex: 0xA9D9FF)
    static let amber = Color(hex: 0xF1B85B)
    static let red = Color(hex: 0xFB777D)
    static let orange = Color(hex: 0xFE9B6B)
    static let violet = Color(hex: 0xB4A0FC)
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255, blue: Double(hex & 255) / 255)
    }
}

extension Topic {
    var color: Color {
        switch self {
        case .traffic: Theme.amber
        case .emergency: Theme.cyan
        case .safety: Theme.orange
        case .flood: Theme.blue
        case .schools: Theme.violet
        }
    }

    var icon: String { Module(rawValue: rawValue)?.icon ?? "circle" }
}

extension Severity {
    var color: Color {
        switch self {
        case .critical: Theme.red
        case .elevated: Theme.amber
        case .advisory: Theme.blue
        case .resolved: Theme.mint
        }
    }
}

extension View {
    func micro(_ color: Color = Theme.muted, size: CGFloat = 10) -> some View {
        font(.system(size: size, weight: .semibold, design: .monospaced))
            .tracking(0.8).foregroundStyle(color)
    }

    func panelSurface(_ color: Color = Theme.surface, radius: CGFloat = 8) -> some View {
        background(color, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(Theme.border, lineWidth: 1))
    }
}

struct Hairline: View {
    var body: some View { Rectangle().fill(Theme.border).frame(height: 1) }
}

struct ConsoleButton: ButtonStyle {
    var prominent = false
    var tint = Theme.cyan
    var compact = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: compact ? 11 : 12, weight: .semibold))
            .foregroundStyle(prominent ? Theme.background : Theme.text)
            .padding(.horizontal, compact ? 9 : 13)
            .padding(.vertical, compact ? 7 : 9)
            .background(prominent ? tint.opacity(configuration.isPressed ? 0.76 : 1) : Theme.raised.opacity(configuration.isPressed ? 0.65 : 1),
                        in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(prominent ? Color.clear : Theme.border))
            .opacity(configuration.isPressed ? 0.88 : 1)
    }
}

struct IconControl: View {
    let icon: String
    let help: String
    var active = false
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 13, weight: .semibold))
                .frame(width: 31, height: 29).contentShape(Rectangle())
                .foregroundStyle(active ? Theme.cyan : Theme.muted)
                .background(active ? Theme.cyan.opacity(0.12) : Color.clear, in: RoundedRectangle(cornerRadius: 5))
        }
        .buttonStyle(.plain).help(help).accessibilityLabel(help)
    }
}

struct SectionCaption: View {
    let title: String
    var trailing: String? = nil
    var body: some View {
        HStack {
            Text(title).micro()
            Spacer()
            if let trailing { Text(trailing).micro(Theme.subtle, size: 9) }
        }
    }
}

struct StatusTag: View {
    let title: String
    var color: Color = Theme.cyan
    var dot = true
    var body: some View {
        HStack(spacing: 6) {
            if dot { Circle().fill(color).frame(width: 5, height: 5) }
            Text(title).micro(color, size: 9)
        }
        .fixedSize().padding(.horizontal, 7).padding(.vertical, 5)
        .background(color.opacity(0.08), in: RoundedRectangle(cornerRadius: 4))
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(color.opacity(0.22)))
    }
}

struct BrandGlyph: View {
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 7).fill(Theme.cyan.opacity(0.13))
            RoundedRectangle(cornerRadius: 7).strokeBorder(Theme.cyan.opacity(0.32))
            Canvas { cx, _ in
                let lines: [[CGPoint]] = [
                    [.init(x: 7,y: 21), .init(x: 13,y: 11), .init(x: 24,y: 11)],
                    [.init(x: 11,y: 24), .init(x: 16,y: 16), .init(x: 23,y: 16)],
                    [.init(x: 17,y: 23), .init(x: 19,y: 20), .init(x: 24,y: 20)]
                ]
                for points in lines {
                    var line = Path()
                    line.addLines(points)
                    cx.stroke(line, with: .color(Theme.cyan), style: StrokeStyle(lineWidth: 1.6, lineCap: .round, lineJoin: .round))
                }
            }
        }
        .frame(width: 32, height: 32)
        .accessibilityHidden(true)
    }
}

struct Sparkline: View {
    let values: [Double]
    var tint: Color
    var body: some View {
        Canvas { context, size in
            guard values.count > 1 else {
                var baseline = Path()
                baseline.move(to: CGPoint(x: 0, y: size.height - 2))
                baseline.addLine(to: CGPoint(x: size.width, y: size.height - 2))
                context.stroke(baseline, with: .color(tint.opacity(0.22)), lineWidth: 1)
                return
            }
            let lo = values.min() ?? 0
            let hi = max(lo + 1, values.max() ?? 1)
            let points = values.enumerated().map { index, value in
                CGPoint(x: size.width * Double(index) / Double(values.count - 1),
                        y: size.height - 2 - (size.height - 4) * (value - lo) / (hi - lo))
            }
            var line = Path()
            line.addLines(points)
            var fill = line
            fill.addLine(to: CGPoint(x: size.width, y: size.height))
            fill.addLine(to: CGPoint(x: 0, y: size.height))
            fill.closeSubpath()
            context.fill(fill, with: .linearGradient(.init(colors: [tint.opacity(0.21), tint.opacity(0)]),
                                                    startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height)))
            context.stroke(line, with: .color(tint.opacity(0.82)), style: StrokeStyle(lineWidth: 1.2, lineJoin: .round))
        }
        .accessibilityHidden(true)
    }
}

func duration(_ seconds: Double?) -> String {
    guard let seconds, seconds.isFinite else { return "—" }
    let value = max(0, Int(seconds.rounded()))
    return "\(value / 60)m \(String(format: "%02d", value % 60))s"
}
