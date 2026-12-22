// Test helper: starts Electron with the environment and arguments from a UTF-8 config file.
// Lines: electron=..., cwd=..., arg=..., env.NAME=VALUE
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;

class LaunchConfigExec
{
    static int Main(string[] args)
    {
        var configPath = args.Length > 0
            ? args[0]
            : Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launch-config.txt");
        var debugPath = Path.Combine(Path.GetDirectoryName(configPath), "launcher-debug.log");
        if (!File.Exists(configPath)) { File.AppendAllText(debugPath, "missing config " + configPath + "\n"); return 2; }
        string electron = "", cwd = "";
        var arguments = new List<string>();
        var env = new Dictionary<string, string>();
        foreach (var raw in File.ReadAllLines(configPath, Encoding.UTF8))
        {
            var line = raw.TrimEnd('\r');
            if (line.Length == 0 || line.StartsWith("#")) continue;
            var eq = line.IndexOf('=');
            if (eq < 1) continue;
            var key = line.Substring(0, eq);
            var value = line.Substring(eq + 1);
            if (key == "electron") electron = value;
            else if (key == "cwd") cwd = value;
            else if (key == "arg") arguments.Add(value);
            else if (key.StartsWith("env.")) env[key.Substring(4)] = value;
        }
        File.AppendAllText(debugPath, DateTime.Now.ToString("s") + " config=" + configPath + " electron=" + electron + " exists=" + File.Exists(electron) + " args=" + arguments.Count + "\n");
        if (electron == "" || !File.Exists(electron)) return 3;
        var psi = new ProcessStartInfo(electron, string.Join(" ", arguments));
        psi.WorkingDirectory = cwd;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        // DSH itself is an Electron process and exports this switch for its own helpers.
        // It must not leak into a regular Electron app launch.
        psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        foreach (var item in env) psi.EnvironmentVariables[item.Key] = item.Value;
        File.AppendAllText(debugPath, "envAsNode=" + psi.EnvironmentVariables.ContainsKey("ELECTRON_RUN_AS_NODE") + " cwd=" + psi.WorkingDirectory + "\n");
        var child = Process.Start(psi);
        File.AppendAllText(debugPath, "started=" + (child == null ? "null" : child.Id.ToString()) + " arguments=" + psi.Arguments + "\n");
        if (child == null) return 4;
        if (child.WaitForExit(1200)) File.AppendAllText(debugPath, "exited early code=" + child.ExitCode + "\n");
        else File.AppendAllText(debugPath, "still running after 1.2s\n");
        // Keep the launcher alive only if the config asks for it. Without "wait", the child
        // keeps running independently after this tiny launcher returns.
        foreach (var raw in File.ReadAllLines(configPath, Encoding.UTF8))
        {
            if (raw.Trim() == "wait") { child.WaitForExit(); return child.ExitCode; }
        }
        return 0;
    }
}
