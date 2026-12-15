import CloudKit
import ExpoModulesCore

/// Saves one finished run's summary to the runner's private iCloud database,
/// so adagiorunning.com can show it on "My runs" (CloudKit JS, after the
/// runner signs in with their Apple ID). No Adagio server is involved.
///
/// One "Run" record per run. The record name comes from the run's history id,
/// so saving the same run again (a retry) overwrites it instead of making a
/// duplicate. Only the summary fields below are sent, never raw HealthKit data.
///
/// `saveRun` never rejects: it resolves with { ok, retry, code } so the JS
/// queue (src/sync/runSync.ts) can decide whether to keep the run for later.
public class RunSyncModule: Module {
    /// Must match the iCloud container in Adagio.entitlements.
    static let containerIdentifier = "iCloud.com.darrenkapturski.Adagio"
    static let recordType = "Run"

    private lazy var container = CKContainer(identifier: Self.containerIdentifier)

    public func definition() -> ModuleDefinition {
        Name("RunSync")

        /// Which CloudKit environment this build writes to. Builds run from
        /// Xcode carry a development provisioning profile and use Development;
        /// TestFlight and App Store builds have none and use Production.
        Function("environment") { () -> String in
            Bundle.main.path(forResource: "embedded", ofType: "mobileprovision") != nil ? "development" : "production"
        }

        AsyncFunction("saveRun") { (recordName: String, fields: [String: Any], promise: Promise) in
            let record = CKRecord(recordType: Self.recordType, recordID: CKRecord.ID(recordName: recordName))
            Self.apply(fields, to: record)

            let operation = CKModifyRecordsOperation(recordsToSave: [record], recordIDsToDelete: nil)
            operation.savePolicy = .allKeys // a retry replaces the earlier copy
            operation.qualityOfService = .utility
            operation.modifyRecordsCompletionBlock = { _, _, error in
                guard let error = error else {
                    promise.resolve(["ok": true, "retry": false, "code": "saved"])
                    return
                }
                let (retry, code) = Self.classify(error)
                promise.resolve(["ok": false, "retry": retry, "code": code])
            }
            self.container.privateCloudDatabase.add(operation)
        }
    }

    /// Exact field names and types the website reads. Anything missing is left out.
    private static func apply(_ fields: [String: Any], to record: CKRecord) {
        if let ms = number(fields["date"]) { record["date"] = Date(timeIntervalSince1970: ms / 1000) as NSDate }
        if let v = number(fields["duration"]) { record["duration"] = v as NSNumber }
        if let v = number(fields["distance"]) { record["distance"] = v as NSNumber }
        if let v = number(fields["avgCadence"]) { record["avgCadence"] = Int(v.rounded()) as NSNumber }
        if let v = number(fields["targetBPM"]) { record["targetBPM"] = Int(v.rounded()) as NSNumber }
        if let v = number(fields["haptic"]) { record["haptic"] = (v != 0 ? 1 : 0) as NSNumber }
        if let list = fields["cadence"] as? [Any] {
            record["cadence"] = list.compactMap { number($0).map { Int($0.rounded()) } } as NSArray
        }
        if let list = fields["songs"] as? [String], !list.isEmpty { record["songs"] = list as NSArray }
        if let source = fields["source"] as? String { record["source"] = source as NSString }
    }

    private static func number(_ value: Any?) -> Double? {
        if let n = value as? NSNumber { return n.doubleValue }
        if let d = value as? Double { return d }
        if let i = value as? Int { return Double(i) }
        return nil
    }

    /// Whether the run should stay queued and be tried again later.
    private static func classify(_ error: Error) -> (Bool, String) {
        guard let ck = error as? CKError else { return (true, "unknown") }
        if ck.code == .partialFailure, let inner = ck.partialErrorsByItemID?.values.first {
            return classify(inner)
        }
        switch ck.code {
        case .networkUnavailable, .networkFailure: return (true, "offline")
        case .notAuthenticated: return (true, "notSignedIn")
        case .serviceUnavailable, .requestRateLimited, .zoneBusy: return (true, "busy")
        case .quotaExceeded: return (true, "iCloudFull")
        default:
            // accountTemporarilyUnavailable (iOS 15+, raw value 36): retry.
            if ck.code.rawValue == 36 { return (true, "accountUnavailable") }
            return (false, "ckError\(ck.code.rawValue)")
        }
    }
}
