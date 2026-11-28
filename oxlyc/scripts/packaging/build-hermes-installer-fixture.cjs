const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');

const project = path.resolve(__dirname, '../..');
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const quoted = value => '"' + value.replaceAll('$', '$$').replaceAll('"', '$\\"') + '"';
function findFile(folder, name, depth = 3) {
  if (!fs.existsSync(folder)) return undefined;
  const direct = path.join(folder, name);
  if (fs.existsSync(direct)) return direct;
  if (depth <= 0) return undefined;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const found = findFile(path.join(folder, entry.name), name, depth - 1);
    if (found) return found;
  }
}

function buildFixture(output, appId = 'com.oxlyc.app', options = {}) {
  if (process.platform !== 'win32') throw new Error('The real NSIS fixture requires Windows');
  output = path.resolve(output);
  fs.mkdirSync(output, { recursive: true });
  const cache = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), 'electron-builder/Cache');
  const compiler = process.env.DOPI_MAKENSIS || findFile(path.join(cache, 'nsis-3.0.4.1'), 'makensis.exe');
  if (!compiler || !fs.statSync(compiler).isFile()) throw new Error('NSIS 3.0.4.1 compiler not found');
  const plugins = findFile(path.join(cache, 'nsis-resources-3.4.1'), 'StdUtils.dll');
  if (!plugins) throw new Error('NSIS StdUtils resources not found');
  const unicodePlugins = path.join(path.dirname(path.dirname(plugins)), 'x86-unicode');
  const fromApp = createRequire(path.join(project, 'package.json'));
  const fromBuilder = createRequire(fromApp.resolve('electron-builder'));
  const builder = path.dirname(fromBuilder.resolve('app-builder-lib/package.json'));
  const stdUtils = path.join(builder, 'templates/nsis/include/StdUtils.nsh');
  const include = options.include || path.join(project, 'build/hermes-runtime.nsh');
  const exe = path.join(output, 'DOPI-Hermes-Storage-Fixture.exe');
  const script = path.join(output, 'fixture.nsi');
  if (fs.existsSync(exe)) throw new Error('Preserve existing fixture output: ' + exe);
  const source = `Unicode true
Name "DOPI Hermes Storage Acceptance"
OutFile ${quoted(exe)}
RequestExecutionLevel user
InstallDir "$TEMP\\DOPI Hermes Storage Acceptance"
ShowInstDetails show
ShowUninstDetails show
!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!addplugindir /x86-unicode ${quoted(unicodePlugins)}
!include ${quoted(stdUtils)}
!define APP_ID ${quoted(appId)}
!macro _isUpdated _a _b _t _f
  \${StdUtils.TestParameter} $R9 "updated"
  StrCmp "$R9" "true" \u0060\${_t}\u0060 \u0060\${_f}\u0060
!macroend
!define isUpdated \u0060"" isUpdated ""\u0060
!include ${quoted(include)}
!define BUILD_UNINSTALLER
!include ${quoted(include)}
!undef BUILD_UNINSTALLER
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!ifmacrodef customUnInstallSection
  !define MUI_COMPONENTSPAGE_NODESC
  !insertmacro MUI_UNPAGE_COMPONENTS
!endif
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "install"
  SetOutPath "$INSTDIR"
  FileOpen $0 "$INSTDIR\\fixture-program.txt" w
  FileWrite $0 "Isolated NSIS fixture. No registry, user data or network access."
  FileClose $0
  WriteUninstaller "$INSTDIR\\Uninstall DOPI Fixture.exe"
  !ifmacrodef customInstall
    !insertmacro customInstall
  !endif
SectionEnd

Section "un.DOPI Fixture 程序"
  SectionIn RO
  Delete "$INSTDIR\\fixture-program.txt"
  Delete "$INSTDIR\\Uninstall DOPI Fixture.exe"
  SetOutPath "$TEMP"
  RMDir "$INSTDIR"
SectionEnd
!ifmacrodef customUnInstallSection
  !insertmacro customUnInstallSection
!endif
Function un.onInit
  !ifmacrodef customUnInit
    !insertmacro customUnInit
  !endif
FunctionEnd
!ifdef DOPI_HERMES_SUPPORTED_ID
Function un.onUninstSuccess
  WriteINIStr "$EXEDIR\\fixture-uninstall-result.ini" "result" "safety" "$DopiHermesSafety"
  WriteINIStr "$EXEDIR\\fixture-uninstall-result.ini" "result" "installDir" "$DopiHermesInstallDir"
  WriteINIStr "$EXEDIR\\fixture-uninstall-result.ini" "result" "runtimeRoot" "$DopiHermesRoot"
FunctionEnd
!endif
`;
  fs.writeFileSync(script, source, 'utf8');
  const built = spawnSync(compiler, ['/V3', '/WX', '/INPUTCHARSET', 'UTF8', script],
    { encoding: 'utf8', windowsHide: true, timeout: 120_000, env: { ...process.env, NSISDIR: path.dirname(compiler) } });
  fs.writeFileSync(path.join(output, 'compile.log'), (built.stdout || '') + (built.stderr || ''), 'utf8');
  if (built.error) throw built.error;
  if (built.status !== 0) throw new Error('NSIS fixture compilation failed: ' + built.status + '\n' + built.stdout + built.stderr);
  const manifest = {
    schema: 'dopi-hermes-installer-fixture/v1', builtAt: new Date().toISOString(), appId,
    title: 'DOPI Hermes Storage Acceptance', installer: exe, installerSha256: sha256(exe),
    uninstallerName: 'Uninstall DOPI Fixture.exe', include, includeSha256: sha256(include),
    script, scriptSha256: sha256(script), compiler, compilerSha256: sha256(compiler),
    registryWrites: false, networkAccess: false, defaultCheckboxSelected: ['com.oxlyc.app', 'com.oxlyc.v8'].includes(appId),
    uninstallPages: ['com.oxlyc.app', 'com.oxlyc.v8'].includes(appId) ? ['components', 'instfiles', 'finish'] : ['instfiles', 'finish'],
    componentControl: { className: 'SysTreeView32', nativeControlId: 1032, runtimeSectionIndex: 1,
      runtimeSectionText: '同时删除 Hermes 运行环境' },
    invocation: 'Installer: /S /D=<absolute install directory> (D must be last and unquoted). Uninstaller: /S [--updated] _?=<absolute install directory> (last and unquoted).',
  };
  fs.writeFileSync(path.join(output, 'fixture-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

module.exports = { buildFixture };
if (require.main === module) {
  if (!process.argv[2]) throw new Error('Supply a new isolated fixture output directory');
  console.log(JSON.stringify(buildFixture(process.argv[2], process.argv[3])));
}
