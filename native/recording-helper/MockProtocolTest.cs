// Compile with /main:WWAxis.RecordingHelper.MockProtocolTest; does not enter Program.Main.
using System;
using System.Buffers.Binary;
using System.Runtime.CompilerServices;
using System.Linq;
using System.Text.Json;

namespace WWAxis.RecordingHelper;

internal static class MockProtocolTest
{
    static int Main()
    {
        byte[] nonce = Enumerable.Range(1, 16).Select(i => (byte)i).ToArray();
        bool focused = false, alive = true;
        using var _ = new Marker();
        var scope = new Target(123, 456);
        var session = new Session(nonce, scope, Purpose.Record, new[] { "Mouse0", "Ctrl+KeyE" },
            () => alive, target => target == scope && focused);
        void Check(bool condition, [CallerArgumentExpression(nameof(condition))] string? expression = null) { if (!condition) throw new Exception("Protocol invariant failed: " + expression); }
        byte[] Frame(Control command, ulong seq)
        {
            var frame = new byte[Session.FrameLength]; frame[0] = 1; frame[1] = (byte)command;
            BinaryPrimitives.WriteUInt64LittleEndian(frame.AsSpan(2,8), seq); nonce.CopyTo(frame,10); return frame;
        }
        Check(!session.MayRegisterRawInput);
        Check(session.Observe(InputKind.MouseDown, "Mouse0", false, false, false) == null);
        Check(session.ReceiveControl(Frame(Control.Start, 1)));
        Check(!session.MayRegisterRawInput);
        focused = true;
        Check(session.Tick() && session.MayRegisterRawInput);
        Check(session.Observe(InputKind.KeyDown, "KeyP", false, false, false) == null);
        Check(session.Observe(InputKind.KeyDown, "KeyE", false, false, false) == null);
        Check(session.Observe(InputKind.KeyDown, "KeyE", true, false, false)?.Code == "Ctrl+KeyE");
        Check(session.Observe(InputKind.KeyDown, "KeyE", true, false, false) == null);
        Check(session.Observe(InputKind.KeyUp, "KeyE", false, false, false)?.Code == "Ctrl+KeyE");
        var mouse = session.Observe(InputKind.MouseDown, "Mouse0", false, false, false, 25, 50);
        Check(mouse is not null && mouse.X is null && mouse.Y is null);
        focused = false;
        Check(session.Tick() && !session.MayRegisterRawInput);
        focused = true;
        Check(session.Tick() && session.MayRegisterRawInput);
        Check(session.Observe(InputKind.MouseUp, "Mouse0", false, false, false) == null);
        Check(session.ReceiveControl(Frame(Control.Heartbeat, 2)));
        Check(!session.ReceiveControl(Frame(Control.Heartbeat, 2)) && session.Closed);
        var other = new Session(nonce, scope, Purpose.Practice, new[] { "Mouse0" }, () => alive, _ => focused);
        Check(other.ReceiveControl(Frame(Control.Start, 1)));
        Check(other.Observe(InputKind.MouseDown, "Mouse0", false, false, false, 25, 50)?.X == 25);
        // Detect foreground loss on an input edge even without an intervening host poll.
        focused = false;
        Check(other.Observe(InputKind.MouseUp, "Mouse0", false, false, false) == null
            && !other.MayRegisterRawInput);
        focused = true;
        Check(other.Observe(InputKind.MouseUp, "Mouse0", false, false, false) == null
            && other.MayRegisterRawInput);
        // A negative physical coordinate is valid on a monitor to the left or above.
        var refocused = other.Observe(InputKind.MouseDown, "Mouse0", false, false, false,
            -25, -50);
        Check(refocused is { X: -25, Y: -50 } && refocused.AtMilliseconds >= 0);
        var released = other.Observe(InputKind.MouseUp, "Mouse0", false, false, false, -25, -50);
        Check(released is { X: null, Y: null } && released.AtMilliseconds >= refocused!.AtMilliseconds);
        alive = false;
        Check(!other.Tick() && other.Closed);
        JsonElement Parse(byte[] packet)
        {
            Check(packet[^1] == (byte)'\n' && packet.Length <= 1024);
            using var doc = JsonDocument.Parse(packet);
            return doc.RootElement.Clone();
        }
        var hello = Parse(WirePackets.Hello("001122", 123, 1234));
        Check(hello.GetProperty("v").GetInt32() == 1 && hello.GetProperty("type").GetString() == "hello" &&
            hello.GetProperty("nonce").GetString() == "001122" && hello.GetProperty("pid").GetInt32() == 123 &&
            hello.GetProperty("at").GetInt64() == 1234 && hello.EnumerateObject().Count() == 5);
        var edgePacket = Parse(WirePackets.Input(refocused!));
        Check(edgePacket.GetProperty("type").GetString() == "edge" &&
            edgePacket.GetProperty("kind").GetString() == "mousedown" &&
            edgePacket.GetProperty("seq").GetUInt64() == refocused!.Sequence &&
            edgePacket.GetProperty("x").GetInt32() == -25 && edgePacket.GetProperty("y").GetInt32() == -50 &&
            !edgePacket.GetProperty("ctrlKey").GetBoolean() && edgePacket.EnumerateObject().Count() == 11);
        var releasePacket = Parse(WirePackets.Input(released!));
        Check(releasePacket.GetProperty("kind").GetString() == "mouseup" &&
            releasePacket.GetProperty("x").ValueKind == JsonValueKind.Null &&
            releasePacket.GetProperty("y").ValueKind == JsonValueKind.Null);
        var on = Parse(WirePackets.Focus(true));
        Check(on.GetProperty("active").GetBoolean() && on.GetProperty("method").GetString() == "raw");
        var off = Parse(WirePackets.Focus(false));
        Check(!off.GetProperty("active").GetBoolean() && off.GetProperty("method").GetString() == "");
        var closed = Parse(WirePackets.Status("closed", "stopped"));
        Check(closed.GetProperty("type").GetString() == "closed" && closed.GetProperty("reason").GetString() == "stopped");
        Check(Program.IsKnownGameWindow("UnrealWindow", "鸣潮"));
        Check(Program.IsKnownGameWindow("UnrealWindow", "鸣潮  "));
        Check(Program.IsKnownGameWindow("UnrealWindow", "鳴潮 "));
        Check(Program.IsKnownGameWindow("UnrealWindow", "Wuthering Waves  "));
        Check(!Program.IsKnownGameWindow("UnrealWindow", "Other"));
        Check(!Program.IsKnownGameWindow("UnrealWindow", "鸣潮 Other"));
        Check(!Program.IsKnownGameWindow("UnrealWindow", " 鸣潮"));
        Check(!Program.IsKnownGameWindow("UnrealWindow", "鸣潮\t"));
        Check(!Program.IsKnownGameWindow("UnrealWindow", "鸣潮　"));
        Check(!Program.IsKnownGameWindow("OtherWindow", "鸣潮  "));
        Check(!Program.IsKnownGameWindow("UnrealWindow", "鸣潮" + new string(' ', 127)));
        const string sid = "S-1-5-21-1-2-3-1001", digest = "expected mock digest";
        const string parentImage = @"C:\Program Files\WWAxis\WWAxis.exe";
        const string targetImage = @"D:\Game\Client\Binaries\Win64\Client-Win64-Shipping.exe";
        var parentIdentity = new ProcessSnapshot(12, 123, 1, sid, parentImage);
        var targetIdentity = new ProcessSnapshot(12, 123, 1, sid, targetImage);
        int reads = 0;
        bool TestIdentity(ProcessSnapshot? s, string? fixedPath, bool correctDigest = true) =>
            Program.VerifyProcess(s, 12, 123, 1, sid, fixedPath, digest, (image, hash) => {
                reads++;
                return correctDigest && image == (fixedPath ?? targetImage) && hash == digest;
            });
        Check(TestIdentity(parentIdentity, parentImage));
        Check(TestIdentity(targetIdentity, null));
        Check(!TestIdentity(targetIdentity, null, false));
        Check(!TestIdentity(null, null));
        Check(!TestIdentity(targetIdentity with { Pid = 13 }, null));
        Check(!TestIdentity(targetIdentity with { Created = 124 }, null));
        Check(!TestIdentity(targetIdentity with { Session = 2 }, null));
        Check(!TestIdentity(targetIdentity with { Sid = "S-1-5-18" }, null));
        Check(!TestIdentity(targetIdentity with { Image = @"Client\Binaries\Win64\Client-Win64-Shipping.exe" }, null));
        Check(!TestIdentity(targetIdentity with { Image = targetImage + ".bak" }, null));
        Check(!TestIdentity(targetIdentity, parentImage));
        Check(reads == 3);
        Check(Program.IsLiveWaitResult(258));
        Check(!Program.IsLiveWaitResult(0));
        Check(!Program.IsLiveWaitResult(uint.MaxValue));
        Console.WriteLine("helper protocol mock: 61 assertions passed");
        return 0;
    }
    private sealed class Marker : IDisposable { public void Dispose() { } }
}
