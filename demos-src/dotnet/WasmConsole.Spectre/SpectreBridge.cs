using System;
using System.Runtime.Versioning;
using System.Threading;
using System.Threading.Tasks;
using Spectre.Console;
using Spectre.Console.Rendering;
using WasmConsole.Shim;

namespace WasmConsole.Spectre;

/// <summary>Makes AnsiConsole interactive in the browser terminal (prompts, selection lists).</summary>
[SupportedOSPlatform("browser")]
public static class SpectreBridge
{
    public static void Init()
    {
        var inner = AnsiConsole.Create(new AnsiConsoleSettings
        {
            Ansi = AnsiSupport.Yes,
            ColorSystem = ColorSystemSupport.TrueColor,
            Interactive = InteractionSupport.Yes,
            Out = new AnsiConsoleOutput(System.Console.Out),
        });
        inner.Profile.Width = Host.Columns;
        inner.Profile.Height = Host.Rows;
        inner.Profile.Capabilities.Interactive = true;
        inner.Profile.Capabilities.Ansi = true;
        inner.Profile.Capabilities.Unicode = true;
        AnsiConsole.Console = new BrowserConsole(inner);
    }

    private sealed class BrowserConsole : IAnsiConsole
    {
        private readonly IAnsiConsole _inner;
        public BrowserConsole(IAnsiConsole inner) { _inner = inner; }
        public Profile Profile => _inner.Profile;
        public IAnsiConsoleCursor Cursor => _inner.Cursor;
        public IAnsiConsoleInput Input { get; } = new BrowserInput();
        public IExclusivityMode ExclusivityMode => _inner.ExclusivityMode;
        public RenderPipeline Pipeline => _inner.Pipeline;
        public void Clear(bool home) => _inner.Clear(home);
        public void Write(IRenderable renderable) { _inner.Write(renderable); Host.Flush(); }
    }

    private sealed class BrowserInput : IAnsiConsoleInput
    {
        public bool IsKeyAvailable() => true;
        public ConsoleKeyInfo? ReadKey(bool intercept) => Host.ReadKey(intercept);
        public Task<ConsoleKeyInfo?> ReadKeyAsync(bool intercept, CancellationToken cancellationToken) =>
            Task.FromResult<ConsoleKeyInfo?>(Host.ReadKey(intercept));
    }
}
