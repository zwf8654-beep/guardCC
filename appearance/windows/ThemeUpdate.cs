using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("海外集中guard-CC 深蓝外观更新")]
[assembly: AssemblyProduct("海外集中guard-CC 外观更新")]

internal static class ThemeUpdate
{
    const string PortableHost = "F4940CF124E399F9AAB24DE6A789D192A4C58F91848794AC35C5E0C37EED138C";
    const string InstallerHost = "7696BA68E1C9D172AF57D75F42EC2F531B0DB2EBAADDA019CAD9584FF0968C05";
    const string PreviousThemeHost = "E25DC2636AB198F0DF5B8CCB51008D86C4543125D9F763494AAA7104E36D3041";
    const string PreviousThemePage = "2446679A4B8A6BEDBFBDE8C42D57F705414A3E85B54D4698B9761E0DD7EC986F";
    const string WindowsNode = "0D0F5E39F9F3D9587BC19F73EAB3C2C9C4903FD02D6DBF9C853DD81B3D95FAD4";

    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new UpdateForm());
    }

    public static string FindInstall()
    {
        var candidates = new List<string>();
        foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
        foreach (var hive in new[] { RegistryHive.CurrentUser, RegistryHive.LocalMachine })
        using (var root = RegistryKey.OpenBaseKey(hive, view))
        using (var uninstall = root.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall"))
        {
            if (uninstall == null) continue;
            foreach (var keyName in uninstall.GetSubKeyNames())
            using (var key = uninstall.OpenSubKey(keyName))
            {
                if (key == null) continue;
                var name = (string)key.GetValue("DisplayName", "");
                if (name != "guardCC" && name != "海外集中guard-CC") continue;
                var directory = key.GetValue("InstallLocation") as string;
                if (!String.IsNullOrWhiteSpace(directory)) candidates.Add(directory.Trim('"'));
                var uninstallCommand = key.GetValue("UninstallString") as string;
                if (!String.IsNullOrEmpty(uninstallCommand) && uninstallCommand.Trim('"').EndsWith("\\uninstall.exe", StringComparison.OrdinalIgnoreCase))
                    candidates.Add(Path.GetDirectoryName(uninstallCommand.Trim('"')));
            }
        }
        foreach (var folder in new[] { Environment.SpecialFolder.LocalApplicationData, Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86 })
            candidates.Add(Path.Combine(Environment.GetFolderPath(folder), "guardCC"));
        candidates.Add(AppDomain.CurrentDomain.BaseDirectory);
        return candidates.FirstOrDefault(dir => File.Exists(Path.Combine(dir, "guardCC.exe")) && File.Exists(Path.Combine(dir, @"backend\out\index.html"))) ?? "";
    }

    static string Hash(string filename)
    {
        using (var file = File.OpenRead(filename))
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "");
    }

    static void RequireClosed(string exe)
    {
        foreach (var process in Process.GetProcessesByName("guardCC"))
        using (process)
        {
            string location;
            try { location = process.MainModule.FileName; }
            catch (InvalidOperationException) { continue; }
            catch (System.ComponentModel.Win32Exception) { throw new IOException("请先从系统托盘退出正在运行的 guardCC，再重试。"); }
            if (String.Equals(location, exe, StringComparison.OrdinalIgnoreCase))
                throw new IOException("请先从系统托盘退出这个 guardCC，再重试。");
        }
    }

    public static string Run(string install, bool restore)
    {
        if (String.IsNullOrWhiteSpace(install)) throw new IOException("请先选择已安装 guardCC 的目录。");
        string root = Path.GetFullPath(install);
        string exe = Path.Combine(root, "guardCC.exe");
        string site = Path.Combine(root, @"backend\out");
        string index = Path.Combine(site, "index.html");
        string node = Path.Combine(root, @"backend\runtime\node.exe");
        if (!File.Exists(exe) || !File.Exists(index) || !File.Exists(node))
            throw new IOException("请选中原版 v0.3.6 所在的文件夹，里面应有 guardCC.exe 和 backend。");
        string host = Hash(exe);
        if (host == PreviousThemeHost && Hash(index) == PreviousThemePage)
        {
            if (restore) throw new IOException("这台电脑已单独安装过深蓝外观。恢复时请使用当时保留的原版备份。");
            return "这份安装已经是「海外集中guard-CC」深蓝外观，可以直接打开。";
        }
        if (host != PortableHost && host != InstallerHost)
            throw new IOException("这个程序与发布的 Windows x64 v0.3.6 不匹配。请选择官方安装包或便携包解压后的文件夹。");
        if (Hash(node) != WindowsNode)
            throw new IOException("安装目录中的运行时与发布版不匹配，无法应用外观更新。");
        RequireClosed(exe);
        string temp = Path.Combine(Path.GetTempPath(), "guardCC-theme-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(temp);
        var extracted = new List<string>();
        var directories = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        directories.Add(temp);
        try
        {
            using (var data = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
            using (var zip = new ZipArchive(data, ZipArchiveMode.Read))
            foreach (var entry in zip.Entries)
            {
                string target = Path.GetFullPath(Path.Combine(temp, entry.FullName));
                if (!target.StartsWith(temp + "\\", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("外观包文件路径异常。");
                if (entry.Name.Length == 0) continue;
                for (var dir = Path.GetDirectoryName(target); !String.Equals(dir, temp, StringComparison.OrdinalIgnoreCase); dir = Path.GetDirectoryName(dir))
                    directories.Add(dir);
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write))
                {
                    extracted.Add(target);
                    using (var input = entry.Open()) input.CopyTo(output);
                }
            }
            string script = Path.Combine(temp, "appearance.cjs");
            var start = new ProcessStartInfo(node, "\"" + script + "\" " + (restore ? "restore" : "apply") + " \"" + site + "\"");
            start.WorkingDirectory = temp;
            start.CreateNoWindow = true;
            start.UseShellExecute = false;
            start.RedirectStandardError = true;
            start.RedirectStandardOutput = true;
            start.StandardOutputEncoding = Encoding.UTF8;
            start.StandardErrorEncoding = Encoding.UTF8;
            foreach (var key in start.EnvironmentVariables.Keys.Cast<string>().ToArray())
                if (key.StartsWith("NODE_", StringComparison.OrdinalIgnoreCase)) start.EnvironmentVariables.Remove(key);
            using (var process = Process.Start(start))
            {
                var output = process.StandardOutput.ReadToEndAsync();
                var errors = process.StandardError.ReadToEndAsync();
                process.WaitForExit();
                Task.WaitAll(output, errors);
                if (process.ExitCode != 0)
                    throw new IOException("所选安装未能完成外观更新。\r\n\r\n" + (errors.Result + "\n" + output.Result).Trim());
            }
            return restore ? "已恢复 v0.3.6 的原版界面。可以重新打开 guardCC。" : "深蓝外观已就绪。重新打开 guardCC，即可看到地球和环绕的小人。";
        }
        finally
        {
            foreach (string file in extracted) try { File.Delete(file); } catch (IOException) {} catch (UnauthorizedAccessException) {}
            foreach (string dir in directories.OrderByDescending(d => d.Length))
                try { Directory.Delete(dir, false); } catch (IOException) {} catch (UnauthorizedAccessException) {}
        }
    }
}

internal sealed class UpdateForm : Form
{
    readonly TextBox location = new TextBox();
    readonly Button browse = new Button();
    readonly Button apply = new Button();
    readonly Button restore = new Button();
    readonly Label status = new Label();
    bool working;

    public UpdateForm()
    {
        Text = "海外集中guard-CC · 深蓝外观更新";
        Font = new Font("Microsoft YaHei UI", 10);
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96, 96);
        ClientSize = new Size(575, 285);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AddText("为 guardCC 换上深蓝地球外观", 20, 20, 530, 32, true);
        AddText("适用于已安装的 Windows x64 v0.3.6。请先从系统托盘退出 guardCC。", 20, 62, 540, 32, false);
        AddText("guardCC 安装目录", 20, 105, 530, 25, false);
        location.SetBounds(20, 135, 423, 32);
        try { location.Text = ThemeUpdate.FindInstall(); } catch (Exception) { location.Text = ""; }
        browse.Text = "选择目录…";
        browse.SetBounds(454, 132, 98, 32);
        browse.Click += (s, e) => {
            using (var dialog = new FolderBrowserDialog())
            {
                dialog.Description = "选择包含 guardCC.exe 的安装目录";
                dialog.ShowNewFolderButton = false;
                if (Directory.Exists(location.Text)) dialog.SelectedPath = location.Text;
                if (dialog.ShowDialog(this) == DialogResult.OK) location.Text = dialog.SelectedPath;
            }
        };
        status.SetBounds(20, 182, 532, 30);
        status.Text = "首次应用时会备份本次更改的外观文件。";
        apply.Text = "应用深蓝外观";
        apply.SetBounds(421, 226, 131, 37);
        restore.Text = "恢复原版外观";
        restore.SetBounds(274, 226, 133, 37);
        apply.Click += async (s, e) => await RunAction(false);
        restore.Click += async (s, e) => await RunAction(true);
        Controls.AddRange(new Control[] { location, browse, status, apply, restore });
        AcceptButton = apply;
        FormClosing += (s, e) => { if (working) e.Cancel = true; };
    }

    void AddText(string text, int x, int y, int w, int h, bool heading)
    {
        var label = new Label { Text = text };
        if (heading) label.Font = new Font(Font.FontFamily, 16, FontStyle.Bold);
        label.SetBounds(x, y, w, h);
        Controls.Add(label);
    }

    async Task RunAction(bool rollback)
    {
        var install = location.Text.Trim().Trim('"');
        if (rollback && MessageBox.Show(this, "要恢复此安装的原版外观吗？", Text, MessageBoxButtons.OKCancel) != DialogResult.OK) return;
        working = true;
        location.Enabled = browse.Enabled = apply.Enabled = restore.Enabled = false;
        status.Text = "正在核对并处理外观文件…";
        try
        {
            var result = await Task.Run(() => ThemeUpdate.Run(install, rollback));
            status.Text = "操作完成。";
            MessageBox.Show(this, result, Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        catch (Exception error)
        {
            status.Text = "请查看提示后重试。";
            MessageBox.Show(this, error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        finally
        {
            working = false;
            location.Enabled = browse.Enabled = apply.Enabled = restore.Enabled = true;
        }
    }
}
