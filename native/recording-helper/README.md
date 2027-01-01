# Windows recording helper: inactive prototype

**Not the WWAxis 1.1.0 launch path.** The Windows editor requests administrator privileges through its application manifest; the portable wrapper also requests elevation. UAC is controlled by Windows. Canceling prevents launch; the application does not retry or change system policy. The installer’s own privilege behavior is separate.

This directory documents a different, inactive companion-process design. The production configuration does not authorize it, and no deployable helper EXE is shipped. The active isolated keyboard/mouse dependency is [uiohook-isolated](../uiohook-isolated/README.md), not this helper. The gates below apply only to a future, separately approved helper; they are not evidence that an elevated editor or a portable extraction directory is safe.

## Protected installation + pinned digest alternative

Authenticode with publisher pinning is preferable; unsigned execution through Windows UAC is technically possible, but is not trustworthy merely because the operating system prompts the user. A release can use an independently trusted SHA-256 digest of the exact helper bytes instead of a publisher certificate **only** if:

- A trusted installer/distribution channel provides the digest, version, and exact architecture, independently of writable files or the downloaded EXE. Never learn the expected digest from the candidate or put a developer-build digest in a production acceptance list.
- An administrator explicitly installs the fixed binary in a machine-managed directory (e.g. the machine Program Files tree) before use. No portable/dev path, environment-variable override, writable fallback, symlink/reparse redirection, or customizable executable path. Verify effective ACLs, ownership, reparse points, final file identity and non-writable parent directories; the ordinary user must not be able to alter, replace or redirect the file or its dependencies.
- The bootstrap is independently trusted and validates the protected release manifest and digest of the full executable/dependencies immediately before requesting UAC, while maintaining a stable file identity (prevent replacement between verification and launch). Protect the installed bootstrap and Electron app resources too. A digest held alongside an EXE in an ordinary user's writable directory does not provide this property.
- Only a dedicated, fixed, narrowly scoped helper may be launched. Explicit per-session approval in the application is followed by standard Windows ShellExecute elevation; cancellation leaves the main process normal. Never accept an arbitrary command, path or arguments from renderer IPC. If alternate-admin credentials change the helper user, reject that session rather than opening up the pipe ACL. No privilege persistence, scheduled task, service or driver. Do not substitute another Electron process for this dedicated helper.

This project's current release path does not prove these properties. The app must keep `canAuthorize:false` until the real installed artifacts and their trust path pass acceptance tests.

## Implementation boundaries and protocol (version 1)

The review-only `SessionProtocol.cs` implements a bounded, finite control state machine and allowlisted edge filtering. Program.cs and RawWindow.cs now provide an initial Windows host, peer-PID verification, named-pipe ACL, Raw Input registration, and input decoding. ReleaseTrust pins are deliberately empty: the compiled development build exits before creating IPC or registering input. The installer must supply independent publisher/hash pins and verify protected install ACLs and stable executable identity.

- The launch workflow fixes target process identity (PID + creation FILETIME, independently verified game identity and desktop/session), purpose and a small binding allowlist. It associates one random, one-use 128-bit nonce with the requesting peer. Do not accept any arbitrary process/window query or command after bootstrap.
- The native host creates a fresh local-only named pipe with a protected DACL allowing only the expected user SID and required OS principals, the correct mandatory integrity label for the lower-integrity authenticated client, remote clients rejected, and first-instance exclusivity. Do not use a null DACL or rely on a pipe name/nonce alone. Do not assume .NET CurrentUserOnly permits mixed integrity levels.
- Verify the OS-reported peer PID and creation time, token SID/session, expected protected executable identity, and process lifetime; the normal client must likewise verify the server PID/creation time and the process handle returned by the user's UAC-approved launch. Hold validated process handles for peer lifetime/identity; close them on disposal. A nonce is replay protection, not proof of identity. Refuse any additional connection.
- Fixed-width client control frames: version (one byte, 1), operation (one byte: start/heartbeat/stop), increasing uint64 sequence (little endian, starts at 1), nonce (16 bytes). Exact frame length 26 bytes; no dynamic command payload. One start, heartbeat while active, stop closes. Invalid/replayed/malformed commands close the session. Server responses use newline-delimited UTF-8 JSON, version 1, capped at 1024 bytes per line. The first response is hello (nonce, PID, monotonic at); focus status and sequenced edge messages follow.
- The host independently checks the game's exact real foreground HWND/PID/creation time, game identity from a trusted publisher or independently validated install manifest, active input desktop and session. Window title and executable suffix alone are preflight heuristics, not a security boundary. Register Raw Input only after authenticated start and while the target is frontmost; unregister on focus loss/stop/disconnect. No arbitrary global key capture or polling fallback, no injection or send-input interfaces, no game memory/network access. Validate packets and emit only configured base key/button edges and necessary modifier flags. In practice, only Mouse0 down may include screen coordinates; the host must provide correctly normalized coordinate/DPI semantics. Drop repeats; clear held state on every discontinuity.
- The peer sends heartbeats periodically; host polls independent of incoming traffic. Close after 30 seconds waiting to start (10 seconds for initial pipe connection), 3 seconds without active heartbeat, peer exit, disconnect, timeout, invalid frame, stop or cancel. Host must promptly unregister input, cancel pending IO, clear timer/held state, and exit. The normal app restores its previous state and keeps already captured steps for explicit user review.

## NativeAOT compiler qualification

The default net8.0 development project remains compile-only. The opt-in .NET 10
NativeAOT Windows x64 profile uses the official Microsoft SDK, matching
Microsoft.NETCore.App and NativeAOT compiler packages, and the compatible Microsoft
Visual C++ x64 linker/Windows SDK from a trusted toolchain. Pin the exact toolchain
and verify package origin/integrity independently. A qualification build requires
the exact SDK and packages to be available before offline publishing. Restore with
the same publish properties, not the default net8.0 configuration:

```powershell
dotnet restore .\WWAxisRecordingHelper.csproj -p:NativeAotRelease=true -p:DisableTransitiveFrameworkReferenceDownloads=true -r win-x64
dotnet publish .\WWAxisRecordingHelper.csproj -c Release -p:NativeAotRelease=true -p:DisableTransitiveFrameworkReferenceDownloads=true -r win-x64 --no-restore -o .\build-check\aot-qualification
```

This profile enables AOT and trim diagnostics as errors, disables runtime JSON
reflection and startup hooks, uses fixed protocol field names, and limits
application P/Invoke DLL resolution to System32. NativeAOT avoids a CoreCLR
launcher, runtimeconfig-based startup hooks and single-file bundle extraction into
a writable temporary directory. It is not proof of a safe native dependency chain:
inspect the resulting PE architecture and imports, verify every native dependency
resolves only to trusted protected locations, and reject any executable requiring
user-writable runtime libraries. No .deps.json, runtimeconfig.json, managed host,
or unpacked framework should accompany the qualifying executable. Debug symbols
are for diagnostics only. Protect the final executable and its dependency chain
with the independent installer identity and ACL gates above.

Do not execute the helper during compiler qualification; the empty development
trust pins still intentionally close its entry point. Test the JSON protocol
shapes via MockProtocolTest, which uses neither Win32 input nor IPC.
## Remaining helper-specific release gates

The source host and protocol compile offline; isolated mock protocol tests passed. Review the host and actual OS pipe/ACL binding, develop and verify the protected installer/bootstrap, and qualify the launcher/pipe integration first. The build-check directory contains local compile-only assemblies, not a self-contained or installable helper. Run isolated unit/IPC tests, then install artifact trust/ACL checks on a clean Windows test device. Only after user-operated UAC, real game input, loss-of-focus, peer crash, refusal and exit validation could this separate helper be considered for enablement. No host execution, UAC, actual input capture, self-contained publish, or real-game qualification was performed.

Release pin maintenance: ParentExeSha256, ParentAsarSha256 and GameExeSha256 must all be populated from independently trusted release evidence. Store the helper digest outside app.asar in the independently verified protected installer manifest to avoid circular executable digests. A changed game executable must fail closed until updated trustworthy game identity evidence and a qualifying helper release exist. Do not infer a game digest from a user's writable game directory. Actual game loaded-image identity and parent resource/ACL verification remain release-qualification tasks.

### Proposed release sequence (not enabled by this change)

1. Independently authorize the release and game identity; build protected Electron app with production policy enabled and fixed installation structure. Compute exact SHA-256 of the protected parent exe and `resources/app.asar` from trusted release outputs, not from files on a user's device.
2. Compile the native helper with those two parent pins and the trusted game exe pin. Build the final deployment artifact using a trustworthy runtime strategy; local compile-only DLLs are not installable artifacts.
3. Hash the final deployed helper artifact, then create `ProgramFiles\WWAxis\recording-helper\release.json` with the following narrow schema (all digests are lowercase SHA-256 hex):

```json
{
  "protocol": 1,
  "helperSha256": "<64 hex digits>",
  "parentExeSha256": "<64 hex digits>",
  "parentAsarSha256": "<64 hex digits>"
}
```

4. Independently verify manifest and release package through trusted installer/distribution evidence; install release manifest, helper, dependencies, parent binary and app resources in the protected installation. The normal launcher must validate the installed ACLs, manifest schema and artifact identities before calling standard UAC. This order avoids embedding a helper digest back into the already pinned app.asar. Never self-generate the manifest at launch or enable the development policy.