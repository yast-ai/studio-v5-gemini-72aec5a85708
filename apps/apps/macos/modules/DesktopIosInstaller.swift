import Foundation
#if os(macOS)
import AppKit
import Security
import SystemConfiguration
import WebKit

@_silgen_name("il_sign_start")
private func signingStart(_ value: UnsafePointer<CChar>) -> Int32
@_silgen_name("il_sign_reply")
private func signingReply(_ value: UnsafePointer<CChar>) -> Int32
@_silgen_name("il_sign_status")
private func signingStatus() -> UnsafeMutablePointer<CChar>?
@_silgen_name("il_sign_free")
private func signingFree(_ value: UnsafeMutablePointer<CChar>)
@_silgen_name("il_inspect_ipa")
private func inspectIPA(_ path: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?
@_silgen_name("il_max_ipa_bytes")
private func maxIPABytes() -> UInt64
@_silgen_name("il_has_saved_session")
private func hasSavedSession() -> Int32
@_silgen_name("il_clear_saved_session")
private func clearSavedSession()
@_silgen_name("il_list_devices")
private func listConnectedDevices() -> UnsafeMutablePointer<CChar>?
@_silgen_name("il_sign_cancel")
private func signingCancel()

private struct ConnectedDevice: Codable {
    let udid: String
    let name: String
    let transport: String
}

private struct AppMetadata: Codable {
    let bundleId: String
    let name: String
    let build: String
}

private struct RemoteInstall {
    let slug: String
    let appName: String
    let url: URL
    let buildNumber: Int
    let udid: String
    var stagedIPAPath: URL?
}

final class DesktopIosInstaller: ExactModule {
    private static let installedBuildsKey = "disposabl.desktop.ios-installed-builds"

    private final class DownloadDelegate: NSObject, URLSessionDownloadDelegate {
        weak var owner: DesktopIosInstaller?
        init(owner: DesktopIosInstaller) { self.owner = owner }

        func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                        didWriteData bytesWritten: Int64, totalBytesWritten: Int64,
                        totalBytesExpectedToWrite: Int64) {
            owner?.handleDownloadProgress(session: session, totalBytesWritten: totalBytesWritten, totalBytesExpectedToWrite: totalBytesExpectedToWrite)
        }

        func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                        didFinishDownloadingTo location: URL) {
            owner?.handleDownloadFinished(session: session, downloadTask: downloadTask, location: location)
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            owner?.handleDownloadError(session: session, error: error)
        }
    }

    private var devices: [ConnectedDevice] = []
    private var selectedUdid = ""
    private var devicesLoaded = false
    private var scanningDevices = false

    private var endpoint: String? = "https://ani.iloader.app"
    private var phase = "idle"
    private var appleSignedIn = false
    private var downloadPercent = 0
    private var installPercent = 0
    private var activeSlug = ""
    private var lastError = ""

    private var timer: Timer?
    private var work: URL?
    private var output: URL?
    private var stagedApp: AppMetadata?
    private var downloadSession: URLSession?
    private var downloadTask: URLSessionDownloadTask?
    private var activeInstall: RemoteInstall?
    private var workerAwaitingSign = false
    private var awaitingSignTransition = false
    private var lastHandledPromptSeq = 0
    private var lastVerificationPayload: [String: Any] = [:]
    private var signInWindow: DesktopSignInWindowController?

    deinit {
        timer?.invalidate()
        downloadTask?.cancel()
        downloadSession?.invalidateAndCancel()
        signingCancel()
        if let work { try? FileManager.default.removeItem(at: work) }
    }

    override func call(_ request: [String: Any]) throws -> [String: Any] {
        let run = { [self] in perform(request) }
        return Thread.isMainThread ? run() : DispatchQueue.main.sync(execute: run)
    }

    private func perform(_ request: [String: Any]) -> [String: Any] {
        let op = request["op"] as? String ?? "status"
        let slug = request["slug"] as? String ?? ""
        let latestBuild = (request["buildNumber"] as? NSNumber)?.intValue ?? 0

        if let metadataUrl = request["metadataUrl"] as? String, !metadataUrl.isEmpty {
            setEndpoint(metadataUrl)
        }
        if !appleSignedIn, hasSavedSession() == 1 {
            appleSignedIn = true
        }
        if !devicesLoaded && !scanningDevices {
            refreshDevicesAsync()
        }

        switch op {
        case "refresh-devices":
            refreshDevicesAsync()
        case "select-device":
            if let udid = request["udid"] as? String, !udid.isEmpty {
                selectedUdid = udid
                notify()
            }
        case "authorize":
            if let udid = effectiveUdid() {
                authorize(deviceID: udid)
            } else {
                fail("Connect your iPhone via USB once and tap Trust, then click Refresh.")
            }
        case "sign-out":
            clearSavedSession()
            appleSignedIn = false
            cancelActive()
        case "install-remote":
            let urlString = request["url"] as? String ?? ""
            let appName = request["appName"] as? String ?? ""
            let requestedUdid = request["udid"] as? String ?? ""
            let udid = requestedUdid.isEmpty ? effectiveUdid() : requestedUdid
            if let udid, !udid.isEmpty {
                installRemote(slug: slug, appName: appName, urlString: urlString, buildNumber: latestBuild, udid: udid)
            } else {
                fail("Connect your iPhone via USB once and tap Trust, then click Refresh.")
            }
        case "cancel":
            cancelActive()
        default:
            break
        }

        return snapshot(slug: slug, latestBuild: latestBuild)
    }

    private func effectiveUdid() -> String? {
        if !selectedUdid.isEmpty, devices.contains(where: { $0.udid == selectedUdid }) {
            return selectedUdid
        }
        if let first = devices.first {
            selectedUdid = first.udid
            return first.udid
        }
        return nil
    }

    private func snapshot(slug: String, latestBuild: Int) -> [String: Any] {
        let installedBuild = installedBuildNumber(for: slug)
        let installed = installedBuild > 0
        let updateAvailable = installed && latestBuild > 0 && latestBuild > installedBuild
        let currentDevice = devices.first(where: { $0.udid == selectedUdid }) ?? devices.first
        let deviceList: [[String: Any]] = devices.map { dev in
            [
                "udid": dev.udid,
                "name": dev.name,
                "transport": dev.transport,
            ]
        }
        return [
            "supported": true,
            "scanning": scanningDevices,
            "devices": deviceList,
            "selectedUdid": currentDevice?.udid ?? "",
            "selectedName": currentDevice?.name ?? "",
            "selectedTransport": currentDevice?.transport ?? "",
            "signing": phase,
            "signingAvailable": endpoint != nil,
            "appleSignedIn": appleSignedIn,
            "downloadPercent": downloadPercent,
            "installPercent": installPercent,
            "installed": installed,
            "installedBuild": installedBuild,
            "updateAvailable": updateAvailable,
            "activeSlug": activeSlug,
            "error": lastError,
        ]
    }

    private func setEndpoint(_ raw: String) {
        guard let url = URL(string: raw),
              url.scheme == "https",
              let host = url.host,
              host.range(of: #"^[a-z0-9-]+\.on\.boat\.dev$"#, options: .regularExpression) != nil
        else { return }
        let normalized = "https://\(host)"
        if endpoint != normalized {
            endpoint = normalized
            notify()
        }
    }

    private func refreshDevicesAsync() {
        guard !scanningDevices else { return }
        scanningDevices = true
        notify()
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var parsed: [ConnectedDevice] = []
            if let ptr = listConnectedDevices() {
                defer { signingFree(ptr) }
                if let data = String(validatingUTF8: ptr)?.data(using: .utf8),
                   let decoded = try? JSONDecoder().decode([ConnectedDevice].self, from: data) {
                    parsed = decoded
                }
            }
            DispatchQueue.main.async {
                guard let self else { return }
                self.devices = parsed
                self.devicesLoaded = true
                self.scanningDevices = false
                if self.selectedUdid.isEmpty || !parsed.contains(where: { $0.udid == self.selectedUdid }) {
                    self.selectedUdid = parsed.first?.udid ?? ""
                }
                self.notify()
            }
        }
    }

    private func installedBuildNumber(for slug: String) -> Int {
        guard !slug.isEmpty else { return 0 }
        let map = UserDefaults.standard.dictionary(forKey: Self.installedBuildsKey) as? [String: Int] ?? [:]
        return map[slug] ?? 0
    }

    private func recordInstalledBuild(slug: String, buildNumber: Int) {
        guard !slug.isEmpty else { return }
        var map = UserDefaults.standard.dictionary(forKey: Self.installedBuildsKey) as? [String: Int] ?? [:]
        let effective = max(buildNumber, (map[slug] ?? 0) + 1)
        map[slug] = buildNumber > 0 ? buildNumber : effective
        UserDefaults.standard.set(map, forKey: Self.installedBuildsKey)
    }

    // MARK: - Apple Account Sign-In Sheet

    private func authorize(deviceID: String) {
        guard let endpoint, signInWindow == nil else { return }
        stopPolling()
        signingCancel()
        workerAwaitingSign = false
        awaitingSignTransition = false
        lastHandledPromptSeq = 0
        lastVerificationPayload = [:]
        lastError = ""

        let controller = DesktopSignInWindowController()
        controller.onSubmit = { [weak self] fields in
            guard let self else { return }
            let activeSeq = self.lastVerificationPayload["promptSeq"] as? Int ?? 0
            switch fields["action"] {
            case "retry":
                self.check(deviceID: deviceID, endpoint: endpoint)
            case "authorize":
                self.lastHandledPromptSeq = 0
                self.lastVerificationPayload = [:]
                self.signInWindow?.show("working", note: "Signing in with Apple…")
                self.startAuthorization(
                    email: fields["email"] ?? "",
                    password: fields["password"] ?? "",
                    deviceID: deviceID,
                    endpoint: endpoint
                )
            case "code":
                let digits = (fields["code"] ?? "").filter { $0.isASCII && $0.isNumber }
                guard digits.count == 6 else {
                    self.signInWindow?.showVerification(
                        self.lastVerificationPayload,
                        noteOverride: "Enter the 6-digit verification code."
                    )
                    return
                }
                self.lastHandledPromptSeq = activeSeq
                self.signInWindow?.show("working", note: "Verifying code with Apple…")
                if !self.sendJSON(["action": "code", "code": digits], to: signingReply) {
                    self.lastHandledPromptSeq = 0
                    self.signInWindow?.showVerification(
                        self.lastVerificationPayload,
                        noteOverride: "Couldn’t send verification code. Try again."
                    )
                }
            case "sms":
                self.lastHandledPromptSeq = activeSeq
                self.signInWindow?.show("working", note: "Requesting an SMS code from Apple…")
                var payload: [String: Any] = ["action": "sms"]
                if let rawId = fields["numberId"], let id = Int(rawId) {
                    payload["numberId"] = id
                }
                if !self.sendJSON(payload, to: signingReply) {
                    self.lastHandledPromptSeq = 0
                    self.signInWindow?.showVerification(
                        self.lastVerificationPayload,
                        noteOverride: "Couldn’t request an SMS code. Try again."
                    )
                }
            case "resend":
                self.lastHandledPromptSeq = activeSeq
                self.signInWindow?.show("working", note: "Resending verification code…")
                if !self.sendJSON(["action": "resend"], to: signingReply) {
                    self.lastHandledPromptSeq = 0
                    self.signInWindow?.showVerification(
                        self.lastVerificationPayload,
                        noteOverride: "Couldn’t resend code. Try again."
                    )
                }
            case "devices":
                self.lastHandledPromptSeq = activeSeq
                self.signInWindow?.show("working", note: "Sending verification code to your Apple devices…")
                if !self.sendJSON(["action": "devices"], to: signingReply) {
                    self.lastHandledPromptSeq = 0
                    self.signInWindow?.showVerification(
                        self.lastVerificationPayload,
                        noteOverride: "Couldn’t send code to your Apple devices. Try again."
                    )
                }
            default:
                break
            }
        }
        controller.onCancel = { [weak self] in
            self?.signInWindow = nil
            self?.cancelActive()
        }
        signInWindow = controller
        controller.present(attachedTo: NSApp.keyWindow ?? NSApp.mainWindow)
        check(deviceID: deviceID, endpoint: endpoint)
    }

    private func check(deviceID: String, endpoint: String) {
        stopPolling()
        signInWindow?.show("working", note: "Connecting to signing service…")
        if !begin(["operation": "check", "deviceId": deviceID, "metadataUrl": endpoint], phase: "checking") {
            signInWindow?.show("retry", note: "Couldn’t reach the Anisette metadata service. Try again.")
        }
    }

    private func startAuthorization(email: String, password: String, deviceID: String, endpoint: String) {
        stopPolling()
        guard !email.isEmpty, !password.isEmpty else {
            signInWindow?.show("credentials", note: "Enter your Apple Account email and password.")
            return
        }
        if !begin([
            "operation": "authorize",
            "email": email,
            "password": password,
            "deviceId": deviceID,
            "metadataUrl": endpoint,
        ]) {
            signInWindow?.show("credentials", note: "Couldn’t start Apple sign-in. Try again.")
        }
    }

    // MARK: - Download -> Sign -> Install on Connected iPhone

    private func installRemote(slug: String, appName: String, urlString: String, buildNumber: Int, udid: String) {
        guard let url = URL(string: urlString), url.scheme == "https" else {
            fail("No unsigned iOS build is published for this app yet.")
            return
        }
        guard appleSignedIn || workerAwaitingSign else {
            fail("Sign in with your Apple Account first.")
            return
        }
        if phase == "downloading" || phase == "signing" || phase == "provisioning-device" ||
            phase == "install-connecting" || phase == "installing" {
            return
        }

        lastError = ""
        activeSlug = slug
        downloadPercent = 0
        installPercent = 0
        let target = RemoteInstall(
            slug: slug,
            appName: appName,
            url: url,
            buildNumber: buildNumber,
            udid: udid,
            stagedIPAPath: nil
        )
        activeInstall = target
        startDownload(target)
    }

    private func downloadDirectory() throws -> URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let dir = base.appendingPathComponent("disposabl-desktop-installer", isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    private func startDownload(_ target: RemoteInstall) {
        downloadTask?.cancel()
        downloadSession?.invalidateAndCancel()
        let config = URLSessionConfiguration.default
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.urlCache = nil
        config.waitsForConnectivity = true
        config.timeoutIntervalForRequest = 45
        config.timeoutIntervalForResource = 300
        let session = URLSession(configuration: config, delegate: DownloadDelegate(owner: self), delegateQueue: .main)
        downloadSession = session
        var request = URLRequest(url: target.url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("Disposabl-Desktop/1.0", forHTTPHeaderField: "User-Agent")
        let task = session.downloadTask(with: request)
        downloadTask = task
        downloadPercent = 0
        setPhase("downloading")
        task.resume()
    }

    private func handleDownloadProgress(session: URLSession, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard session === downloadSession, totalBytesExpectedToWrite > 0 else { return }
        let pct = min(99, max(1, Int((totalBytesWritten * 100) / totalBytesExpectedToWrite)))
        if pct != downloadPercent {
            downloadPercent = pct
            notify()
        }
    }

    private func handleDownloadFinished(session: URLSession, downloadTask: URLSessionDownloadTask, location: URL) {
        guard session === downloadSession, var current = activeInstall else { return }
        let limit = maxIPABytes()
        do {
            if let http = downloadTask.response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                throw NSError(domain: "Disposabl", code: http.statusCode,
                              userInfo: [NSLocalizedDescriptionKey: "Couldn’t download the app build (HTTP \(http.statusCode))."])
            }
            let values = try location.resourceValues(forKeys: [.fileSizeKey])
            let size = UInt64(max(0, values.fileSize ?? 0))
            guard size > 0, size <= limit else {
                throw NSError(domain: "Disposabl", code: 1,
                              userInfo: [NSLocalizedDescriptionKey: "Downloaded build size is invalid."])
            }
            let dir = try downloadDirectory()
            let dest = dir.appendingPathComponent("downloaded-\(UUID().uuidString).ipa")
            if FileManager.default.fileExists(atPath: dest.path) {
                try FileManager.default.removeItem(at: dest)
            }
            try FileManager.default.moveItem(at: location, to: dest)
            guard let pointer = dest.path.withCString(inspectIPA) else {
                try? FileManager.default.removeItem(at: dest)
                throw NSError(domain: "Disposabl", code: 2,
                              userInfo: [NSLocalizedDescriptionKey: "Downloaded file is not a valid iPhone IPA."])
            }
            defer { signingFree(pointer) }
            let metadata = try JSONDecoder().decode(AppMetadata.self, from: Data(String(cString: pointer).utf8))
            stagedApp = metadata
            current.stagedIPAPath = dest
            activeInstall = current
            downloadPercent = 100
            self.downloadTask = nil
            downloadSession?.finishTasksAndInvalidate()
            downloadSession = nil
            proceedToSignAfterDownload(current, ipaURL: dest)
        } catch {
            self.downloadTask = nil
            downloadSession?.invalidateAndCancel()
            downloadSession = nil
            fail(error.localizedDescription)
        }
    }

    private func handleDownloadError(session: URLSession, error: Error?) {
        guard session === downloadSession, let error else { return }
        if (error as NSError).code == NSURLErrorCancelled { return }
        self.downloadTask = nil
        downloadSession?.invalidateAndCancel()
        downloadSession = nil
        fail("Couldn’t download the app build: \(error.localizedDescription)")
    }

    private func proceedToSignAfterDownload(_ target: RemoteInstall, ipaURL: URL) {
        if workerAwaitingSign, work != nil {
            sendSignCommand(ipaURL: ipaURL)
            return
        }
        guard let endpoint else {
            try? FileManager.default.removeItem(at: ipaURL)
            activeInstall?.stagedIPAPath = nil
            fail("Signing service is still waking up. Click Install again in a moment.")
            return
        }
        stopPolling()
        workerAwaitingSign = false
        awaitingSignTransition = false
        if !begin(["operation": "resume", "deviceId": target.udid, "metadataUrl": endpoint], phase: "signing") {
            try? FileManager.default.removeItem(at: ipaURL)
            activeInstall?.stagedIPAPath = nil
            fail("Couldn’t resume your Apple Account session. Click Install again.")
        }
    }

    private func sendSignCommand(ipaURL: URL) {
        guard let work else {
            try? FileManager.default.removeItem(at: ipaURL)
            activeInstall?.stagedIPAPath = nil
            fail("Signing workspace expired. Click Install again.")
            return
        }
        workerAwaitingSign = false
        activeInstall?.stagedIPAPath = nil
        let input = work.appendingPathComponent("Unsigned.ipa")
        let output = work.appendingPathComponent("Signed.ipa")
        do {
            if FileManager.default.fileExists(atPath: input.path) {
                try FileManager.default.removeItem(at: input)
            }
            try FileManager.default.moveItem(at: ipaURL, to: input)
        } catch {
            try? FileManager.default.removeItem(at: ipaURL)
            fail("Couldn’t stage downloaded build: \(error.localizedDescription)")
            return
        }
        awaitingSignTransition = true
        guard send(["action": "sign", "input": input.path, "output": output.path], to: signingReply) else {
            awaitingSignTransition = false
            fail("Couldn’t start signing the app. Click Install again.")
            return
        }
        self.output = output
        setPhase("signing")
        watch()
    }

    private func installSignedIPA() {
        guard let output, let target = activeInstall else {
            fail("Signed app file missing. Click Install again.")
            return
        }
        guard send([
            "operation": "desktop-install",
            "udid": target.udid,
            "ipa": output.path,
        ], to: signingStart) else {
            fail("Couldn’t start install to \(target.udid).")
            return
        }
        installPercent = 0
        setPhase("install-connecting")
        watch()
    }

    // MARK: - Rust Worker Polling

    private func begin(_ request: [String: String], phase: String = "authorizing") -> Bool {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("disposabl-signing-" + UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        } catch {
            return false
        }
        var fields = request
        fields["workDirectory"] = directory.path
        guard send(fields, to: signingStart) else {
            try? FileManager.default.removeItem(at: directory)
            return false
        }
        if let work { try? FileManager.default.removeItem(at: work) }
        work = directory
        output = nil
        stagedApp = nil
        setPhase(phase)
        watch()
        return true
    }

    private func watch() {
        timer?.invalidate()
        let timer = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in self?.poll() }
        self.timer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func poll() {
        guard let pointer = signingStatus() else { return }
        defer { signingFree(pointer) }
        guard let data = String(validatingUTF8: pointer)?.data(using: .utf8),
              let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let next = result["phase"] as? String else { return }

        if phase == "install-connecting" || phase == "installing" {
            switch next {
            case "install-connecting":
                break
            case "installing":
                let percent = result["percent"] as? Int ?? 0
                setPhase("installing")
                if installPercent != percent {
                    installPercent = percent
                    notify()
                }
            case "installed":
                stopPolling()
                if let current = activeInstall {
                    recordInstalledBuild(slug: current.slug, buildNumber: current.buildNumber)
                }
                activeInstall = nil
                clearWork()
                lastError = ""
                setPhase("installed")
            default:
                stopPolling()
                activeInstall = nil
                clearWork()
                fail(Self.formatError(phase: next, result: result))
            }
            return
        }

        if phase == "downloading" { return }

        if awaitingSignTransition {
            if next == "authorized" { return }
            awaitingSignTransition = false
        }

        let checking = phase == "checking"
        let processingIPA = phase == "signing" || phase == "provisioning-device"
        switch next {
        case "checking":
            setPhase(next)
        case "ready":
            stopPolling()
            clearWork()
            setPhase(next)
            signInWindow?.show("credentials")
        case "verification":
            let promptSeq = result["promptSeq"] as? Int ?? 0
            if promptSeq > 0 && promptSeq <= lastHandledPromptSeq {
                return
            }
            lastVerificationPayload = result
            setPhase(next)
            signInWindow?.showVerification(result)
        case "authorized":
            appleSignedIn = true
            signInWindow?.closeSheet()
            signInWindow = nil
            lastError = ""
            if let staged = activeInstall?.stagedIPAPath {
                sendSignCommand(ipaURL: staged)
            } else {
                workerAwaitingSign = true
                setPhase("authorized")
            }
        case "provisioning-device", "signing":
            workerAwaitingSign = false
            signInWindow?.closeSheet()
            signInWindow = nil
            setPhase(next)
        case "authorizing":
            if activeInstall?.stagedIPAPath != nil {
                setPhase("signing")
            } else {
                setPhase(next)
                signInWindow?.show("working")
            }
        case "developer-token":
            setPhase(next)
            signInWindow?.show("working", note: "Requesting developer signing access…")
        case "signed":
            stopPolling()
            workerAwaitingSign = false
            if let work { try? FileManager.default.removeItem(at: work.appendingPathComponent("Unsigned.ipa")) }
            setPhase("signed")
            installSignedIPA()
        default:
            stopPolling()
            workerAwaitingSign = false
            awaitingSignTransition = false
            if let staged = activeInstall?.stagedIPAPath {
                try? FileManager.default.removeItem(at: staged)
            }
            if next == "reauthorize" || (next == "idle" && activeInstall?.stagedIPAPath != nil) {
                clearSavedSession()
                appleSignedIn = false
                let hadInstall = activeInstall != nil
                activeInstall = nil
                clearWork()
                setPhase("idle")
                if hadInstall {
                    lastError = "Your Apple Account session expired. Sign in again to continue."
                    notify()
                }
            } else if next == "resume-unavailable" || next == "idle" {
                let hadInstall = activeInstall != nil
                activeInstall = nil
                clearWork()
                if hadInstall {
                    fail("Couldn’t reach your signing service to resume your Apple session. Click Install to retry.")
                } else {
                    setPhase("idle")
                }
            } else {
                let note = Self.formatError(phase: next, result: result)
                if signInWindow != nil && !processingIPA {
                    signInWindow?.show(checking ? "retry" : "credentials", note: note)
                    clearWork()
                    setPhase(next)
                } else {
                    activeInstall = nil
                    clearWork()
                    fail(note)
                }
            }
        }
    }

    private func cancelActive() {
        downloadTask?.cancel()
        downloadTask = nil
        downloadSession?.invalidateAndCancel()
        downloadSession = nil
        if let staged = activeInstall?.stagedIPAPath {
            try? FileManager.default.removeItem(at: staged)
        }
        activeInstall = nil
        workerAwaitingSign = false
        awaitingSignTransition = false
        lastHandledPromptSeq = 0
        lastVerificationPayload = [:]
        signingCancel()
        stopPolling()
        signInWindow?.closeSheet()
        signInWindow = nil
        lastError = ""
        setPhase(appleSignedIn ? "authorized" : "idle")
    }

    private func fail(_ message: String) {
        lastError = message
        setPhase("error")
        notify()
    }

    private func clearWork() {
        if let work { try? FileManager.default.removeItem(at: work) }
        work = nil
        output = nil
        stagedApp = nil
    }

    private func stopPolling() {
        timer?.invalidate()
        timer = nil
    }

    private func setPhase(_ value: String) {
        guard phase != value else { return }
        phase = value
        notify()
    }

    private func notify() {
        context.changed("desktop-ios-installer")
    }

    private func send(_ fields: [String: String], to function: (UnsafePointer<CChar>) -> Int32) -> Bool {
        guard let data = try? JSONEncoder().encode(fields), let json = String(data: data, encoding: .utf8) else {
            return false
        }
        return json.withCString(function) == 1
    }

    private func sendJSON(_ payload: [String: Any], to function: (UnsafePointer<CChar>) -> Int32) -> Bool {
        guard JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else {
            return false
        }
        return json.withCString(function) == 1
    }

    private static func formatError(phase: String, result: [String: Any]) -> String {
        let base: String
        switch phase {
        case "metadata": base = "Signing service unavailable. Try again in a moment."
        case "apple-service": base = "Couldn’t reach Apple’s signing service."
        case "machine-provisioning": base = "Apple couldn’t prepare this signing connection."
        case "metadata-timeout": base = "The signing service check timed out."
        case "apple-account": base = "Apple Account sign-in failed."
        case "apple-developer-token": base = "Apple sign-in succeeded, but requesting the signing token failed."
        case "team-service": base = "Apple issued a signing token, but team lookup failed."
        case "team": base = "Couldn’t select a developer team for this Apple Account."
        case "invalid-ipa": base = "The app build could not be read."
        case "provisioning": base = "Apple couldn’t register this iPhone for developer signing."
        case "signing-failed": base = "Signing the app failed. Free Apple Accounts allow up to 3 active apps and 10 App IDs per week."
        case "signing-timeout": base = "Signing the app timed out."
        case "output": base = "The app was signed, but packaging the signed IPA failed."
        case "install-connect": base = "Couldn’t connect to your iPhone. Unlock it and ensure it is connected over USB or the same Wi-Fi."
        case "install-failed": base = "Couldn’t install the app onto your iPhone. Check Developer Mode and your Apple Account’s 3-app limit."
        case "install-timeout": base = "Installing the app timed out."
        case "timeout": base = "Sign-in timed out."
        default: base = "Couldn’t complete signing."
        }
        if let code = result["errorCode"] as? Int, let kind = result["errorKind"] as? String {
            return "\(base) (\(kind) \(code))"
        }
        if let detail = result["errorDetail"] as? String, !detail.isEmpty {
            return "\(base) (\(detail))"
        }
        return base
    }
}

private final class DesktopSignInWindowController: NSObject, WKNavigationDelegate, NSWindowDelegate {
    private let panel: NSPanel
    private let browser: WKWebView
    private var parentWindow: NSWindow?
    private var shown = ""
    private var ready = false
    private var pendingScript: String?
    var onSubmit: (([String: String]) -> Void)?
    var onCancel: (() -> Void)?

    override init() {
        let frame = NSRect(x: 0, y: 0, width: 430, height: 430)
        panel = NSPanel(
            contentRect: frame,
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        panel.title = "Apple Account"
        panel.isReleasedWhenClosed = false

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        browser = WKWebView(frame: frame, configuration: config)
        browser.autoresizingMask = [.width, .height]
        super.init()

        config.userContentController.add(SheetHandler(owner: self), name: "signing")
        browser.navigationDelegate = self
        panel.delegate = self
        panel.contentView = browser
        browser.loadHTMLString(Self.html, baseURL: nil)
        show("working", note: "Connecting to signing service…")
    }

    func present(attachedTo parent: NSWindow?) {
        parentWindow = parent
        if let parent {
            parent.beginSheet(panel)
        } else {
            panel.center()
            panel.makeKeyAndOrderFront(nil)
        }
    }

    func closeSheet() {
        if let parentWindow {
            parentWindow.endSheet(panel)
        }
        panel.orderOut(nil)
    }

    func windowWillClose(_ notification: Notification) {
        onCancel?()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        if let script = pendingScript {
            pendingScript = nil
            browser.evaluateJavaScript(script, completionHandler: nil)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.absoluteString == "about:blank" && action.targetFrame?.isMainFrame == true
                        ? .allow : .cancel)
    }

    func show(_ step: String, note: String = "") {
        let key = "step:" + step + ":" + note
        guard shown != key else { return }
        shown = key
        guard let data = try? JSONEncoder().encode([step, note]),
              let json = String(data: data, encoding: .utf8) else { return }
        runScript("show(...\(json))")
    }

    func showVerification(_ payload: [String: Any], noteOverride: String? = nil) {
        let seq = payload["promptSeq"] as? Int ?? 0
        let sms = payload["sms"] as? Bool ?? false
        let acceptsCode = payload["acceptsCode"] as? Bool ?? true
        let codeRejected = payload["codeRejected"] as? Bool ?? false
        let lastError = payload["lastError"] as? String ?? ""
        let selectedNumberId = payload["selectedNumberId"] as? Int
        let rawNumbers = payload["numbers"] as? [[String: Any]] ?? []
        let numbers: [[String: Any]] = rawNumbers.compactMap { item in
            guard let id = item["id"] as? Int else { return nil }
            let label = (item["numberWithDialCode"] as? String)
                ?? (item["lastTwoDigits"] as? String).map { "••••\($0)" }
                ?? "Phone #\(id)"
            return ["id": id, "label": label]
        }

        let key = "verify:\(seq):\(sms):\(acceptsCode):\(selectedNumberId ?? -1):\(lastError):\(noteOverride ?? "")"
        guard shown != key else { return }
        shown = key

        var view: [String: Any] = [
            "acceptsCode": acceptsCode,
            "sms": sms,
            "codeRejected": codeRejected,
            "lastError": lastError,
            "numbers": numbers,
        ]
        if let selectedNumberId {
            view["selectedNumberId"] = selectedNumberId
        }
        if let noteOverride, !noteOverride.isEmpty {
            view["noteOverride"] = noteOverride
        }
        guard let data = try? JSONSerialization.data(withJSONObject: view),
              let json = String(data: data, encoding: .utf8) else { return }
        runScript("showVerification(\(json))")
    }

    private func runScript(_ script: String) {
        if ready {
            browser.evaluateJavaScript(script, completionHandler: nil)
        } else {
            pendingScript = script
        }
    }

    private final class SheetHandler: NSObject, WKScriptMessageHandler {
        weak var owner: DesktopSignInWindowController?
        init(owner: DesktopSignInWindowController) { self.owner = owner }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let fields = message.body as? [String: String] else { return }
            if fields["action"] == "cancel" {
                owner?.closeSheet()
                owner?.onCancel?()
                return
            }
            owner?.onSubmit?(fields)
        }
    }

    private static let html = """
        <!doctype html>
        <html lang="en"><head>
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <meta name="color-scheme" content="light dark">
        <meta http-equiv="Content-Security-Policy"
              content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
        <style>
          body { font: -apple-system-body; font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 22px; color: CanvasText; background: Canvas; margin: 0 }
          h2 { font-size: 20px; margin: 0 0 8px }
          p { color: GrayText; margin: 0 0 12px; line-height: 1.4; font-size: 13px }
          p.error { color: #FF3B30; font-weight: 500 }
          form { display: grid; gap: 12px }
          label { display: grid; gap: 5px; font-weight: 500; font-size: 13px }
          input { font: inherit; padding: 10px 12px; border: 1px solid color-mix(in srgb, CanvasText 22%, transparent); border-radius: 10px; background: transparent; color: CanvasText }
          #code { font-variant-numeric: tabular-nums; letter-spacing: 0.14em; font-size: 16px }
          .actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 4px }
          .methods { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px }
          button { font: inherit; font-weight: 600; padding: 9px 14px; background: #007AFF; color: white; border: 0; border-radius: 9px; cursor: pointer; font-size: 13px }
          button.secondary { background: color-mix(in srgb, CanvasText 12%, transparent); color: CanvasText }
          small { color: GrayText; font-size: 11px; line-height: 1.4 }
          [hidden] { display: none !important }
        </style></head><body>
        <p id="note" role="status"></p>
        <form id="credentials" hidden autocomplete="off">
          <h2>Apple Account</h2>
          <label>Apple Account<input id="email" type="email" placeholder="name@example.com" autocomplete="off" required></label>
          <label>Password<input id="password" type="password" placeholder="Password" autocomplete="off" required></label>
          <small>Your credentials stay on this Mac and are sent directly to Apple to issue a local iPhone signing certificate.</small>
          <div class="actions">
            <button type="button" class="secondary" id="cancel-cred">Cancel</button>
            <button type="submit">Continue</button>
          </div>
        </form>
        <form id="verification" hidden autocomplete="off">
          <h2>Two-Factor Verification</h2>
          <p id="verify-desc"></p>
          <div id="code-block">
            <label>6-digit code<input id="code" inputmode="numeric" maxlength="16" placeholder="000000" autocomplete="one-time-code"></label>
          </div>
          <div class="methods" id="verify-methods"></div>
          <div class="actions">
            <button type="button" class="secondary" id="cancel-code">Cancel</button>
            <button type="submit" id="verify-submit">Verify</button>
          </div>
        </form>
        <form id="retry" hidden>
          <div class="actions">
            <button type="button" class="secondary" id="cancel-retry">Cancel</button>
            <button type="submit">Try again</button>
          </div>
        </form>
        <p id="working" hidden role="status"></p>
        <script>
        const ids = ['credentials', 'verification', 'retry', 'working'];
        const get = id => document.getElementById(id);
        function post(fields) {
          window.webkit.messageHandlers.signing.postMessage(fields);
        }
        function setNote(text, isError) {
          const el = get('note');
          el.textContent = text || '';
          el.className = isError ? 'error' : '';
          el.hidden = !text;
        }
        function show(step, note) {
          for (const id of ids) get(id).hidden = id !== step;
          const isError = step !== 'working' && !!note;
          setNote(note || (step === 'working' ? 'Connecting to Apple…' : ''), isError);
        }
        function showVerification(v) {
          for (const id of ids) get(id).hidden = id !== 'verification';
          const numbers = Array.isArray(v.numbers) ? v.numbers : [];
          const selected = numbers.find(n => n.id === v.selectedNumberId);
          const acceptsCode = v.acceptsCode !== false;
          get('code-block').hidden = !acceptsCode;
          get('verify-submit').hidden = !acceptsCode;

          if (!acceptsCode) {
            get('verify-desc').textContent = 'Choose how you would like Apple to send your verification code:';
          } else if (v.sms) {
            get('verify-desc').textContent = selected
              ? 'Enter the 6-digit SMS code sent to ' + selected.label + '.'
              : 'Enter the 6-digit SMS code Apple sent to your trusted phone number.';
          } else {
            get('verify-desc').textContent = 'Enter the 6-digit code shown on your trusted Apple device, or choose SMS below.';
          }

          let err = v.noteOverride || '';
          if (!err && (v.codeRejected || v.lastError)) {
            err = v.lastError
              ? 'Apple rejected that code (' + v.lastError + '). Enter the latest code for the method shown below.'
              : 'Apple didn’t accept that code. Try a new code or switch delivery method below.';
          }
          setNote(err, !!err);

          const methods = get('verify-methods');
          methods.textContent = '';
          const addBtn = (label, fields) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'secondary';
            btn.textContent = label;
            btn.addEventListener('click', () => {
              get('code').value = '';
              show('working', 'Contacting Apple…');
              post(fields);
            });
            methods.appendChild(btn);
          };

          if (acceptsCode) {
            addBtn('Resend code', { action: 'resend' });
          }
          if (v.sms || !acceptsCode) {
            addBtn('Send to Apple devices', { action: 'devices' });
          }
          for (const n of numbers) {
            if (!v.sms || !acceptsCode || n.id !== v.selectedNumberId) {
              addBtn('Text ' + n.label, { action: 'sms', numberId: String(n.id) });
            }
          }
          if (numbers.length === 0 && !v.sms) {
            addBtn('Send SMS instead', { action: 'sms' });
          }

          if (acceptsCode) {
            const input = get('code');
            input.value = '';
            setTimeout(() => input.focus(), 20);
          }
        }
        for (const cid of ['cancel-cred', 'cancel-code', 'cancel-retry']) {
          get(cid).addEventListener('click', () => post({ action: 'cancel' }));
        }
        get('credentials').addEventListener('submit', event => {
          event.preventDefault();
          const fields = { action: 'authorize', email: get('email').value, password: get('password').value };
          get('email').value = '';
          get('password').value = '';
          show('working', 'Signing in with Apple…');
          post(fields);
        });
        get('verification').addEventListener('submit', event => {
          event.preventDefault();
          const digits = get('code').value.replace(/[^0-9]/g, '');
          if (digits.length !== 6) {
            setNote('Enter the 6-digit verification code.', true);
            get('code').focus();
            return;
          }
          get('code').value = '';
          show('working', 'Verifying code with Apple…');
          post({ action: 'code', code: digits });
        });
        get('retry').addEventListener('submit', event => {
          event.preventDefault();
          show('working', 'Connecting to signing service…');
          post({ action: 'retry' });
        });
        </script></body></html>
        """
}

let exactModule: ExactModule.Type = DesktopIosInstaller.self
#endif
