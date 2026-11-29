using System;
using System.IO;
using System.Runtime.Versioning;
using System.Text;

namespace WasmConsole.Shim;

/// <summary>
/// Drop-in replacement for System.Console members that are unsupported in the browser
/// (ReadKey, Clear, colours, cursor, window size). The demo build adds
/// <c>global using Console = WasmConsole.Shim.ShimConsole;</c> to C# programs so their
/// unqualified Console calls resolve here. Output still flows through System.Console.Out.
/// </summary>
[SupportedOSPlatform("browser")]
public static class ShimConsole
{
    private static ConsoleColor _fg = ConsoleColor.Gray;
    private static ConsoleColor _bg = ConsoleColor.Black;
    private static int _left;
    private static int _top;

    public static TextWriter Out => System.Console.Out;
    public static TextWriter Error => System.Console.Error;
    public static TextReader In => System.Console.In;
    public static void SetOut(TextWriter w) => System.Console.SetOut(w);
    public static void SetError(TextWriter w) => System.Console.SetError(w);
    public static void SetIn(TextReader r) => System.Console.SetIn(r);

    public static Encoding OutputEncoding { get; set; } = Encoding.UTF8;
    public static Encoding InputEncoding { get; set; } = Encoding.UTF8;
    public static string Title { get; set; } = "";
    public static bool CursorVisible { get; set; } = true;
    public static int CursorSize { get; set; } = 25;
    public static bool TreatControlCAsInput { get; set; }
    public static bool KeyAvailable => true;
    public static bool IsOutputRedirected => false;
    public static bool IsInputRedirected => false;
    public static bool IsErrorRedirected => false;
    public static bool NumberLock => false;
    public static bool CapsLock => false;
    public static int WindowWidth { get => Host.Columns; set { } }
    public static int WindowHeight { get => Host.Rows; set { } }
    public static int BufferWidth { get => Host.Columns; set { } }
    public static int BufferHeight { get => 9001; set { } }
    public static int LargestWindowWidth => Host.Columns;
    public static int LargestWindowHeight => Host.Rows;
    public static int WindowLeft { get => 0; set { } }
    public static int WindowTop { get => 0; set { } }
    public static int CursorLeft { get => _left; set => SetCursorPosition(value, _top); }
    public static int CursorTop { get => _top; set => SetCursorPosition(_left, value); }
    public static (int Left, int Top) GetCursorPosition() => (_left, _top);
    public static event ConsoleCancelEventHandler? CancelKeyPress { add { } remove { } }

    public static void SetCursorPosition(int left, int top)
    {
        _left = left; _top = top;
        Host.Raw($"\u001b[{top + 1};{left + 1}H");
    }

    public static void SetWindowSize(int width, int height) { }
    public static void SetBufferSize(int width, int height) { }
    public static void SetWindowPosition(int left, int top) { }
    public static void Beep() { }
    public static void Beep(int frequency, int duration) { }

    public static void Clear()
    {
        _left = 0; _top = 0;
        Host.Raw("\u001b[2J\u001b[3J\u001b[H");
    }

    private static readonly int[] Ansi = { 30, 34, 32, 36, 31, 35, 33, 37, 90, 94, 92, 96, 91, 95, 93, 97 };

    public static ConsoleColor ForegroundColor
    {
        get => _fg;
        set { _fg = value; Host.Raw($"\u001b[{Ansi[(int)value & 15]}m"); }
    }

    public static ConsoleColor BackgroundColor
    {
        get => _bg;
        set { _bg = value; Host.Raw($"\u001b[{Ansi[(int)value & 15] + 10}m"); }
    }

    public static void ResetColor()
    {
        _fg = ConsoleColor.Gray; _bg = ConsoleColor.Black;
        Host.Raw("\u001b[0m");
    }

    public static ConsoleKeyInfo ReadKey() => Host.ReadKey(false);
    public static ConsoleKeyInfo ReadKey(bool intercept) => Host.ReadKey(intercept);
    public static string? ReadLine() => System.Console.In.ReadLine();
    public static int Read() => System.Console.In.Read();

    public static Stream OpenStandardOutput() => new WriterStream(System.Console.Out);
    public static Stream OpenStandardOutput(int bufferSize) => OpenStandardOutput();
    public static Stream OpenStandardError() => new WriterStream(System.Console.Error);
    public static Stream OpenStandardError(int bufferSize) => OpenStandardError();
    public static Stream OpenStandardInput() => new MemoryStream(Encoding.UTF8.GetBytes(System.Console.In.ReadToEnd()));
    public static Stream OpenStandardInput(int bufferSize) => OpenStandardInput();

    public static void Write(string? value) => System.Console.Write(value);
    public static void Write(object? value) => System.Console.Write(value);
    public static void Write(bool value) => System.Console.Write(value);
    public static void Write(char value) => System.Console.Write(value);
    public static void Write(char[]? buffer) => System.Console.Write(buffer);
    public static void Write(char[] buffer, int index, int count) => System.Console.Write(buffer, index, count);
    public static void Write(decimal value) => System.Console.Write(value);
    public static void Write(double value) => System.Console.Write(value);
    public static void Write(float value) => System.Console.Write(value);
    public static void Write(int value) => System.Console.Write(value);
    public static void Write(uint value) => System.Console.Write(value);
    public static void Write(long value) => System.Console.Write(value);
    public static void Write(ulong value) => System.Console.Write(value);
    public static void Write(string format, object? arg0) => System.Console.Write(format, arg0);
    public static void Write(string format, object? arg0, object? arg1) => System.Console.Write(format, arg0, arg1);
    public static void Write(string format, object? arg0, object? arg1, object? arg2) => System.Console.Write(format, arg0, arg1, arg2);
    public static void Write(string format, params object?[]? arg) => System.Console.Write(format, arg ?? Array.Empty<object?>());

    public static void WriteLine() => System.Console.WriteLine();
    public static void WriteLine(string? value) => System.Console.WriteLine(value);
    public static void WriteLine(object? value) => System.Console.WriteLine(value);
    public static void WriteLine(bool value) => System.Console.WriteLine(value);
    public static void WriteLine(char value) => System.Console.WriteLine(value);
    public static void WriteLine(char[]? buffer) => System.Console.WriteLine(buffer);
    public static void WriteLine(char[] buffer, int index, int count) => System.Console.WriteLine(buffer, index, count);
    public static void WriteLine(decimal value) => System.Console.WriteLine(value);
    public static void WriteLine(double value) => System.Console.WriteLine(value);
    public static void WriteLine(float value) => System.Console.WriteLine(value);
    public static void WriteLine(int value) => System.Console.WriteLine(value);
    public static void WriteLine(uint value) => System.Console.WriteLine(value);
    public static void WriteLine(long value) => System.Console.WriteLine(value);
    public static void WriteLine(ulong value) => System.Console.WriteLine(value);
    public static void WriteLine(string format, object? arg0) => System.Console.WriteLine(format, arg0);
    public static void WriteLine(string format, object? arg0, object? arg1) => System.Console.WriteLine(format, arg0, arg1);
    public static void WriteLine(string format, object? arg0, object? arg1, object? arg2) => System.Console.WriteLine(format, arg0, arg1, arg2);
    public static void WriteLine(string format, params object?[]? arg) => System.Console.WriteLine(format, arg ?? Array.Empty<object?>());

    private sealed class WriterStream : Stream
    {
        private readonly TextWriter _w;
        private readonly Decoder _decoder = Encoding.UTF8.GetDecoder();
        public WriterStream(TextWriter w) { _w = w; }
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => 0;
        public override long Position { get => 0; set { } }
        public override void Flush() => _w.Flush();
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count)
        {
            var chars = new char[_decoder.GetCharCount(buffer, offset, count)];
            _decoder.GetChars(buffer, offset, count, chars, 0);
            _w.Write(chars);
        }
    }
}
