// Non-runnable protocol core for review. No P/Invoke, listener, pipe or launch entry point.
// Hosting requires the platform-specific trust gates described in README.md.
using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace WWAxis.RecordingHelper;

internal enum Purpose { Record, Practice }
internal enum InputKind : byte { KeyDown = 1, KeyUp = 2, MouseDown = 3, MouseUp = 4 }
internal enum Control : byte { Start = 1, Heartbeat = 2, Stop = 3 }
internal sealed record Target(uint ProcessId, ulong CreationFileTime);
internal sealed record Edge(ulong Sequence, long AtMilliseconds, InputKind Kind, string Code,
    bool Ctrl, bool Shift, bool Alt, int? X, int? Y);

// This object is created only after the host authenticates a named-pipe client, verifies
// the launch/target identity and locks a single approved scope; it never establishes trust itself.
// All calls must run on one host-owned dispatcher. Every external message is bounded before decode.
internal sealed class Session
{
    internal const byte Version = 1;
    internal const int NonceLength = 16;
    internal const int FrameLength = 1 + 1 + 8 + NonceLength;
    internal const int MaxBindings = 64;
    internal const long HeartbeatTimeoutMs = 3000;
    internal const long StartupTimeoutMs = 30000;
    private static readonly Regex BaseCode = new(
        @"^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-2])|Mouse[0-4]|Space|Tab|Enter|Escape|(?:Shift|Control|Alt)(?:Left|Right))$",
        RegexOptions.CultureInvariant | RegexOptions.NonBacktracking);
    private readonly byte[] nonce;
    private readonly Target target;
    private readonly Purpose purpose;
    private readonly HashSet<string> bindings;
    private readonly Dictionary<string, string> held = new(StringComparer.Ordinal);
    private readonly Func<bool> peerAliveAndVerified;
    private readonly Func<Target, bool> foregroundIdentityMatches;
    private ulong inboundSequence;
    private ulong outboundSequence;
    private long lastHeartbeat;
    private long lastEdgeAt = -1;
    private bool started;
    private bool activeFocus;
    internal bool Closed { get; private set; }
    internal bool MayRegisterRawInput => !Closed && started && activeFocus;

    internal Session(ReadOnlySpan<byte> sessionNonce, Target authorizedTarget, Purpose authorizedPurpose,
        IEnumerable<string> authorizedBindings, Func<bool> verifyPeer, Func<Target, bool> verifyForeground)
    {
        if (sessionNonce.Length != NonceLength || sessionNonce.ToArray().All(b => b == 0))
            throw new ArgumentException("Invalid session nonce.");
        if (authorizedTarget.ProcessId == 0 || authorizedTarget.CreationFileTime == 0 ||
            !Enum.IsDefined(authorizedPurpose))
            throw new ArgumentException("Invalid authorized scope.");
        var codes = authorizedBindings.Take(MaxBindings + 1).ToArray();
        if (codes.Length == 0 || codes.Length > MaxBindings ||
            codes.Any(c => c is null || c.Length > 32 || !ApprovedBinding(c)))
            throw new ArgumentException("Invalid binding allowlist.");
        nonce = sessionNonce.ToArray();
        target = authorizedTarget;
        purpose = authorizedPurpose;
        bindings = new(codes, StringComparer.Ordinal);
        peerAliveAndVerified = verifyPeer ?? throw new ArgumentNullException(nameof(verifyPeer));
        foregroundIdentityMatches = verifyForeground ?? throw new ArgumentNullException(nameof(verifyForeground));
        lastHeartbeat = MonotonicMilliseconds();
    }

    private static bool ApprovedBinding(string value)
    {
        var split = value.Split('+');
        return split.Length switch
        {
            1 => BaseCode.IsMatch(split[0]),
            2 => (split[0] is "Ctrl" or "Shift" or "Alt") && BaseCode.IsMatch(split[1]),
            _ => false
        };
    }

    private static long MonotonicMilliseconds() =>
        (long)Stopwatch.GetElapsedTime(0).TotalMilliseconds;

    // Fixed-width frames only: version(1) + op(1) + strictly increasing seq(8, LE) + nonce(16).
    // No commands carry filenames, executable names, process IDs, arbitrary payloads or bindings.
    internal bool ReceiveControl(ReadOnlySpan<byte> frame)
    {
        if (!Tick() || frame.Length != FrameLength || frame[0] != Version ||
            !CryptographicOperations.FixedTimeEquals(frame.Slice(10, NonceLength), nonce))
            return Close();
        var seq = BinaryPrimitives.ReadUInt64LittleEndian(frame.Slice(2, 8));
        if (inboundSequence == ulong.MaxValue || seq != inboundSequence + 1) return Close();
        inboundSequence = seq;
        switch ((Control)frame[1])
        {
            case Control.Start when !started:
                started = true;
                lastHeartbeat = MonotonicMilliseconds();
                return Tick();
            case Control.Heartbeat when started:
                lastHeartbeat = MonotonicMilliseconds();
                return true;
            case Control.Stop:
                Close();
                return true;
            default:
                return Close();
        }
    }

    // Host must poll this even if no input / no control frame; on false unregister and exit.
    // On every transition of MayRegisterRawInput the host sends a focus status (no key contents)
    // and invalidates the main-process held state. Registration is not permitted before Start.
    internal bool Tick()
    {
        if (Closed) return false;
        try
        {
            var timeout = started ? HeartbeatTimeoutMs : StartupTimeoutMs;
            if (MonotonicMilliseconds() - lastHeartbeat >= timeout || !peerAliveAndVerified())
                return Close();
            var focused = started && foregroundIdentityMatches(target);
            if (focused != activeFocus)
            {
                activeFocus = focused;
                held.Clear();
            }
            return true;
        }
        catch
        {
            return Close();
        }
    }

    // Called only with a decoded WM_INPUT packet from the physical input reader while registered.
    // Modifiers remain local and only the configured combination's base edge leaves the helper.
    // No polling fallback, coordinates for unrelated keys, text decoding or game memory access.
    internal Edge? Observe(InputKind kind, string code, bool ctrl, bool shift, bool alt,
        int? mouseX = null, int? mouseY = null, long? atMilliseconds = null)
    {
        if (!Tick() || !MayRegisterRawInput || code is null || code.Length > 32 ||
            !BaseCode.IsMatch(code) || !Enum.IsDefined(kind))
            return null;

        bool mouse = code.StartsWith("Mouse", StringComparison.Ordinal);
        if (mouse != (kind is InputKind.MouseDown or InputKind.MouseUp)) return null;
        bool down = kind is InputKind.KeyDown or InputKind.MouseDown;
        if (down)
        {
            // Match configured combinations exactly; a held combination gets its release even
            // if its modifier was released first. New sessions never infer an existing down.
            var selected = (ctrl && bindings.Contains("Ctrl+" + code)) ? "Ctrl+" + code :
                (shift && bindings.Contains("Shift+" + code)) ? "Shift+" + code :
                (alt && bindings.Contains("Alt+" + code)) ? "Alt+" + code :
                bindings.Contains(code) ? code : null;
            if (selected is null || !held.TryAdd(code, selected)) return null;
        }
        string reported;
        if (down) reported = held[code];
        else if (!held.Remove(code, out reported!)) return null;

        // Capture timestamps must come from the host monotonic timer, not the IPC client.
        var now = MonotonicMilliseconds();
        var at = atMilliseconds ?? now;
        if (at < lastEdgeAt || at > now || at < 0 || outboundSequence == ulong.MaxValue)
        {
            Close();
            return null;
        }
        lastEdgeAt = at;
        bool coordinates = purpose == Purpose.Practice && code == "Mouse0" &&
            kind == InputKind.MouseDown && mouseX.HasValue && mouseY.HasValue;
        return new Edge(++outboundSequence, at, kind, reported, ctrl, shift, alt,
            coordinates ? mouseX : null, coordinates ? mouseY : null);
    }

    // The native host must close on pipe EOF, framing faults, parent death, or process exit.
    internal bool Close()
    {
        Closed = true;
        activeFocus = false;
        held.Clear();
        CryptographicOperations.ZeroMemory(nonce);
        return false;
    }
}
