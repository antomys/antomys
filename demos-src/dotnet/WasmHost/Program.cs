using System;
using System.Linq;
using System.Reflection;
using System.Runtime.Versioning;
using System.Threading.Tasks;
using WasmConsole.Shim;

[assembly: SupportedOSPlatform("browser")]

namespace DemoHost;

/// <summary>Starts the repository program selected by the page, in-process.</summary>
public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        Host.Init();
        var name = Host.Program;
        // Optional adapters compiled into this demo (e.g. Spectre.Console input).
        Type.GetType("WasmConsole.Spectre.SpectreBridge, WasmConsole.Spectre")?.GetMethod("Init")?.Invoke(null, null);
        var dataDir = "/data/" + name;
        System.IO.Directory.CreateDirectory(dataDir);
        System.IO.Directory.SetCurrentDirectory(dataDir);
        int code;
        try
        {
            code = await Run(name);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine();
            Console.Error.WriteLine("Unhandled exception. " + ex);
            code = 134;
        }
        Host.Flush();
        return code;
    }

    private static async Task<int> Run(string name)
    {
        var asm = Assembly.Load(new AssemblyName(name));
        var entry = asm.EntryPoint ?? throw new InvalidOperationException($"{name} has no entry point.");
        // async Main: the compiler emits a synchronous wrapper (<Main>) that blocks on the task,
        // which cannot work on the single browser thread. Call the real async method instead.
        if (entry.Name.StartsWith("<", StringComparison.Ordinal) && entry.DeclaringType != null)
        {
            var real = entry.DeclaringType
                .GetMethods(BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic)
                .FirstOrDefault(m => m != entry && (m.Name == "Main" || m.Name == "<Main>$") && typeof(Task).IsAssignableFrom(m.ReturnType));
            if (real != null) entry = real;
        }
        var parameters = entry.GetParameters().Length == 0 ? null : new object?[] { Host.Args };
        object? result;
        try
        {
            result = entry.Invoke(null, parameters);
            if (result is Task task)
            {
                await task;
                var resultProperty = task.GetType().GetProperty("Result");
                result = resultProperty != null && task.GetType().IsGenericType ? resultProperty.GetValue(task) : null;
            }
        }
        catch (TargetInvocationException tie) when (tie.InnerException != null)
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(tie.InnerException).Throw();
            throw;
        }
        return result is int i ? i : 0;
    }
}
