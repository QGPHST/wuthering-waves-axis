// Windows-only, deliberately disabled development build. No elevation launcher.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

namespace WWAxis.RecordingHelper;

internal static class ReleaseTrust
{
    // Replace only during a trusted release build. These are never runtime arguments.
    internal const string ParentExeSha256 = "";
    internal const string GameExeSha256 = "";
    internal const string ParentAsarSha256 = "";
    internal const string ParentAsarRelativePath = @"WWAxis\resources\app.asar";
    internal const string ParentRelativePath = @"WWAxis\WWAxis.exe";
    internal const string HelperRelativePath = @"WWAxis\recording-helper\WWAxisRecordingHelper.exe";
    internal static bool Configured => ParentExeSha256.Length == 64 && ParentAsarSha256.Length == 64 && GameExeSha256.Length == 64;
}

internal static class Program
{
    // Real game windows may have ASCII-space padding; do not accept other suffixes,
    // prefixes, whitespace kinds or a truncated title buffer.
    internal static bool IsKnownGameWindow(string windowClass, string title) =>
        windowClass == "UnrealWindow" && title.Length is > 0 and <= 64 &&
        title.TrimEnd(' ') is "鸣潮" or "鳴潮" or "Wuthering Waves";


    static int Main(string[] argv)
    {
        // A dev or unpinned build cannot open a pipe, register Raw Input or elevate.
        if (!OperatingSystem.IsWindows() || !Environment.Is64BitProcess || !ReleaseTrust.Configured)
            return 78;
        try { return Run(argv); } catch { return 1; }
    }

    [SupportedOSPlatform("windows")]
    private static int Run(string[] args)
    {
        // pipe-guid nonce parent-pid parent-filetime game-pid game-filetime purpose binding-list
        var flags = new[] { "--pipe", "--nonce", "--parent-pid", "--parent-created", "--target-pid",
            "--target-created", "--purpose", "--bindings" };
        if (args.Length != 16 || flags.Where((f, i) => args[i * 2] != f).Any()) return 2;
        args = args.Where((_, i) => i % 2 == 1).ToArray();
        if (args.Length != 8 || !Guid.TryParseExact(args[0], "N", out var pipeId) ||
            args[1].Length != 32 || !uint.TryParse(args[2], out var parentPid) ||
            !ulong.TryParse(args[3], System.Globalization.NumberStyles.HexNumber, null, out var parentTime) ||
            !uint.TryParse(args[4], out var gamePid) ||
            !ulong.TryParse(args[5], System.Globalization.NumberStyles.HexNumber, null, out var gameTime) ||
            args[6] is not ("record" or "practice") || args[7].Length > 2048)
            return 2;
        var nonce = Convert.FromHexString(args[1]);
        var purpose = args[6] == "record" ? Purpose.Record : Purpose.Practice;
        var bindings = args[7].Split(',');
        var root = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        var parentExpected = Path.Combine(root, ReleaseTrust.ParentRelativePath);
        var helperExpected = Path.Combine(root, ReleaseTrust.HelperRelativePath);
        // The trusted installer must separately establish effective ACLs and final file identity.
        if (!SamePath(Environment.ProcessPath, helperExpected) ||
            !VerifyDigest(Path.Combine(root, ReleaseTrust.ParentAsarRelativePath), ReleaseTrust.ParentAsarSha256)) return 3;
        int selfPid = Environment.ProcessId;
        if (!LimitedProcess.GetSession((uint)selfPid, out uint selfSession)) return 3;
        using var parent = LimitedProcess.Open(parentPid);
        using var game = LimitedProcess.Open(gamePid);
        using var identity = WindowsIdentity.GetCurrent();
        var sid = identity.User?.Value;
        if (sid is null || parent is null || game is null ||
            !VerifyProcess(parent.Snapshot(), parentPid, parentTime, selfSession, sid, parentExpected, ReleaseTrust.ParentExeSha256, VerifyDigest) ||
            !VerifyProcess(game.Snapshot(), gamePid, gameTime, selfSession, sid, null, ReleaseTrust.GameExeSha256, VerifyDigest) ||
            !parent.Alive || !game.Alive)
            return 3;

        // Pipe owned by the helper. Restrict it to this exact user and SYSTEM, medium IL,
        // reject remote clients, ensure only the first server instance may be opened.
        using var pipe = Pipe.Create(pipeId, sid);
        using var connect = new CancellationTokenSource(10000);
        pipe.WaitForConnectionAsync(connect.Token).GetAwaiter().GetResult();
        if (!Native.GetNamedPipeClientProcessId(pipe.SafePipeHandle, out uint observed) || observed != parentPid)
            return 4;
        bool PeerAlive() => parent.Alive && game.Alive && pipe.IsConnected &&
            Native.GetNamedPipeClientProcessId(pipe.SafePipeHandle, out uint peer) && peer == parentPid;
        bool Foreground(Target t)
        {
            if (!game.Alive || gamePid != t.ProcessId) return false;
            var hwnd = Native.GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return false;
            Native.GetWindowThreadProcessId(hwnd, out uint pid);
            if (pid != t.ProcessId) return false;
            var cl = new StringBuilder(128);
            var title = new StringBuilder(128);
            return Native.GetClassName(hwnd, cl, 128) > 0 &&
                Native.GetWindowText(hwnd, title, 128) > 0 && IsKnownGameWindow(cl.ToString(), title.ToString()) &&
                Native.IsInputDesktop() && game.Alive && Native.GetForegroundWindow() == hwnd;
        }

        var session = new Session(nonce, new Target(gamePid, gameTime), purpose, bindings, PeerAlive, Foreground);
        using var cancel = new CancellationTokenSource();
        var commands = new ConcurrentQueue<byte[]>();
        var packets = new BlockingCollection<byte[]>(128);
        bool Emit(byte[] data) => data.Length <= 1024 && packets.TryAdd(data);
        var reader = Task.Run(async () => {
            try
            {
                while (!cancel.IsCancellationRequested)
                {
                    var frame = new byte[Session.FrameLength];
                    await pipe.ReadExactlyAsync(frame, cancel.Token).ConfigureAwait(false);
                    if (commands.Count >= 8) break;
                    commands.Enqueue(frame);
                }
            }
            catch { }
            finally { cancel.Cancel(); }
        });
        var writer = Task.Run(async () => {
            try
            {
                foreach (var data in packets.GetConsumingEnumerable(cancel.Token))
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel.Token);
                    timeout.CancelAfter(1000);
                    await pipe.WriteAsync(data, timeout.Token).ConfigureAwait(false);
                }
            }
            catch { }
            finally { cancel.Cancel(); }
        });
        try
        {
            if (!Emit(WirePackets.Hello(args[1].ToLowerInvariant(), selfPid, (long)Stopwatch.GetElapsedTime(0).TotalMilliseconds)))
                return 5;
            using var raw = new RawWindow(session, purpose, edge => Emit(WirePackets.Input(edge)));
            bool registered = false;
            bool informed = true;
            string reason = "session-ended";
            string statusType = "closed";
            while (!cancel.IsCancellationRequested && session.Tick())
            {
                while (commands.TryDequeue(out var command))
                {
                    if (!session.ReceiveControl(command)) { reason = "protocol-error"; statusType = "error"; break; }
                    if (session.Closed) { reason = "stopped"; break; }
                    if (command[1] == (byte)Control.Start) informed = false;
                }
                if (session.Closed) break;
                if (session.MayRegisterRawInput != registered || !informed)
                {
                    registered = session.MayRegisterRawInput;
                    if (!raw.SetRegistered(registered)) { reason = "registration-failed"; statusType = "error"; break; }
                    if (!Emit(WirePackets.Focus(registered))) break;
                    informed = true;
                }
                if (!raw.Pump()) { reason = "input-failed"; statusType = "error"; break; }
                if (raw.ConsumeFocusReset())
                {
                    registered = false;
                    if (!Emit(WirePackets.Focus(false))) break;
                }
                Thread.Sleep(4);
            }
            raw.SetRegistered(false);
            session.Close();
            Emit(WirePackets.Status(statusType, reason));
            packets.CompleteAdding();
            try { writer.Wait(500); } catch { }
            return 0;
        }
        finally
        {
            session.Close();
            cancel.Cancel();
            packets.CompleteAdding();
            // Disposing pipe interrupts pending IO; no indefinite wait or persistence.
            pipe.Dispose();
            try { Task.WaitAll(new[] { reader, writer }, 1000); } catch { }
        }
    }

    private static bool SamePath(string? one, string two) =>
        one is not null && String.Equals(Path.GetFullPath(one), Path.GetFullPath(two), StringComparison.OrdinalIgnoreCase);

    internal static bool IsLiveWaitResult(uint result) => result == 258;

    internal static bool VerifyProcess(ProcessSnapshot? snapshot, uint expectedPid, ulong expectedStart, uint session,
        string sid, string? exactPath, string digest, Func<string, string, bool> verifyDigest)
    {
        if (snapshot is not { } p || expectedPid == 0 || expectedStart == 0 || p.Pid != expectedPid ||
            p.Created != expectedStart || p.Session != session || p.Sid != sid ||
            !Path.IsPathFullyQualified(p.Image))
            return false;
        if (exactPath is not null && !SamePath(p.Image, exactPath)) return false;
        if (exactPath is null && !p.Image.EndsWith(@"\Client\Binaries\Win64\Client-Win64-Shipping.exe", StringComparison.OrdinalIgnoreCase))
            return false;
        return verifyDigest(p.Image, digest);
    }

    private static bool VerifyDigest(string path, string digest)
    {
        using var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        return Convert.ToHexString(SHA256.HashData(file)).Equals(digest, StringComparison.OrdinalIgnoreCase);
    }
}

internal readonly record struct ProcessSnapshot(uint Pid, ulong Created, uint Session, string Sid, string Image);

// Hold only metadata/query and synchronize rights for the session. Never enumerate modules
// or request VM_READ/full access. Waiting on the held handle pins the process lifetime.
[SupportedOSPlatform("windows")]
internal sealed class LimitedProcess : IDisposable
{
    internal const uint QueryAndSynchronize = 0x1000 | 0x100000;
    private const uint TokenQuery = 0x0008;
    private readonly SafeProcessHandle handle;
    private readonly uint pid;

    private LimitedProcess(SafeProcessHandle handle, uint pid) { this.handle = handle; this.pid = pid; }

    internal static LimitedProcess? Open(uint pid)
    {
        if (pid == 0) return null;
        var handle = OpenProcess(QueryAndSynchronize, false, pid);
        if (!handle.IsInvalid && GetProcessId(handle) == pid) return new LimitedProcess(handle, pid);
        handle.Dispose();
        return null;
    }

    internal bool Alive => !handle.IsClosed && Program.IsLiveWaitResult(WaitForSingleObject(handle, 0));

    internal ProcessSnapshot? Snapshot()
    {
        if (!Alive || !GetProcessTimes(handle, out ulong created, out _, out _, out _) ||
            !GetSession(pid, out uint session)) return null;
        var image = new StringBuilder(32768);
        uint size = (uint)image.Capacity;
        if (!QueryFullProcessImageNameW(handle, 0, image, ref size) || size == 0 || size >= image.Capacity)
            return null;
        if (!OpenProcessToken(handle, TokenQuery, out SafeAccessTokenHandle token))
        {
            token?.Dispose();
            return null;
        }
        using (token)
        using (var owner = new WindowsIdentity(token.DangerousGetHandle()))
        {
            var sid = owner.User?.Value;
            return sid is null || !Alive ? null : new ProcessSnapshot(pid, created, session, sid, image.ToString());
        }
    }

    public void Dispose() => handle.Dispose();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern SafeProcessHandle OpenProcess(uint access, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint GetProcessId(SafeProcessHandle process);
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetProcessTimes(SafeProcessHandle process, out ulong created, out ulong exited, out ulong kernel, out ulong user);
    [DllImport("kernel32.dll", EntryPoint = "ProcessIdToSessionId", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool GetSession(uint pid, out uint session);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool QueryFullProcessImageNameW(SafeProcessHandle process, uint flags, StringBuilder path, ref uint size);
    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool OpenProcessToken(SafeProcessHandle process, uint access, out SafeAccessTokenHandle token);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(SafeProcessHandle process, uint timeout);
}

internal static class Pipe
{
    internal static NamedPipeServerStream Create(Guid id, string sid)
    {
        string sddl = "D:P(A;;GA;;;SY)(A;;GA;;;" + sid + ")S:(ML;;NW;;;ME)";
        if (!Native.ConvertStringSecurityDescriptorToSecurityDescriptor(sddl, 1, out IntPtr sd, IntPtr.Zero))
            throw new InvalidOperationException();
        try
        {
            var attrs = new Native.SecurityAttributes { Length = Marshal.SizeOf<Native.SecurityAttributes>(), Descriptor = sd };
            // FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE | PIPE_ACCESS_DUPLEX
            // PIPE_REJECT_REMOTE_CLIENTS | PIPE_READMODE_MESSAGE | PIPE_TYPE_MESSAGE
            var handle = Native.CreateNamedPipe(@"\\.\pipe\WWAxisRecording-" + id.ToString("N"),
                0x40080003, 0x00000008, 1, 4096, 4096, 1000, ref attrs);
            if (handle.IsInvalid) { handle.Dispose(); throw new InvalidOperationException(); }
            return new NamedPipeServerStream(PipeDirection.InOut, true, false, handle);
        }
        finally { Native.LocalFree(sd); }
    }
}
