const { spawn } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { localPath, isAudio } = require('./library')

// The Windows Shell and third-party context menu handlers run in a separate STA,
// never in Electron. This is a fixed command. Only UTF-8 JSON goes over stdin.
const command = String.raw`
$ErrorActionPreference = 'Stop'
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$request = $reader.ReadToEnd() | ConvertFrom-Json
$reader.Dispose()
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public sealed class ShellMenu : NativeWindow {
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {
        void BindToHandler(IntPtr ctx, ref Guid handler, ref Guid iid, out IContextMenu menu);
    }

    [ComImport, Guid("000214E4-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IContextMenu {
        [PreserveSig] int QueryContextMenu(IntPtr menu, uint index, uint first, uint last, uint flags);
        void InvokeCommand(ref CommandInfo command);
    }

    // Keep the inherited COM slots in vtable order. Only message forwarding
    // uses these two interfaces (cascading menus and owner-drawn extensions).
    [ComImport, Guid("000214F4-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IContextMenu2 {
        void QueryContextMenu(); void InvokeCommand(); void GetCommandString();
        [PreserveSig] int HandleMenuMsg(uint message, IntPtr w, IntPtr l);
    }
    [ComImport, Guid("BCFCE0A0-EC17-11D0-8D10-00A0C90F2719"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IContextMenu3 {
        void QueryContextMenu(); void InvokeCommand(); void GetCommandString(); void HandleMenuMsg();
        [PreserveSig] int HandleMenuMsg2(uint message, IntPtr w, IntPtr l, out IntPtr result);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct CommandInfo {
        public int size, flags;
        public IntPtr owner, verb, parameters, directory;
        public int show, hotkey;
        public IntPtr icon;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr ctx, ref Guid iid, out IShellItem item);
    [DllImport("user32.dll")] static extern IntPtr CreatePopupMenu();
    [DllImport("user32.dll")] static extern bool DestroyMenu(IntPtr menu);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern int TrackPopupMenuEx(IntPtr menu, uint flags,
        int x, int y, IntPtr owner, IntPtr options);

    IContextMenu2 menu2;
    IContextMenu3 menu3;
    bool shown;

    protected override void WndProc(ref Message m) {
        const int WM_INITMENUPOPUP = 0x117, WM_DRAWITEM = 0x2B, WM_MEASUREITEM = 0x2C, WM_MENUCHAR = 0x120;
        if (m.Msg == WM_INITMENUPOPUP) shown = true;
        if (m.Msg == WM_INITMENUPOPUP || m.Msg == WM_DRAWITEM || m.Msg == WM_MEASUREITEM || m.Msg == WM_MENUCHAR) {
            IntPtr result;
            if (menu3 != null && menu3.HandleMenuMsg2((uint)m.Msg, m.WParam, m.LParam, out result) == 0) {
                m.Result = result;
                return;
            }
            if (menu2 != null && m.Msg != WM_MENUCHAR && menu2.HandleMenuMsg((uint)m.Msg, m.WParam, m.LParam) == 0) {
                m.Result = new IntPtr(1);
                return;
            }
        }
        base.WndProc(ref m);
    }

    public static bool Show(string path) {
        Guid shellItem = typeof(IShellItem).GUID, contextMenu = typeof(IContextMenu).GUID;
        Guid uiObject = new Guid("3981E225-F559-11D3-8E3A-00C04F6837D5"); // BHID_SFUIObject
        IShellItem item = null;
        IContextMenu context = null;
        ShellMenu window = new ShellMenu();
        IntPtr menu = IntPtr.Zero;
        try {
            SHCreateItemFromParsingName(path, IntPtr.Zero, ref shellItem, out item);
            item.BindToHandler(IntPtr.Zero, ref uiObject, ref contextMenu, out context);
            menu = CreatePopupMenu();
            if (menu == IntPtr.Zero) return false;
            const int first = 1, last = 0x7FFF;
            if (context.QueryContextMenu(menu, 0, first, last, 0) <= 0) return false;
            window.menu3 = context as IContextMenu3;
            if (window.menu3 == null) window.menu2 = context as IContextMenu2;
            window.CreateHandle(new CreateParams { Style = unchecked((int)0x80000000) }); // hidden WS_POPUP
            Point cursor;
            if (!GetCursorPos(out cursor)) return false;
            SetForegroundWindow(window.Handle);
            Console.Out.WriteLine("ready");
            Console.Out.Flush();
            const uint TPM_RETURNCMD = 0x100, TPM_RIGHTBUTTON = 0x2;
            int id = TrackPopupMenuEx(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, cursor.X, cursor.Y,
                                      window.Handle, IntPtr.Zero);
            if (id == 0) return window.shown; // Esc or click outside must not trigger a fallback.
            if (id < first || id > last) return false;
            const int CMIC_MASK_NOASYNC = 0x100;
            CommandInfo command = new CommandInfo {
                size = Marshal.SizeOf(typeof(CommandInfo)), flags = CMIC_MASK_NOASYNC,
                owner = window.Handle, verb = new IntPtr(id - first), show = 1
            };
            context.InvokeCommand(ref command);
            return true;
        } finally {
            if (menu != IntPtr.Zero) DestroyMenu(menu);
            if (window.Handle != IntPtr.Zero) window.DestroyHandle();
            if (context != null) Marshal.ReleaseComObject(context);
            if (item != null) Marshal.ReleaseComObject(item);
        }
    }
}
'@
if ([ShellMenu]::Show($request.file)) { exit 0 }
exit 1
`

async function showShellMenu(file) {
  if (process.platform !== 'win32' || !localPath(file) || file.split(/[\\/]/).includes('..')) return false
  const info = await fs.lstat(file).catch(() => null)
  if (!info?.isDirectory() && !(info?.isFile() && isAudio(file))) return false
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise(resolve => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command', command],
      { cwd: path.dirname(executable), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    // Limit startup only. Never time out an open system menu or a chosen file operation.
    const startup = setTimeout(() => child.kill(), 15000)
    child.stdout.once('data', () => clearTimeout(startup))
    child.once('close', code => { clearTimeout(startup); resolve(code === 0) })
    child.once('error', () => { clearTimeout(startup); resolve(false) })
    child.stdin.on('error', () => resolve(false))
    child.stdin.end(JSON.stringify({ file }), 'utf8')
  }).catch(() => false)
}

module.exports = { showShellMenu }
