using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace ControlProCambiaso.Launcher
{
    internal static class NativeMethods
    {
        [DllImport("kernel32.dll")]
        internal static extern bool AttachConsole(int dwProcessId);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        internal static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll")]
        internal static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll")]
        internal static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll")]
        internal static extern bool CloseHandle(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential)]
        internal struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        internal struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        internal struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        internal const int JobObjectExtendedLimitInformation = 9;
        internal const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
    }

    internal sealed class ServerController : IDisposable
    {
        private readonly string _baseDir;
        private readonly string _nodeExe;
        private readonly string _entryJs;
        private readonly string _webDir;
        private readonly string _pgliteDir;
        private readonly string _logsDir;
        private readonly string _runningFile;
        private readonly string _logFile;
        private readonly string _instanceKey;
        private readonly object _logLock = new object();

        private Mutex _instanceMutex;
        private EventWaitHandle _stopEvent;
        private IntPtr _jobHandle = IntPtr.Zero;
        private Process _nodeProcess;
        private int _port;
        private string _url = "";

        public event Action<string> StatusChanged;
        public event Action<string> LogLineReceived;

        public string Url { get { return _url; } }
        public int Port { get { return _port; } }
        public string PgliteDir { get { return _pgliteDir; } }
        public string LogFile { get { return _logFile; } }
        public int ChildPid { get { return _nodeProcess != null && !_nodeProcess.HasExited ? _nodeProcess.Id : 0; } }

        public ServerController(string baseDir)
        {
            _baseDir = Path.GetFullPath(baseDir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
            string runtimeDir = Path.Combine(_baseDir, "runtime");
            _nodeExe = Path.Combine(runtimeDir, "node.exe");
            _entryJs = Path.Combine(runtimeDir, "api", "dist", "standalone.js");
            _webDir = Path.Combine(runtimeDir, "web");

            string dataRoot = ResolveWritableDataRoot(_baseDir);
            _pgliteDir = Path.Combine(dataRoot, "pglite");
            _logsDir = ResolveWritableLogsRoot(_baseDir, dataRoot);
            Directory.CreateDirectory(_pgliteDir);
            Directory.CreateDirectory(_logsDir);

            _runningFile = Path.Combine(dataRoot, ".running.json");
            _logFile = Path.Combine(_logsDir, "controlpro-" + DateTime.Now.ToString("yyyy-MM-dd") + ".log");
            _instanceKey = ComputeShortHash(_pgliteDir.ToLowerInvariant());
        }

        private static string ComputeShortHash(string input)
        {
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(input));
                StringBuilder sb = new StringBuilder(16);
                for (int i = 0; i < 8; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private static bool CanWriteToDirectory(string dir)
        {
            try
            {
                Directory.CreateDirectory(dir);
                string probe = Path.Combine(dir, ".write-probe-" + Guid.NewGuid().ToString("N"));
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static string ResolveWritableDataRoot(string baseDir)
        {
            string envDir = Environment.GetEnvironmentVariable("CONTROLPRO_DATA_DIR");
            if (!string.IsNullOrWhiteSpace(envDir)) return Path.GetFullPath(envDir.Trim());

            string localData = Path.Combine(baseDir, "data");
            if (CanWriteToDirectory(localData)) return localData;

            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ControlProCambiaso", "data");
        }

        private static string ResolveWritableLogsRoot(string baseDir, string dataRoot)
        {
            string localLogs = Path.Combine(baseDir, "logs");
            if (CanWriteToDirectory(localLogs)) return localLogs;
            return Path.Combine(Directory.GetParent(dataRoot).FullName, "logs");
        }

        public bool TryAttachExisting(out string existingUrl)
        {
            existingUrl = null;
            bool createdNew;
            using (Mutex probe = new Mutex(false, "Local\\ControlProCambiaso_" + _instanceKey, out createdNew))
            {
                if (createdNew) return false;
            }

            if (!File.Exists(_runningFile)) return false;
            try
            {
                string raw = File.ReadAllText(_runningFile, Encoding.UTF8);
                int idx = raw.IndexOf("\"port\":", StringComparison.OrdinalIgnoreCase);
                if (idx < 0) return false;
                int start = idx + 7;
                while (start < raw.Length && !char.IsDigit(raw[start])) start++;
                int end = start;
                while (end < raw.Length && char.IsDigit(raw[end])) end++;
                int parsedPort;
                if (!int.TryParse(raw.Substring(start, end - start), out parsedPort)) return false;
                string candidate = "http://127.0.0.1:" + parsedPort;
                if (IsServerHealthy(candidate))
                {
                    existingUrl = candidate;
                    return true;
                }
            }
            catch
            {
                // Ignorar lectura parcial de archivo de estado
            }
            return false;
        }

        public bool SignalStop()
        {
            bool signaled = false;
            try
            {
                using (EventWaitHandle ev = EventWaitHandle.OpenExisting("Local\\ControlProStop_" + _instanceKey))
                {
                    ev.Set();
                    signaled = true;
                }
            }
            catch
            {
                return false;
            }

            // Esperar a que la instancia cierre PGlite y libere el mutex de instancia antes de retornar
            DateTime deadline = DateTime.UtcNow.AddSeconds(10);
            while (DateTime.UtcNow < deadline)
            {
                try
                {
                    bool freeNow;
                    using (Mutex probe = new Mutex(false, "Local\\ControlProCambiaso_" + _instanceKey, out freeNow))
                    {
                        if (freeNow) break;
                    }
                }
                catch { }
                Thread.Sleep(100);
            }
            return signaled;
        }

        public void WaitForStopSignal(CancellationToken token)
        {
            if (_stopEvent == null) return;
            WaitHandle[] handles = new WaitHandle[] { _stopEvent, token.WaitHandle };
            WaitHandle.WaitAny(handles);
        }

        public void Start(int? explicitPort)
        {
            if (!File.Exists(_nodeExe))
                throw new FileNotFoundException("No se encontró el runtime embebido node.exe en: " + _nodeExe);
            if (!File.Exists(_entryJs))
                throw new FileNotFoundException("No se encontró el servidor compilado en: " + _entryJs);
            if (!File.Exists(Path.Combine(_webDir, "index.html")))
                throw new FileNotFoundException("No se encontró la interfaz web compilada en: " + _webDir);

            bool createdNew;
            _instanceMutex = new Mutex(true, "Local\\ControlProCambiaso_" + _instanceKey, out createdNew);
            if (!createdNew)
                throw new InvalidOperationException("Ya existe otra instancia activa utilizando la base de datos: " + _pgliteDir);

            _stopEvent = new EventWaitHandle(false, EventResetMode.ManualReset, "Local\\ControlProStop_" + _instanceKey);

            int targetPort = explicitPort.HasValue ? explicitPort.Value : SelectAvailablePort(4173);
            if (explicitPort.HasValue && !IsPortFree(targetPort))
                throw new InvalidOperationException("El puerto " + targetPort + " se encuentra ocupado por otro proceso.");

            _port = targetPort;
            _url = "http://127.0.0.1:" + _port;

            EmitLog("[LAUNCHER] Iniciando ControlPro Cambiaso en " + _url + " (BD: " + _pgliteDir + ")");
            EmitStatus("Iniciando motor y base de datos...");

            SetupKillOnCloseJob();

            ProcessStartInfo psi = new ProcessStartInfo
            {
                FileName = _nodeExe,
                Arguments = "\"" + _entryJs + "\"",
                WorkingDirectory = Path.Combine(_baseDir, "runtime", "api"),
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            psi.EnvironmentVariables["NODE_ENV"] = "production";
            psi.EnvironmentVariables["HOST"] = "127.0.0.1";
            psi.EnvironmentVariables["PORT"] = _port.ToString();
            psi.EnvironmentVariables["PGLITE_DATA_DIR"] = _pgliteDir;
            psi.EnvironmentVariables["STATIC_WEB_DIR"] = _webDir;
            psi.EnvironmentVariables["CORS_ORIGIN"] = _url + ",http://localhost:" + _port;
            psi.EnvironmentVariables["AUTH_ALLOW_DEV_LOGIN"] = "true";
            psi.EnvironmentVariables["CONTROLPRO_STDIN_SHUTDOWN"] = "true";

            _nodeProcess = new Process { StartInfo = psi, EnableRaisingEvents = true };
            _nodeProcess.OutputDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) EmitLog(e.Data); };
            _nodeProcess.ErrorDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) EmitLog("[ERR] " + e.Data); };
            _nodeProcess.Exited += (s, e) => EmitStatus("Detenido");

            if (!_nodeProcess.Start())
                throw new InvalidOperationException("No se pudo iniciar el proceso embebido Node.js.");

            if (_jobHandle != IntPtr.Zero)
            {
                NativeMethods.AssignProcessToJobObject(_jobHandle, _nodeProcess.Handle);
            }

            _nodeProcess.BeginOutputReadLine();
            _nodeProcess.BeginErrorReadLine();

            DateTime deadline = DateTime.UtcNow.AddSeconds(35);
            while (DateTime.UtcNow < deadline)
            {
                if (_nodeProcess.HasExited)
                    throw new InvalidOperationException("El servidor se detuvo inesperadamente (código " + _nodeProcess.ExitCode + "). Revisa: " + _logFile);
                if (IsServerHealthy(_url))
                {
                    File.WriteAllText(_runningFile, "{\"port\":" + _port + ",\"pid\":" + _nodeProcess.Id + ",\"url\":\"" + _url + "\"}", Encoding.UTF8);
                    EmitStatus("En ejecución (" + _url + ")");
                    EmitLog("[LAUNCHER] Servidor listo en " + _url + " (PID=" + _nodeProcess.Id + ")");
                    return;
                }
                Thread.Sleep(250);
            }

            Stop();
            throw new TimeoutException("Tiempo de espera agotado verificando /health en " + _url);
        }

        private void SetupKillOnCloseJob()
        {
            IntPtr hJob = NativeMethods.CreateJobObject(IntPtr.Zero, null);
            if (hJob == IntPtr.Zero) return;

            NativeMethods.JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new NativeMethods.JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = NativeMethods.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            int len = Marshal.SizeOf(typeof(NativeMethods.JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(len);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                if (NativeMethods.SetInformationJobObject(hJob, NativeMethods.JobObjectExtendedLimitInformation, ptr, (uint)len))
                {
                    _jobHandle = hJob;
                }
                else
                {
                    NativeMethods.CloseHandle(hJob);
                }
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
        }

        private static bool IsPortFree(int port)
        {
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Start();
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (listener != null) try { listener.Stop(); } catch { }
            }
        }

        private static int SelectAvailablePort(int preferred)
        {
            if (IsPortFree(preferred)) return preferred;
            TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
            try
            {
                listener.Start();
                return ((IPEndPoint)listener.LocalEndpoint).Port;
            }
            finally
            {
                listener.Stop();
            }
        }

        private static bool IsServerHealthy(string baseUrl)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(baseUrl + "/health");
                req.Method = "GET";
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                {
                    return (int)res.StatusCode == 200;
                }
            }
            catch
            {
                return false;
            }
        }

        private void EmitStatus(string status)
        {
            Action<string> handler = StatusChanged;
            if (handler != null) handler(status);
        }

        private void EmitLog(string line)
        {
            lock (_logLock)
            {
                try
                {
                    File.AppendAllText(_logFile, line + Environment.NewLine, Encoding.UTF8);
                }
                catch
                {
                    // Ignorar error puntual de disco
                }
            }
            Action<string> handler = LogLineReceived;
            if (handler != null) handler(line);
        }

        public void Stop()
        {
            try
            {
                if (_nodeProcess != null && !_nodeProcess.HasExited)
                {
                    EmitLog("[LAUNCHER] Deteniendo servidor ControlPro Cambiaso de forma ordenada...");
                    try
                    {
                        _nodeProcess.StandardInput.WriteLine("SHUTDOWN");
                        _nodeProcess.StandardInput.Flush();
                        _nodeProcess.StandardInput.Close();
                    }
                    catch { }

                    if (!_nodeProcess.WaitForExit(6000))
                    {
                        EmitLog("[LAUNCHER] Forzando detención tras tiempo de espera.");
                        try { _nodeProcess.Kill(); } catch { }
                        _nodeProcess.WaitForExit(3000);
                    }
                }
            }
            catch
            {
                // Ignorar en apagado
            }

            try
            {
                if (File.Exists(_runningFile)) File.Delete(_runningFile);
            }
            catch { }

            if (_jobHandle != IntPtr.Zero)
            {
                NativeMethods.CloseHandle(_jobHandle);
                _jobHandle = IntPtr.Zero;
            }
            if (_stopEvent != null)
            {
                _stopEvent.Dispose();
                _stopEvent = null;
            }
            if (_instanceMutex != null)
            {
                try { _instanceMutex.ReleaseMutex(); } catch { }
                _instanceMutex.Dispose();
                _instanceMutex = null;
            }
        }

        public void Dispose()
        {
            Stop();
            if (_nodeProcess != null)
            {
                _nodeProcess.Dispose();
                _nodeProcess = null;
            }
        }
    }

    internal sealed class LauncherForm : Form
    {
        private readonly ServerController _controller;
        private readonly Label _lblStatus;
        private readonly LinkLabel _lnkUrl;
        private readonly Label _lblDataDir;
        private readonly TextBox _txtLogs;
        private readonly Button _btnOpen;
        private readonly Button _btnStop;

        public LauncherForm(ServerController controller, bool openBrowserOnReady)
        {
            _controller = controller;
            Text = "ControlPro Cambiaso — Servidor Autónomo v" + ControlProBuildInfo.Version;
            ClientSize = new Size(640, 420);
            MinimumSize = new Size(560, 380);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(248, 250, 252);
            Font = new Font("Segoe UI", 9.5f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Panel header = new Panel
            {
                Dock = DockStyle.Top,
                Height = 68,
                BackColor = Color.FromArgb(15, 34, 58)
            };
            Label title = new Label
            {
                Text = "CAMBIASO · CONTROL DE ASISTENCIA",
                ForeColor = Color.FromArgb(212, 175, 112),
                Font = new Font("Segoe UI", 12f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(18, 12)
            };
            Label subtitle = new Label
            {
                Text = "Ejecución local autónoma Zero Dependencies · PostgreSQL embebido persistente",
                ForeColor = Color.FromArgb(203, 213, 225),
                Font = new Font("Segoe UI", 8.5f),
                AutoSize = true,
                Location = new Point(20, 38)
            };
            header.Controls.Add(title);
            header.Controls.Add(subtitle);

            Panel infoPanel = new Panel
            {
                Location = new Point(18, 82),
                Size = new Size(604, 88),
                Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right,
                BackColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle
            };

            _lblStatus = new Label
            {
                Text = "Estado: En ejecución (" + _controller.Url + ")",
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
                ForeColor = Color.FromArgb(5, 150, 105),
                Location = new Point(12, 10),
                Size = new Size(580, 20)
            };
            _lnkUrl = new LinkLabel
            {
                Text = _controller.Url,
                Location = new Point(12, 34),
                Size = new Size(580, 20),
                Font = new Font("Consolas", 9.5f, FontStyle.Bold)
            };
            _lnkUrl.LinkClicked += (s, e) => OpenBrowser();

            _lblDataDir = new Label
            {
                Text = "Base de datos: " + _controller.PgliteDir,
                Location = new Point(12, 58),
                Size = new Size(580, 20),
                ForeColor = Color.FromArgb(71, 85, 105),
                Font = new Font("Segoe UI", 8.5f)
            };
            infoPanel.Controls.Add(_lblStatus);
            infoPanel.Controls.Add(_lnkUrl);
            infoPanel.Controls.Add(_lblDataDir);

            _txtLogs = new TextBox
            {
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Vertical,
                Location = new Point(18, 182),
                Size = new Size(604, 178),
                Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right,
                BackColor = Color.FromArgb(15, 23, 42),
                ForeColor = Color.FromArgb(226, 232, 240),
                Font = new Font("Consolas", 8.5f),
                Text = "[LISTO] ControlPro Cambiaso activo en " + _controller.Url + Environment.NewLine
            };

            _btnOpen = new Button
            {
                Text = "Abrir en Navegador",
                Size = new Size(160, 36),
                Location = new Point(18, 372),
                Anchor = AnchorStyles.Bottom | AnchorStyles.Left,
                BackColor = Color.FromArgb(14, 116, 144),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold)
            };
            _btnOpen.FlatAppearance.BorderSize = 0;
            _btnOpen.Click += (s, e) => OpenBrowser();

            Button btnLogFolder = new Button
            {
                Text = "Abrir carpeta Logs",
                Size = new Size(150, 36),
                Location = new Point(188, 372),
                Anchor = AnchorStyles.Bottom | AnchorStyles.Left,
                BackColor = Color.White,
                ForeColor = Color.FromArgb(30, 41, 59),
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9f)
            };
            btnLogFolder.Click += (s, e) =>
            {
                try { Process.Start("explorer.exe", Path.GetDirectoryName(_controller.LogFile)); } catch { }
            };

            _btnStop = new Button
            {
                Text = "Detener Servidor y Salir",
                Size = new Size(180, 36),
                Location = new Point(442, 372),
                Anchor = AnchorStyles.Bottom | AnchorStyles.Right,
                BackColor = Color.FromArgb(185, 28, 28),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold)
            };
            _btnStop.FlatAppearance.BorderSize = 0;
            _btnStop.Click += (s, e) => Close();

            Controls.Add(header);
            Controls.Add(infoPanel);
            Controls.Add(_txtLogs);
            Controls.Add(_btnOpen);
            Controls.Add(btnLogFolder);
            Controls.Add(_btnStop);

            _controller.LogLineReceived += line =>
            {
                if (IsDisposed || !IsHandleCreated) return;
                BeginInvoke((Action)(() =>
                {
                    if (_txtLogs.TextLength > 24000) _txtLogs.Clear();
                    _txtLogs.AppendText(line + Environment.NewLine);
                }));
            };

            FormClosing += (s, e) => _controller.Stop();

            if (openBrowserOnReady)
            {
                Shown += (s, e) => OpenBrowser();
            }
        }

        private void OpenBrowser()
        {
            if (string.IsNullOrEmpty(_controller.Url)) return;
            try { Process.Start(_controller.Url); } catch { }
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            bool headless = false;
            bool noBrowser = false;
            bool stopExisting = false;
            int? explicitPort = null;

            foreach (string arg in args)
            {
                string low = arg.Trim().ToLowerInvariant();
                if (low == "--headless" || low == "-headless") headless = true;
                else if (low == "--no-browser" || low == "-nobrowser") noBrowser = true;
                else if (low == "--stop" || low == "/stop") stopExisting = true;
                else if (low.StartsWith("--port=") || low.StartsWith("/port="))
                {
                    int p;
                    if (int.TryParse(low.Substring(low.IndexOf('=') + 1), out p) && p > 0 && p <= 65535) explicitPort = p;
                }
            }

            if (!explicitPort.HasValue)
            {
                int envPort;
                string rawEnv = Environment.GetEnvironmentVariable("PORT");
                if (!string.IsNullOrWhiteSpace(rawEnv) && int.TryParse(rawEnv, out envPort) && envPort > 0 && envPort <= 65535)
                {
                    explicitPort = envPort;
                }
            }

            if (headless || stopExisting)
            {
                NativeMethods.AttachConsole(-1);
            }

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            using (ServerController controller = new ServerController(baseDir))
            {
                if (stopExisting)
                {
                    bool signaled = controller.SignalStop();
                    Console.WriteLine(signaled ? "Señal de detención enviada correctamente." : "No se encontró ninguna instancia en ejecución.");
                    return signaled ? 0 : 1;
                }

                string existingUrl;
                if (controller.TryAttachExisting(out existingUrl))
                {
                    if (!noBrowser)
                    {
                        try { Process.Start(existingUrl); } catch { }
                    }
                    if (!headless)
                    {
                        MessageBox.Show(
                            "ControlPro Cambiaso ya está en ejecución en " + existingUrl + "\nSe abrió en tu navegador.",
                            "ControlPro Cambiaso",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Information
                        );
                    }
                    else
                    {
                        Console.WriteLine("EXISTING " + existingUrl);
                    }
                    return 0;
                }

                try
                {
                    controller.Start(explicitPort);
                }
                catch (Exception ex)
                {
                    if (headless)
                    {
                        Console.Error.WriteLine("ERROR: " + ex.Message);
                    }
                    else
                    {
                        MessageBox.Show(ex.Message, "Error al iniciar ControlPro Cambiaso", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                    return 1;
                }

                if (headless)
                {
                    Console.WriteLine("STARTED " + controller.Url + " PID=" + controller.ChildPid + " DATA=" + controller.PgliteDir);
                    using (CancellationTokenSource cts = new CancellationTokenSource())
                    {
                        Console.CancelKeyPress += (s, e) =>
                        {
                            e.Cancel = true;
                            cts.Cancel();
                        };
                        controller.WaitForStopSignal(cts.Token);
                    }
                    controller.Stop();
                    return 0;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new LauncherForm(controller, !noBrowser));
                return 0;
            }
        }
    }
}
