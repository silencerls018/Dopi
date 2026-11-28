// C-Think loads native libraries which launch their own console utilities. Merely
// hiding the Electron-spawned Python does not give those utilities a hidden console
// to inherit. Create one hidden console for the service before any library loads.
const hiddenConsoleSupervisor = `import subprocess, sys
startup = subprocess.STARTUPINFO()
startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
startup.wShowWindow = subprocess.SW_HIDE
child = subprocess.Popen(
    [sys.executable, "-s", *sys.argv[1:]],
    stdin=subprocess.DEVNULL, stdout=sys.stdout, stderr=sys.stderr,
    startupinfo=startup, creationflags=subprocess.CREATE_NEW_CONSOLE,
)
sys.exit(child.wait())
`;

export function simpaiLaunchArguments(args: string[], platform: NodeJS.Platform = process.platform): string[] {
  // Keep the selected interpreter, arguments, working directory and import paths.
  // The supervisor stays alive: existing taskkill /T cleanup owns the whole tree.
  return platform === "win32" ? ["-s", "-c", hiddenConsoleSupervisor, ...args] : ["-s", ...args];
}
