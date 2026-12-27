/* ============================================================
 * WWAxis 安装器原生预览（仅用于无安装副作用的界面验证）
 *
 * 用法（在仓库根目录，makensis 来自 electron-builder 缓存或已安装的 NSIS）:
 *   makensis -INPUTCHARSET UTF8 /DPREVIEW_EN=0 build/installer/preview.nsi
 *   makensis -INPUTCHARSET UTF8 /DPREVIEW_EN=1 build/installer/preview.nsi
 *
 * 可选：/DPREVIEW_STDUTILS_DIR=<electron-builder 的 nsis-resources 插件目录>
 *       启用真实的 StdUtils 定时回调（进度页百分比与“查看详情”切换）；
 *       未提供时定时器为空实现，页面仍可正常走完三页流程。
 * 可选：/DPREVIEW_SCALE=80 强制预览指定窗口缩放档位（50 到 100，步长 5）
 * 可选：/DPREVIEW_OUT=<输出 exe 路径>
 *
 * 说明: 复用 build/installer/installer.nsh 中的真实页面函数与资源；
 *       安装节只写入临时 DetailPrint 并用模拟进度位置（68%）截图，
 *       不写文件、不建快捷方式、不改注册表，也不进入正式构建流程。
 * ============================================================ */

Unicode true
!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"

!define FEDERATION_PREVIEW
!define VERSION "1.1.0"
!define APP_FILENAME "WWAxis"
!define APP_EXECUTABLE_FILENAME "WWAxis.exe"

!ifndef PREVIEW_EN
  !define PREVIEW_EN 0
!endif

!ifndef PREVIEW_OUT
  !define PREVIEW_OUT "${__FILEDIR__}\preview-${PREVIEW_EN}.exe"
!endif

Name "WWAxis"
!define MUI_ICON "${__FILEDIR__}\..\..\assets\brand\icon.ico"
OutFile "${PREVIEW_OUT}"
RequestExecutionLevel user

; 预览用 flag 测试宏（真实构建由 electron-builder flags 提供）
!macro _FakeTestParam out name
  StrCpy ${out} "false"
!macroend
!define StdUtils.TestParameter `!insertmacro _FakeTestParam `
!macro _isUpdated _a _b _t _f
  StrCmp "" "true" `${_t}` `${_f}`
!macroend
!define isUpdated `"" isUpdated ""`
!macro _isNoDesktopShortcut _a _b _t _f
  StrCmp "$fedNoDesktopShortcut" "1" `${_t}` `${_f}`
!macroend
!define isNoDesktopShortcut `"" isNoDesktopShortcut ""`

; 预览用 StdUtils 定时器宏（与模板 include/StdUtils.nsh 中的定义一致）
!ifdef PREVIEW_STDUTILS_DIR
  !addplugindir /x86-unicode "${PREVIEW_STDUTILS_DIR}"
  !macro _PreviewTimerCreate out callback interval
    GetFunctionAddress ${out} ${callback}
    push ${out}
    push ${interval}
    StdUtils::TimerCreate /NOUNLOAD
    pop ${out}
  !macroend
  !define StdUtils.TimerCreate `!insertmacro _PreviewTimerCreate `
  !macro _PreviewTimerDestroy out timer_id
    push ${timer_id}
    StdUtils::TimerDestroy /NOUNLOAD
    pop ${out}
  !macroend
  !define StdUtils.TimerDestroy `!insertmacro _PreviewTimerDestroy `
!else
  !macro _PreviewTimerCreate out callback interval
    StrCpy ${out} ""
  !macroend
  !define StdUtils.TimerCreate `!insertmacro _PreviewTimerCreate `
  !macro _PreviewTimerDestroy out timer_id
    StrCpy ${out} ""
  !macroend
  !define StdUtils.TimerDestroy `!insertmacro _PreviewTimerDestroy `
!endif

!include "${__FILEDIR__}\installer.nsh"

Function .onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\WWAxis"
  !if ${PREVIEW_EN} == 1
    StrCpy $LANGUAGE 1033
  !else
    StrCpy $LANGUAGE 2052
  !endif
FunctionEnd

Page custom FedSetupCreate FedSetupLeave
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FedInstShow
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE FedInstLeave
!insertmacro MUI_PAGE_INSTFILES
Page custom FedFinishCreate FedFinishLeave

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Section
  ; 预览用：避免 -WX 将完成页使用的变量视为未使用
  StrCpy $fedLaunchLink "$EXEDIR\WWAxis.exe"
  StrCpy $fedLaunchTarget "$fedLaunchLink"
  ; 以下仅用于界面预览：模拟进度位置 68%（原生进度条量程 0..30000），
  ; 不代表真实安装进度；真实安装由 NSIS / Nsis7z 驱动原生进度条
  !insertmacro FED_TEXT $fedTmpText "正在写入角色与技能图标…" "Writing character and skill icons…"
  DetailPrint "$fedTmpText"
  SendMessage $fedInstProgress 0x0406 0 30000
  SendMessage $fedInstProgress 0x0402 20400 0
  Sleep 6000
  !insertmacro FED_TEXT $fedTmpText "正在创建快捷方式…" "Creating shortcuts…"
  DetailPrint "$fedTmpText"
  Sleep 2500
SectionEnd
