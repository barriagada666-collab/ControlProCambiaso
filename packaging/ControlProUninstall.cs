using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace ControlProCambiaso.Uninstall
{
    internal static class NativeMethods
    {
        [DllImport("kernel32.dll")]
        internal static extern bool AttachConsole(int dwProcessId);
    }

    internal static class UninstallEngine
    {
        private const string RegistryKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\ControlProCambiaso";

        public static void Execute(string installDir, bool purgeData, Action<string> log)
        {
            string normalizedDir = Path.GetFullPath(installDir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
            try { Directory.SetCurrentDirectory(Path.GetTempPath()); } catch { }

            // 1. Detener instancia activa si existe
            string launcherExe = Path.Combine(normalizedDir, "ControlProCambiaso.exe");
            if (File.Exists(launcherExe))
            {
                try
                {
                    log("Deteniendo servicios en ejecución...");
                    using (Process stopProc = Process.Start(new ProcessStartInfo
                    {
                        FileName = launcherExe,
                        Arguments = "--stop",
                        WorkingDirectory = Path.GetTempPath(),
                        UseShellExecute = false,
                        CreateNoWindow = true
                    }))
                    {
                        if (stopProc != null) stopProc.WaitForExit(12000);
                    }
                }
                catch { }
                Thread.Sleep(400);
            }

            // 2. Eliminar accesos directos
            log("Eliminando accesos directos...");
            string desktopLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "ControlPro Cambiaso.lnk");
            TryDeleteFile(desktopLnk);

            string startMenuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "ControlPro Cambiaso");
            TryDeleteDirectory(startMenuDir);

            // 3. Eliminar entrada de Agregar o quitar programas
            log("Limpiando registro de instalación...");
            try { Registry.CurrentUser.DeleteSubKeyTree(RegistryKeyPath, false); } catch { }

            // 4. Eliminar archivos de aplicación
            log("Eliminando binarios y runtime...");
            TryDeleteDirectory(Path.Combine(normalizedDir, "runtime"));
            TryDeleteFile(launcherExe);
            TryDeleteFile(Path.Combine(normalizedDir, "LEEME.txt"));

            if (purgeData)
            {
                log("Eliminando base de datos y registros locales...");
                TryDeleteDirectory(Path.Combine(normalizedDir, "data"));
                TryDeleteDirectory(Path.Combine(normalizedDir, "logs"));
            }

            // 5. Programar eliminación diferida de Uninstall.exe (sin usar cmd.exe ni retener handles en installDir)
            string selfExe = Application.ExecutablePath;
            try
            {
                string escapedDir = normalizedDir.Replace("'", "''");
                string escapedSelf = selfExe.Replace("'", "''");
                string psScript =
                    "Start-Sleep -Milliseconds 500; " +
                    "for ($i = 0; $i -lt 10 -and (Test-Path -LiteralPath '" + escapedSelf + "'); $i++) { " +
                    "  Remove-Item -LiteralPath '" + escapedSelf + "' -Force -ErrorAction SilentlyContinue; " +
                    "  if (Test-Path -LiteralPath '" + escapedSelf + "') { Start-Sleep -Milliseconds 250 } " +
                    "} " +
                    "if (Test-Path -LiteralPath '" + escapedDir + "') { " +
                    "  $left = Get-ChildItem -LiteralPath '" + escapedDir + "' -Force -ErrorAction SilentlyContinue; " +
                    "  if (-not $left) { Remove-Item -LiteralPath '" + escapedDir + "' -Force -ErrorAction SilentlyContinue } " +
                    "}";
                Process.Start(new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -WindowStyle Hidden -Command \"" + psScript + "\"",
                    WorkingDirectory = Path.GetTempPath(),
                    UseShellExecute = false,
                    CreateNoWindow = true
                });
            }
            catch { }

            log("Desinstalación completada.");
        }

        private static void TryDeleteFile(string path)
        {
            for (int attempt = 0; attempt < 6; attempt++)
            {
                try
                {
                    if (!File.Exists(path)) return;
                    File.Delete(path);
                    return;
                }
                catch
                {
                    if (attempt < 5) Thread.Sleep(200);
                }
            }
        }

        private static void TryDeleteDirectory(string path)
        {
            for (int attempt = 0; attempt < 6; attempt++)
            {
                try
                {
                    if (!Directory.Exists(path)) return;
                    Directory.Delete(path, true);
                    return;
                }
                catch
                {
                    if (attempt < 5) Thread.Sleep(250);
                }
            }
        }
    }

    internal sealed class UninstallForm : Form
    {
        private readonly string _installDir;
        private readonly CheckBox _chkPurge;
        private readonly Label _lblStatus;
        private readonly Button _btnConfirm;
        private readonly Button _btnCancel;

        public UninstallForm(string installDir)
        {
            _installDir = installDir;
            Text = "Desinstalar ControlPro Cambiaso v" + ControlProBuildInfo.Version;
            ClientSize = new Size(470, 260);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(248, 250, 252);
            Font = new Font("Segoe UI", 9.5f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Panel header = new Panel { Dock = DockStyle.Top, Height = 58, BackColor = Color.FromArgb(15, 34, 58) };
            header.Controls.Add(new Label
            {
                Text = "DESINSTALADOR · CONTROLPRO CAMBIASO",
                ForeColor = Color.FromArgb(212, 175, 112),
                Font = new Font("Segoe UI", 11f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(16, 18)
            });

            Label lblDesc = new Label
            {
                Text = "Se eliminarán los archivos de aplicación y accesos directos en:\n" + _installDir,
                Location = new Point(18, 72),
                Size = new Size(432, 46),
                ForeColor = Color.FromArgb(30, 41, 59)
            };

            _chkPurge = new CheckBox
            {
                Text = "Eliminar también base de datos y logs locales (data/ y logs/)",
                Location = new Point(18, 126),
                Size = new Size(432, 24),
                Checked = false
            };

            _lblStatus = new Label
            {
                Text = "Tu base de datos local se conservará intacta si dejas esta opción desmarcada.",
                Location = new Point(18, 158),
                Size = new Size(432, 36),
                ForeColor = Color.FromArgb(71, 85, 105),
                Font = new Font("Segoe UI", 8.5f)
            };

            _btnCancel = new Button
            {
                Text = "Cancelar",
                Size = new Size(105, 34),
                Location = new Point(220, 208),
                BackColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            _btnCancel.Click += (s, e) => Close();

            _btnConfirm = new Button
            {
                Text = "Desinstalar",
                Size = new Size(118, 34),
                Location = new Point(334, 208),
                BackColor = Color.FromArgb(185, 28, 28),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold)
            };
            _btnConfirm.FlatAppearance.BorderSize = 0;
            _btnConfirm.Click += (s, e) => RunUninstall();

            Controls.Add(header);
            Controls.Add(lblDesc);
            Controls.Add(_chkPurge);
            Controls.Add(_lblStatus);
            Controls.Add(_btnCancel);
            Controls.Add(_btnConfirm);
        }

        private void RunUninstall()
        {
            _btnConfirm.Enabled = false;
            _btnCancel.Enabled = false;
            _chkPurge.Enabled = false;
            UninstallEngine.Execute(_installDir, _chkPurge.Checked, msg => _lblStatus.Text = msg);
            MessageBox.Show("ControlPro Cambiaso se desinstaló correctamente.", "Desinstalación completada", MessageBoxButtons.OK, MessageBoxIcon.Information);
            Close();
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            bool silent = false;
            bool purge = false;
            foreach (string arg in args)
            {
                string low = arg.Trim().ToLowerInvariant();
                if (low == "/s" || low == "--silent" || low == "-s") silent = true;
                else if (low == "--purge-data" || low == "/purge") purge = true;
            }

            string installDir = AppDomain.CurrentDomain.BaseDirectory;
            if (silent)
            {
                NativeMethods.AttachConsole(-1);
                UninstallEngine.Execute(installDir, purge, msg => Console.WriteLine(msg));
                return 0;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new UninstallForm(installDir));
            return 0;
        }
    }
}
