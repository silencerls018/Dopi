param([long]$TaskWindowHandle, [switch]$IncludeWindowState)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
# Read the actual Windows property store, rather than merely checking Electron options.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential)] public struct TaskPropertyKey { public Guid fmtid; public uint pid; }
[StructLayout(LayoutKind.Explicit, Size=24)] public struct TaskPropVariant { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr ptr; }
[ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface TaskPropertyStore {
 [PreserveSig] int GetCount(out uint count);
 [PreserveSig] int GetAt(uint index, out TaskPropertyKey key);
 [PreserveSig] int GetValue(ref TaskPropertyKey key, out TaskPropVariant value);
 [PreserveSig] int SetValue(ref TaskPropertyKey key, ref TaskPropVariant value);
 [PreserveSig] int Commit();
}
public static class TaskWindowProperties {
 [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint command);
 [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
 [DllImport("user32.dll", EntryPoint="SendMessageW")] public static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);
 [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid iid, out TaskPropertyStore store);
 [DllImport("ole32.dll")] static extern int PropVariantClear(ref TaskPropVariant value);
 public static string Get(IntPtr hwnd, uint id) {
  Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"); TaskPropertyStore store;
  Marshal.ThrowExceptionForHR(SHGetPropertyStoreForWindow(hwnd, ref iid, out store));
  try { TaskPropertyKey key = new TaskPropertyKey { fmtid=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid=id }; TaskPropVariant value;
   Marshal.ThrowExceptionForHR(store.GetValue(ref key, out value));
   try { return value.vt == 31 ? Marshal.PtrToStringUni(value.ptr) : null; } finally { PropVariantClear(ref value); }
  } finally { Marshal.ReleaseComObject(store); }
 }
}
'@
$taskHwnd=[IntPtr]::new($TaskWindowHandle)
$properties = [ordered]@{
 appId=[TaskWindowProperties]::Get($taskHwnd,5)
 relaunchCommand=[TaskWindowProperties]::Get($taskHwnd,2)
 relaunchIcon=[TaskWindowProperties]::Get($taskHwnd,3)
 relaunchName=[TaskWindowProperties]::Get($taskHwnd,4)
}
if ($IncludeWindowState) {
 $style = [TaskWindowProperties]::GetWindowLongPtr($taskHwnd, -20).ToInt64()
 $properties['window'] = [ordered]@{
  owner = [TaskWindowProperties]::GetWindow($taskHwnd, 4).ToInt64()
  appWindow = ($style -band 0x40000) -ne 0
  toolWindow = ($style -band 0x80) -ne 0
  hasLargeIcon = [TaskWindowProperties]::SendMessage($taskHwnd, 0x7F, [IntPtr]::new(1), [IntPtr]::Zero) -ne [IntPtr]::Zero
  hasSmallIcon = [TaskWindowProperties]::SendMessage($taskHwnd, 0x7F, [IntPtr]::Zero, [IntPtr]::Zero) -ne [IntPtr]::Zero
 }
}
$properties | ConvertTo-Json -Compress
