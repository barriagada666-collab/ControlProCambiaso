using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace ControlProCambiaso.Setup
{
    internal static class NativeMethods
    {
        [DllImport("kernel32.dll")]
        internal static extern bool AttachConsole(int dwProcessId);
    }

    internal sealed class InstallOptions
    {
        public string InstallDir { get; set; }
        public bool CreateDesktopShortcut { get; set; }
        public bool CreateStartMenuShortcuts { get; set; }
        public bool LaunchAfterInstall { get; set; }
        public bool Silent { get; set; }
    }

    internal static class SetupEngine
    {
        private const string PayloadResourceName = "ControlProPayload.zip";
        private const string AppVersion = ControlProBuildInfo.Version;
        private const string RegistryKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\ControlProCambiaso";

        public static string DefaultInstallDir()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ControlProCambiaso"
            );
        }

        public static void Install(InstallOptions opts, Action<int, string> reportProgress)
        {
            string targetDir = Path.GetFullPath(opts.InstallDir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
            Directory.CreateDirectory(targetDir);

            // Detener instancia previa en esa ruta para permitir actualización limpia sin sobrescribir data/
            string existingLauncher = Path.Combine(targetDir, "ControlProCambiaso.exe");
            if (File.Exists(existingLauncher))
            {
                reportProgress(5, "Deteniendo instancia previa en ejecución...");
                try
                {
                    using (Process stopProc = Process.Start(new ProcessStartInfo
                    {
                        FileName = existingLauncher,
                        Arguments = "--stop",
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

            long totalExtractedBytes = 0;
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream payload = asm.GetManifestResourceStream(PayloadResourceName))
            {
                if (payload == null)
                    throw new InvalidOperationException("No se encontró el paquete embebido dentro del instalador.");

                using (ZipArchive archive = new ZipArchive(payload, ZipArchiveMode.Read))
                {
                    int total = Math.Max(1, archive.Entries.Count);
                    int index = 0;

                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        index++;
                        string relPath = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                        if (string.IsNullOrEmpty(relPath)) continue;

                        // Preservar siempre la carpeta de datos y logs en actualizaciones o reinstalaciones
                        bool isPreservedUserFolder =
                            relPath.StartsWith("data" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                            relPath.StartsWith("logs" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(relPath.TrimEnd(Path.DirectorySeparatorChar), "data", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(relPath.TrimEnd(Path.DirectorySeparatorChar), "logs", StringComparison.OrdinalIgnoreCase);

                        string destPath = Path.GetFullPath(Path.Combine(targetDir, relPath));
                        if (!destPath.StartsWith(targetDir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) &&
                            !string.Equals(destPath, targetDir, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidOperationException("Entrada de archivo fuera del directorio destino: " + entry.FullName);
                        }

                        if (entry.FullName.EndsWith("/"))
                        {
                            Directory.CreateDirectory(destPath);
                        }
                        else if (!isPreservedUserFolder || !File.Exists(destPath))
                        {
                            string parent = Path.GetDirectoryName(destPath);
                            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                            for (int attempt = 0; attempt < 6; attempt++)
                            {
                                try
                                {
                                    using (Stream inStream = entry.Open())
                                    using (FileStream outStream = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None))
                                    {
                                        inStream.CopyTo(outStream);
                                    }
                                    break;
                                }
                                catch (IOException)
                                {
                                    if (attempt >= 5) throw;
                                    Thread.Sleep(200);
                                }
                                catch (UnauthorizedAccessException)
                                {
                                    if (attempt >= 5) throw;
                                    Thread.Sleep(200);
                                }
                            }
                            totalExtractedBytes += entry.Length;
                        }

                        if (index % 25 == 0 || index == total)
                        {
                            int pct = 10 + (int)((index * 75L) / total);
                            reportProgress(pct, "Instalando archivos (" + index + "/" + total + ")...");
                        }
                    }
                }
            }

            Directory.CreateDirectory(Path.Combine(targetDir, "data"));
            Directory.CreateDirectory(Path.Combine(targetDir, "logs"));

            string exePath = Path.Combine(targetDir, "ControlProCambiaso.exe");
            string uninstallPath = Path.Combine(targetDir, "Uninstall.exe");

            if (opts.CreateDesktopShortcut)
            {
                reportProgress(88, "Creando acceso directo en el Escritorio...");
                string desktopLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "ControlPro Cambiaso.lnk");
                CreateShortcut(desktopLnk, exePath, targetDir, "ControlPro Cambiaso — Sistema de Control de Asistencia");
            }

            if (opts.CreateStartMenuShortcuts)
            {
                reportProgress(92, "Creando accesos en Menú Inicio...");
                string menuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "ControlPro Cambiaso");
                Directory.CreateDirectory(menuDir);
                CreateShortcut(Path.Combine(menuDir, "ControlPro Cambiaso.lnk"), exePath, targetDir, "Iniciar ControlPro Cambiaso");
                if (File.Exists(uninstallPath))
                {
                    CreateShortcut(Path.Combine(menuDir, "Desinstalar ControlPro Cambiaso.lnk"), uninstallPath, targetDir, "Desinstalar ControlPro Cambiaso");
                }
            }

            reportProgress(96, "Registrando aplicación en Windows...");
            RegisterUninstallEntry(targetDir, exePath, uninstallPath, totalExtractedBytes);
            reportProgress(100, "Instalación completada correctamente.");

            if (opts.LaunchAfterInstall && File.Exists(exePath))
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = exePath,
                    WorkingDirectory = targetDir,
                    UseShellExecute = true
                });
            }
        }

        private static void RegisterUninstallEntry(string targetDir, string exePath, string uninstallPath, long bytesInstalled)
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RegistryKeyPath))
            {
                if (key == null) return;
                key.SetValue("DisplayName", "ControlPro Cambiaso (Control de Asistencia)");
                key.SetValue("DisplayVersion", AppVersion);
                key.SetValue("Publisher", "Cambiaso — División Mantención Industrial");
                key.SetValue("DisplayIcon", exePath + ",0");
                key.SetValue("InstallLocation", targetDir);
                key.SetValue("UninstallString", "\"" + uninstallPath + "\"");
                key.SetValue("QuietUninstallString", "\"" + uninstallPath + "\" /S");
                key.SetValue("EstimatedSize", (int)Math.Max(1024, bytesInstalled / 1024), RegistryValueKind.DWord);
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        private static void CreateShortcut(string shortcutPath, string targetPath, string workingDir, string description)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            object shell = Activator.CreateInstance(shellType);
            try
            {
                object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                Type scType = shortcut.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workingDir });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description });
                scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath + ",0" });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                Marshal.FinalReleaseComObject(shortcut);
            }
            finally
            {
                Marshal.FinalReleaseComObject(shell);
            }
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly TextBox _txtPath;
        private readonly CheckBox _chkDesktop;
        private readonly CheckBox _chkStartMenu;
        private readonly CheckBox _chkLaunch;
        private readonly ProgressBar _progress;
        private readonly Label _lblProgress;
        private readonly Button _btnInstall;
        private readonly Button _btnCancel;
        private readonly Button _btnBrowse;

        public SetupForm()
        {
            Text = "Instalador — ControlPro Cambiaso v" + ControlProBuildInfo.Version + " Zero Dependencies";
            ClientSize = new Size(580, 360);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.White;
            Font = new Font("Segoe UI", 9.2f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            PictureBox banner = new PictureBox
            {
                Location = new Point(0, 0),
                Size = new Size(164, 314),
                SizeMode = PictureBoxSizeMode.StretchImage,
                BackColor = Color.FromArgb(15, 34, 58)
            };
            try
            {
                Stream imgStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("WizardBanner.bmp");
                if (imgStream != null) banner.Image = Image.FromStream(imgStream);
            }
            catch { }

            Panel footerBar = new Panel
            {
                Dock = DockStyle.Bottom,
                Height = 46,
                BackColor = Color.FromArgb(241, 245, 249)
            };

            _btnCancel = new Button
            {
                Text = "Cancelar",
                Size = new Size(100, 30),
                Location = new Point(340, 8),
                BackColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            _btnCancel.Click += (s, e) => Close();

            _btnInstall = new Button
            {
                Text = "Instalar ahora",
                Size = new Size(122, 30),
                Location = new Point(448, 8),
                BackColor = Color.FromArgb(15, 34, 58),
                ForeColor = Color.FromArgb(212, 175, 112),
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold)
            };
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.Click += (s, e) => StartInstallAsync();

            footerBar.Controls.Add(_btnCancel);
            footerBar.Controls.Add(_btnInstall);

            Label lblTitle = new Label
            {
                Text = "ControlPro Cambiaso v" + ControlProBuildInfo.Version,
                Font = new Font("Segoe UI", 14f, FontStyle.Bold),
                ForeColor = Color.FromArgb(15, 34, 58),
                Location = new Point(182, 18),
                Size = new Size(380, 28)
            };
            Label lblSub = new Label
            {
                Text = "Instalación autónoma Zero Dependencies (sin Node.js, Docker ni PostgreSQL externo).\nIncluye motor web + API + PostgreSQL embebido persistente.",
                ForeColor = Color.FromArgb(71, 85, 105),
                Location = new Point(182, 50),
                Size = new Size(380, 42)
            };

            Label lblDir = new Label
            {
                Text = "Carpeta de instalación:",
                Font = new Font("Segoe UI", 8.8f, FontStyle.Bold),
                Location = new Point(182, 102),
                Size = new Size(200, 18)
            };
            _txtPath = new TextBox
            {
                Text = SetupEngine.DefaultInstallDir(),
                Location = new Point(182, 124),
                Size = new Size(298, 25)
            };
            _btnBrowse = new Button
            {
                Text = "Examinar...",
                Location = new Point(486, 123),
                Size = new Size(80, 26),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(248, 250, 252)
            };
            _btnBrowse.Click += (s, e) =>
            {
                using (FolderBrowserDialog dlg = new FolderBrowserDialog())
                {
                    dlg.SelectedPath = _txtPath.Text;
                    if (dlg.ShowDialog(this) == DialogResult.OK)
                    {
                        string chosen = dlg.SelectedPath;
                        if (!chosen.EndsWith("ControlProCambiaso", StringComparison.OrdinalIgnoreCase))
                            chosen = Path.Combine(chosen, "ControlProCambiaso");
                        _txtPath.Text = chosen;
                    }
                }
            };

            _chkDesktop = new CheckBox
            {
                Text = "Crear acceso directo en el Escritorio",
                Checked = true,
                Location = new Point(182, 162),
                Size = new Size(360, 22)
            };
            _chkStartMenu = new CheckBox
            {
                Text = "Crear carpeta en Menú Inicio y Desinstalador",
                Checked = true,
                Location = new Point(182, 186),
                Size = new Size(360, 22)
            };
            _chkLaunch = new CheckBox
            {
                Text = "Iniciar ControlPro Cambiaso al finalizar",
                Checked = true,
                Location = new Point(182, 210),
                Size = new Size(360, 22)
            };

            Label lblNote = new Label
            {
                Text = "Las actualizaciones conservan intacta tu base de datos en data/.",
                ForeColor = Color.FromArgb(14, 116, 144),
                Font = new Font("Segoe UI", 8.2f, FontStyle.Italic),
                Location = new Point(182, 238),
                Size = new Size(380, 18)
            };

            _lblProgress = new Label
            {
                Text = "Listo para instalar.",
                Location = new Point(182, 264),
                Size = new Size(380, 18),
                ForeColor = Color.FromArgb(51, 65, 85),
                Font = new Font("Segoe UI", 8.5f)
            };
            _progress = new ProgressBar
            {
                Location = new Point(182, 286),
                Size = new Size(380, 18),
                Minimum = 0,
                Maximum = 100
            };

            Controls.Add(banner);
            Controls.Add(footerBar);
            Controls.Add(lblTitle);
            Controls.Add(lblSub);
            Controls.Add(lblDir);
            Controls.Add(_txtPath);
            Controls.Add(_btnBrowse);
            Controls.Add(_chkDesktop);
            Controls.Add(_chkStartMenu);
            Controls.Add(_chkLaunch);
            Controls.Add(lblNote);
            Controls.Add(_lblProgress);
            Controls.Add(_progress);
        }

        private async void StartInstallAsync()
        {
            InstallOptions opts = new InstallOptions
            {
                InstallDir = _txtPath.Text,
                CreateDesktopShortcut = _chkDesktop.Checked,
                CreateStartMenuShortcuts = _chkStartMenu.Checked,
                LaunchAfterInstall = _chkLaunch.Checked,
                Silent = false
            };

            _btnInstall.Enabled = false;
            _btnCancel.Enabled = false;
            _btnBrowse.Enabled = false;
            _txtPath.Enabled = false;

            try
            {
                await Task.Run(() => SetupEngine.Install(opts, (pct, msg) =>
                {
                    if (IsDisposed || !IsHandleCreated) return;
                    BeginInvoke((Action)(() =>
                    {
                        _progress.Value = Math.Max(0, Math.Min(100, pct));
                        _lblProgress.Text = msg;
                    }));
                }));

                MessageBox.Show(
                    "ControlPro Cambiaso v" + ControlProBuildInfo.Version + " se instaló correctamente en:\n" + opts.InstallDir,
                    "Instalación Exitosa",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                Close();
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.Message, "Error durante la instalación", MessageBoxButtons.OK, MessageBoxIcon.Error);
                _btnInstall.Enabled = true;
                _btnCancel.Enabled = true;
                _btnBrowse.Enabled = true;
                _txtPath.Enabled = true;
            }
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            InstallOptions opts = new InstallOptions
            {
                InstallDir = SetupEngine.DefaultInstallDir(),
                CreateDesktopShortcut = true,
                CreateStartMenuShortcuts = true,
                LaunchAfterInstall = false,
                Silent = false
            };

            foreach (string arg in args)
            {
                string trimmed = arg.Trim();
                string low = trimmed.ToLowerInvariant();
                if (low == "/s" || low == "--silent" || low == "-s") opts.Silent = true;
                else if (low == "--no-shortcuts")
                {
                    opts.CreateDesktopShortcut = false;
                    opts.CreateStartMenuShortcuts = false;
                }
                else if (low == "--launch") opts.LaunchAfterInstall = true;
                else if (low.StartsWith("--dir=")) opts.InstallDir = trimmed.Substring(6).Trim('"');
                else if (low.StartsWith("/dir=")) opts.InstallDir = trimmed.Substring(5).Trim('"');
            }

            if (opts.Silent)
            {
                NativeMethods.AttachConsole(-1);
                try
                {
                    SetupEngine.Install(opts, (pct, msg) => Console.WriteLine("[" + pct + "%] " + msg));
                    Console.WriteLine("INSTALLED " + opts.InstallDir);
                    return 0;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("ERROR: " + ex.Message);
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
            return 0;
        }
    }
}
