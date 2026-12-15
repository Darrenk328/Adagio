import Combine
import Foundation
import HealthKit
import WatchConnectivity
import WatchKit

// MARK: - Gentle defaults for swimming
//
// STATUS: MUST be reviewed by a licensed physical therapist before release.
//
// These are placeholders chosen by engineers, not by anyone qualified to
// say what a comfortable stroke rhythm is. Rules they follow (docs/
// DIRECTION-2.0.md section 3):
//
// - The default is NO target: Adagio just counts. Nothing taps the wrist
//   until the swimmer asks for it.
// - A target STARTS FROM THE SWIMMER'S OWN COMFORTABLE RATE: the average
//   strokes per minute of their last swim. `fallbackComfortableStrokesPerMinute`
//   is used only before any swim has been recorded.
// - The swimmer changes the target one stroke per minute at a time, by hand.
//   Adagio never raises it by itself.
// - `maxTargetStrokesPerMinute` is a ceiling no tap ever exceeds.
//
// "Strokes" here are what Apple Watch counts: strokes of the arm wearing
// the Watch. For front crawl that is every second arm stroke.
enum SwimGentleDefaults {
    /// 0 means "no target, just count".
    static let defaultTargetStrokesPerMinute = 0
    static let minTargetStrokesPerMinute = 12
    static let maxTargetStrokesPerMinute = 40
    static let targetStep = 1
    /// Where the target starts when there is no earlier swim to go by.
    static let fallbackComfortableStrokesPerMinute = 20

    /// Rest timer (off by default): rest after this many laps…
    static let defaultLapsPerSet = 2
    static let minLapsPerSet = 1
    static let maxLapsPerSet = 20
    /// …for this long.
    static let defaultRestSeconds = 30
    static let minRestSeconds = 15
    static let maxRestSeconds = 120
    static let restStepSeconds = 15

    static func clampTarget(_ value: Int) -> Int {
        value <= 0 ? 0 : min(max(value, minTargetStrokesPerMinute), maxTargetStrokesPerMinute)
    }
}

/// The pool lengths offered on the start screen.
enum SwimPoolLength: String, CaseIterable, Identifiable {
    case meters25
    case meters50
    case yards25

    var id: String { rawValue }

    var label: String {
        switch self {
        case .meters25: return "25 m"
        case .meters50: return "50 m"
        case .yards25: return "25 yd"
        }
    }

    /// For VoiceOver.
    var spokenLabel: String {
        switch self {
        case .meters25: return "25 meters"
        case .meters50: return "50 meters"
        case .yards25: return "25 yards"
        }
    }

    var meters: Double {
        switch self {
        case .meters25: return 25
        case .meters50: return 50
        case .yards25: return 22.86
        }
    }

    var isYards: Bool { self == .yards25 }

    /// What HealthKit is told a lap is (HKWorkoutConfiguration.lapLength).
    var quantity: HKQuantity {
        switch self {
        case .meters25: return HKQuantity(unit: .meter(), doubleValue: 25)
        case .meters50: return HKQuantity(unit: .meter(), doubleValue: 50)
        case .yards25: return HKQuantity(unit: .yard(), doubleValue: 25)
        }
    }
}

/// Runs a swim ON THE WATCH: the phone can't come to the pool, so unlike a
/// run (WorkoutMirroringManager) nothing here is mirrored to it. The Watch
/// starts its own swimming HKWorkoutSession, reads strokes, distance and
/// laps from the live builder, feeds them to the pure logic in
/// Core-SwimRhythm.swift, taps the stroke metronome through PulseHaptics,
/// saves the workout to Health when the swimmer ends it, and hands the
/// summary to SwimSummarySender for the iPhone to pick up later.
///
/// Nothing in this file has been in water. What the simulator could and
/// couldn't show is in docs/overnight/2.0-move/notes/watch-swim.md.
@MainActor
final class SwimWorkoutManager: NSObject, ObservableObject {
    static let shared = SwimWorkoutManager()

    enum Phase: Equatable {
        case idle
        /// Asking for Health access and starting the session.
        case starting
        case running
        case paused
        /// Ended; collecting the last numbers.
        case ending
        /// Showing the post-swim summary.
        case summary
    }

    @Published private(set) var phase: Phase = .idle

    // MARK: Choices on the start screen (remembered between swims)

    @Published var location: SwimLocation {
        didSet { defaults.set(location.rawValue, forKey: Keys.location) }
    }
    @Published var poolLength: SwimPoolLength {
        didSet { defaults.set(poolLength.rawValue, forKey: Keys.poolLength) }
    }
    /// 0 = no target, just count.
    @Published var targetStrokesPerMinute: Int {
        didSet { defaults.set(targetStrokesPerMinute, forKey: Keys.target) }
    }
    @Published var restTimerOn: Bool {
        didSet { defaults.set(restTimerOn, forKey: Keys.restTimerOn) }
    }
    @Published var lapsPerSet: Int {
        didSet { defaults.set(lapsPerSet, forKey: Keys.lapsPerSet) }
    }
    @Published var restSeconds: Int {
        didSet { defaults.set(restSeconds, forKey: Keys.restSeconds) }
    }
    /// The average strokes per minute of the last swim that had one: the
    /// swimmer's own comfortable rhythm, where a new target starts.
    @Published private(set) var lastSwimStrokesPerMinute: Int?

    // MARK: Live numbers

    /// Workout time, not counting pauses.
    @Published private(set) var elapsedSeconds = 0
    @Published private(set) var laps = 0
    @Published private(set) var totalStrokes = 0
    /// nil while resting or before there is enough swimming to measure.
    @Published private(set) var strokesPerMinute: Int?
    @Published private(set) var isResting = false
    /// Seconds left of a planned rest; nil when not in one.
    @Published private(set) var restSecondsLeft: Int?
    /// "Rest" / "Push off" / "Last lap", for a few seconds after the haptic.
    @Published private(set) var cueText: String?
    @Published private(set) var isWaterLocked = false
    @Published private(set) var errorMessage: String?

    // MARK: After the swim

    @Published private(set) var summary: SwimSummary?
    /// nil while the workout is still being saved to Health.
    @Published private(set) var savedToHealth: Bool?
    /// The target the swim that is running (or just ended) was started with.
    @Published private(set) var activeTarget = 0
    /// Pool or open water, for the swim that is running (or just ended).
    @Published private(set) var sessionLocation: SwimLocation = .pool

    var isActive: Bool { phase != .idle && phase != .summary }

    /// Where the target stepper lands when it leaves "no target".
    var comfortableStrokesPerMinute: Int {
        SwimGentleDefaults.clampTarget(lastSwimStrokesPerMinute ?? SwimGentleDefaults.fallbackComfortableStrokesPerMinute)
    }

    // MARK: Private state

    private enum Keys {
        static let location = "swim.location"
        static let poolLength = "swim.poolLength"
        static let target = "swim.targetStrokesPerMinute"
        static let restTimerOn = "swim.restTimerOn"
        static let lapsPerSet = "swim.lapsPerSet"
        static let restSeconds = "swim.restSeconds"
        static let lastRate = "swim.lastSwimStrokesPerMinute"
        /// Set while a swim is running, so a crashed app knows the workout
        /// session waiting to be recovered is a swim (see recoverIfNeeded).
        static let inProgress = "swim.inProgress"
        static let inProgressTarget = "swim.inProgressTarget"
    }

    /// After a set ends, strokes within this many seconds are taken to be
    /// late readings from the lap itself, not the swimmer setting off again.
    private static let restSettleSeconds: Double = 3
    private static let cueTextDuration: TimeInterval = 5

    private let defaults = UserDefaults.standard
    private let healthStore = HKHealthStore()
    private var session: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?
    private var startedAt = Date()
    private var sessionPoolLengthMeters: Double?
    private var rhythm = SwimRhythm()
    private var intervalTimer: SwimIntervalTimer?
    private var distanceMeters: Double?
    private var ticker: DispatchSourceTimer?
    private var metronomeOn = false
    private var cueTextClear: DispatchWorkItem?

    private let strokeType = HKQuantityType.quantityType(forIdentifier: .swimmingStrokeCount)!
    private let distanceType = HKQuantityType.quantityType(forIdentifier: .distanceSwimming)!

    private override init() {
        let defaults = UserDefaults.standard
        location = SwimLocation(rawValue: defaults.string(forKey: Keys.location) ?? "") ?? .pool
        poolLength = SwimPoolLength(rawValue: defaults.string(forKey: Keys.poolLength) ?? "") ?? .meters25
        targetStrokesPerMinute = SwimGentleDefaults.clampTarget(
            defaults.object(forKey: Keys.target) as? Int ?? SwimGentleDefaults.defaultTargetStrokesPerMinute)
        restTimerOn = defaults.bool(forKey: Keys.restTimerOn)
        lapsPerSet = min(max(defaults.object(forKey: Keys.lapsPerSet) as? Int ?? SwimGentleDefaults.defaultLapsPerSet,
                             SwimGentleDefaults.minLapsPerSet), SwimGentleDefaults.maxLapsPerSet)
        restSeconds = min(max(defaults.object(forKey: Keys.restSeconds) as? Int ?? SwimGentleDefaults.defaultRestSeconds,
                              SwimGentleDefaults.minRestSeconds), SwimGentleDefaults.maxRestSeconds)
        lastSwimStrokesPerMinute = defaults.object(forKey: Keys.lastRate) as? Int
        super.init()
    }

    // MARK: Target stepper

    /// One step up. From "no target" it goes to the swimmer's own
    /// comfortable rate, not to the bottom of the range.
    func raiseTarget() {
        if targetStrokesPerMinute <= 0 {
            targetStrokesPerMinute = comfortableStrokesPerMinute
        } else {
            targetStrokesPerMinute = min(targetStrokesPerMinute + SwimGentleDefaults.targetStep,
                                         SwimGentleDefaults.maxTargetStrokesPerMinute)
        }
    }

    /// One step down; below the bottom of the range is "no target".
    func lowerTarget() {
        let next = targetStrokesPerMinute - SwimGentleDefaults.targetStep
        targetStrokesPerMinute = next < SwimGentleDefaults.minTargetStrokesPerMinute ? 0 : next
    }

    // MARK: Health access

    /// Only what a swim needs, on top of what the app already asks for on
    /// launch (WorkoutMirroringManager: workouts, steps, speed, distance,
    /// route): swim strokes and swim distance. Asked for when the swimmer
    /// opens the swim screen, not before.
    private var swimTypes: Set<HKSampleType> {
        [HKObjectType.workoutType(), strokeType, distanceType]
    }

    @discardableResult
    func requestAuthorization() async -> Bool {
        guard HKHealthStore.isHealthDataAvailable() else {
            errorMessage = "Health data is not available on this Watch."
            return false
        }
        do {
            try await healthStore.requestAuthorization(toShare: swimTypes, read: swimTypes)
            return true
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }

    /// True when the swimmer has said no to Adagio saving workouts: the swim
    /// still runs and its summary is kept, but it won't appear in Health.
    var cannotSaveToHealth: Bool {
        healthStore.authorizationStatus(for: HKObjectType.workoutType()) == .sharingDenied
    }

    /// True when the swimmer has said no to swim strokes: the live builder
    /// then collects none, so there is nothing to count (the same thing
    /// happened with steps, see WorkoutMirroringManager.typesToShare).
    var cannotCountStrokes: Bool {
        healthStore.authorizationStatus(for: strokeType) == .sharingDenied
    }

    // MARK: Start

    func start() async {
        guard phase == .idle else { return }
        guard !WorkoutMirroringManager.shared.isActive else {
            // One workout session at a time (the phone can start a run
            // while this screen is open).
            errorMessage = "A workout is already running on this Watch. Stop it first."
            return
        }
        phase = .starting
        errorMessage = nil
        guard await requestAuthorization() else {
            phase = .idle
            return
        }

        let configuration = HKWorkoutConfiguration()
        configuration.activityType = .swimming
        configuration.swimmingLocationType = location == .pool ? .pool : .openWater
        if location == .pool {
            // Tells HealthKit what one lap is, so it can turn its turn
            // detection into lap events and distance.
            configuration.lapLength = poolLength.quantity
        }

        do {
            let session = try HKWorkoutSession(healthStore: healthStore, configuration: configuration)
            let builder = session.associatedWorkoutBuilder()
            let dataSource = HKLiveWorkoutDataSource(healthStore: healthStore, workoutConfiguration: configuration)
            // Asked for by name rather than trusting the defaults: the
            // running workout's defaults silently left out steps (see
            // WorkoutMirroringManager.start).
            dataSource.enableCollection(for: strokeType, predicate: nil)
            dataSource.enableCollection(for: distanceType, predicate: nil)
            builder.dataSource = dataSource
            session.delegate = self
            builder.delegate = self
            self.session = session
            self.builder = builder

            let startDate = Date()
            session.startActivity(with: startDate)
            try await builder.beginCollection(at: startDate)

            sessionLocation = location
            sessionPoolLengthMeters = location == .pool ? poolLength.meters : nil
            activeTarget = SwimGentleDefaults.clampTarget(targetStrokesPerMinute)
            intervalTimer = (location == .pool && restTimerOn)
                ? SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: lapsPerSet, restSeconds: Double(restSeconds)))
                : nil
            begin(startDate: startDate, paused: false)
            defaults.set(true, forKey: Keys.inProgress)
            defaults.set(activeTarget, forKey: Keys.inProgressTarget)
            enableWaterLock()
        } catch {
            errorMessage = error.localizedDescription
            // Nothing was collected: end the session rather than leave it
            // running behind the start screen.
            session?.end()
            detachSession()
            phase = .idle
        }
    }

    /// Shared by a fresh start and a recovered session.
    private func begin(startDate: Date, paused: Bool) {
        startedAt = startDate
        rhythm = SwimRhythm()
        distanceMeters = nil
        summary = nil
        savedToHealth = nil
        elapsedSeconds = 0
        laps = 0
        totalStrokes = 0
        strokesPerMinute = nil
        restSecondsLeft = nil
        cueText = nil
        // The swimmer is about to push off: count as swimming (and tap the
        // metronome) straight away instead of waiting for the first strokes.
        rhythm.markSwimmingStarted(at: Date().timeIntervalSince1970)
        phase = paused ? .paused : .running
        startTicker()
        refresh()
    }

    // MARK: Pause, resume, end

    func pause() {
        guard phase == .running, let session else { return }
        session.pause()
        didPause()
    }

    func resume() {
        guard phase == .paused, let session else { return }
        session.resume()
        didResume()
        // Back into the water.
        enableWaterLock()
    }

    private func didPause() {
        guard phase == .running else { return }
        phase = .paused
        refresh()
    }

    private func didResume() {
        guard phase == .paused else { return }
        phase = .running
        // A rest that was running when the swim was paused is over.
        intervalTimer?.endRest()
        rhythm.markSwimmingStarted(at: Date().timeIntervalSince1970)
        refresh()
    }

    /// Ends the swim. The summary is worked out and queued for the iPhone
    /// BEFORE the save to Health is attempted, so a failed save (Health
    /// access turned off, say) never loses the session.
    func end() async {
        guard phase == .running || phase == .paused, let session, let builder else { return }
        phase = .ending
        stopTicker()
        setMetronome(on: false)

        let endDate = Date()
        session.end()
        var saveError: String?
        do {
            try await builder.endCollection(at: endDate)
        } catch {
            saveError = error.localizedDescription
        }

        // The last numbers, now that collection has stopped.
        let now = endDate.timeIntervalSince1970
        if let statistics = builder.statistics(for: strokeType),
           let total = statistics.sumQuantity()?.doubleValue(for: .count()) {
            let dataEnd = statistics.mostRecentQuantityDateInterval()?.end.timeIntervalSince1970
            rhythm.addStrokeSample(time: min(dataEnd ?? now, now), totalStrokes: Int(total.rounded()), receivedAt: now)
        }
        if let meters = builder.statistics(for: distanceType)?.sumQuantity()?.doubleValue(for: .meter()) {
            distanceMeters = meters
        }
        ingestLaps(Self.lapSpans(in: builder.workoutEvents), live: false)

        let result = rhythm.summary(
            startedAtMs: startedAt.timeIntervalSince1970 * 1000,
            durationSec: builder.elapsedTime,
            location: sessionLocation,
            poolLengthMeters: sessionPoolLengthMeters,
            reportedDistanceMeters: distanceMeters,
            targetStrokesPerMin: activeTarget
        )
        elapsedSeconds = Int(result.durationSec.rounded())
        laps = result.laps
        totalStrokes = result.strokes
        summary = result
        savedToHealth = nil
        phase = .summary
        defaults.removeObject(forKey: Keys.inProgress)
        defaults.removeObject(forKey: Keys.inProgressTarget)
        if let average = result.avgStrokesPerMin {
            let rounded = Int(average.rounded())
            lastSwimStrokesPerMinute = rounded
            defaults.set(rounded, forKey: Keys.lastRate)
        }
        SwimSummarySender.shared.send(result.payload)

        do {
            _ = try await builder.finishWorkout()
        } catch {
            saveError = saveError ?? error.localizedDescription
        }
        if let saveError { NSLog("[Adagio] swim not saved to Health: %@", saveError) }
        // Saving can take a moment, and the swimmer may already have tapped
        // Done and started another swim: only touch what is still this swim's.
        session.delegate = nil
        builder.delegate = nil
        if self.session === session {
            self.session = nil
            self.builder = nil
        }
        if summary?.startedAtMs == result.startedAtMs {
            savedToHealth = saveError == nil
        }
    }

    /// Leaves the summary and goes back to the main screen.
    func dismissSummary() {
        guard phase == .summary else { return }
        phase = .idle
        errorMessage = nil
    }

    private func detachSession() {
        session?.delegate = nil
        builder?.delegate = nil
        session = nil
        builder = nil
        stopTicker()
        setMetronome(on: false)
    }

    // MARK: Water Lock

    /// Locks the touch screen so water can't tap it. Only allowed while the
    /// app is in front with a workout running, which is when this is called:
    /// at Start, at Resume, and from the "Lock screen" button. The swimmer
    /// unlocks by holding the Digital Crown. Unlocking changes nothing about
    /// the swim: it keeps running until Pause or End is tapped, so there is
    /// nothing to "handle" beyond showing the buttons as usable again
    /// (`isWaterLocked`, re-read every second by the ticker).
    func enableWaterLock() {
        let device = WKInterfaceDevice.current()
        if !device.isWaterLockEnabled { device.enableWaterLock() }
        isWaterLocked = device.isWaterLockEnabled
    }

    // MARK: Once a second

    private func startTicker() {
        stopTicker()
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + 1, repeating: 1, leeway: .milliseconds(100))
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated { self?.refresh() }
        }
        ticker = timer
        timer.resume()
    }

    private func stopTicker() {
        ticker?.cancel()
        ticker = nil
    }

    /// Brings everything that depends on the clock up to date: the time,
    /// the rest timer, "resting", the live rate and the metronome.
    private func refresh() {
        let now = Date().timeIntervalSince1970
        if let builder {
            let seconds = Int(builder.elapsedTime)
            if seconds != elapsedSeconds { elapsedSeconds = seconds }
        }
        let locked = WKInterfaceDevice.current().isWaterLockEnabled
        if locked != isWaterLocked { isWaterLocked = locked }

        guard phase == .running else {
            setMetronome(on: false)
            if strokesPerMinute != nil { strokesPerMinute = nil }
            if restSecondsLeft != nil { restSecondsLeft = nil }
            return
        }

        var restLeft: Int?
        if var timer = intervalTimer {
            for signal in timer.tick(now: now) { play(signal, at: now) }
            if case let .resting(since, _) = timer.phase {
                let sinceSettled = rhythm.totalStrokes - rhythm.strokes(at: since + Self.restSettleSeconds)
                if timer.strokesDuringRest(sinceSettled) {
                    // Set off early: no "push off" tap, the swimmer already has.
                    rhythm.markSwimmingStarted(at: now)
                }
            }
            restLeft = timer.restRemaining(at: now).map { Int($0.rounded(.up)) }
            intervalTimer = timer
        }
        if restLeft != restSecondsLeft { restSecondsLeft = restLeft }

        let rate = rhythm.strokesPerMinute(at: now).map { Int($0.rounded()) }
        if rate != strokesPerMinute { strokesPerMinute = rate }
        let resting = (intervalTimer?.isResting ?? false) || rhythm.isResting(at: now)
        if resting != isResting { isResting = resting }
        // The stroke metronome: only with a target, only while swimming.
        setMetronome(on: activeTarget > 0 && !resting)
    }

    private func setMetronome(on: Bool) {
        guard on != metronomeOn else { return }
        metronomeOn = on
        PulseHaptics.shared.setSwimMetronome(strokesPerMinute: on ? activeTarget : nil)
    }

    private func play(_ signal: SwimIntervalSignal, at now: Double) {
        let text: String
        switch signal {
        case .rest:
            text = "Rest"
        case .pushOff:
            text = "Push off"
            // Count as swimming from now, so the metronome starts with the
            // push-off instead of waiting for strokes to be reported.
            rhythm.markSwimmingStarted(at: now)
        case .lastLap:
            text = "Last lap"
        }
        PulseHaptics.shared.play(pattern: signal.rawValue)
        cueText = text
        cueTextClear?.cancel()
        let clear = DispatchWorkItem { [weak self] in self?.cueText = nil }
        cueTextClear = clear
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.cueTextDuration, execute: clear)
    }

    // MARK: Data from the workout builder

    fileprivate func ingestStrokes(total: Double, dataEnd: Double?) {
        guard phase == .running || phase == .paused else { return }
        let now = Date().timeIntervalSince1970
        // The data's own time for the rate; "now" for deciding rest.
        rhythm.addStrokeSample(time: min(dataEnd ?? now, now), totalStrokes: Int(total.rounded()), receivedAt: now)
        if rhythm.totalStrokes != totalStrokes { totalStrokes = rhythm.totalStrokes }
        refresh()
    }

    fileprivate func ingestDistance(meters: Double) {
        distanceMeters = meters
    }

    /// `live` laps drive the rest timer; laps re-read at the end or after a
    /// recovery only fill in the summary.
    fileprivate func ingestLaps(_ spans: [(start: Double, end: Double)], live: Bool) {
        let now = Date().timeIntervalSince1970
        var added = false
        for span in spans where rhythm.addLap(start: span.start, end: span.end) {
            added = true
            guard live, phase == .running, var timer = intervalTimer else { continue }
            for signal in timer.lapCompleted(end: span.end, now: now) { play(signal, at: now) }
            intervalTimer = timer
        }
        guard added else { return }
        laps = rhythm.lapCount
        if live { refresh() }
    }

    /// Lap events as plain times. Each lap event is one pool length, with a
    /// date interval covering it. `.segment` events (HealthKit's own idea of
    /// a set) are deliberately not used: what a third-party swim session
    /// gets for them NEEDS A POOL TEST.
    nonisolated fileprivate static func lapSpans(in events: [HKWorkoutEvent]) -> [(start: Double, end: Double)] {
        events.filter { $0.type == .lap }.map {
            (start: $0.dateInterval.start.timeIntervalSince1970, end: $0.dateInterval.end.timeIntervalSince1970)
        }
    }

    // MARK: Recovery after a crash

    /// watchOS relaunches the app when it died with a workout running
    /// (WKApplicationDelegate.handleActiveWorkoutRecovery). If that workout
    /// was a swim, pick it up again so it can still be ended and saved.
    /// Strokes and the live rate carry on from here; laps are re-read from
    /// the session, but their per-lap stroke counts from before the crash
    /// are gone. Tried once in the simulator (terminate, relaunch: the clock
    /// and the laps came back); never on a real Watch.
    func recoverIfNeeded() {
        guard defaults.bool(forKey: Keys.inProgress), session == nil else { return }
        healthStore.recoverActiveWorkoutSession { session, _ in
            Task { @MainActor in self.adopt(recovered: session) }
        }
    }

    private func adopt(recovered session: HKWorkoutSession?) {
        guard let session, self.session == nil,
              session.workoutConfiguration.activityType == .swimming,
              session.state == .running || session.state == .paused else {
            defaults.removeObject(forKey: Keys.inProgress)
            defaults.removeObject(forKey: Keys.inProgressTarget)
            return
        }
        let configuration = session.workoutConfiguration
        let builder = session.associatedWorkoutBuilder()
        let dataSource = HKLiveWorkoutDataSource(healthStore: healthStore, workoutConfiguration: configuration)
        dataSource.enableCollection(for: strokeType, predicate: nil)
        dataSource.enableCollection(for: distanceType, predicate: nil)
        builder.dataSource = dataSource
        session.delegate = self
        builder.delegate = self
        self.session = session
        self.builder = builder

        sessionLocation = configuration.swimmingLocationType == .openWater ? .openWater : .pool
        sessionPoolLengthMeters = sessionLocation == .pool
            ? (configuration.lapLength?.doubleValue(for: .meter()) ?? poolLength.meters)
            : nil
        activeTarget = SwimGentleDefaults.clampTarget(defaults.integer(forKey: Keys.inProgressTarget))
        intervalTimer = nil
        begin(startDate: session.startDate ?? builder.startDate ?? Date(), paused: session.state == .paused)
        if let total = builder.statistics(for: strokeType)?.sumQuantity()?.doubleValue(for: .count()) {
            ingestStrokes(total: total, dataEnd: nil)
        }
        if let meters = builder.statistics(for: distanceType)?.sumQuantity()?.doubleValue(for: .meter()) {
            distanceMeters = meters
        }
        ingestLaps(Self.lapSpans(in: builder.workoutEvents), live: false)
    }
}

// MARK: - Demo screens (Debug builds only)

#if DEBUG
/// Shows the swim screens with a made-up swim, so they can be looked at (and
/// screenshotted) in the simulator, where there is no water, no strokes and
/// nobody to tap "Allow" on the Health sheet:
///
///   xcrun simctl launch <watch> com.darrenkapturski.Adagio.watchkitapp -AdagioSwimDemo active
///
/// Screens: main | setup | active | unlocked | rest | paused | summary. With "setup",
/// `-AdagioSwimDemoScroll rhythm|start` scrolls the start screen down.
/// `-AdagioSwimDemoTextSize largest` shows any of them at the largest text
/// size (simctl can't change the text size of a Watch simulator).
/// No workout session is started and nothing is saved or sent. The numbers
/// come from the real logic (Core-SwimRhythm.swift) fed a made-up swim.
extension SwimWorkoutManager {
    static var demoScreen: String? { UserDefaults.standard.string(forKey: "AdagioSwimDemo") }
    static var demoScroll: String? { UserDefaults.standard.string(forKey: "AdagioSwimDemoScroll") }

    func showDemo(_ screen: String) {
        // "setup" (and "main", the plain main screen) need no made-up swim.
        guard phase == .idle, ["active", "unlocked", "rest", "paused", "summary"].contains(screen) else { return }
        // 6 lengths of 25 m, 31 s each at 24 strokes per minute, resting
        // 30 s after every second one; "now" is 20 s into the seventh.
        var rhythm = SwimRhythm()
        var total = 0
        var t = Date().timeIntervalSince1970 - 20 - 6 * 31 - 3 * 30
        let started = t
        func swim(seconds: Double) {
            rhythm.markSwimmingStarted(at: t)
            var elapsed = 2.5
            let before = total
            while elapsed <= seconds {
                total = before + Int(elapsed * 24 / 60)
                rhythm.addStrokeSample(time: t + elapsed, totalStrokes: total)
                elapsed += 2.5
            }
            t += seconds
        }
        for lap in 1...6 {
            let lapStart = t
            swim(seconds: 31)
            rhythm.addLap(start: lapStart, end: t)
            if lap % 2 == 0 { t += 30 }
        }
        if screen != "rest" { swim(seconds: 20) }
        let now = Date().timeIntervalSince1970

        sessionLocation = .pool
        activeTarget = 24
        elapsedSeconds = Int(now - started)
        laps = rhythm.lapCount
        totalStrokes = rhythm.totalStrokes
        strokesPerMinute = rhythm.strokesPerMinute(at: now).map { Int($0.rounded()) }
        isResting = false
        restSecondsLeft = nil
        isWaterLocked = true
        switch screen {
        case "rest":
            strokesPerMinute = nil
            isResting = true
            restSecondsLeft = 22
            phase = .running
        case "unlocked":
            isWaterLocked = false
            phase = .running
        case "paused":
            strokesPerMinute = nil
            isWaterLocked = false
            phase = .paused
        case "summary":
            summary = rhythm.summary(startedAtMs: started * 1000, durationSec: now - started, location: .pool,
                                     poolLengthMeters: 25, reportedDistanceMeters: nil, targetStrokesPerMin: 24)
            savedToHealth = true
            phase = .summary
        default:
            phase = .running
        }
    }
}
#endif

// MARK: - HealthKit delegates

extension SwimWorkoutManager: HKWorkoutSessionDelegate {
    nonisolated func workoutSession(
        _ workoutSession: HKWorkoutSession,
        didChangeTo toState: HKWorkoutSessionState,
        from fromState: HKWorkoutSessionState,
        date: Date
    ) {
        Task { @MainActor in
            switch toState {
            case .paused:
                self.didPause()
            case .running:
                self.didResume()
            case .ended, .stopped:
                // Ended by the system rather than by the End button: still
                // work out the summary and save. (A no-op when End was
                // tapped: the phase is already past running/paused.)
                await self.end()
            default:
                break
            }
        }
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
        let message = error.localizedDescription
        Task { @MainActor in
            self.errorMessage = message
            // Keep what was collected.
            await self.end()
        }
    }
}

extension SwimWorkoutManager: HKLiveWorkoutBuilderDelegate {
    nonisolated func workoutBuilder(_ workoutBuilder: HKLiveWorkoutBuilder, didCollectDataOf collectedTypes: Set<HKSampleType>) {
        let strokeType = HKQuantityType.quantityType(forIdentifier: .swimmingStrokeCount)!
        let distanceType = HKQuantityType.quantityType(forIdentifier: .distanceSwimming)!

        if collectedTypes.contains(strokeType), let statistics = workoutBuilder.statistics(for: strokeType),
           let total = statistics.sumQuantity()?.doubleValue(for: .count()) {
            let dataEnd = statistics.mostRecentQuantityDateInterval()?.end.timeIntervalSince1970
            Task { @MainActor in self.ingestStrokes(total: total, dataEnd: dataEnd) }
        }
        if collectedTypes.contains(distanceType),
           let meters = workoutBuilder.statistics(for: distanceType)?.sumQuantity()?.doubleValue(for: .meter()) {
            Task { @MainActor in self.ingestDistance(meters: meters) }
        }
    }

    nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {
        let spans = SwimWorkoutManager.lapSpans(in: workoutBuilder.workoutEvents)
        Task { @MainActor in self.ingestLaps(spans, live: true) }
    }
}

// MARK: - Summary to the iPhone

/// Sends each finished swim's summary to the iPhone with
/// WCSession.transferUserInfo, which queues it and delivers it whenever the
/// phone is next reachable: the phone is usually in a locker when the swim
/// ends. The phone side is WatchStatusBridge in modules/healthkit-cadence.
///
/// A summary stays in this app's own "unsent" list (UserDefaults) until
/// WatchConnectivity reports that the phone has it, so it also survives the
/// app being closed before the connection was ready. The phone may, rarely,
/// be handed the same summary twice; it tells them apart by startedAtMs.
@MainActor
final class SwimSummarySender: NSObject, WCSessionDelegate {
    static let shared = SwimSummarySender()

    private static let unsentKey = "swim.unsentSummaries"
    private let defaults = UserDefaults.standard

    private var unsent: [[String: Any]] {
        get { defaults.array(forKey: Self.unsentKey) as? [[String: Any]] ?? [] }
        set { defaults.set(newValue, forKey: Self.unsentKey) }
    }

    /// Call once at launch: transfers queued in an earlier run carry on.
    func activate() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        if session.activationState == .activated {
            flush()
        } else {
            session.activate()
        }
    }

    /// `payload` is SwimSummary.payload: property-list values only.
    func send(_ payload: [String: Any]) {
        unsent.append(payload)
        flush()
    }

    /// Hands every unsent summary that isn't already on its way to WatchConnectivity.
    private func flush() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated else {
            if session.delegate == nil { session.delegate = self }
            session.activate()
            return
        }
        let onTheirWay = Set(session.outstandingUserInfoTransfers.compactMap { Self.startedAtMs(of: $0.userInfo) })
        for payload in unsent {
            guard let id = payload["startedAtMs"] as? Double, !onTheirWay.contains(id) else { continue }
            session.transferUserInfo([SwimSummary.userInfoKey: payload])
        }
    }

    nonisolated private static func startedAtMs(of userInfo: [String: Any]) -> Double? {
        (userInfo["adagioSwimSummary"] as? [String: Any])?["startedAtMs"] as? Double
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        guard activationState == .activated else { return }
        Task { @MainActor in self.flush() }
    }

    nonisolated func session(_ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?) {
        // An error leaves the summary in the unsent list for the next launch.
        guard error == nil, let id = Self.startedAtMs(of: userInfoTransfer.userInfo) else { return }
        Task { @MainActor in
            self.unsent.removeAll { ($0["startedAtMs"] as? Double) == id }
        }
    }
}
