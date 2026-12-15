//
//  Adagio_Watch_ConnectionApp.swift
//  Adagio Watch Connection Watch App
//
//

import HealthKit
import SwiftUI
import WatchKit

@main
struct Adagio_Watch_Connection_Watch_AppApp: App {
    @WKApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

/// Exists for one callback: when the iPhone calls
/// HKHealthStore.startWatchApp(with:) (Adagio's "Start workout"), watchOS
/// launches this app — in the background if it isn't open — and hands the
/// workout configuration here. Starting the mirrored session from this
/// point is what lets the runner start everything from the phone without
/// touching the Watch.
///
/// It also does two things for swimming, which runs on the Watch alone
/// (SwimWorkoutManager): opens the connection that carries finished swim
/// summaries to the iPhone, and picks a swim back up if the app was
/// restarted while one was running.
final class AppDelegate: NSObject, WKApplicationDelegate {
    func applicationDidFinishLaunching() {
        SwimSummarySender.shared.activate()
    }

    func handle(_ workoutConfiguration: HKWorkoutConfiguration) {
        Task { @MainActor in
            // Starting a second workout session would end a swim in progress.
            guard !SwimWorkoutManager.shared.isActive else { return }
            await WorkoutMirroringManager.shared.start(configuration: workoutConfiguration)
        }
    }

    func handleActiveWorkoutRecovery() {
        SwimWorkoutManager.shared.recoverIfNeeded()
    }
}
