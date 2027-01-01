'use strict';
// Build only on the authorized Windows runner. No launcher is executed here.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const unpacked = path.join(dist, 'win-unpacked');
const native = path.join(root, 'native', 'trusted-launch');
const pkg = require('../package.json');
const modules = path.join(root, 'node_modules');
const release = `WWAxis-${pkg.version}`;
const setup = path.join(dist, release + '-setup.exe');
const portable = path.join(dist, release + '-portable.exe');
const latest = path.join(dist, 'latest.yml');
const args = process.argv.slice(2);
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Trusted launch build requires Windows x64');
if (args.length > 1 || (args.length && !['--setup', '--portable'].includes(args[0]))) throw Error('Invalid build target');
for (const [name, version] of [['app-builder-lib','26.18.1'], ['electron-builder','26.18.1'], ['electron','45.7.0'], ['@electron/fuses','1.8.0']]) {
  if (require(path.join(modules, name, 'package.json')).version !== version) throw Error('Unexpected locked package: ' + name);
}
// Keep builds blocked while approval only covers independent administrator actions.
// Elevated external requests remain unverified; G3 inventory does not clear G2.
const neededFuses = {runAsNode:false, enableNodeOptionsEnvironmentVariable:false,
  enableNodeCliInspectArguments:false, enableEmbeddedAsarIntegrityValidation:true, onlyLoadAppFromAsar:true};
for (const [name,value] of Object.entries(neededFuses)) {
  if (pkg.build?.electronFuses?.[name] !== value) throw Error('Missing required Electron fuse: ' + name);
}
if (pkg.build?.win?.requestedExecutionLevel !== 'asInvoker' || pkg.build.win.signAndEditExecutable === false)
  throw Error('Internal Electron must inherit the launcher token');
const admissionReviewed = false;
if (!admissionReviewed) throw Error('Local only: externally supplied elevation requests not cleared');
const wantSetup = args[0] !== '--portable';
const wantPortable = args[0] !== '--setup';
for (const p of [unpacked, ...(wantSetup ? [setup, setup + '.blockmap', latest] : []), ...(wantPortable ? [portable] : [])]) {
  // A stale payload must not be silently reused; normal runner builds use a clean checkout.
  if (fs.existsSync(p)) throw Error('Refusing existing build output: ' + path.basename(p));
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-trusted-build-'));
function run(exe, argv, options = {}) {
  const r = spawnSync(exe, argv, { cwd: root, stdio: 'inherit', windowsHide: true, ...options });
  if (r.error || r.status !== 0) throw Error('Build step failed: ' + path.basename(exe));
}
function capture(exe, argv, options = {}) {
  const r = spawnSync(exe, argv, { cwd: root, encoding: 'utf8', windowsHide: true, ...options });
  if (r.error || r.status !== 0) throw Error('Toolchain identification failed: ' + path.basename(exe));
  return r.stdout;
}
// G3 recorded from one independently authorized, read-only Windows inventory:
// run 53120731774 / job 164495161462. These are installed tool-file identities,
// not a VC Redistributable/runtime version. No fallback to newer tools.
const reviewedToolchain = Object.freeze({
  image: 'win25-vs2026',
  imageVersion: '20261213.340.1',
  vsVersion: '18.13.12503.80',
  component: 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
  componentVersion: '18.13.12501.278',
  msvc: '14.52.37025',
  sdk: '10.0.26100.0',
  tools: Object.freeze({
    cl: Object.freeze({ relative: 'VC/Tools/MSVC/14.52.37025/bin/Hostx64/x64/cl.exe', version: '19.52.37032.0', sha256: 'd8c46a127d398eba987caecda686ec54f8563774535d364a784aaffac7daadee' }),
    link: Object.freeze({ relative: 'VC/Tools/MSVC/14.52.37025/bin/Hostx64/x64/link.exe', version: '14.52.37032.0', sha256: '5aaf9365fabd86eb2a7f3fccd85c835e1453c462a93d44270058ba583414c276' }),
    rc: Object.freeze({ relative: 'bin/10.0.26100.0/x64/rc.exe', version: '10.0.26100.9457', sha256: '9e2ee68da28b3318f50a9f1008d64567a9b402bda384a007a9b71a3f16bd011b' })
  })
});
if (process.env.ImageOS !== reviewedToolchain.image || process.env.ImageVersion !== reviewedToolchain.imageVersion)
  throw Error('Unreviewed Windows runner image');
const vswhere = String.raw`C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe`;
const criteria = ['-version','[18.0,19.0)','-products','*','-requires',reviewedToolchain.component];
function readVsInstances(args) {
  const raw = capture(vswhere,[...args,'-format','json','-utf8']).replace(/^\uFEFF/,'').trim();
  const items = JSON.parse(raw);
  if (!Array.isArray(items)) throw Error('Unverifiable VS instance inventory');
  return items;
}
const candidates = readVsInstances(criteria);
const selected = readVsInstances(['-latest',...criteria,'-include','packages']);
if (selected.length !== 1) throw Error('VS installation selection ambiguous');
const instance = selected[0];
if (!instance.instanceId || candidates.filter(v => v.instanceId === instance.instanceId).length !== 1 ||
    candidates.filter(v => v.installationVersion === instance.installationVersion).length !== 1)
  throw Error('VS installation selection ambiguous or stale');
const installation = instance.installationPath;
const version = instance.installationVersion;
if (!installation || version !== reviewedToolchain.vsVersion) throw Error('Unreviewed VS distribution');
const componentVersions = [...new Set((Array.isArray(instance.packages) ? instance.packages : [])
  .filter(p => p.id === reviewedToolchain.component).map(p => p.version))];
if (componentVersions.length !== 1 || componentVersions[0] !== reviewedToolchain.componentVersion)
  throw Error('Unreviewed or ambiguous installed VC x64 component');
const sdk = reviewedToolchain.sdk;
const sdkRoot = String.raw`C:\Program Files (x86)\Windows Kits\10`;
const msvc = fs.readFileSync(path.join(installation,'VC','Auxiliary','Build','Microsoft.VCToolsVersion.default.txt'),'utf8').trim();
if (msvc !== reviewedToolchain.msvc) throw Error('Unreviewed VS default toolset');
const devCmd = path.join(installation,'Common7','Tools','VsDevCmd.bat');
if (!fs.existsSync(devCmd)) throw Error('No VsDevCmd');
const cmd = path.join(process.env.SystemRoot || String.raw`C:\Windows`,'System32','cmd.exe');
// Only capture environment from local, preinstalled MSVC. Do not print it.
const shellLine = `""${devCmd}" -arch=x64 -host_arch=x64 -winsdk=${sdk} >nul && set"`;
const envText = capture(cmd, ['/d','/s','/c',shellLine], { windowsVerbatimArguments: true });
const env = {};
for (const line of envText.split(/\r?\n/)) {
  const at = line.indexOf('=');
  if (at > 0) env[line.slice(0,at)] = line.slice(at+1);
}
for (const key of Object.keys(env)) if (['CL','_CL_','LINK','_LINK_'].includes(key.toUpperCase())) delete env[key];
if (!env.VCToolsInstallDir || !env.WindowsSdkDir || !env.WindowsSDKVersion) throw Error('MSVC / Windows SDK environment unavailable');
const norm = s => path.resolve(s).toLowerCase();
if (env.VCToolsVersion !== msvc || path.basename(env.WindowsSDKVersion) !== sdk ||
    norm(env.VCToolsInstallDir) !== norm(path.join(installation,'VC','Tools','MSVC',msvc)) ||
    norm(env.WindowsSdkDir) !== norm(sdkRoot))
  throw Error('Developer environment disagrees with reviewed toolchain');
const cl = path.join(env.VCToolsInstallDir,'bin','Hostx64','x64','cl.exe');
const rc = path.join(env.WindowsSdkDir, 'bin', env.WindowsSDKVersion, 'x64', 'rc.exe');
const linker = path.join(path.dirname(cl),'link.exe');
for (const [name, exe, base] of [['cl',cl,installation],['link',linker,installation],['rc',rc,sdkRoot]]) {
  const expected = reviewedToolchain.tools[name];
  if (norm(exe) !== norm(path.join(base,expected.relative)) ||
      !fs.lstatSync(exe).isFile() || norm(fs.realpathSync.native(exe)) !== norm(exe))
    throw Error('Unexpected reviewed tool path: ' + name);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
  const powershell = path.join(path.dirname(cmd),'WindowsPowerShell','v1.0','powershell.exe');
  const fileVersion = capture(powershell,['-NoProfile','-NonInteractive','-Command',
    '$v=[System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:WWAXIS_TOOL_FILE); ' +
    '($v.FileMajorPart,$v.FileMinorPart,$v.FileBuildPart,$v.FilePrivatePart) -join "."'],
    { env: { ...process.env, WWAXIS_TOOL_FILE: exe } }).trim();
  if (fileVersion !== expected.version || digest !== expected.sha256)
    throw Error('Reviewed tool identity drift: ' + name);
  console.log('Trusted build tool', expected.relative, fileVersion, digest);
}
console.log('Reviewed Windows image', reviewedToolchain.image, reviewedToolchain.imageVersion,
  version, reviewedToolchain.component, componentVersions[0], msvc, sdk);
const envPath = Object.keys(env).find(key => key.toUpperCase() === 'PATH');
if (!envPath) throw Error('Developer PATH missing');
env[envPath] = [path.dirname(cl),path.dirname(rc),env[envPath]].join(';');
console.log('Trusted Windows toolchain: VS ' + version + ' / MSVC ' + (env.VCToolsVersion || 'UNKNOWN') + ' / SDK ' + env.WindowsSDKVersion);
const libraries = ['advapi32.lib','shell32.lib','ole32.lib','uuid.lib','bcrypt.lib','crypt32.lib','pathcch.lib','shlwapi.lib','user32.lib','gdi32.lib','comctl32.lib','KtmW32.lib'];
function rcPath(file) { return file.replace(/\\/g,'\\\\').replace(/"/g,'\\"'); }
function compile({ name, entry, sources, output, privilege, payload, extras = [], subsystem = 'WINDOWS' }) {
  const dir = path.join(work,name);
  fs.mkdirSync(dir);
  const mani = path.join(dir,'launcher.manifest');
  const res = path.join(dir,'launcher.res');
  const resource = path.join(dir,'launcher.rc');
  fs.writeFileSync(mani,`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><assemblyIdentity version="${pkg.version}.0" processorArchitecture="amd64" name="WWAxis.${name}" type="win32"/><trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="${privilege}" uiAccess="false"/></requestedPrivileges></security></trustInfo></assembly>`);
  const lines = [`1 24 "${rcPath(mani)}"`, `1 ICON "${rcPath(path.join(root,'assets','brand','icon.ico'))}"`];
  const ver = pkg.version.split('.').join(',') + ',0';
  lines.push(`1 VERSIONINFO
FILEVERSION ${ver}
PRODUCTVERSION ${ver}
FILEFLAGSMASK 0x3fL
FILEFLAGS 0x0L
FILEOS 0x40004L
FILETYPE 0x1L
FILESUBTYPE 0x0L
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904B0"
    BEGIN
      VALUE "FileDescription", "WWAxis ${name}"
      VALUE "FileVersion", "${pkg.version}.0"
      VALUE "ProductName", "WWAxis"
      VALUE "ProductVersion", "${pkg.version}.0"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x0409, 1200
  END
END`);
  if (payload) lines.push(`101 RCDATA "${rcPath(payload)}"`);
  for (const [id, file] of extras) lines.push(`${id} ${id >= 201 && id <= 203 ? "BITMAP" : "RCDATA"} "${rcPath(file)}"`);
  fs.writeFileSync(resource,lines.join('\r\n')+'\r\n');
  run(rc,['/nologo','/fo'+res,resource],{cwd:dir,env});
  const sourcePaths = [entry,...sources].map(p=>path.join(native,p));
  for (const p of sourcePaths) if (!fs.statSync(p).isFile()) throw Error('Expected source missing');
  run(cl,['/nologo','/utf-8','/std:c++17','/EHsc','/MT','/O2','/W4','/DUNICODE','/D_UNICODE','/DWIN32_LEAN_AND_MEAN','/D_WIN32_WINNT=0x0A00','/DWINVER=0x0A00',...sourcePaths,res,'/Fe:'+output,'/link','/Brepro','/INCREMENTAL:NO','/MANIFEST:NO','/SUBSYSTEM:'+subsystem,'/MACHINE:X64','/DYNAMICBASE','/NXCOMPAT','/HIGHENTROPYVA','/DEPENDENTLOADFLAG:0x800',...libraries],{cwd:dir,env});
}
async function main() {
  // --dir is the existing locked app-builder app payload route; no NSIS target is invoked.
  run(process.execPath,[path.join(modules,'electron-builder','cli.js'),'--win','--x64','--dir','--publish','never','--config','tools/cloud-share-build.cjs','--config.electronDist=node_modules/electron/dist']);
  // PublishManager does not emit the updater configuration for a dir-only build.
  const publish = pkg.build.publish;
  if (!Array.isArray(publish) || publish.length !== 1 ||
      publish[0].provider !== 'github' || publish[0].owner !== 'QGPHST' ||
      publish[0].repo !== 'wuthering-waves-axis' || pkg.name !== 'wuthering-waves-axis')
    throw Error('Unexpected update source');
  const { owner, repo, provider } = publish[0];
  const metadata = { owner, repo, provider, updaterCacheDirName: pkg.name + '-updater' };
  const updateFile = path.join(unpacked,'resources','app-update.yml');
  const yaml = require('js-yaml');
  if (!fs.existsSync(updateFile)) fs.writeFileSync(updateFile,yaml.dump(metadata),{flag:'wx'});
  require('node:assert/strict').deepStrictEqual(yaml.load(fs.readFileSync(updateFile,'utf8')), metadata);
  const helpers = path.join(unpacked,'resources','trusted-launch');
  fs.mkdirSync(helpers);
  compile({name:'update-bridge',entry:'update_bridge.cpp',sources:['secure_store.cpp'],output:path.join(helpers,'wwaxis-update-bridge.exe'),privilege:'asInvoker',subsystem:'CONSOLE'});
  const payload = path.join(work,'app-payload.bin');
  run(process.execPath,[path.join(root,'tools','pack-trusted-payload.cjs'),unpacked,payload]);
  const uninstaller = path.join(work,'Uninstall-WWAxis.exe');
  const installedLaunch = path.join(work,'InstalledLaunch.exe');
  const installedDispatch = path.join(work,'WWAxisStart.exe');
  if (wantSetup) {
    compile({name:'uninstaller',entry:'uninstall.cpp',sources:['install_registration.cpp','secure_store.cpp'],output:uninstaller,privilege:'requireAdministrator'});
    compile({name:'installed-launch',entry:'installed_launch.cpp',sources:['secure_store.cpp'],output:installedLaunch,privilege:'requireAdministrator'});
    compile({name:'installed-dispatch',entry:'installed_dispatch.cpp',sources:['secure_store.cpp','install_registration.cpp'],output:installedDispatch,privilege:'requireAdministrator'});
    const art = path.join(root,'build','installer','assets');
    const extras = [[102,uninstaller],[103,installedLaunch],[104,installedDispatch],[201,path.join(art,'bg-setup.bmp')],[202,path.join(art,'bg-progress.bmp')],[203,path.join(art,'bg-finish.bmp')]];
    compile({name:'installer',entry:'installer.cpp',sources:['payload.cpp','install_registration.cpp','secure_store.cpp'],output:setup,privilege:'requireAdministrator',payload,extras});
  }
  if (wantPortable) compile({name:'portable',entry:'portable.cpp',sources:['payload.cpp','secure_store.cpp'],output:portable,privilege:'requireAdministrator',payload});
  if (wantSetup) {
    // Use exact lock-resolved app-builder implementation (same gzip v2 format).
    const { buildBlockMap } = require(path.join(modules,'app-builder-lib','out','targets','blockmap','blockmap.js'));
    const info = await buildBlockMap(setup,'gzip',setup+'.blockmap');
    const size = fs.statSync(setup).size;
    const hash = crypto.createHash('sha512');
    for await (const chunk of fs.createReadStream(setup)) hash.update(chunk);
    const sha512 = hash.digest('base64');
    if (size !== info.size || sha512 !== info.sha512) throw Error('Blockmap metadata differs from actual final setup');
    const file = path.basename(setup);
    const doc = {version:pkg.version,files:[{url:file,sha512,size}],path:file,sha512,releaseDate:new Date().toISOString()};
    fs.writeFileSync(latest,require('js-yaml').dump(doc),{flag:'wx'});
  }
  // Only parse real images and payloads statically. No EXE is launched.
  const pyArgs = [path.join(root,'tools','verify-trusted-artifacts.py'),'--unpacked',unpacked];
  if (wantSetup) pyArgs.push('--setup',setup,'--uninstaller',uninstaller,'--installed-launch',installedLaunch,'--installed-dispatch',installedDispatch,'--assets',path.join(root,'build','installer','assets'));
  if (wantPortable) pyArgs.push('--portable',portable);
  run('python',pyArgs);
  console.log('Trusted artifact mapping complete; ACL and runtime identity not proved by this build.');
}
main().catch(err=>{ console.error(err.message); process.exitCode=1; });
