using System;
using System.IO;
using System.Diagnostics;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Threading.Tasks;

class Launcher {
    static async Task Pump(Stream input, Stream output) {
        byte[] buffer = new byte[16384];
        int count;
        while ((count = await input.ReadAsync(buffer, 0, buffer.Length)) > 0) {
            await output.WriteAsync(buffer, 0, count);
            await output.FlushAsync();
        }
    }
    static string Quote(string arg) {
        // CommandLineToArgvW quoting, including trailing backslashes.
        var s = new System.Text.StringBuilder("\"");
        int slashes = 0;
        foreach (char c in arg) {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') s.Append('\\', slashes * 2 + 1);
            else s.Append('\\', slashes);
            slashes = 0; s.Append(c);
        }
        s.Append('\\', slashes * 2); s.Append('"'); return s.ToString();
    }
    static int Main(string[] args) {
        try {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            var c = new JavaScriptSerializer().Deserialize<Dictionary<string,string>>(File.ReadAllText(Path.Combine(dir,"launcher.json")));
            var command = new System.Text.StringBuilder(Quote(c["script"]));
            foreach (string a in args) command.Append(" ").Append(Quote(a));
            var psi = new ProcessStartInfo(c["node"], command.ToString());
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardInput = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            if (c.ContainsKey("dataRoot")) psi.EnvironmentVariables["CODEX_BRIDGE_DATA_DIR"] = c["dataRoot"];
            if (c.ContainsKey("installationRoot")) psi.EnvironmentVariables["CODEX_BRIDGE_INSTALLATION_ROOT"] = c["installationRoot"];
            if (c.ContainsKey("installationId")) psi.EnvironmentVariables["CODEX_BRIDGE_INSTALLATION_ID"] = c["installationId"];
            if (c.ContainsKey("nativeCli")) psi.EnvironmentVariables["CODEX_BRIDGE_NATIVE_CLI"] = c["nativeCli"];
            using (var p = Process.Start(psi)) {
                // Explicit copies also work when VS Code supplies non-inheritable
                // pipe handles to this Windows executable.
                Task.Run(async delegate {
                    try { await Pump(Console.OpenStandardInput(), p.StandardInput.BaseStream); p.StandardInput.Close(); }
                    catch (IOException) { }
                });
                Task stdout = Pump(p.StandardOutput.BaseStream, Console.OpenStandardOutput());
                Task stderr = Pump(p.StandardError.BaseStream, Console.OpenStandardError());
                p.WaitForExit(); Task.WaitAll(stdout, stderr); return p.ExitCode;
            }
        } catch (Exception e) { Console.Error.WriteLine("Codex Phone Control: " + e.Message); return 1; }
    }
}
