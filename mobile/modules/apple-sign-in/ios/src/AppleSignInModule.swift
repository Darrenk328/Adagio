import AuthenticationServices
import CryptoKit
import ExpoModulesCore
import UIKit

/// Sign in with Apple, for Adagio accounts (2.0).
///
/// What it returns is a signed "identity token" that a server checks with
/// Apple's public keys. Adagio's own code never sees a password.
///
/// A random "nonce" ties the token to this one sign-in attempt: its SHA-256
/// goes to Apple (and comes back inside the token), the raw value goes to
/// the server, and the server checks they match. That stops a stolen token
/// being replayed.
///
/// NEEDS, before it can work on a device: the "Sign in with Apple"
/// capability on the app ID (Apple Developer account) and the matching
/// entitlement in Adagio.entitlements. Neither is added yet, on purpose:
/// adding the entitlement before the capability is switched on breaks
/// signing for every device build. Until then signIn() fails with
/// "not_configured", and the app shows that accounts aren't set up.
public class AppleSignInModule: Module {
    private var delegate: SignInDelegate?

    public func definition() -> ModuleDefinition {
        Name("AppleSignIn")

        // Shows Apple's sign-in sheet. Resolves with
        // { identityToken, nonce, user, email?, fullName? } or rejects with a
        // code: "cancelled" | "not_configured" | "failed".
        AsyncFunction("signIn") { (promise: Promise) in
            let rawNonce = Self.randomNonce()
            let request = ASAuthorizationAppleIDProvider().createRequest()
            // Email only: Adagio doesn't need a name.
            request.requestedScopes = [.email]
            request.nonce = Self.sha256(rawNonce)

            let delegate = SignInDelegate(rawNonce: rawNonce, presenter: self.appContext?.utilities?.currentViewController()) { [weak self] result in
                self?.delegate = nil
                switch result {
                case .success(let body): promise.resolve(body)
                case .failure(let error): promise.reject(error.code, error.message)
                }
            }
            self.delegate = delegate // the controller doesn't keep its delegate alive
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = delegate
            controller.presentationContextProvider = delegate
            controller.performRequests()
        }.runOnQueue(.main)

        // Whether Apple still considers this user signed in ("authorized"),
        // or they revoked Adagio in Settings › Apple ID ("revoked").
        AsyncFunction("credentialState") { (user: String, promise: Promise) in
            ASAuthorizationAppleIDProvider().getCredentialState(forUserID: user) { state, _ in
                switch state {
                case .authorized: promise.resolve("authorized")
                case .revoked: promise.resolve("revoked")
                case .notFound: promise.resolve("notFound")
                default: promise.resolve("unknown")
                }
            }
        }
    }

    /// 32 random characters from the system's secure generator.
    private static func randomNonce() -> String {
        let alphabet = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._")
        var bytes = [UInt8](repeating: 0, count: 32)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        if status != errSecSuccess {
            // Never fall back to a weak generator for something security-related.
            return UUID().uuidString + UUID().uuidString
        }
        return String(bytes.map { alphabet[Int($0) % alphabet.count] })
    }

    private static func sha256(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

private struct SignInFailure: Error {
    let code: String
    let message: String
}

/// ASAuthorizationController's delegate on a plain NSObject (Expo's Module
/// base class can't adopt Obj-C protocols — same pattern as the other modules).
private final class SignInDelegate: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private let rawNonce: String
    private weak var presenter: UIViewController?
    private let done: (Result<[String: Any], SignInFailure>) -> Void

    init(rawNonce: String, presenter: UIViewController?, done: @escaping (Result<[String: Any], SignInFailure>) -> Void) {
        self.rawNonce = rawNonce
        self.presenter = presenter
        self.done = done
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        presenter?.view.window ?? ASPresentationAnchor()
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = credential.identityToken,
              let token = String(data: tokenData, encoding: .utf8) else {
            return done(.failure(SignInFailure(code: "failed", message: "Apple didn't return a sign-in token.")))
        }
        var body: [String: Any] = ["identityToken": token, "nonce": rawNonce, "user": credential.user]
        // Apple gives the email only the FIRST time someone signs in to an app.
        if let email = credential.email { body["email"] = email }
        done(.success(body))
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        let code = (error as? ASAuthorizationError)?.code
        switch code {
        case .canceled:
            done(.failure(SignInFailure(code: "cancelled", message: "Sign in was cancelled.")))
        case .unknown, .notHandled:
            // What a build without the Sign in with Apple entitlement reports.
            done(.failure(SignInFailure(code: "not_configured", message: "Sign in with Apple isn't set up for this build yet.")))
        default:
            done(.failure(SignInFailure(code: "failed", message: "Sign in with Apple didn't work. Please try again.")))
        }
    }
}
