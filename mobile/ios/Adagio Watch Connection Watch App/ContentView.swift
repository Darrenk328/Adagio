import SwiftUI

struct ContentView: View {
    @ObservedObject private var manager = WorkoutMirroringManager.shared
    @ObservedObject private var pulse = PulseHaptics.shared
    @ObservedObject private var swim = SwimWorkoutManager.shared
    @State private var showTryCues = false
    @State private var showSwimSetup = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    // MARK: Pulse Mode colour state (never flashes; always with arrow + word)

    private var showZone: Bool {
        pulse.config.enabled && pulse.config.visuals && manager.isActive && pulse.zone != .none
    }

    // MARK: Cadence delta (third column)

    private var deltaText: String {
        guard let delta = manager.cadenceDelta else { return "—" }
        return delta > 0 ? "+\(delta)" : "\(delta)"
    }

    private var deltaLabel: String {
        guard let onPace = manager.isOnPace else {
            return manager.targetCadence == nil ? "no target" : "vs target"
        }
        // "target", not "pace": this column is cadence; pace has its own line.
        return onPace ? "on target" : "off target"
    }

    private var deltaColor: Color {
        // Pulse Mode avoids red: blue = too slow, orange = too fast.
        if pulse.config.enabled, let delta = manager.cadenceDelta, manager.isOnPace == false {
            return delta < 0 ? PulseZoneStyle.slowTextColor : PulseZoneStyle.fastColor
        }
        switch manager.isOnPace {
        case .some(true): return .green
        case .some(false): return .red
        case .none: return .primary
        }
    }

    // MARK: Pace line — always in the unit the runner chose on the phone

    private var unitSuffix: String { "/\(manager.paceUnit)" }

    private var paceText: String {
        manager.paceSeconds.map(WorkoutMirroringManager.formatPace) ?? "—:—"
    }

    /// e.g. "+0:42" when 42 s/mi slower than the target pace they typed.
    private var paceDeltaText: String? {
        guard let d = manager.paceDeltaSeconds else { return nil }
        let sign = d > 0 ? "+" : (d < 0 ? "−" : "")
        return sign + WorkoutMirroringManager.formatPace(abs(d))
    }

    private var paceDeltaColor: Color {
        guard let d = manager.paceDeltaSeconds else { return .secondary }
        // Same tolerance idea as cadence: within 15 s/unit of target = on pace.
        return abs(d) <= 15 ? .green : .red
    }

    /// A swim runs on the Watch alone and takes over the whole screen while
    /// it lasts; otherwise this is the running screen it always was.
    var body: some View {
        Group {
            switch swim.phase {
            case .idle, .starting:
                runScreen
            case .running, .paused, .ending:
                SwimActiveView()
            case .summary:
                SwimSummaryView()
            }
        }
        .sheet(isPresented: $showSwimSetup) {
            SwimSetupView()
            #if DEBUG
                .modifier(SwimDemoTextSize())
            #endif
        }
        .onChange(of: swim.phase) { _, phase in
            // The swim has started: put the start screen away.
            if phase != .idle && phase != .starting { showSwimSetup = false }
            #if DEBUG
            // Simulator only: `-AdagioSwimDebugEndAfter <seconds>` ends a real
            // swim that many seconds after it starts running (one picked up
            // again after a relaunch included). The simulator turns Water
            // Lock on but offers no way to hold the Digital Crown, so End
            // can't be tapped there.
            let endAfter = UserDefaults.standard.double(forKey: "AdagioSwimDebugEndAfter")
            if phase == .running, endAfter > 0 {
                Task {
                    try? await Task.sleep(nanoseconds: UInt64(endAfter * 1_000_000_000))
                    await swim.end()
                }
            }
            #endif
        }
        #if DEBUG
        .modifier(SwimDemoTextSize())
        .onAppear {
            // Simulator only: `-AdagioSwimDemo <screen>` (see SwimWorkoutManager.showDemo).
            guard let demo = SwimWorkoutManager.demoScreen else { return }
            if demo == "setup" { showSwimSetup = true } else { swim.showDemo(demo) }
        }
        #endif
    }

    private var runScreen: some View {
        ScrollView {
            VStack(spacing: 6) {
                if showZone {
                    PulseZoneCard(zone: pulse.zone)
                } else {
                    Text("Adagio").font(.headline)
                }

                if let cue = pulse.cueText {
                    Text(cue)
                        .font(.headline.bold())
                        .multilineTextAlignment(.center)
                        .accessibilityAddTraits(.updatesFrequently)
                        .accessibilityLabel(pulse.cueSpokenText ?? cue)
                }

                Text(manager.isActive ? "Mirroring to iPhone" : "Not tracking")
                    .font(.footnote)
                    .foregroundStyle(manager.isActive ? .green : .secondary)

                // spm / steps / off-pace. Steps stays visible on purpose — it
                // answers "is the Watch collecting at all?" independently of
                // whether anything reaches the phone.
                // Larger text sizes: one stat per row ("157  spm") instead of
                // three squeezed columns. Default sizes: columns, top-aligned
                // so the numbers line up when "off target" wraps.
                if dynamicTypeSize >= .xxLarge {
                    VStack(spacing: 2) {
                        statRow(manager.cadence.map(String.init) ?? "—", "spm")
                        statRow(manager.totalSteps.map(String.init) ?? "—", "steps")
                        statRow(deltaText, deltaLabel, color: deltaColor)
                    }
                } else {
                    HStack(alignment: .top, spacing: 10) {
                        stat(manager.cadence.map(String.init) ?? "—", "spm")
                        stat(manager.totalSteps.map(String.init) ?? "—", "steps")
                        stat(deltaText, deltaLabel, color: deltaColor)
                    }
                }

                // Pace in the runner's unit. When they set the workout up
                // "By pace", also show their target and how far off it they are.
                VStack(spacing: 1) {
                    HStack(spacing: 4) {
                        Text(paceText).font(.title3.monospacedDigit().bold())
                        Text(unitSuffix).font(.caption).foregroundStyle(.secondary)
                    }
                    if let target = manager.targetPaceSeconds {
                        HStack(spacing: 6) {
                            Text("target \(WorkoutMirroringManager.formatPace(target))\(unitSuffix)")
                                .font(.caption2).foregroundStyle(.secondary)
                            if let d = paceDeltaText {
                                Text(d).font(.caption2.monospacedDigit().bold()).foregroundStyle(paceDeltaColor)
                            }
                        }
                    } else {
                        Text("pace").font(.caption2).foregroundStyle(.secondary)
                    }
                    if let meters = manager.distanceMeters {
                        let units = meters / (manager.paceUnit == "km" ? 1000 : 1609.344)
                        Text(String(format: "%.2f %@", units, manager.paceUnit))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.top, 2)

                if let error = manager.errorMessage ?? manager.lastSendError {
                    Text(error)
                        .font(.caption2)
                        .foregroundStyle(.red)
                        .multilineTextAlignment(.center)
                        .lineLimit(3)
                }

                Button(manager.isActive ? "Stop" : "Start") {
                    if manager.isActive {
                        manager.stop()
                    } else {
                        Task { await manager.start() }
                    }
                }
                .tint(manager.isActive ? .red : .green)
                .padding(.top, 4)

                // Swimming is started here, on the Watch: the phone can't
                // come to the pool. Not offered while a run is being tracked
                // (one workout session at a time).
                Button {
                    showSwimSetup = true
                } label: {
                    Label("Swim", systemImage: "figure.pool.swim")
                }
                .tint(.cyan)
                .disabled(manager.isActive)

                // Pulse Mode practice: feel each cue right here.
                Button("Try cues") { showTryCues = true }
                    .font(.footnote)
                    .padding(.top, 2)
            }
            .padding(.horizontal, 4)
        }
        #if DEBUG
        // Simulator screenshots only: `-AdagioSwimDemo main -AdagioSwimDemoScroll bottom`.
        .defaultScrollAnchor(SwimWorkoutManager.demoScroll == "bottom" ? .bottom : nil)
        #endif
        .background {
            if showZone { PulseZoneStyle.color(pulse.zone).opacity(0.3).ignoresSafeArea() }
        }
        .sheet(isPresented: $showTryCues) { TryCuesView() }
        .task {
            #if DEBUG
            // A demo launch must not be covered by the Health access sheet.
            if SwimWorkoutManager.demoScreen != nil { return }
            #endif
            await manager.requestAuthorization()
        }
    }

    private func stat(_ value: String, _ label: String, color: Color = .primary) -> some View {
        VStack(spacing: 0) {
            Text(value)
                .font(.title3.monospacedDigit().bold())
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            Text(label).font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        // One VoiceOver element per stat: "171 spm", not "171" then "spm".
        .accessibilityElement(children: .combine)
    }

    /// Stacked form of `stat` for large text: number on the left (one line,
    /// shrinks rather than wraps), label on the right.
    private func statRow(_ value: String, _ label: String, color: Color = .primary) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(value)
                .font(.title3.monospacedDigit().bold())
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .layoutPriority(1)
            Text(label).font(.caption2).foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
}

enum PulseZoneStyle {
    static let slowColor = Color(red: 0x1D / 255, green: 0x5F / 255, blue: 0xBF / 255)
    /// Lighter blue for *text* on the dark/blue-tinted screen: #1D5FBF text is
    /// only 2.8:1 on the 30% blue tint; #5AA0FF is 6.4:1 (7.9:1 on black).
    static let slowTextColor = Color(red: 0x5A / 255, green: 0xA0 / 255, blue: 0xFF / 255)
    static let fastColor = Color(red: 0xF5 / 255, green: 0xA6 / 255, blue: 0x23 / 255)
    static let onColor = Color(red: 0xA6 / 255, green: 0xE2 / 255, blue: 0x2E / 255)

    static func color(_ zone: PulseHaptics.Zone) -> Color {
        switch zone {
        case .tooSlow: return slowColor
        case .tooFast: return fastColor
        case .onTarget: return onColor
        case .none: return .clear
        }
    }
}

/// Big arrow + word in the zone's colour. Text contrast ≥ 6:1 on each.
struct PulseZoneCard: View {
    let zone: PulseHaptics.Zone

    private var label: (icon: String, word: String, fg: Color) {
        switch zone {
        case .tooSlow: return ("arrow.up.circle.fill", "SPEED UP", .white)
        case .tooFast: return ("arrow.down.circle.fill", "SLOW DOWN", .black)
        default: return ("checkmark.circle.fill", "ON TARGET", .black)
        }
    }

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: label.icon).font(.title2)
            Text(label.word).font(.headline.weight(.heavy)).lineLimit(1).minimumScaleFactor(0.7)
        }
        .foregroundStyle(label.fg)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(PulseZoneStyle.color(zone), in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
    }
}

/// "Try cues": each Pulse Mode pattern with what it means. Tap to feel it.
struct TryCuesView: View {
    private let cues: [(pattern: String, meaning: String, feel: String)] = [
        ("faster", "Speed up", "Rising buzz"),
        ("slower", "Slow down", "Falling buzz"),
        ("onTarget", "Back on target", "Success tap"),
        ("segment", "New interval", "Start tap"),
        ("beat", "Metronome beat", "Light click"),
        // Swim rest timer (SwimWorkoutManager).
        ("rest", "Swim: rest", "One falling tap"),
        ("pushOff", "Swim: push off", "Two firm taps"),
        ("lastLap", "Swim: last lap", "One strong tap"),
    ]

    var body: some View {
        List(cues, id: \.pattern) { cue in
            Button {
                PulseHaptics.shared.play(pattern: cue.pattern)
            } label: {
                VStack(alignment: .leading, spacing: 1) {
                    Text(cue.meaning).font(.headline)
                    Text(cue.feel).font(.caption2).foregroundStyle(.secondary)
                }
            }
        }
        .navigationTitle("Try cues")
    }
}

#Preview {
    ContentView()
}
