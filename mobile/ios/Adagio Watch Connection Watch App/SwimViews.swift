import SwiftUI

// The swim screens: start (choices + water-safety copy), in-swim, summary.
// All three read SwimWorkoutManager.shared. Wording follows docs/
// DIRECTION-2.0.md: plain language ("strokes per minute", never "SPM"),
// wellness only, gentle, nothing that pushes.

enum SwimCopy {
    /// Water-safety line, exactly as given in the 2.0 direction.
    static let waterSafety = "Swim where there's a lifeguard, and never swim alone."
    static let wellness = "Adagio is for general wellness, not medical advice. Check with your doctor before swimming if you have a health condition or are recovering."
    static let waterLockBeforeStart = "Your screen locks when you start, so water can't tap it. To pause or end your swim, hold the Digital Crown until it unlocks."
    static let unlockHint = "Hold the Digital Crown to unlock"
    /// One line, for when the full hint would push the numbers off a locked screen.
    static let unlockHintShort = "Hold Crown to unlock"
}

enum SwimColors {
    /// A red dark enough for white text (about 6:1; white on system red is 3.6:1).
    static let end = Color(red: 0xC6 / 255, green: 0x28 / 255, blue: 0x28 / 255)
}

enum SwimFormat {
    /// 754 → "12:34"; an hour or more → "1:02:03".
    static func clock(_ seconds: Int) -> String {
        let s = max(0, seconds)
        return s >= 3600
            ? String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60)
            : String(format: "%d:%02d", s / 60, s % 60)
    }

    /// The same time in words, for VoiceOver.
    static func spokenClock(_ seconds: Int) -> String {
        let formatter = DateComponentsFormatter()
        formatter.unitsStyle = .full
        formatter.allowedUnits = seconds >= 3600 ? [.hour, .minute, .second] : [.minute, .second]
        return formatter.string(from: TimeInterval(max(0, seconds))) ?? clock(seconds)
    }

    /// Distance in the pool's own unit: yards for a yard pool, otherwise metres.
    static func distance(meters: Double, yards: Bool) -> (text: String, spoken: String) {
        if yards {
            let value = Int((meters / 0.9144).rounded())
            return ("\(value) yd", "\(value) yards")
        }
        let value = Int(meters.rounded())
        return ("\(value) m", "\(value) meters")
    }
}

// MARK: - Start screen

struct SwimSetupView: View {
    @ObservedObject private var swim = SwimWorkoutManager.shared

    private var targetText: String {
        swim.targetStrokesPerMinute > 0 ? "\(swim.targetStrokesPerMinute)" : "No target"
    }

    private var targetCaption: String {
        swim.targetStrokesPerMinute > 0 ? "strokes per minute" : "just count my strokes"
    }

    private var targetFooter: String {
        var text = "With a target, your wrist is tapped once per stroke at that rhythm. Start from your own comfortable rhythm"
        if let last = swim.lastSwimStrokesPerMinute {
            text += " (your last swim: \(last) strokes per minute)"
        }
        return text + ". Strokes are counted on your watch arm."
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List {
                    // Safety first: read (and read out by VoiceOver) before
                    // any choice is made.
                    Section {
                        VStack(alignment: .leading, spacing: 6) {
                            Label {
                                Text(SwimCopy.waterSafety).font(.headline)
                            } icon: {
                                Image(systemName: "lifepreserver").accessibilityHidden(true)
                            }
                            Text(SwimCopy.wellness)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        .accessibilityElement(children: .combine)
                    }

                    Section {
                        Picker("Where", selection: $swim.location) {
                            Text("Pool").tag(SwimLocation.pool)
                            Text("Open water").tag(SwimLocation.openWater)
                        }
                        .pickerStyle(.navigationLink)

                        if swim.location == .pool {
                            Picker("Pool length", selection: $swim.poolLength) {
                                ForEach(SwimPoolLength.allCases) { length in
                                    Text(length.label)
                                        .accessibilityLabel(length.spokenLabel)
                                        .tag(length)
                                }
                            }
                            .pickerStyle(.navigationLink)
                        }
                    }

                    Section {
                        // The caption sits under the stepper, full width:
                        // between the − and + it wrapped one word per line
                        // at large text sizes.
                        VStack(spacing: 4) {
                            Stepper {
                                Text(targetText)
                                    .font(.title3.bold())
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.6)
                                    .frame(maxWidth: .infinity)
                            } onIncrement: {
                                swim.raiseTarget()
                            } onDecrement: {
                                swim.lowerTarget()
                            }
                            .accessibilityLabel("Target strokes per minute")
                            .accessibilityValue(swim.targetStrokesPerMinute > 0
                                ? "\(swim.targetStrokesPerMinute) strokes per minute"
                                : "No target, just count my strokes")
                            Text(targetCaption)
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                                .frame(maxWidth: .infinity)
                                .accessibilityHidden(true)
                        }
                        .id("rhythm")
                    } header: {
                        Text("Stroke rhythm")
                    } footer: {
                        Text(targetFooter)
                    }

                    if swim.location == .pool {
                        Section {
                            Toggle("Rest timer", isOn: $swim.restTimerOn)
                            if swim.restTimerOn {
                                // Same shape as the target stepper: a short
                                // one-line value between − and +, the words
                                // above it. A watchOS stepper draws its label
                                // very large, so a phrase in there broke up
                                // letter by letter.
                                VStack(spacing: 4) {
                                    Text("Rest after")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                        .frame(maxWidth: .infinity)
                                        .accessibilityHidden(true)
                                    Stepper(value: $swim.lapsPerSet,
                                            in: SwimGentleDefaults.minLapsPerSet...SwimGentleDefaults.maxLapsPerSet) {
                                        Text(swim.lapsPerSet == 1 ? "1 lap" : "\(swim.lapsPerSet) laps")
                                            .font(.title3.bold())
                                            .lineLimit(1)
                                            .minimumScaleFactor(0.6)
                                            .frame(maxWidth: .infinity)
                                    }
                                    .accessibilityLabel("Rest after")
                                    .accessibilityValue(swim.lapsPerSet == 1 ? "every lap" : "every \(swim.lapsPerSet) laps")
                                }
                                VStack(spacing: 4) {
                                    Text("Rest for")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                        .frame(maxWidth: .infinity)
                                        .accessibilityHidden(true)
                                    Stepper(value: $swim.restSeconds,
                                            in: SwimGentleDefaults.minRestSeconds...SwimGentleDefaults.maxRestSeconds,
                                            step: SwimGentleDefaults.restStepSeconds) {
                                        Text("\(swim.restSeconds) sec")
                                            .font(.title3.bold())
                                            .lineLimit(1)
                                            .minimumScaleFactor(0.6)
                                            .frame(maxWidth: .infinity)
                                    }
                                    .accessibilityLabel("Rest for")
                                    .accessibilityValue("\(swim.restSeconds) seconds")
                                }
                            }
                        } footer: {
                            Text("Gentle taps tell you when to rest, when to push off, and when your last lap of a set is next. Rest longer whenever you like.")
                        }
                    }

                    Section {
                        Label {
                            Text(SwimCopy.waterLockBeforeStart).font(.footnote)
                        } icon: {
                            Image(systemName: "drop.fill").accessibilityHidden(true)
                        }
                        .accessibilityElement(children: .combine)

                        if swim.cannotSaveToHealth {
                            Text("Adagio isn't allowed to save workouts to Health, so this swim won't appear there. You can allow it in Settings, under Health.")
                                .font(.footnote)
                        }
                        if swim.cannotCountStrokes {
                            Text("Adagio isn't allowed to record swim strokes, so it can't count them. You can allow it in Settings, under Health.")
                                .font(.footnote)
                        }
                        if let error = swim.errorMessage {
                            Text(error)
                                .font(.footnote)
                                .foregroundStyle(.red)
                        }
                    }

                    Section {
                        Button {
                            Task { await swim.start() }
                        } label: {
                            Group {
                                if swim.phase == .starting {
                                    ProgressView()
                                } else {
                                    // Black on green: white is under 2:1.
                                    Text("Start swim").font(.headline).foregroundStyle(.black)
                                }
                            }
                            .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.green)
                        .disabled(swim.phase != .idle)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                        .id("start")
                    }
                }
                .navigationTitle("Swim")
                #if DEBUG
                .onAppear {
                    // Simulator screenshots only: `-AdagioSwimDemoScroll rhythm|start`.
                    guard let target = SwimWorkoutManager.demoScroll else { return }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                        proxy.scrollTo(target, anchor: target == "start" ? .bottom : .top)
                    }
                }
                #endif
            }
        }
        .task {
            #if DEBUG
            // A demo launch must not be covered by the Health access sheet.
            if SwimWorkoutManager.demoScreen != nil { return }
            #endif
            // Swim strokes and swim distance are asked for here, when the
            // swimmer first opens this screen, not at app launch.
            await swim.requestAuthorization()
        }
    }
}

// MARK: - In-swim screen

struct SwimActiveView: View {
    @ObservedObject private var swim = SwimWorkoutManager.shared
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var isPool: Bool { swim.sessionLocation == .pool }

    private var statusText: String {
        switch swim.phase {
        case .paused: return "Paused"
        case .ending: return "Saving…"
        default: break
        }
        if let cue = swim.cueText { return cue }
        if let left = swim.restSecondsLeft { return "Rest \(SwimFormat.clock(left))" }
        return swim.isResting ? "Resting" : "Swimming"
    }

    private var statusColor: Color {
        switch swim.phase {
        case .paused: return .yellow
        case .ending: return .secondary
        default: return swim.isResting ? .cyan : .green
        }
    }

    private var rateText: String { swim.strokesPerMinute.map(String.init) ?? "—" }

    var body: some View {
        ScrollView {
            VStack(spacing: 6) {
                if swim.isWaterLocked {
                    // A locked screen can't be scrolled, so everything the
                    // swimmer needs has to fit on the first screenful, on a
                    // 40 mm watch and at the largest text size too.
                    lockedPage
                        .containerRelativeFrame(.vertical, alignment: .top)
                    // Out of reach while locked; kept in case the lock ends
                    // and the screen hasn't caught up yet.
                    controls
                    Text("The screen is locked so water can't tap it. Hold the Digital Crown to unlock, then tap Pause or End.")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                } else {
                    timeText
                    // Unlocked means the swimmer wants the buttons: they come
                    // straight after the time, with no scrolling (wet fingers
                    // scroll badly).
                    controls
                    statsBlock(inRows: dynamicTypeSize >= .xxLarge)
                    statusLine
                    targetLine
                    Text("Ending always keeps your swim.")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    if swim.phase == .running {
                        Text("Going back in the water? Lock the screen again. To unlock, hold the Digital Crown.")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                        Button {
                            swim.enableWaterLock()
                        } label: {
                            Label("Lock screen", systemImage: "drop.fill")
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                    }
                }
            }
            .padding(.horizontal, 4)
        }
    }

    /// The locked screen: the first layout that fits one screenful wins.
    /// Roomy first; then a compact one (one-line hint, one number per row);
    /// then the compact one a text size smaller at a time, so someone who
    /// uses very large text gets the largest that still shows everything.
    private var lockedPage: some View {
        ViewThatFits(in: .vertical) {
            lockedLayout(compact: false)
            lockedLayout(compact: true)
            ForEach(Self.lockedTextSizeSteps, id: \.self) { size in
                lockedLayout(compact: true).dynamicTypeSize(...size)
            }
        }
    }

    private static let lockedTextSizeSteps: [DynamicTypeSize] = [
        .accessibility2, .accessibility1, .xxxLarge, .xxLarge, .xLarge, .large, .medium, .small, .xSmall,
    ]

    private func lockedLayout(compact: Bool) -> some View {
        VStack(spacing: compact ? 2 : 6) {
            Label(compact ? SwimCopy.unlockHintShort : SwimCopy.unlockHint, systemImage: "drop.fill")
                .font(.caption2.weight(.semibold))
                .lineLimit(compact ? 1 : nil)
                .minimumScaleFactor(compact ? 0.7 : 1)
                .multilineTextAlignment(.center)
                .foregroundStyle(.cyan)
                .accessibilityLabel("Screen locked for water. Hold the Digital Crown to unlock, then pause or end.")
            timeText
            statsBlock(inRows: compact || dynamicTypeSize >= .xxLarge)
            statusLine
            if !compact { targetLine }
        }
    }

    private var timeText: some View {
        Text(SwimFormat.clock(swim.elapsedSeconds))
            .font(.system(.title, design: .rounded).monospacedDigit().bold())
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .accessibilityLabel("Time")
            .accessibilityValue(SwimFormat.spokenClock(swim.elapsedSeconds))
    }

    /// Two columns, or (large text, compact layout) one number per row with
    /// its label beside it.
    @ViewBuilder
    private func statsBlock(inRows: Bool) -> some View {
        if inRows {
            VStack(spacing: 2) { stats(inRows: true) }
        } else {
            HStack(alignment: .top, spacing: 8) { stats(inRows: false) }
        }
    }

    private var statusLine: some View {
        Text(statusText)
            .font(.headline)
            .foregroundStyle(statusColor)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .accessibilityAddTraits(.updatesFrequently)
    }

    @ViewBuilder
    private var targetLine: some View {
        if swim.activeTarget > 0 {
            Text("Target \(swim.activeTarget) strokes per minute")
                .font(.caption2)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
    }

    /// The big Pause (or Resume) and End buttons.
    @ViewBuilder
    private var controls: some View {
        if swim.phase == .paused {
            bigButton("Resume", systemImage: "play.fill", tint: .green, text: .black) { swim.resume() }
        } else {
            bigButton("Pause", systemImage: "pause.fill", tint: .yellow, text: .black) { swim.pause() }
                .disabled(swim.phase != .running)
        }
        bigButton("End", systemImage: "stop.fill", tint: SwimColors.end, text: .white) {
            Task { await swim.end() }
        }
        .disabled(swim.phase == .ending)
    }

    /// Laps (pool) or strokes so far (open water), and the live stroke rate.
    @ViewBuilder
    private func stats(inRows: Bool) -> some View {
        stat(isPool ? "\(swim.laps)" : "\(swim.totalStrokes)",
             isPool ? (swim.laps == 1 ? "lap" : "laps") : (swim.totalStrokes == 1 ? "stroke" : "strokes"),
             inRow: inRows)
        stat(rateText, "strokes per minute", inRow: inRows,
             spokenValue: swim.strokesPerMinute.map(String.init) ?? "not measured yet")
    }

    private func stat(_ value: String, _ label: String, inRow: Bool, spokenValue: String? = nil) -> some View {
        Group {
            if inRow {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(value)
                        .font(.title2.monospacedDigit().bold())
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .layoutPriority(1)
                    Text(label)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                }
            } else {
                VStack(spacing: 0) {
                    Text(value)
                        .font(.title2.monospacedDigit().bold())
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                    Text(label)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
            }
        }
        // One VoiceOver element per number: "6 laps", not "6" then "laps".
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(spokenValue ?? value)
    }

    /// `text` is chosen per colour for contrast: black on yellow and green
    /// (white on either is under 2:1), white on the dark red.
    private func bigButton(_ title: String, systemImage: String, tint: Color, text: Color,
                           action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.title3.bold())
                .foregroundStyle(text)
                .frame(maxWidth: .infinity, minHeight: 56)
        }
        .buttonStyle(.borderedProminent)
        .tint(tint)
    }
}

// MARK: - Post-swim summary

struct SwimSummaryView: View {
    @ObservedObject private var swim = SwimWorkoutManager.shared

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                Text("Nice swim")
                    .font(.title3.bold())
                    .accessibilityAddTraits(.isHeader)

                if let summary = swim.summary {
                    let yards = summary.poolLengthMeters.map { abs($0 - 22.86) < 0.01 } ?? false
                    let distance = SwimFormat.distance(meters: summary.distanceMeters, yards: yards)
                    VStack(spacing: 6) {
                        row("Time", SwimFormat.clock(Int(summary.durationSec.rounded())),
                            spoken: SwimFormat.spokenClock(Int(summary.durationSec.rounded())))
                        if summary.location == .pool {
                            row("Laps", "\(summary.laps)")
                        }
                        row("Distance", distance.text, spoken: distance.spoken)
                        row("Strokes per minute",
                            summary.avgStrokesPerMin.map { "\(Int($0.rounded()))" } ?? "—",
                            spoken: summary.avgStrokesPerMin.map { "\(Int($0.rounded())) on average" } ?? "not measured",
                            caption: "average while swimming")
                    }
                }

                Group {
                    switch swim.savedToHealth {
                    case .none:
                        Text("Saving to Health…")
                    case .some(true):
                        Text("Saved to Health.")
                    case .some(false):
                        Text("Your swim is kept here, but it couldn't be saved to Health.")
                    }
                }
                .font(.footnote)
                .multilineTextAlignment(.center)

                Text("It will show on your iPhone the next time your iPhone and Watch are near each other.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)

                Button {
                    swim.dismissSummary()
                } label: {
                    Text("Done")
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
            }
            .padding(.horizontal, 4)
        }
    }

    private func row(_ label: String, _ value: String, spoken: String? = nil, caption: String? = nil) -> some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 0) {
                Text(label).font(.footnote)
                if let caption {
                    Text(caption).font(.caption2).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 4)
            Text(value)
                .font(.title3.monospacedDigit().bold())
                .lineLimit(1)
                .minimumScaleFactor(0.6)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(spoken ?? value)
    }
}

// MARK: - Demo text size (Debug builds only)

#if DEBUG
/// `-AdagioSwimDemoTextSize largest`: the largest Dynamic Type size, for
/// simulator screenshots (see SwimWorkoutManager.showDemo).
struct SwimDemoTextSize: ViewModifier {
    func body(content: Content) -> some View {
        if UserDefaults.standard.string(forKey: "AdagioSwimDemoTextSize") == "largest" {
            content.dynamicTypeSize(.accessibility3)
        } else {
            content
        }
    }
}
#endif
