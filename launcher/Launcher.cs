// Christmas Tree desktop launcher
// Starts a tiny static web server for the bundled app and opens it in a clean app window.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Launcher
{
    const int DefaultPort = 41733;
    static string AppDir;
    static string WwwDir;
    static string LogPath;
    static string PortFile;
    static int Port = DefaultPort;
    static long LastRequestTicks = DateTime.Now.Ticks;
    static readonly object LogLock = new object();

    [STAThread]
    static void Main(string[] args)
    {
        AppDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        WwwDir = Path.Combine(AppDir, "www");
        LogPath = Path.Combine(AppDir, "启动日志.txt");
        PortFile = Path.Combine(AppDir, "port.txt");

        bool noBrowser = false;
        foreach (string a in args)
        {
            if (a == "--no-browser") noBrowser = true;
            if (a.StartsWith("--port="))
            {
                int p;
                if (int.TryParse(a.Substring(7), out p) && p > 1024 && p < 65535) Port = p;
            }
        }

        if (!Directory.Exists(WwwDir))
        {
            MessageBox.Show("找不到 www 文件夹。\n请把整个「圣诞树」文件夹一起复制（不要只复制 exe 文件）。",
                "圣诞树", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        if (!File.Exists(Path.Combine(WwwDir, "index.html")))
        {
            MessageBox.Show("www 文件夹里缺少 index.html，程序文件可能不完整。",
                "圣诞树", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        bool createdNew;
        Mutex mutex = new Mutex(true, "Local\\ChristmasTreeDesktopLauncher", out createdNew);
        if (!createdNew)
        {
            OpenExistingWindow();
            return;
        }

        try
        {
            TcpListener listener = StartListener();
            Port = ((IPEndPoint)listener.LocalEndpoint).Port;
            try { File.WriteAllText(PortFile, Port.ToString()); } catch { }
            Log("serving " + WwwDir + " on port " + Port);

            Thread accept = new Thread(delegate() { AcceptLoop(listener); });
            accept.IsBackground = true;
            accept.Start();

            string url = "http://127.0.0.1:" + Port.ToString() + "/";
            if (!noBrowser)
            {
                Process browser = LaunchBrowser(url);
                if (browser != null)
                {
                    Thread watch = new Thread(delegate() { WatchBrowser(browser); });
                    watch.IsBackground = true;
                    watch.Start();
                }
            }
            IdleWatch();
        }
        catch (Exception ex)
        {
            Log("FATAL " + ex.ToString());
            MessageBox.Show("启动失败：" + ex.Message, "圣诞树", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    static void OpenExistingWindow()
    {
        int port = 0;
        try
        {
            string text = File.ReadAllText(PortFile).Trim();
            int.TryParse(text, out port);
        }
        catch { }
        if (port <= 0) port = DefaultPort;
        if (!CanConnect(port))
        {
            MessageBox.Show("圣诞树已经在运行，但暂时连接不上（可能正在启动）。请稍等几秒再试，或关闭已有窗口后重新打开。",
                "圣诞树", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }
        LaunchBrowser("http://127.0.0.1:" + port.ToString() + "/");
    }

    static bool CanConnect(int port)
    {
        try
        {
            using (TcpClient c = new TcpClient())
            {
                IAsyncResult ar = c.BeginConnect(IPAddress.Loopback, port, null, null);
                if (!ar.AsyncWaitHandle.WaitOne(1200)) return false;
                c.EndConnect(ar);
                return true;
            }
        }
        catch { return false; }
    }

    static TcpListener StartListener()
    {
        Exception last = null;
        for (int p = Port; p < Port + 40; p++)
        {
            try
            {
                TcpListener l = new TcpListener(IPAddress.Loopback, p);
                l.Start();
                return l;
            }
            catch (Exception ex) { last = ex; }
        }
        throw new Exception("没有可用端口（" + Port + "-" + (Port + 39) + "）", last);
    }

    static void AcceptLoop(TcpListener listener)
    {
        while (true)
        {
            try
            {
                TcpClient client = listener.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(delegate(object state) { HandleClient((TcpClient)state); }, client);
            }
            catch (Exception ex) { Log("accept: " + ex.Message); }
        }
    }

    static void HandleClient(TcpClient client)
    {
        try
        {
            client.NoDelay = true;
            using (client)
            {
                NetworkStream ns = client.GetStream();
                ns.ReadTimeout = 15000;
                ns.WriteTimeout = 120000;
                string head = ReadHeaders(ns);
                if (head == null) return;
                string firstLine = head.Split('\n')[0].Trim();
                string[] parts = firstLine.Split(' ');
                if (parts.Length < 2) return;
                string method = parts[0].ToUpperInvariant();
                string rawPath = parts[1];
                Interlocked.Exchange(ref LastRequestTicks, DateTime.Now.Ticks);
                Serve(ns, method, rawPath);
            }
        }
        catch (Exception ex)
        {
            Log("client: " + ex.Message);
            try { client.Close(); } catch { }
        }
    }

    static string ReadHeaders(NetworkStream ns)
    {
        byte[] buf = new byte[4096];
        StringBuilder sb = new StringBuilder();
        int total = 0;
        while (total < 65536)
        {
            int n = ns.Read(buf, 0, buf.Length);
            if (n <= 0) break;
            total += n;
            sb.Append(Encoding.ASCII.GetString(buf, 0, n));
            if (sb.ToString().IndexOf("\r\n\r\n") >= 0) break;
        }
        if (sb.Length == 0) return null;
        return sb.ToString();
    }

    static string ResolveFile(string urlPath)
    {
        int q = urlPath.IndexOf('?');
        if (q >= 0) urlPath = urlPath.Substring(0, q);
        try { urlPath = Uri.UnescapeDataString(urlPath); } catch { }
        if (urlPath.IndexOf("..") >= 0) return null;
        if (urlPath.Length == 0 || urlPath == "/") urlPath = "/index.html";
        string rel = urlPath.Replace('/', Path.DirectorySeparatorChar).TrimStart(Path.DirectorySeparatorChar);
        string full = Path.GetFullPath(Path.Combine(WwwDir, rel));
        string rootFull = Path.GetFullPath(WwwDir);
        if (!full.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase)) return null;
        if (Directory.Exists(full)) full = Path.Combine(full, "index.html");
        if (File.Exists(full)) return full;
        if (Path.GetExtension(full).Length == 0) return Path.Combine(WwwDir, "index.html");
        return null;
    }

    static void Serve(NetworkStream ns, string method, string urlPath)
    {
        string file = ResolveFile(urlPath);
        if (file == null || !File.Exists(file))
        {
            WriteResponse(ns, 404, "text/html; charset=utf-8",
                Encoding.UTF8.GetBytes("<html><body style=\"background:#000;color:#FFD700;font-family:sans-serif;text-align:center;padding-top:20%\"><h2>404 Not Found</h2></body></html>"), method);
            return;
        }
        byte[] data;
        try
        {
            data = File.ReadAllBytes(file);
        }
        catch (Exception ex)
        {
            Log("read: " + ex.Message);
            WriteResponse(ns, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("read error"), method);
            return;
        }
        WriteResponse(ns, 200, MimeFor(Path.GetExtension(file)), data, method);
    }

    static void WriteResponse(NetworkStream ns, int status, string mime, byte[] body, string method)
    {
        StringBuilder sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(status).Append(status == 200 ? " OK" : " Not Found").Append("\r\n");
        sb.Append("Content-Type: ").Append(mime).Append("\r\n");
        sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
        sb.Append("Access-Control-Allow-Origin: *\r\n");
        sb.Append("Cache-Control: no-cache\r\n");
        sb.Append("Connection: close\r\n\r\n");
        byte[] head = Encoding.ASCII.GetBytes(sb.ToString());
        ns.Write(head, 0, head.Length);
        if (method != "HEAD" && body.Length > 0) ns.Write(body, 0, body.Length);
        ns.Flush();
    }

    static string MimeFor(string ext)
    {
        if (ext == null) ext = "";
        switch (ext.ToLowerInvariant())
        {
            case ".html": return "text/html; charset=utf-8";
            case ".htm": return "text/html; charset=utf-8";
            case ".js": return "text/javascript; charset=utf-8";
            case ".mjs": return "text/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".json": return "application/json; charset=utf-8";
            case ".map": return "application/json; charset=utf-8";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".jpg": return "image/jpeg";
            case ".jpeg": return "image/jpeg";
            case ".gif": return "image/gif";
            case ".webp": return "image/webp";
            case ".ico": return "image/x-icon";
            case ".wasm": return "application/wasm";
            case ".task": return "application/octet-stream";
            case ".hdr": return "image/vnd.radiance";
            case ".exr": return "image/aces";
            case ".woff": return "font/woff";
            case ".woff2": return "font/woff2";
            case ".ttf": return "font/ttf";
            case ".txt": return "text/plain; charset=utf-8";
            default: return "application/octet-stream";
        }
    }

    static Process LaunchBrowser(string url)
    {
        string profile = Path.Combine(AppDir, ".browser-profile");
        string[] candidates = new string[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft\\Edge\\Application\\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft\\Edge\\Application\\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft\\Edge\\Application\\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google\\Chrome\\Application\\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google\\Chrome\\Application\\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Google\\Chrome\\Application\\chrome.exe")
        };

        foreach (string exe in candidates)
        {
            if (!File.Exists(exe)) continue;
            try
            {
                string arguments = "--app=" + url
                    + " --user-data-dir=\"" + profile + "\""
                    + " --no-first-run --no-default-browser-check"
                    + " --window-size=1500,950 --window-position=60,40"
                    + " --autoplay-policy=no-user-gesture-required"
                    + " --disable-features=Translate,TranslateUI"
                    + " --disable-session-crashed-bubble --hide-crash-restore-bubble";
                ProcessStartInfo psi = new ProcessStartInfo(exe, arguments);
                psi.UseShellExecute = false;
                psi.WorkingDirectory = AppDir;
                Process p = Process.Start(psi);
                if (p != null)
                {
                    Log("browser: " + exe);
                    return p;
                }
            }
            catch (Exception ex) { Log("browser failed " + exe + " :: " + ex.Message); }
        }

        try
        {
            ProcessStartInfo psi = new ProcessStartInfo(url);
            psi.UseShellExecute = true;
            Process.Start(psi);
            Log("browser: default");
        }
        catch (Exception ex)
        {
            Log("default browser failed: " + ex.Message);
            MessageBox.Show("无法自动打开浏览器，请手动访问：\n" + url, "圣诞树", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        return null;
    }

    static void WatchBrowser(Process browser)
    {
        try
        {
            if (browser.WaitForExit(5000))
            {
                Log("browser process exited immediately (handed off to existing instance)");
                return;
            }
            browser.WaitForExit();
            Log("browser window closed, shutting down");
            Thread.Sleep(800);
            Environment.Exit(0);
        }
        catch (Exception ex) { Log("watch: " + ex.Message); }
    }

    static void IdleWatch()
    {
        while (true)
        {
            Thread.Sleep(20000);
            long last = Interlocked.Read(ref LastRequestTicks);
            if (DateTime.Now.Ticks - last > TimeSpan.TicksPerMinute * 45)
            {
                Log("idle timeout, shutting down");
                Environment.Exit(0);
            }
        }
    }

    static void Log(string message)
    {
        try
        {
            lock (LogLock)
            {
                File.AppendAllText(LogPath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + message + Environment.NewLine, Encoding.UTF8);
            }
        }
        catch { }
    }
}
