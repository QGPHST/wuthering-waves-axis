// Fixed outbound protocol v1 shapes; no reflection/anonymous-object JSON serializers.
using System;
using System.Buffers;
using System.Text.Json;

namespace WWAxis.RecordingHelper;

internal static class WirePackets
{
    private static byte[] Encode(string type, Action<Utf8JsonWriter> fields)
    {
        var bytes = new ArrayBufferWriter<byte>(256);
        using (var writer = new Utf8JsonWriter(bytes))
        {
            writer.WriteStartObject();
            writer.WriteNumber("v", 1);
            writer.WriteString("type", type);
            fields(writer);
            writer.WriteEndObject();
            writer.Flush();
        }
        var line = new byte[bytes.WrittenCount + 1];
        bytes.WrittenSpan.CopyTo(line);
        line[^1] = (byte)'\n';
        return line;
    }

    internal static byte[] Hello(string nonce, int pid, long at) => Encode("hello", w =>
    {
        w.WriteString("nonce", nonce);
        w.WriteNumber("pid", pid);
        w.WriteNumber("at", at);
    });

    internal static byte[] Input(Edge edge) => Encode("edge", w =>
    {
        w.WriteNumber("seq", edge.Sequence);
        w.WriteNumber("at", edge.AtMilliseconds);
        w.WriteString("kind", edge.Kind.ToString().ToLowerInvariant());
        w.WriteString("code", edge.Code);
        w.WriteBoolean("ctrlKey", edge.Ctrl);
        w.WriteBoolean("shiftKey", edge.Shift);
        w.WriteBoolean("altKey", edge.Alt);
        if (edge.X is int x) w.WriteNumber("x", x); else w.WriteNull("x");
        if (edge.Y is int y) w.WriteNumber("y", y); else w.WriteNull("y");
    });

    internal static byte[] Focus(bool active) => Encode("focus", w =>
    {
        w.WriteBoolean("active", active);
        w.WriteString("method", active ? "raw" : "");
    });

    internal static byte[] Status(string type, string reason) => Encode(type, w =>
        w.WriteString("reason", reason));
}