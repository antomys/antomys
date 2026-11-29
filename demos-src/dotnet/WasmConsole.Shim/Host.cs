using System;
using System.IO;
using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;
using System.Text;

namespace WasmConsole.Shim;

/// <summary>
/// Bridges System.Console to the browser terminal. Output is posted to the page;
/// input is replayed from the keystrokes the user has typed so far (see runtime/worker.js).
/// </summary>
[SupportedOSPlatform("browser")]
public static partial class Host
{
    [JSImport("write", "wasmconsole")]
    internal static partial void JsWrite(string text, bool error);

    // Returns the next key as "key|char|modifiers" or spins until the page restarts the worker.
    [JSImport("readKey", "wasmconsole")]
    internal static partial string JsReadKey(bool echo);

    // Returns the next line (without terminator), null at end of input, or spins.
    [JSImport("readLine", "wasmconsole")]
    internal static partial string? JsReadLine();

    [JSImport("columns", "wasmconsole")]
    internal static partial int JsColumns();

    [JSImport("rows", "wasmconsole")]
    internal static partial int JsRows();

    [JSImport("program", "wasmconsole")]
    internal static partial string JsProgram();

    // Command-line arguments chosen on the page, joined with U+001F.
    [JSImport("args", "wasmconsole")]
    internal static partial string JsArgs();

    public static string[] Args
    {
        get { var a = JsArgs(); return string.IsNullOrEmpty(a) ? Array.Empty<string>() : a.Split('\u001f'); }
    }

    private static JsWriter? _out;
    private static JsWriter? _err;
    private static bool _initialized;

    public static string Program => JsProgram();

    public static int Columns { get { try { return Math.Max(20, JsColumns()); } catch { return 100; } } }

    public static int Rows { get { try { return Math.Max(5, JsRows()); } catch { return 30; } } }

    public static void Init()
    {
        if (_initialized) return;
        _initialized = true;
        _out = new JsWriter(false);
        _err = new JsWriter(true);
        Console.SetOut(_out);
        Console.SetError(_err);
        Console.SetIn(new JsReader());
    }

    public static void Flush()
    {
        _out?.Flush();
        _err?.Flush();
    }

    internal static void Raw(string ansi)
    {
        Console.Out.Write(ansi);
    }

    public static ConsoleKeyInfo ReadKey(bool intercept)
    {
        Flush();
        var raw = JsReadKey(!intercept);
        var parts = raw.Split('|');
        var key = (ConsoleKey)int.Parse(parts[0]);
        var ch = parts.Length > 1 && parts[1].Length > 0 ? (char)int.Parse(parts[1]) : '\0';
        var mods = parts.Length > 2 ? int.Parse(parts[2]) : 0;
        return new ConsoleKeyInfo(ch, key, (mods & 1) != 0, (mods & 2) != 0, (mods & 4) != 0);
    }

    public static string? ReadLine()
    {
        Flush();
        return JsReadLine();
    }

    private sealed class JsWriter : TextWriter
    {
        private readonly bool _error;
        private readonly StringBuilder _buffer = new();

        public JsWriter(bool error) { _error = error; }

        public override Encoding Encoding => Encoding.UTF8;

        public override void Write(char value)
        {
            _buffer.Append(value);
            if (value == '\n' || _buffer.Length > 2048) Flush();
        }

        public override void Write(string? value)
        {
            if (string.IsNullOrEmpty(value)) return;
            _buffer.Append(value);
            if (value.IndexOf('\n') >= 0 || _buffer.Length > 2048) Flush();
        }

        public override void Write(char[] buffer, int index, int count)
        {
            _buffer.Append(buffer, index, count);
            if (Array.IndexOf(buffer, '\n', index, count) >= 0 || _buffer.Length > 2048) Flush();
        }

        public override void WriteLine(string? value)
        {
            _buffer.Append(value).Append('\n');
            Flush();
        }

        public override void Flush()
        {
            if (_buffer.Length == 0) return;
            var text = _buffer.ToString();
            _buffer.Clear();
            JsWrite(text, _error);
        }
    }

    private sealed class JsReader : TextReader
    {
        private string? _pending;
        private int _pos;

        public override string? ReadLine()
        {
            if (_pending != null)
            {
                var rest = _pending.Substring(_pos);
                _pending = null;
                return rest.TrimEnd('\n');
            }
            return Host.ReadLine();
        }

        private bool Fill()
        {
            if (_pending != null && _pos < _pending.Length) return true;
            var line = Host.ReadLine();
            if (line == null) { _pending = null; return false; }
            _pending = line + "\n";
            _pos = 0;
            return true;
        }

        public override int Peek() => Fill() ? _pending![_pos] : -1;

        public override int Read()
        {
            if (!Fill()) return -1;
            var c = _pending![_pos++];
            if (_pos >= _pending.Length) _pending = null;
            return c;
        }

        public override string ReadToEnd()
        {
            var sb = new StringBuilder();
            int c;
            while ((c = Read()) >= 0) sb.Append((char)c);
            return sb.ToString();
        }
    }
}
