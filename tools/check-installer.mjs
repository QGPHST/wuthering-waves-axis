#!/usr/bin/env node
/* ============================================================
 * 安装器专项静态检查（无打包、无安装副作用）
 *
 *   npm run test:installer
 *
 * 覆盖: package.json 入口、NSIS 素材可达性与尺寸、页面顺序与钩子、
 *       快捷方式开关、真实进度（无写死进度）、定时回调安全约束、
 *       预览脚本无安装副作用、公开发行安装资源完整性。
 *       内部交接文档不属于安装器功能依赖，不在本检查范围。
 * 说明: 通用 lint / 单测无法证明 NSIS 实际运行；真实安装验证见交接文档 H2。
 * ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const passes = [];

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function exists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

function check(name, condition, detail = '') {
  if (condition) {
    passes.push(name);
  } else {
    failures.push(detail ? `${name}: ${detail}` : name);
  }
}

function readBmpHeader(rel) {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  if (buf.length < 54 || buf[0] !== 0x42 || buf[1] !== 0x4D) return null;
  return {
    size: buf.length,
    width: buf.readInt32LE(18),
    height: Math.abs(buf.readInt32LE(22)),
    bpp: buf.readUInt16LE(28),
    offset: buf.readUInt32LE(10)
  };
}

const pkg = JSON.parse(read('package.json'));
const nsis = pkg.build?.nsis ?? {};
const filesGlob = pkg.build?.files ?? [];

// ---------- 1. package.json 入口 ----------
check('普通便携版/安装版不携带编译检查 helper', !filesGlob.some(g => /native|recording-helper/i.test(g)) &&
  !(pkg.build?.extraResources ?? []).some(g => /native\/recording-helper|recording-helper/i.test(JSON.stringify(g))));
check('普通发行不会启用录制提权', /enabled:\s*false/.test(read('desktop/recording-helper-transport.js')));
check('普通原生构建不含发行身份 pin', ['ParentExeSha256','ParentAsarSha256','GameExeSha256'].every(name =>
  read('native/recording-helper/Program.cs').includes(name + ' = "";')));
check('普通 Electron 不要求管理员权限', !['requireAdministrator','highestAvailable'].includes(pkg.build?.win?.requestedExecutionLevel));

const lock = JSON.parse(read('package-lock.json'));
check('稳定版号与锁文件一致', /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(pkg.version) &&
  pkg.version === lock.version && lock.packages?.['']?.version === pkg.version, `实际 ${pkg.version}`);
check('保留 Windows 版本资源和品牌图标', pkg.build?.win?.signAndEditExecutable !== false &&
  pkg.build?.win?.icon === 'assets/brand/icon.ico' && exists(pkg.build.win.icon));
check('dist 仍为 x64 portable', /electron-builder\s+--win\s+portable/.test(pkg.scripts?.dist ?? ''), pkg.scripts?.dist);
check('dist:setup 仍为 NSIS', /electron-builder\s+--win\s+nsis/.test(pkg.scripts?.['dist:setup'] ?? ''), pkg.scripts?.['dist:setup']);
check('portable 产物名未变', pkg.build?.portable?.artifactName === 'WWAxis-${version}-portable.exe', pkg.build?.portable?.artifactName);
check('nsis 产物名未变', nsis.artifactName === 'WWAxis-${version}-setup.exe', nsis.artifactName);
check('nsis oneClick=false', nsis.oneClick === false);
check('nsis allowToChangeInstallationDirectory=true', nsis.allowToChangeInstallationDirectory === true);
check('nsis.include 指向 installer/installer.nsh', nsis.include === 'installer/installer.nsh', String(nsis.include));
check('build/installer/installer.nsh 存在', exists('build/installer/installer.nsh'));
check('build/installer/preview.nsi 存在', exists('build/installer/preview.nsi'));
check('tools/build-installer-art.cjs 存在', exists('tools/build-installer-art.cjs'));
check('scripts.test:installer 存在', typeof pkg.scripts?.['test:installer'] === 'string');
check('scripts.installer:art 存在', typeof pkg.scripts?.['installer:art'] === 'string');
check('安装器素材未进入应用 files 通配', !filesGlob.some((g) => String(g).startsWith('build/') || String(g).includes('installer')), JSON.stringify(filesGlob));
check('安装器素材未放在 assets/ 下', !exists('assets/installer') && !exists('assets/installer-federation'));

// ---------- 2. 素材与尺寸 ----------
const bgNames = ['bg-setup.bmp', 'bg-progress.bmp', 'bg-finish.bmp'];
const btnScales = ['050', '055', '060', '065', '070', '075', '080', '085', '090', '095', '100'];
let assetBytes = 0;
for (const name of bgNames) {
  const rel = `build/installer/assets/${name}`;
  const info = exists(rel) ? readBmpHeader(rel) : null;
  check(`${name} 为 1024x576 24bit BMP`, !!info && info.width === 1024 && info.height === 576 && info.bpp === 24, info ? `${info.width}x${info.height} ${info.bpp}bpp` : '缺失或非法 BMP');
  if (info) assetBytes += info.size;
}
for (const scale of btnScales) {
  const rel = `build/installer/assets/btn-${scale}.bmp`;
  const info = exists(rel) ? readBmpHeader(rel) : null;
  const pct = Number(scale);
  const expW = Math.round((349 * pct) / 100);
  const expH = Math.round((53 * pct) / 100);
  check(`btn-${scale}.bmp 为 ${expW}x${expH} 24bit BMP`, !!info && info.width === expW && info.height === expH && info.bpp === 24, info ? `${info.width}x${info.height} ${info.bpp}bpp` : '缺失或非法 BMP');
  if (info) assetBytes += info.size;
}

// ---------- 3. 安装器脚本结构 ----------
const nsh = read('build/installer/installer.nsh');
const preview = read('build/installer/preview.nsi');
const art = read('tools/build-installer-art.cjs');

check('installer.nsh 带 include guard 与卸载器保护', nsh.includes('!ifndef FEDERATION_INSTALLER_NSH') && nsh.includes('!ifndef BUILD_UNINSTALLER'));
check('UAC 与计时器函数在插件目录就绪后编译', /!macro customHeader\s[\s\S]*?Function FedElevate[\s\S]*?Function FedInstShow[\s\S]*?!macroend\s+!ifdef FEDERATION_PREVIEW\s+!insertmacro customHeader/.test(nsh));
check('installer.nsh 启用 AutoCloseWindow', /^\s*AutoCloseWindow true\s*$/m.test(nsh));
check('installer.nsh 引入 UAC.nsh 与 StrContains.nsh', nsh.includes('!include "UAC.nsh"') && nsh.includes('!include "StrContains.nsh"'));
check('省略模板目录页并保留目录规范化', nsh.includes('!undef allowToChangeInstallationDirectory') && nsh.includes('${StrContains} $0 "${APP_FILENAME}" $INSTDIR'));
check('安装范围页通过 customInstallmode 跳过', nsh.includes('!macro customInstallmode') && nsh.includes('$isForceMachineInstall') && nsh.includes('$isForceCurrentInstall'));
check('未插入模板目录页 / 安装范围页', !/!insertmacro\s+MUI_PAGE_DIRECTORY/.test(nsh) && !/!insertmacro\s+PAGE_INSTALL_MODE/.test(nsh));
check('自定义设置页与完成页钩子存在', nsh.includes('!macro customPageAfterChangeDir') && nsh.includes('Page custom FedSetupCreate FedSetupLeave') && nsh.includes('!macro customFinishPage') && nsh.includes('Page custom FedFinishCreate FedFinishLeave'));
check('自定义页面函数完整', ['FedSetupCreate', 'FedSetupLeave', 'FedInstShow', 'FedInstLeave', 'FedFinishCreate', 'FedFinishLeave', 'FedInstTick'].every((fn) => new RegExp(`Function ${fn}\\b`).test(nsh)));
check('设置页与完成页均调用 FedScaleLayout', (nsh.match(/Call FedScaleLayout/g) ?? []).length >= 3);
check('升级跳过设置页', /Function FedSetupCreate[\s\S]*?\$\{If\} \$\{isUpdated\}[\s\S]*?Abort/.test(nsh));
check('提权内层实例沿用外层选择', nsh.includes('wwaxis-fed-setup.tmp') && nsh.includes('UAC_IsInnerInstance'));
check('安装节恢复详情输出（真实记录）', nsh.includes('!macro customUnInstallCheck') && nsh.includes('SetDetailsPrint both'));
check('解压完成与安装完成记录真实阶段', nsh.includes('!macro customFiles_x64') && /!macro customInstall[\s\S]*?DetailPrint/.test(nsh));
check('快捷方式钩子在创建前生效', nsh.includes('!macroundef _isNoDesktopShortcut') && nsh.includes('StrCmp "$fedNoDesktopShortcut" "1" `${_t}` `${_f}`'));
check('快捷方式取消不通过删除已有快捷方式模拟', !/Delete\s+"?\$DESKTOP/i.test(nsh) && !/Delete\s+"?\$newDesktopLink/i.test(nsh));
check('保留静默 / 更新启动语义', nsh.includes('--updated') && nsh.includes('ExecShellAsUser') && nsh.includes('isUpdated'));
check('完成页包含队列点击保护', nsh.includes('$fedFinishTick') && nsh.includes('IntOp $R0 $R0 - $fedFinishTick'));

// 真实进度：不得写死进度 / 不发送 PBM_SETPOS
check('安装器脚本不发送 PBM_SETPOS / 不写死进度', !/0x0402/.test(nsh) && !/0x0406/.test(nsh));
// Native 1004 can be written by multiple installation mechanisms, so an
// arbitrary position does not establish a reliable global completion ratio.
// Keep the real control and report only the known phase.
const phaseTick = nsh.match(/Function FedInstTick\s([\s\S]*?)FunctionEnd/)?.[1] ?? '';
const phaseShow = nsh.match(/Function FedInstShow\s([\s\S]*?)FunctionEnd/)?.[1] ?? '';
const phaseLeave = nsh.match(/Function FedInstLeave\s([\s\S]*?)FunctionEnd/)?.[1] ?? '';
const fileHook = nsh.match(/!macro customFiles_x64\s([\s\S]*?)!macroend/)?.[1] ?? '';
const finishPage = nsh.match(/Function FedFinishCreate\s([\s\S]*?)FunctionEnd/)?.[1] ?? '';
const linesOf = body => body.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith(';'));
const containsLine = (body, line) => linesOf(body).includes(line);
const count = (body, pattern) => (body.match(pattern) ?? []).length;
check('没有可信整体百分比时原生1004保留且不由回调读取猜算',
  !/\b(?:0x040[789]|PBM_GETPOS|PBM_GETRANGE)\b/.test(phaseTick) &&
  !/\bIntOp\b/.test(phaseTick) &&
  !/(?:IntOp|SendMessage)\s+\$fedInstProgress\s+(?:0x040[23657A]|[0-9]+)\b/i.test(nsh));
check('活动页标题明确非总进度，阶段文案中英文齐备',
  containsLine(phaseShow, '!insertmacro FED_TEXT $fedTmpText "安装活动（非总进度）" "Activity (not total)"') &&
  containsLine(phaseShow, '!insertmacro FED_TEXT $fedTextActive "进行中" "Active"') &&
  containsLine(phaseShow, '!insertmacro FED_TEXT $fedTextFinal "收尾" "Final"') &&
  containsLine(phaseShow, 'StrCpy $fedTmpText $fedTextActive') &&
  !/"[^"\r\n]*\d+%[^"\r\n]*"/.test(phaseShow + '\n' + phaseTick));
check('原生活动只做样式与裁剪，状态保留模板的真实事件输出',
  phaseShow.includes('GetDlgItem $fedInstProgress $fedInstDialog 1004') &&
  phaseShow.includes('SetWindowRgn(p $fedInstProgress') &&
  phaseShow.includes('GetDlgItem $fedInstStatus $fedInstDialog 1006') &&
  phaseShow.includes('GetDlgItem $fedInstLog $fedInstDialog 1016') &&
  !/\bSendMessage\s+\$fedInstStatus\b/.test(phaseTick));
check('收尾阶段只从模板解包返回后的文件钩子产生',
  count(nsh, /^\s*StrCpy \$fedInstPhase "finalizing"\s*$/gm) === 1 &&
  containsLine(fileHook, 'StrCpy $fedInstPhase "finalizing"') &&
  containsLine(fileHook, 'DetailPrint "$fedTmpText"') &&
  count(nsh, /^\s*StrCpy \$fedInstPhase\b/gm) === 3 &&
  [phaseShow, phaseLeave].every(body => count(body, /^\s*StrCpy \$fedInstPhase\b/gm) === 1));
check('4206动态文本使用专属不透明背景及保留布局',
  /CreateWindowExW\(i 0, w "Static", w "\$fedTmpText", i 0x54000202,[^\r\n]*?i 4206, p 0, p 0\) p\.R9'[\r\n]+\s*StrCpy \$fedPct \$R9[\r\n]+\s*SetCtlColors \$fedPct 0x88F2EC 0x0E163A/.test(phaseShow) &&
  containsLine(phaseShow, '!insertmacro FED_SCALE4 900 193 73 27') &&
  containsLine(phaseShow, '!insertmacro FED_APPLY_FONT $fedPct $fedFontPct') &&
  /!insertmacro FED_FONT \$fedFontPct "Consolas" 18 700/.test(nsh) &&
  !/SetCtlColors\s+\$fedPct[^\r\n]*transparent/i.test(nsh));
check('无未经证明的百分比，包括100%；既有完成页和启动入口不被活动阶段调用',
  !linesOf(nsh).some(line => /"[^"\r\n]*\d+%[^"\r\n]*"/.test(line)) &&
  containsLine(finishPage, '!insertmacro FED_TEXT $fedTmpText "安装完成" "Installation Complete"') &&
  containsLine(finishPage, '!insertmacro FED_TEXT $fedTmpText "准备就绪，开始编排你的第一条轴。" "Ready to plan your first rotation."') &&
  !/(?:\bCall|\bGoto)\s+FedFinishCreate\b/.test(phaseTick + '\n' + phaseShow + '\n' + fileHook) &&
  !/\b(?:Quit|Abort|SetErrorLevel)\b/.test(fileHook) &&
  /!macro customFinishPage\s+Page custom FedFinishCreate FedFinishLeave\s+!macroend/.test(nsh));
check('入页重置活动状态，离页销毁定时器并清理，不留下回调状态',
  ['StrCpy $fedInstPhase "active"', 'StrCpy $fedInstPhaseShown "active"'].every(line => containsLine(phaseShow, line)) &&
  ['StrCpy $fedInstPhase ""', 'StrCpy $fedInstPhaseShown ""'].every(line => containsLine(phaseLeave, line)) &&
  containsLine(phaseShow, '${StdUtils.TimerCreate} $fedTimerId FedInstTick 100') &&
  /\${StdUtils\.TimerDestroy\} \$fedTmpText \$fedTimerId[\r\n]+\s*StrCpy \$fedTimerId ""/.test(phaseLeave) &&
  /!define MUI_PAGE_CUSTOMFUNCTION_LEAVE FedInstLeave/.test(nsh));

// Interpret only the actual phase branch with synthetic WM_SETTEXT outcomes.
// This tests phase transition/dedup/retry control flow, not NSIS rendering.
function probeStage(phase, shown, writeResult) {
  const lines = linesOf(phaseTick.split('fed_tick_phase:')[1] ?? '');
  const labels = new Map(lines.flatMap((line, index) => line.endsWith(':') ? [[line.slice(0, -1), index]] : []));
  const vars = new Map([['$fedInstPhase', phase], ['$fedInstPhaseShown', shown], ['$fedTextFinal', 'Final']]);
  const value = token => token?.startsWith('$') ? vars.get(token) : token?.replace(/^"|"$/g, '');
  let writes = 0, pc = 0;
  for (let limit = 0; limit < 25 && pc < lines.length; limit++, pc++) {
    const line = lines[pc];
    if (line.endsWith(':')) continue;
    if (line === 'Return') return [writes, vars.get('$fedInstPhaseShown')];
    const [op, a, b, yes, no] = line.split(/\s+/);
    if (op === 'StrCmp') {
      const target = value(a) === value(b) ? yes : no;
      if (!target || target === '0') continue;
      if (!labels.has(target)) throw Error('unexpected branch');
      pc = labels.get(target) - 1;
    } else if (op === 'StrCpy') {
      vars.set(a, value(b));
    } else if (line === 'SendMessage $fedPct ${WM_SETTEXT} 0 "STR:$fedTickText" $fedTickState') {
      if (vars.get('$fedTickText') !== 'Final') throw Error('unexpected label text');
      writes++;
      vars.set('$fedTickState', String(writeResult));
    } else {
      throw Error('unexpected instruction: ' + line);
    }
  }
  throw Error('callback failed to return');
}
for (const [label, phase, shown, result, expected] of [
  ['初始活动不重绘', 'active', 'active', 1, [0, 'active']],
  ['真实阶段转换', 'finalizing', 'active', 1, [1, 'finalizing']],
  ['转换消息失败保留先前状态', 'finalizing', 'active', 0, [1, 'active']],
  ['已显示收尾不重绘', 'finalizing', 'finalizing', 1, [0, 'finalizing']],
  ['未知阶段不误显示收尾', 'unknown', 'active', 1, [0, 'active']],
  ['离页状态不写入', '', '', 1, [0, '']]
]) {
  let actual; let ok = false;
  try { actual = probeStage(phase, shown, result); ok = JSON.stringify(actual) === JSON.stringify(expected); }
  catch (error) { actual = error.message; }
  check('真实阶段回调：' + label, ok, '实际 ' + JSON.stringify(actual) + '，期望 ' + JSON.stringify(expected));
}
check('进度页复用原生 instfiles 控件 1004/1006/1016', ['1004', '1006', '1016'].every((id) => nsh.includes(`GetDlgItem $fedInst${id === '1004' ? 'Progress' : id === '1006' ? 'Status' : 'Log'} $fedInstDialog ${id}`)));
check('详情列表默认收起且可由原生复选框切换', nsh.includes('ShowWindow(p $fedInstLog, i 0)') && nsh.includes('BM_GETCHECK') && nsh.includes('0x54011F83'));

// 原生排版与视觉回归。图像尺寸由上面的 BMP 头校验，文字在运行时绘制。
check('按钮覆盖全部缩放档且均随安装器提取', btnScales.every((scale) => nsh.includes(`File /oname=fed-btn-${scale}.bmp`)));
check('背景位图随客户区缩放', (nsh.match(/LoadImageW\(.*\$fedBgFile.*i \$fedW, i \$fedH/g) ?? []).length === 2);
check('字高匹配设计稿逻辑像素，版本与路径使用等宽字体', nsh.includes('IntOp $R0 0 - $R0') && nsh.includes('CreateFontW(i $R0') && ['Version', 'Path'].every((key) => nsh.includes(`FED_FONT $fedFont${key} "Consolas"`)));
check('浅色勾选文字覆盖系统主题', ['$fedChk', '$fedRunCheck'].every((key) => nsh.includes(`SetWindowTheme(p ${key}, w "", w "")`) && nsh.includes(`SetCtlColors ${key} 0xF3F6FF`)));
check('三页共用实时文字位图且无叠放标签', nsh.includes('DrawTextW') && !nsh.includes('$fedOverlay') && (nsh.match(/!insertmacro FED_PRIMARY_BUTTON/g) ?? []).length === 2);
check('窄窗三页均使用短步骤名', (nsh.match(/FED_STEP_TEXT "安装中" "Installing" "Install"/g) ?? []).length === 2 && (nsh.match(/FED_STEP_TEXT "完成" "Finish" "Done"/g) ?? []).length === 2);
check('40 段裁剪只应用到原生进度条', nsh.includes('$R5 < 40') && nsh.includes('SetWindowRgn(p $fedInstProgress'));
check('斜角背景取自主按钮所在区域', art.includes('drawImage(bg, 624, 410, 349, 53'));
check('设置页仅在路径变化时补充最终位置', nsh.includes('$fedTmpPath != $fedNormPath'));

// FedInstTick 安全约束：只用内置指令与私有变量，不碰寄存器 / 栈 / 插件
const tickMatch = nsh.match(/Function FedInstTick([\s\S]*?)FunctionEnd/);
const tickBody = tickMatch ? tickMatch[1] : '';
check('FedInstTick 函数存在', !!tickMatch);
check('详情切换同步文字与位图', ['Show', 'Hide'].every((state) => tickBody.includes(`STR:$fedText${state}`) && tickBody.includes(`0x00F7 0 $fed${state}Bmp`)));
check('FedInstTick 不使用通用寄存器', !/\$(?:[0-9]|R[0-9])\b/.test(tickBody), tickBody.match(/\$(?:[0-9]|R[0-9])\b/)?.[0] ?? '');
check('FedInstTick 不使用栈 / 插件 / 回调 / LogicLib', !/System::Call|!insertmacro|\$\{(?:If|Else|EndIf|Switch|Case|EndSwitch|For|Next|Do|Loop)\b|Push\b|Pop\b|Call\b|DetailPrint/.test(tickBody));

// 调试残留
check('installer.nsh 无调试日志残留', !nsh.includes('fed-debug.log') && !nsh.includes('FileWrite $9 "btn='));
check('preview.nsi 无调试日志残留', !preview.includes('fed-debug.log'));

// ---------- 4. 预览脚本 ----------
check('preview.nsi 标记 FEDERATION_PREVIEW', preview.includes('!define FEDERATION_PREVIEW'));
check('preview.nsi 页面顺序 设置 -> instfiles -> 完成', /Page custom FedSetupCreate FedSetupLeave[\s\S]*?!insertmacro MUI_PAGE_INSTFILES[\s\S]*?Page custom FedFinishCreate FedFinishLeave/.test(preview));
check('preview.nsi 复用 installer.nsh', preview.includes('installer.nsh'));
const previewSection = preview.match(/Section([\s\S]*?)SectionEnd/)?.[1] ?? '';
check('preview.nsi 安装节无安装副作用', previewSection.length > 0 && !/CreateShortCut|WriteRegStr|WriteRegDWORD|Delete\b|RMDir|CreateDirectory|ExecWait|ExecShell|CopyFiles|File\s+\/oname=app/i.test(previewSection));
check('preview.nsi 模拟进度仅用于预览', previewSection.includes('0x0402') && previewSection.includes('仅用于界面预览'));

// ---------- 5. 素材生成脚本 ----------
for (const asset of ['federation-skyrail-v2.png', 'new-federation-emblem.png', 'jinhsi.png', 'cartethyia.png', 'aemeath.png', 'xin.png']) {
  check(`build-installer-art.cjs 引用 ${asset}`, art.includes(asset));
}
check('build-installer-art.cjs 使用品牌 logo', art.includes('logo-transparent.svg'));
check('build-installer-art.cjs 输出到 build/installer/assets', art.includes('installer') && art.includes('assets'));

// ---------- 6. 公开发行安装资源 ----------
// 安装器功能与公开发行资源不应依赖 docs/ 下的内部交接资料。
const extraResources = Array.isArray(pkg.build?.extraResources) ? pkg.build.extraResources : [];
const extraStrings = extraResources.filter(item => typeof item === 'string');
const includeTarget = typeof nsis.include === 'string' ? path.join('build', nsis.include) : '';
check('NSIS include 目标按构建资源目录解析后存在', !!includeTarget && exists(includeTarget), includeTarget);
check('安装器携带公开许可证文件',
  ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'].every(file => extraStrings.includes(file) && exists(file)),
  extraStrings.join(', '));
const gamepadResources = extraResources.find(item => item && typeof item === 'object' && item.from === 'build/gamepad');
check('安装器携带手柄运行库、许可与过滤清单',
  !!gamepadResources &&
  Array.isArray(gamepadResources.filter) &&
  gamepadResources.filter.includes('SDL3.dll') &&
  gamepadResources.filter.some(item => /LICENSE/i.test(item)) &&
  exists('build/gamepad/SDL3.dll') &&
  fs.readdirSync(path.join(ROOT, 'build', 'gamepad')).some(name => /-LICENSE\.txt$/i.test(name)));
const exampleResources = extraResources.find(item => item && typeof item === 'object' && item.from === 'examples/release/1.1.0');
check('安装器携带发行教学轴与清单',
  !!exampleResources &&
  Array.isArray(exampleResources.filter) &&
  exampleResources.filter.includes('manifest.json') &&
  exists('examples/release/1.1.0/manifest.json'));
check('安装器构建配置不依赖 docs 内部资料', !JSON.stringify(pkg.build ?? {}).includes('docs/'));

// ---------- 输出 ----------
const totalAssets = bgNames.length + btnScales.length;
console.log(`安装器专项检查: 通过 ${passes.length} 项, 失败 ${failures.length} 项`);
console.log(`安装器素材: ${totalAssets} 个 BMP, 合计 ${(assetBytes / 1024 / 1024).toFixed(2)} MB (${assetBytes} 字节)`);
if (failures.length) {
  console.error('失败项:');
  for (const f of failures) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log('✓ 全部通过');
