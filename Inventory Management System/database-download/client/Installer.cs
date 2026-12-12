using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Windows.Forms;

internal static class Installer
{
    [STAThread]
    private static void Main(string[] args)
    {
        string staging = null;
        string[] files = { "install.ps1", "download.ps1", "client_ed25519", "known_hosts", "token.txt" };
        try
        {
            if (args.Length == 0)
            {
                Application.EnableVisualStyles();
                string first = "03:00", second = "15:00";
                using (Form form = new Form())
                {
                    form.Text = "IMS Database Backup";
                    form.ClientSize = new System.Drawing.Size(440, 230);
                    form.StartPosition = FormStartPosition.CenterScreen;
                    form.FormBorderStyle = FormBorderStyle.FixedDialog;
                    form.MaximizeBox = false;
                    Label intro = new Label { Left = 24, Top = 20, Width = 390, Height = 48, Text = "Choose two daily backup times (Philippine time).\nSave installs the task or updates its schedule." };
                    DateTimePicker a = new DateTimePicker { Left = 24, Top = 85, Width = 170, Format = DateTimePickerFormat.Custom, CustomFormat = "hh:mm tt", ShowUpDown = true, Value = DateTime.Today.AddHours(3) };
                    DateTimePicker b = new DateTimePicker { Left = 230, Top = 85, Width = 170, Format = DateTimePickerFormat.Custom, CustomFormat = "hh:mm tt", ShowUpDown = true, Value = DateTime.Today.AddHours(15) };
                    Label note = new Label { Left = 24, Top = 124, Width = 390, Height = 40, Text = "Backups go to Documents / IMS Database Backups.\nReopen this app whenever you want to change the times." };
                    Button save = new Button { Left = 260, Top = 178, Width = 140, Height = 32, Text = "Save schedule" };
                    save.Click += delegate {
                        if (a.Value.ToString("HH:mm") == b.Value.ToString("HH:mm")) { MessageBox.Show("Choose two different times."); return; }
                        first = a.Value.ToString("HH:mm"); second = b.Value.ToString("HH:mm"); form.DialogResult = DialogResult.OK;
                    };
                    form.Controls.AddRange(new Control[] { intro, a, b, note, save });
                    form.AcceptButton = save;
                    if (form.ShowDialog() != DialogResult.OK) return;
                }
                string documents = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                string sid = WindowsIdentity.GetCurrent().User.Value;
                if (String.IsNullOrEmpty(documents)) throw new Exception("Your Documents folder could not be found.");
                ProcessStartInfo elevate = new ProcessStartInfo(Assembly.GetExecutingAssembly().Location);
                elevate.UseShellExecute = true;
                elevate.Verb = "runas";
                elevate.Arguments = "--install " + Convert.ToBase64String(Encoding.UTF8.GetBytes(documents)) + " " + sid + " " + first + " " + second;
                Process.Start(elevate);
                return;
            }
            if (args.Length != 5 || args[0] != "--install" || !System.Text.RegularExpressions.Regex.IsMatch(args[3], @"\A(?:[01][0-9]|2[0-3]):[0-5][0-9]\z") || !System.Text.RegularExpressions.Regex.IsMatch(args[4], @"\A(?:[01][0-9]|2[0-3]):[0-5][0-9]\z")) throw new Exception("Invalid installer arguments.");
            string targetDocuments = Encoding.UTF8.GetString(Convert.FromBase64String(args[1]));
            SecurityIdentifier targetSid = new SecurityIdentifier(args[2]);
            if (!Path.IsPathRooted(targetDocuments) || !Directory.Exists(targetDocuments)) throw new Exception("The target Documents folder is unavailable.");
            if (!new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator)) throw new Exception("Administrator approval is required.");
            staging = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "IMS-DatabaseDownload-Setup-" + Guid.NewGuid().ToString("N"));
            DirectorySecurity security = new DirectorySecurity();
            security.SetAccessRuleProtection(true, false);
            InheritanceFlags inheritance = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
            foreach (string sid in new string[] { "S-1-5-18", "S-1-5-32-544" })
                security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid), FileSystemRights.FullControl, inheritance, PropagationFlags.None, AccessControlType.Allow));
            Directory.CreateDirectory(staging, security);
            foreach (string name in files)
            {
                using (Stream source = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
                {
                    if (source == null) throw new Exception("Installer payload is incomplete: " + name);
                    using (FileStream output = new FileStream(Path.Combine(staging, name), FileMode.CreateNew, FileAccess.Write, FileShare.None)) source.CopyTo(output);
                }
            }
            string powershell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe");
            ProcessStartInfo run = new ProcessStartInfo(powershell);
            run.UseShellExecute = false;
            run.CreateNoWindow = true;
            run.RedirectStandardOutput = true;
            run.RedirectStandardError = true;
            run.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + Path.Combine(staging, "install.ps1") + "\" -PayloadDir \"" + staging + "\" -DocumentsRoot \"" + targetDocuments + "\" -TargetUserSid " + targetSid.Value;
            run.Arguments += " -FirstTime " + args[3] + " -SecondTime " + args[4];
            using (Process process = Process.Start(run))
            {
                string output = process.StandardOutput.ReadToEnd();
                string errors = process.StandardError.ReadToEnd();
                process.WaitForExit();
                if (process.ExitCode != 0) throw new Exception(String.IsNullOrWhiteSpace(errors) ? "The installer could not register the task." : errors.Trim());
                MessageBox.Show(output.Trim(), "IMS database backup installed", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "IMS database backup setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            if (staging != null && Directory.Exists(staging))
            {
                foreach (string name in files) { try { File.Delete(Path.Combine(staging, name)); } catch { } }
                try { Directory.Delete(staging, false); } catch { }
            }
        }
    }
}
