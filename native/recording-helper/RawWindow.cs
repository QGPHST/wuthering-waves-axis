using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

[assembly: DefaultDllImportSearchPaths(DllImportSearchPath.System32)]

namespace WWAxis.RecordingHelper;

internal sealed class RawWindow : IDisposable
{
    private readonly Session session;
    private readonly Purpose purpose;
    private readonly Func<Edge, bool> emit;
    private readonly Native.WndProc procedure;
    private readonly string className = "WWAxisRecording_" + Guid.NewGuid().ToString("N");
    private readonly IntPtr instance;
    private readonly IntPtr window;
    private readonly HashSet<int> mods = new();
    private bool registered, failed, focusReset;
    internal RawWindow(Session session, Purpose purpose, Func<Edge, bool> emit)
    {
        this.session = session;
        this.purpose = purpose;
        this.emit = emit;
        procedure = Handle;
        instance = Native.GetModuleHandle(null);
        var wc = new Native.WindowClass { Instance = instance, ClassName = className, Proc = procedure };
        if (Native.RegisterClass(ref wc) == 0) throw new InvalidOperationException();
        // Message-only window (not visible, no foreground activation).
        window = Native.CreateWindowEx(0, className, "", 0, 0, 0, 0, 0,
            new IntPtr(-3), IntPtr.Zero, instance, IntPtr.Zero);
        if (window == IntPtr.Zero) { Native.UnregisterClass(className, instance); throw new InvalidOperationException(); }
    }
    internal bool Pump()
    {
        for (int n = 0; n < 64 && Native.PeekMessage(out var msg, IntPtr.Zero, 0, 0, 1); n++)
        {
            if (msg.Message == 0x12) return false;
            Native.TranslateMessage(ref msg);
            Native.DispatchMessage(ref msg);
            if (failed) return false;
            if (focusReset) break;
        }
        return !failed;
    }
    internal bool SetRegistered(bool value)
    {
        if (registered == value) return true;
        mods.Clear();
        if (value && !DrainOldPackets()) return false;
        var devices = new[] {
            new Native.RawDevice { Page = 1, Usage = 2, Flags = value ? 0x100u : 1u, Target = value ? window : IntPtr.Zero },
            new Native.RawDevice { Page = 1, Usage = 6, Flags = value ? 0x100u : 1u, Target = value ? window : IntPtr.Zero }
        };
        if (!Native.RegisterRawInputDevices(devices, 2, 16)) return false;
        registered = value;
        return value || DrainOldPackets();
    }
    // Discard, never decode, packets left behind by the old registration. Bound this work so
    // a flooded queue cannot hold an elevated process alive. DefWindowProc releases input handles.
    private bool DrainOldPackets()
    {
        for (int n = 0; n < 4096; n++)
        {
            if (!Native.PeekMessage(out var msg, window, 0xff, 0xff, 1)) return true;
            Native.DefWindowProc(window, msg.Message, msg.WParam, msg.LParam);
        }
        return false;
    }
    internal bool ConsumeFocusReset()
    {
        bool reset = focusReset;
        focusReset = false;
        return reset;
    }
    private bool CheckFocus()
    {
        if (focusReset || failed) return false;
        if (!session.Tick()) { SetRegistered(false); failed = true; return false; }
        if (session.MayRegisterRawInput) return true;
        if (!SetRegistered(false)) failed = true;
        else focusReset = true;
        return false;
    }
    private IntPtr Handle(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam)
    {
        if (message == 0xff && registered && !failed)
        {
            try
            {
                // No packet read is performed unless authenticated session and target still focused.
                if (CheckFocus()) Decode(lParam);
            }
            catch { failed = true; }
        }
        return Native.DefWindowProc(hwnd, message, wParam, lParam);
    }
    private void Decode(IntPtr packetHandle)
    {
        var packet = new byte[64];
        uint len = (uint)packet.Length;
        uint size = Native.GetRawInputData(packetHandle, 0x10000003, packet, ref len, 24);
        if (size == uint.MaxValue || size < 24 || size > packet.Length || BitConverter.ToUInt32(packet, 4) != size)
        {
            failed = true;
            return;
        }
        uint type = BitConverter.ToUInt32(packet, 0);
        if (type == 1 && size >= 40)
        {
            ushort flags = BitConverter.ToUInt16(packet, 26);
            int vk = BitConverter.ToUInt16(packet, 30);
            if (vk == 16) vk = BitConverter.ToUInt16(packet, 24) == 0x36 ? 161 : 160;
            if (vk == 17) vk = (flags & 2) != 0 ? 163 : 162;
            if (vk == 18) vk = (flags & 2) != 0 ? 165 : 164;
            bool down = (flags & 1) == 0;
            if (vk >= 160 && vk <= 165) { if (down) mods.Add(vk); else mods.Remove(vk); }
            var code = Key(vk);
            if (code is not null) Edge(down ? InputKind.KeyDown : InputKind.KeyUp, code);
        }
        else if (type == 0 && size >= 48)
        {
            ushort flags = BitConverter.ToUInt16(packet, 28);
            string[] buttons = { "Mouse0", "Mouse2", "Mouse1", "Mouse3", "Mouse4" };
            for (int i = 0; i < buttons.Length; i++)
            {
                if ((flags & (1 << (i * 2))) != 0) Edge(InputKind.MouseDown, buttons[i]);
                if ((flags & (2 << (i * 2))) != 0) Edge(InputKind.MouseUp, buttons[i]);
            }
        }
        else failed = true;
    }
    private void Edge(InputKind kind, string code)
    {
        if (!CheckFocus()) return;
        int? x = null, y = null;
        if (purpose == Purpose.Practice && kind == InputKind.MouseDown && code == "Mouse0" &&
            Native.GetPhysicalCursorPos(out var point)) { x = point.X; y = point.Y; }
        var result = session.Observe(kind, code, mods.Contains(162) || mods.Contains(163),
            mods.Contains(160) || mods.Contains(161), mods.Contains(164) || mods.Contains(165), x, y);
        if (session.Closed) { SetRegistered(false); failed = true; return; }
        if (!session.MayRegisterRawInput)
        {
            if (!SetRegistered(false)) failed = true;
            else focusReset = true;
            return;
        }
        if (result is not null && !emit(result)) failed = true;
    }
    private static string? Key(int vk)
    {
        if (vk is >= 65 and <= 90) return "Key" + (char)vk;
        if (vk is >= 48 and <= 57) return "Digit" + (vk - 48);
        if (vk is >= 96 and <= 105) return "Numpad" + (vk - 96);
        if (vk is >= 112 and <= 123) return "F" + (vk - 111);
        return vk switch { 9 => "Tab", 13 => "Enter", 27 => "Escape", 32 => "Space",
            160 => "ShiftLeft", 161 => "ShiftRight", 162 => "ControlLeft", 163 => "ControlRight",
            164 => "AltLeft", 165 => "AltRight", _ => null };
    }
    public void Dispose()
    {
        SetRegistered(false);
        Native.DestroyWindow(window);
        Native.UnregisterClass(className, instance);
    }
}

internal static class Native
{
    [StructLayout(LayoutKind.Sequential)] internal struct SecurityAttributes { internal int Length; internal IntPtr Descriptor; internal int Inherit; }
    [StructLayout(LayoutKind.Sequential)] internal struct RawDevice { internal ushort Page, Usage; internal uint Flags; internal IntPtr Target; }
    [StructLayout(LayoutKind.Sequential)] internal struct Point { internal int X, Y; }
    [StructLayout(LayoutKind.Sequential)] internal struct Msg
    {
        internal IntPtr Window; internal uint Message; internal IntPtr WParam, LParam; internal uint Time;
        internal Point Location; internal uint Private;
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    internal delegate IntPtr WndProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    internal struct WindowClass
    {
        internal uint Style; internal WndProc Proc; internal int ClassExtra, WindowExtra;
        internal IntPtr Instance, Icon, Cursor, Background;
        internal string? MenuName; internal string ClassName;
    }
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] internal static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string value, uint revision, out IntPtr descriptor, IntPtr length);
    [DllImport("kernel32.dll")] internal static extern IntPtr LocalFree(IntPtr ptr);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] internal static extern SafePipeHandle CreateNamedPipe(string name, uint access, uint mode, uint maxInstances, uint outSize, uint inSize, uint timeout, ref SecurityAttributes attributes);
    [DllImport("kernel32.dll", SetLastError = true)] internal static extern bool GetNamedPipeClientProcessId(SafePipeHandle handle, out uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] internal static extern IntPtr GetModuleHandle(string? name);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern int GetClassName(IntPtr hwnd, StringBuilder buffer, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern int GetWindowText(IntPtr hwnd, StringBuilder buffer, int size);
    [DllImport("user32.dll")] private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] private static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetUserObjectInformation(IntPtr handle, int index, StringBuilder buffer, int length, out uint needed);
    [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr handle);
    internal static bool IsInputDesktop()
    {
        IntPtr active = OpenInputDesktop(0, false, 1);
        if (active == IntPtr.Zero) return false;
        try
        {
            var a = new StringBuilder(128); var b = new StringBuilder(128);
            var current = GetThreadDesktop(GetCurrentThreadId());
            return current != IntPtr.Zero && GetUserObjectInformation(active, 2, a, 256, out _) &&
                GetUserObjectInformation(current, 2, b, 256, out _) &&
                a.ToString() == "Default" && b.ToString() == a.ToString();
        }
        finally { CloseDesktop(active); }
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern ushort RegisterClass(ref WindowClass wc);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern bool UnregisterClass(string name, IntPtr instance);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern IntPtr CreateWindowEx(uint ex, string cls, string name, uint style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll")] internal static extern bool DestroyWindow(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern IntPtr DefWindowProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] internal static extern bool PeekMessage(out Msg msg, IntPtr hwnd, uint min, uint max, uint remove);
    [DllImport("user32.dll")] internal static extern bool TranslateMessage(ref Msg msg);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern IntPtr DispatchMessage(ref Msg msg);
    [DllImport("user32.dll")] internal static extern bool GetPhysicalCursorPos(out Point point);
    [DllImport("user32.dll")] internal static extern bool RegisterRawInputDevices([In] RawDevice[] devices, uint count, uint size);
    [DllImport("user32.dll")] internal static extern uint GetRawInputData(IntPtr packet, uint command, [Out] byte[] data, ref uint size, uint headerSize);
}
