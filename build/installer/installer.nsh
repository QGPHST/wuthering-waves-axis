/* ============================================================
 * WWAxis 1.1.0 · 新联邦月夜站台安装器（NSIS 自定义界面）
 *
 * 接入方式: package.json -> build.nsis.include = "installer/installer.nsh"
 *           （相对 build 资源目录，即 build/installer/installer.nsh）
 *
 * 页面与原生流程:
 *   - 安装设置: 自定义 nsDialogs 页（替代 MUI 安装范围页与目录页）
 *   - 安装中:   复用 MUI_PAGE_INSTFILES，保留真实状态 / 详情 / 取消与失败处理
 *   - 安装完成: 自定义 nsDialogs 页（customFinishPage，接管启动选项）
 *   - 快捷方式: 在 addDesktopLink 之前通过 _isNoDesktopShortcut 钩子生效
 *
 * 进度页说明:
 *   - 独立的 40 段循环活动条不代表总体进度；原生状态行和详情仍来自真实安装事件
 *   - 详情开关是原生自动复选框（点击即切换状态，不依赖 nsDialogs 回调），
 *     由 StdUtils 定时器轮询并同步详情 / 真实阶段；原生活动条不依赖此回调。回调只用内置
 *     指令与本脚本私有变量，避免与安装线程共享寄存器或栈
 *   - AutoCloseWindow true: 安装成功后由 NSIS 自动进入完成页；失败 / 中止时
 *     停留在进度页并显示原生错误信息，不会进入成功页
 *
 * 仅改安装器界面与目录校验；升级、静默安装、卸载与用户数据保护继续沿用
 * electron-builder 模板。所有安装器资源位于 build/installer/assets。
 * ============================================================ */

!ifndef FEDERATION_INSTALLER_NSH
!define FEDERATION_INSTALLER_NSH

!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "WinMessages.nsh"

!define FEDERATION_DIR "${__FILEDIR__}"
!define FEDERATION_ASSETS "${FEDERATION_DIR}\assets"
!define FEDERATION_W 1024
!define FEDERATION_H 576

; 关闭 MUI 进度条平滑样式（经典分段绘制；运行时再关闭主题并设置青色）
!define MUI_INSTFILESPAGE_PROGRESSBAR "colored"

!ifndef BUILD_UNINSTALLER

!ifndef FEDERATION_PREVIEW
  !include "UAC.nsh"
  !include "StrContains.nsh"
  Var fedElevateResult
  Var fedInstallAll
  ; 省略模板的目录页（由自定义“安装设置”页接管）；目录规范化改在 customInit 中执行
  !ifdef allowToChangeInstallationDirectory
    !undef allowToChangeInstallationDirectory
  !endif
!endif

; 安装成功后自动前进到完成页；失败 / 中止时停留并显示原生错误
AutoCloseWindow true

Var fedLangZh
Var fedScalePct
Var fedW
Var fedH
Var fedDialog
Var fedBg
Var fedBtn
Var fedShowBmp
Var fedHideBmp
Var fedEdit
Var fedChk
Var fedHint
Var fedError
Var fedLink
Var fedTitle
Var fedSubtitle
Var fedVersion
Var fedStep1
Var fedStep2
Var fedStep3
Var fedNormPath
Var fedPathError
Var fedPathValid
Var fedNoDesktopShortcut
Var fedBusy
Var fedInstDialog
Var fedInstProgress
Var fedActivityBar
Var fedActivityLive
Var fedActivityRunning
Var fedActivityCheck
!ifndef FEDERATION_PREVIEW
Var fedHookLabel
Var fedHookResult
!endif
Var fedInstStatus
Var fedInstLog
Var fedInstBtn
Var fedPct
Var fedTimerId
Var fedDetailsOpen
Var fedTextShow
Var fedTextHide
Var fedTickState
Var fedInstPhase
Var fedInstPhaseShown
Var fedTextActive
Var fedTextFinal
Var fedTickText
Var fedFinishTick
Var fedLaunched
Var fedLaunchLink
Var fedLaunchTarget
Var fedRunCheck
Var fedTmpText
Var fedTmpPath
Var fedFullCheck
Var fedDrive
Var fedNeedMB
Var fedFreeMB
Var fedBtnFile
Var fedBgFile
Var fedButtonsReady
Var fedAncestor
Var fedWorkL
Var fedWorkT
Var fedWorkR
Var fedWorkB
Var fedFrameW
Var fedFrameH
Var fedOuterW
Var fedOuterH
Var fedFontSubtitle
Var fedFontTitle
Var fedFontScale
Var fedFontTitleBig
Var fedFontBody
Var fedFontPath
Var fedFontStep
Var fedFontSmall
Var fedFontStepActive
Var fedFontLink
Var fedFontButton
Var fedFontVersion
Var fedFontPct

/* ---------- 通用宏 ---------- */

; 按当前缩放百分比计算控件矩形到 $R0..$R3（基准 1024x576）
!macro FED_SCALE4 X Y W H
  IntOp $R0 ${X} * $fedScalePct
  IntOp $R0 $R0 + 50
  IntOp $R0 $R0 / 100
  IntOp $R1 ${Y} * $fedScalePct
  IntOp $R1 $R1 + 50
  IntOp $R1 $R1 / 100
  IntOp $R2 ${W} * $fedScalePct
  IntOp $R2 $R2 + 50
  IntOp $R2 $R2 / 100
  IntOp $R3 ${H} * $fedScalePct
  IntOp $R3 $R3 + 50
  IntOp $R3 $R3 / 100
!macroend

!macro FED_TEXT VAR ZH EN
  ${If} $fedLangZh == "1"
    StrCpy ${VAR} "${ZH}"
  ${Else}
    StrCpy ${VAR} "${EN}"
  ${EndIf}
!macroend

; nsDialogs 页：透明静态文本
!macro FED_LABEL HANDLE X Y W H TEXT STYLE
  !insertmacro FED_SCALE4 ${X} ${Y} ${W} ${H}
  nsDialogs::CreateControl STATIC "${WS_CHILD}|${WS_VISIBLE}|${WS_CLIPSIBLINGS}|${STYLE}" "${WS_EX_TRANSPARENT}" $R0 $R1 $R2 $R3 "${TEXT}"
  Pop ${HANDLE}
!macroend

; nsDialogs 页：按钮自身保留文字及键盘语义，不再叠加易被重绘擦掉的标签。
!macro FED_PRIMARY_BUTTON
  !insertmacro FED_SCALE4 624 410 349 53
  nsDialogs::CreateControl BUTTON "${WS_CHILD}|${WS_VISIBLE}|${WS_CLIPSIBLINGS}|${WS_TABSTOP}|${BS_BITMAP}|${BS_DEFPUSHBUTTON}" 0 $R0 $R1 $R2 $R3 "$fedTmpText"
  Pop $fedBtn
  Call FedRenderButton
  SendMessage $fedBtn 0x00F7 0 $R8
!macroend

!macro FED_FONT VAR NAME BASE WEIGHT
  IntOp $R0 ${BASE} * $fedScalePct
  IntOp $R0 $R0 + 50
  IntOp $R0 $R0 / 100
  ; 极小档位下避免中文笔画挤成一团。版本标签、步骤保留各自的宽度预算。
  !if ${BASE} == 12
    ${If} $R0 < 8
      StrCpy $R0 8
    ${EndIf}
  !else if ${BASE} >= 13
    ${If} $R0 < 10
      StrCpy $R0 10
    ${EndIf}
  !endif
  ; 使用负的逻辑像素高度，避免 NSIS CreateFont 将设计稿像素作为磅再放大。
  IntOp $R0 0 - $R0
  System::Call 'gdi32::CreateFontW(i $R0, i 0, i 0, i 0, i ${WEIGHT}, i 0, i 0, i 0, i 1, i 0, i 0, i 5, i 0, w "${NAME}") p.R1'
  StrCpy ${VAR} $R1
!macroend

!macro FED_APPLY_FONT HANDLE FONT
  SendMessage ${HANDLE} ${WM_SETFONT} ${FONT} 1
!macroend

; 仅用于 instfiles 页（无 nsDialogs::Create 上下文），直接 CreateWindowExW
!macro FED_W32_LABEL HANDLE X Y W H STYLE ID
  !insertmacro FED_SCALE4 ${X} ${Y} ${W} ${H}
  System::Call 'user32::CreateWindowExW(i 0x20, w "Static", w "$fedTmpText", i ${STYLE}, i $R0, i $R1, i $R2, i $R3, p $fedInstDialog, i ${ID}, p 0, p 0) p.R9'
  StrCpy ${HANDLE} $R9
!macroend

!macro FED_STEP_STYLE HANDLE INDEX ACTIVE
  ${If} ${INDEX} = ${ACTIVE}
    SetCtlColors ${HANDLE} 0x88F2EC transparent
    !insertmacro FED_APPLY_FONT ${HANDLE} $fedFontStepActive
  ${Else}
    SetCtlColors ${HANDLE} 0xAFC2DF transparent
    !insertmacro FED_APPLY_FONT ${HANDLE} $fedFontStep
  ${EndIf}
!macroend

; 窄窗口使用短标签，留出英文粗体的宽度。
!macro FED_STEP_TEXT ZH EN SHORT_EN
  ${If} $fedScalePct < 90
    !insertmacro FED_TEXT $fedTmpText "${ZH}" "${SHORT_EN}"
  ${Else}
    !insertmacro FED_TEXT $fedTmpText "${ZH}" "${EN}"
  ${EndIf}
!macroend

; 右侧公共元素：副标题 / 版本 / 底部三段步骤文字（nsDialogs 页）
!macro FED_CREATE_CHROME ACTIVE
  !insertmacro FED_TEXT $fedTmpText "鸣潮排轴与悬浮跟练工具" "Rotation planner and overlay practice"
  !insertmacro FED_LABEL $fedSubtitle 627 122 346 23 "$fedTmpText" "${SS_LEFT}|${SS_CENTERIMAGE}"
  SetCtlColors $fedSubtitle 0xBBCAE8 transparent
  !insertmacro FED_APPLY_FONT $fedSubtitle $fedFontSubtitle
  StrCpy $fedTmpText "v${VERSION}"
  !insertmacro FED_LABEL $fedVersion 872 68 50 20 "$fedTmpText" "${SS_CENTER}|${SS_CENTERIMAGE}"
  SetCtlColors $fedVersion 0xBFD7FD transparent
  !insertmacro FED_APPLY_FONT $fedVersion $fedFontVersion
  !insertmacro FED_TEXT $fedTmpText "安装设置" "Setup"
  !insertmacro FED_LABEL $fedStep1 636 518 72 24 "$fedTmpText" "${SS_LEFT}|${SS_CENTERIMAGE}"
  !insertmacro FED_STEP_TEXT "安装中" "Installing" "Install"
  !insertmacro FED_LABEL $fedStep2 796 518 60 24 "$fedTmpText" "${SS_LEFT}|${SS_CENTERIMAGE}"
  !insertmacro FED_STEP_TEXT "完成" "Finish" "Done"
  !insertmacro FED_LABEL $fedStep3 935 518 38 24 "$fedTmpText" "${SS_RIGHT}|${SS_CENTERIMAGE}"
  !insertmacro FED_STEP_STYLE $fedStep1 0 ${ACTIVE}
  !insertmacro FED_STEP_STYLE $fedStep2 1 ${ACTIVE}
  !insertmacro FED_STEP_STYLE $fedStep3 2 ${ACTIVE}
!macroend

; 右侧公共元素（instfiles 页）
!macro FED_CREATE_CHROME_W32 ACTIVE
  !insertmacro FED_TEXT $fedTmpText "鸣潮排轴与悬浮跟练工具" "Rotation planner and overlay practice"
  !insertmacro FED_W32_LABEL $fedSubtitle 627 122 346 23 0x54000200 4201
  SetCtlColors $fedSubtitle 0xBBCAE8 transparent
  !insertmacro FED_APPLY_FONT $fedSubtitle $fedFontSubtitle
  StrCpy $fedTmpText "v${VERSION}"
  !insertmacro FED_W32_LABEL $fedVersion 872 68 50 20 0x54000201 4202
  SetCtlColors $fedVersion 0xBFD7FD transparent
  !insertmacro FED_APPLY_FONT $fedVersion $fedFontVersion
  !insertmacro FED_TEXT $fedTmpText "安装设置" "Setup"
  !insertmacro FED_W32_LABEL $fedStep1 636 518 72 24 0x54000200 4203
  !insertmacro FED_STEP_TEXT "安装中" "Installing" "Install"
  !insertmacro FED_W32_LABEL $fedStep2 796 518 60 24 0x54000200 4204
  !insertmacro FED_STEP_TEXT "完成" "Finish" "Done"
  !insertmacro FED_W32_LABEL $fedStep3 935 518 38 24 0x54000202 4205
  !insertmacro FED_STEP_STYLE $fedStep1 0 ${ACTIVE}
  !insertmacro FED_STEP_STYLE $fedStep2 1 ${ACTIVE}
  !insertmacro FED_STEP_STYLE $fedStep3 2 ${ACTIVE}
!macroend

/* ---------- 基础函数 ---------- */

Function FedInitLang
  ${If} $LANGUAGE = 2052
    StrCpy $fedLangZh "1"
  ${Else}
    StrCpy $fedLangZh "0"
  ${EndIf}
FunctionEnd

; 计算缩放（按可用工作区与窗口边框，5% 档位向下取整）并调整窗口 / 页面尺寸
; 调用前需设置 $fedDialog；隐藏外层标准控件（保留标题栏关闭按钮）
Function FedScaleLayout
  System::Alloc 16
  Pop $9
  System::Call 'user32::SystemParametersInfoW(i 0x0030, i 0, p $9, i 0)'
  System::Call '*$9(i.R1, i.R2, i.R3, i.R4)'
  StrCpy $fedWorkL $R1
  StrCpy $fedWorkT $R2
  StrCpy $fedWorkR $R3
  StrCpy $fedWorkB $R4
  ; 窗口外框与客户区
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, p $9)'
  System::Call '*$9(i.R1, i.R2, i.R3, i.R4)'
  IntOp $R1 $R3 - $R1
  IntOp $R2 $R4 - $R2
  StrCpy $fedOuterW $R1
  StrCpy $fedOuterH $R2
  System::Call 'user32::GetClientRect(p $HWNDPARENT, p $9)'
  System::Call '*$9(i.R1, i.R2, i.R3, i.R4)'
  System::Free $9
  IntOp $R1 $fedOuterW - $R3
  IntOp $R2 $fedOuterH - $R4
  StrCpy $fedFrameW $R1
  StrCpy $fedFrameH $R2
  ; 可用宽高对应的缩放百分比
  IntOp $R1 $fedWorkR - $fedWorkL
  IntOp $R1 $R1 - 16
  IntOp $R1 $R1 - $fedFrameW
  IntOp $R1 $R1 * 100
  IntOp $R1 $R1 / ${FEDERATION_W}
  IntOp $R2 $fedWorkB - $fedWorkT
  IntOp $R2 $R2 - 16
  IntOp $R2 $R2 - $fedFrameH
  IntOp $R2 $R2 * 100
  IntOp $R2 $R2 / ${FEDERATION_H}
  StrCpy $fedScalePct 100
  ${If} $R1 < $fedScalePct
    StrCpy $fedScalePct $R1
  ${EndIf}
  ${If} $R2 < $fedScalePct
    StrCpy $fedScalePct $R2
  ${EndIf}
  IntOp $fedScalePct $fedScalePct / 5
  IntOp $fedScalePct $fedScalePct * 5
  ${If} $fedScalePct < 50
    StrCpy $fedScalePct 50
  ${EndIf}
  !ifdef FEDERATION_PREVIEW
    !ifdef PREVIEW_SCALE
      StrCpy $fedScalePct ${PREVIEW_SCALE}
    !endif
  !endif
  ; 客户区尺寸
  IntOp $R1 ${FEDERATION_W} * $fedScalePct
  IntOp $R1 $R1 + 50
  IntOp $R1 $R1 / 100
  StrCpy $fedW $R1
  IntOp $R2 ${FEDERATION_H} * $fedScalePct
  IntOp $R2 $R2 + 50
  IntOp $R2 $R2 / 100
  StrCpy $fedH $R2
  IntOp $R1 $fedW + $fedFrameW
  StrCpy $fedOuterW $R1
  IntOp $R2 $fedH + $fedFrameH
  StrCpy $fedOuterH $R2
  ; 居中于工作区
  IntOp $R1 $fedWorkR - $fedWorkL
  IntOp $R1 $R1 - $fedOuterW
  IntOp $R1 $R1 / 2
  IntOp $R1 $fedWorkL + $R1
  IntOp $R2 $fedWorkB - $fedWorkT
  IntOp $R2 $R2 - $fedOuterH
  IntOp $R2 $R2 / 2
  IntOp $R2 $fedWorkT + $R2
  ${If} $R1 < $fedWorkL
    StrCpy $R1 $fedWorkL
  ${EndIf}
  ${If} $R2 < $fedWorkT
    StrCpy $R2 $fedWorkT
  ${EndIf}
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i $R1, i $R2, i $fedOuterW, i $fedOuterH, i 0x0004)'
  System::Call 'user32::SetWindowPos(p $fedDialog, p 0, i 0, i 0, i $fedW, i $fedH, i 0x0004)'
  ; 隐藏外层标准控件（保留标题栏关闭按钮与当前页面）
  StrCpy $R1 0
  fed_layout_hide_loop:
    System::Call 'user32::FindWindowExW(p $HWNDPARENT, p $R1, p 0, p 0) p.R2'
    ${If} $R2 = 0
      Goto fed_layout_hide_done
    ${EndIf}
    ${If} $R2 != $fedDialog
      System::Call 'user32::ShowWindow(p $R2, i 0)'
    ${EndIf}
    StrCpy $R1 $R2
    Goto fed_layout_hide_loop
  fed_layout_hide_done:
  !insertmacro FED_TEXT $fedTmpText "WWAxis 安装" "WWAxis Setup"
  System::Call 'user32::SetWindowTextW(p $HWNDPARENT, w "$fedTmpText")'
FunctionEnd

Function FedExtractButtons
  ${If} $fedButtonsReady == "1"
    Return
  ${EndIf}
  InitPluginsDir
  SetOutPath $PLUGINSDIR
  File /oname=fed-btn-050.bmp "${FEDERATION_ASSETS}\btn-050.bmp"
  File /oname=fed-btn-055.bmp "${FEDERATION_ASSETS}\btn-055.bmp"
  File /oname=fed-btn-060.bmp "${FEDERATION_ASSETS}\btn-060.bmp"
  File /oname=fed-btn-065.bmp "${FEDERATION_ASSETS}\btn-065.bmp"
  File /oname=fed-btn-070.bmp "${FEDERATION_ASSETS}\btn-070.bmp"
  File /oname=fed-btn-075.bmp "${FEDERATION_ASSETS}\btn-075.bmp"
  File /oname=fed-btn-080.bmp "${FEDERATION_ASSETS}\btn-080.bmp"
  File /oname=fed-btn-085.bmp "${FEDERATION_ASSETS}\btn-085.bmp"
  File /oname=fed-btn-090.bmp "${FEDERATION_ASSETS}\btn-090.bmp"
  File /oname=fed-btn-095.bmp "${FEDERATION_ASSETS}\btn-095.bmp"
  File /oname=fed-btn-100.bmp "${FEDERATION_ASSETS}\btn-100.bmp"
  StrCpy $fedButtonsReady "1"
FunctionEnd

Function FedCreateFonts
  ; 三页使用同一档位时复用字体，缩放与控件矩形共用同一基准。
  ${If} $fedFontScale == $fedScalePct
    Return
  ${EndIf}
  StrCpy $fedFontScale $fedScalePct
  !insertmacro FED_TEXT $fedTmpText "Microsoft YaHei UI" "Segoe UI"
  !insertmacro FED_FONT $fedFontSubtitle "$fedTmpText" 16 400
  !insertmacro FED_FONT $fedFontTitle "$fedTmpText" 17 700
  !insertmacro FED_FONT $fedFontTitleBig "$fedTmpText" 25 700
  !insertmacro FED_FONT $fedFontBody "$fedTmpText" 14 400
  !insertmacro FED_FONT $fedFontPath "Consolas" 15 400
  !insertmacro FED_FONT $fedFontSmall "$fedTmpText" 13 400
  !insertmacro FED_FONT $fedFontStep "$fedTmpText" 12 400
  !insertmacro FED_FONT $fedFontStepActive "$fedTmpText" 12 700
  !insertmacro FED_FONT $fedFontLink "$fedTmpText" 14 400
  !insertmacro FED_FONT $fedFontButton "$fedTmpText" 19 700
  !insertmacro FED_FONT $fedFontVersion "Consolas" 11 700
  !insertmacro FED_FONT $fedFontPct "Consolas" 18 700
FunctionEnd

; 将当前语言的文字绘入独立的斜角位图，返回 HBITMAP 到 $R8。
Function FedRenderButton
  StrCpy $fedBtnFile "0$fedScalePct"
  StrCpy $fedBtnFile $fedBtnFile 3 -3
  StrCpy $fedBtnFile "fed-btn-$fedBtnFile.bmp"
  System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\$fedBtnFile", i 0, i 0, i 0, i 0x2010) p.R8'
  !insertmacro FED_SCALE4 0 0 349 53
  System::Call 'gdi32::CreateCompatibleDC(p 0) p.R4'
  System::Call 'gdi32::SelectObject(p $R4, p $R8) p.R5'
  System::Call 'gdi32::SelectObject(p $R4, p $fedFontButton) p.R6'
  System::Call 'gdi32::SetBkMode(p $R4, i 1)'
  System::Call 'gdi32::SetTextColor(p $R4, i 0x351B08)'
  ${If} $fedLangZh == "1"
    IntOp $R0 $fedScalePct * 3
    IntOp $R0 $R0 + 50
    IntOp $R0 $R0 / 100
    System::Call 'gdi32::SetTextCharacterExtra(p $R4, i $R0)'
  ${EndIf}
  System::Call '*(i 0, i 0, i $R2, i $R3) p.R7'
  System::Call 'user32::DrawTextW(p $R4, w "$fedTmpText", i -1, p $R7, i 0x825)'
  System::Free $R7
  System::Call 'gdi32::SelectObject(p $R4, p $R6)'
  System::Call 'gdi32::SelectObject(p $R4, p $R5)'
  System::Call 'gdi32::DeleteDC(p $R4)'
FunctionEnd

; nsDialogs 页：创建铺满客户区的背景位图（必须最后创建以置于底层）
Function FedCreateBackground
  nsDialogs::CreateControl STATIC "${WS_CHILD}|${WS_VISIBLE}|${WS_CLIPSIBLINGS}|${SS_BITMAP}|${SS_NOTIFY}" 0 0 0 $fedW $fedH ""
  Pop $fedBg
  System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\$fedBgFile", i 0, i $fedW, i $fedH, i 0x2010) p.R8'
  System::Call 'user32::SendMessageW(p $fedBg, i ${STM_SETIMAGE}, i ${IMAGE_BITMAP}, p $R8)'
  System::Call 'user32::GetWindowLongW(p $fedBg, i -16) i.R7'
  IntOp $R7 $R7 | 0x0040
  System::Call 'user32::SetWindowLongW(p $fedBg, i -16, i $R7)'
FunctionEnd

; instfiles 页：创建铺满客户区的背景位图（必须最后创建）
Function FedCreateBackgroundW32
  System::Call 'user32::CreateWindowExW(i 0, w "Static", w "", i 0x5400000E, i 0, i 0, i $fedW, i $fedH, p $fedInstDialog, i 4100, p 0, p 0) p.R9'
  StrCpy $fedBg $R9
  System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\$fedBgFile", i 0, i $fedW, i $fedH, i 0x2010) p.R8'
  System::Call 'user32::SendMessageW(p $fedBg, i ${STM_SETIMAGE}, i ${IMAGE_BITMAP}, p $R8)'
  System::Call 'user32::GetWindowLongW(p $fedBg, i -16) i.R7'
  IntOp $R7 $R7 | 0x0040
  System::Call 'user32::SetWindowLongW(p $fedBg, i -16, i $R7)'
FunctionEnd

/* ---------- 路径校验 ---------- */

; 找最近存在的祖先目录（用于浏览对话框初始位置与权限测试）
Function FedExistingAncestor
  StrCpy $0 $fedTmpPath
  fed_ea_loop:
    ${If} $0 == ""
      Goto fed_ea_fallback
    ${EndIf}
    IfFileExists "$0\*.*" fed_ea_found 0
    StrLen $1 $0
    ${If} $1 <= 3
      Goto fed_ea_fallback
    ${EndIf}
    fed_ea_cut:
      StrCpy $0 $0 -1
      StrCpy $2 $0 1 -1
      ${If} $2 != "\"
        Goto fed_ea_cut
      ${EndIf}
    StrLen $1 $0
    ${If} $1 > 3
      StrCpy $0 $0 -1
    ${EndIf}
    Goto fed_ea_loop
  fed_ea_found:
    StrCpy $fedAncestor $0
    Return
  fed_ea_fallback:
    StrCpy $fedAncestor "$PROFILE"
FunctionEnd

; Reject ambiguous or redirected path components before touching the destination.
; This is a read-only preflight, not an ACL/identity guarantee: a protected
; installation root and protected upgrade execution are separate requirements.
Function FedCheckPathChain
  StrCpy $fedPathValid "0"
  ClearErrors
  GetFullPathName $0 $fedNormPath
  IfErrors fed_pc_invalid
  StrCmp $0 $fedNormPath 0 fed_pc_invalid
  System::Call 'kernel32::GetDriveTypeW(w "$fedDrive:\") i.r1'
  ${If} $1 != 3 ; DRIVE_FIXED
    Goto fed_pc_invalid
  ${EndIf}
  fed_pc_next:
    StrLen $2 $0
    ${If} $2 > 3
      StrCpy $3 $0 1 -1
      ${If} $3 == "."
      ${OrIf} $3 == " "
        Goto fed_pc_invalid
      ${EndIf}
    ${EndIf}
    System::Call 'kernel32::GetFileAttributesW(w r0) i.r1 ?e'
    Pop $3
    ${If} $1 == -1
      ; Only missing nodes are permitted. Access denied or another error is not
      ; evidence of an absent, safe destination.
      ${If} $3 != 2
      ${AndIf} $3 != 3
        Goto fed_pc_invalid
      ${EndIf}
      ${If} $2 <= 3
        Goto fed_pc_invalid
      ${EndIf}
    ${Else}
      IntOp $3 $1 & 0x400 ; FILE_ATTRIBUTE_REPARSE_POINT
      ${If} $3 != 0
        Goto fed_pc_invalid
      ${EndIf}
      IntOp $3 $1 & 0x10 ; FILE_ATTRIBUTE_DIRECTORY
      ${If} $3 == 0
        Goto fed_pc_invalid
      ${EndIf}
    ${EndIf}
    ${If} $2 <= 3
      StrCpy $fedPathValid "1"
      Return
    ${EndIf}
  fed_pc_parent:
    StrCpy $0 $0 -1
    StrLen $2 $0
    ${If} $2 <= 3
      Goto fed_pc_next
    ${EndIf}
    StrCpy $3 $0 1 -1
    ${If} $3 != "\"
      Goto fed_pc_parent
    ${EndIf}
    StrCpy $0 $0 -1
    Goto fed_pc_next
  fed_pc_invalid:
    !insertmacro FED_TEXT $fedPathError "安装路径或父目录无法安全确认：请选择本机固定磁盘上无重解析点的目录（例如 Program Files 下的目录）。" "Cannot validate the installation path or its ancestors. Choose a directory on a local fixed disk with no reparse points, for example under Program Files."
FunctionEnd

; 权限检测：在最近的已存在目录内创建并删除临时目录
; 输入 $fedNormPath；成功设置 $fedPathValid=1，失败写入 $fedPathError
Function FedCheckWritable
  StrCpy $fedPathValid "0"
  StrCpy $1 $fedNormPath
  fed_cw_loop:
    StrCpy $4 $1
    StrCpy $3 $4 1 -1
    ${If} $3 != "\"
      StrCpy $4 "$4\"
    ${EndIf}
    IfFileExists "$4*.*" fed_cw_found 0
    StrLen $2 $1
    ${If} $2 <= 3
      StrCpy $4 "$fedDrive:\"
      Goto fed_cw_test
    ${EndIf}
    fed_cw_cut:
      StrCpy $1 $1 -1
      StrCpy $3 $1 1 -1
      ${If} $3 != "\"
        Goto fed_cw_cut
      ${EndIf}
    StrLen $2 $1
    ${If} $2 > 3
      StrCpy $1 $1 -1
    ${EndIf}
    Goto fed_cw_loop
  fed_cw_found:
    StrCpy $4 "$1\"
    StrCpy $3 $1 1 -1
    ${If} $3 == "\"
      StrCpy $4 $1
    ${EndIf}
  fed_cw_test:
    System::Call 'kernel32::GetTickCount() i.R0'
    StrCpy $5 ".wwaxis_write_$R0"
    ClearErrors
    CreateDirectory "$4$5"
    IfErrors fed_cw_fail
    RMDir "$4$5"
    StrCpy $fedPathValid "1"
    Return
  fed_cw_fail:
    !insertmacro FED_TEXT $fedPathError "没有写入权限：请选择其他位置或使用管理员身份运行" "No write access. Choose another folder or run as administrator."
FunctionEnd

; 规范化并校验安装路径
; 输入 $fedTmpPath、$fedFullCheck（"1" 时检查目标文件/权限/空间）
; 输出 $fedNormPath、$fedPathValid、$fedPathError
Function FedNormalizePath
  StrCpy $fedPathValid "0"
  StrCpy $fedPathError ""
  StrCpy $fedNormPath ""
  StrCpy $0 $fedTmpPath
  fed_np_trim_l:
    StrCpy $1 $0 1
    ${If} $1 == " "
      StrCpy $0 $0 "" 1
      Goto fed_np_trim_l
    ${EndIf}
  fed_np_trim_r:
    StrLen $2 $0
    ${If} $2 > 0
      StrCpy $1 $0 1 -1
      ${If} $1 == " "
        StrCpy $0 $0 -1
        Goto fed_np_trim_r
      ${EndIf}
    ${EndIf}
  ; 去除首尾引号
  StrCpy $1 $0 1
  StrLen $2 $0
  ${If} $1 == '"'
  ${AndIf} $2 > 1
    StrCpy $3 $0 1 -1
    ${If} $3 == '"'
      StrCpy $0 $0 "" 1
      StrCpy $0 $0 -1
    ${EndIf}
  ${EndIf}
  ${If} $0 == ""
    !insertmacro FED_TEXT $fedPathError "请输入安装位置" "Enter an install location."
    Return
  ${EndIf}
  ; 规范分隔符并拒绝非法字符（冒号只允许在盘符后）
  StrCpy $3 ""
  StrCpy $4 0
  fed_np_char_loop:
    StrLen $5 $0
    ${If} $4 >= $5
      Goto fed_np_char_done
    ${EndIf}
    StrCpy $6 $0 1 $4
    ${If} $6 == "/"
      StrCpy $6 "\"
    ${ElseIf} $6 == "<"
    ${OrIf} $6 == ">"
    ${OrIf} $6 == "|"
    ${OrIf} $6 == "?"
    ${OrIf} $6 == "*"
    ${OrIf} $6 == '"'
      !insertmacro FED_TEXT $fedPathError "路径包含无效字符（< > | ? * 双引号）" "Invalid path characters: < > | ? * or quotes."
      Return
    ${ElseIf} $6 == ":"
      ${If} $4 != 1
        !insertmacro FED_TEXT $fedPathError "路径包含无效字符（< > | ? * 双引号）" "Invalid path characters: < > | ? * or quotes."
        Return
      ${EndIf}
    ${EndIf}
    StrCpy $3 "$3$6"
    IntOp $4 $4 + 1
    Goto fed_np_char_loop
  fed_np_char_done:
  StrCpy $0 $3
  StrLen $2 $0
  ${If} $2 > 240
    !insertmacro FED_TEXT $fedPathError "路径过长（最多 240 个字符）" "Path is too long (maximum 240 characters)."
    Return
  ${EndIf}
  ; 盘符格式 X:\...
  StrCpy $1 $0 1 0
  StrCpy $2 $0 1 1
  StrCpy $3 $0 1 2
  ${If} $2 != ":"
  ${OrIf} $3 != "\"
    !insertmacro FED_TEXT $fedPathError "请输入带盘符的完整路径（例如 D:\WWAxis）" "Enter a full path such as D:\WWAxis."
    Return
  ${EndIf}
  StrCpy $fedDrive $1
  System::Call 'kernel32::GetDriveTypeW(w "$fedDrive:\") i.R5'
  ${If} $R5 <= 1
    !insertmacro FED_TEXT $fedPathError "盘符无效或不存在：$fedDrive:" "Drive letter is invalid or does not exist: $fedDrive:"
    Return
  ${EndIf}
  ; 去掉末尾多余的反斜杠（保留 X:\）
  fed_np_trail:
    StrLen $2 $0
    ${If} $2 > 3
      StrCpy $1 $0 1 -1
      ${If} $1 == "\"
        StrCpy $0 $0 -1
        Goto fed_np_trail
      ${EndIf}
    ${EndIf}
  ; 未以 WWAxis 结尾时追加（与 instFilesPre 的 StrContains 规则一致，避免重复追加）
  StrLen $2 $0
  StrCpy $1 ""
  ${If} $2 >= 6
    StrCpy $1 $0 6 -6
  ${EndIf}
  StrCmp $1 "${APP_FILENAME}" fed_np_has_app
    StrLen $2 $0
    ${If} $2 = 3
      StrCpy $0 "$0${APP_FILENAME}"
    ${Else}
      StrCpy $0 "$0\${APP_FILENAME}"
    ${EndIf}
  fed_np_has_app:
  StrCpy $fedNormPath $0
  ${If} $fedFullCheck == "1"
    Call FedCheckPathChain
    ${If} $fedPathValid != "1"
      Return
    ${EndIf}
    IfFileExists "$fedNormPath\*.*" fed_np_target_dir 0
    IfFileExists "$fedNormPath" fed_np_target_file 0
    Goto fed_np_check_write
    fed_np_target_dir:
      Goto fed_np_check_write
    fed_np_target_file:
      !insertmacro FED_TEXT $fedPathError "目标路径已存在同名文件，请更换位置" "A file exists here. Choose another folder."
      Return
    fed_np_check_write:
      Call FedCheckWritable
      ${If} $fedPathValid != "1"
        Return
      ${EndIf}
      ; 磁盘空间：安装节大小 + 32 MB 余量
      SectionGetSize 0 $0
      IntOp $0 $0 / 1024
      IntOp $0 $0 + 32
      StrCpy $fedNeedMB $0
      System::Call 'kernel32::GetDiskFreeSpaceExW(w "$fedDrive:\", *l .r1, *l .r2, *l .r3) i.r0'
      ${If} $0 != 0
        System::Int64Op $1 / 1048576
        Pop $2
        StrCpy $fedFreeMB $2
        ${If} $fedFreeMB < $fedNeedMB
          !insertmacro FED_TEXT $fedPathError "磁盘空间不足：需要 $fedNeedMB MB，可用 $fedFreeMB MB" "Insufficient space. Need $fedNeedMB MB, have $fedFreeMB MB."
          Return
        ${EndIf}
      ${EndIf}
  ${EndIf}
  StrCpy $fedPathValid "1"
FunctionEnd

Function FedUpdatePathHint
  System::Call 'user32::GetWindowTextW(p $fedEdit, t.r0, i 1024)'
  StrCpy $fedTmpPath $0
  StrCpy $fedFullCheck "0"
  Call FedNormalizePath
  ${If} $fedPathValid == "1"
  ${AndIf} $fedTmpPath != $fedNormPath
    !insertmacro FED_TEXT $fedTmpText "安装至  " "Install to  "
    StrCpy $fedTmpText "$fedTmpText$fedNormPath"
    System::Call 'user32::SetWindowTextW(p $fedHint, w "$fedTmpText")'
    ShowWindow $fedHint ${SW_SHOW}
  ${Else}
    ShowWindow $fedHint ${SW_HIDE}
  ${EndIf}
  ShowWindow $fedError ${SW_HIDE}
FunctionEnd

/* ---------- 安装设置页 ---------- */

Function FedOnPathChange
  Call FedUpdatePathHint
FunctionEnd

Function FedOnBrowse
  System::Call 'user32::GetWindowTextW(p $fedEdit, t.r0, i 1024)'
  StrCpy $fedTmpPath $0
  Call FedExistingAncestor
  !insertmacro FED_TEXT $fedTmpText "选择安装位置" "Select install location"
  nsDialogs::SelectFolderDialog "$fedTmpText" "$fedAncestor"
  Pop $0
  ${If} $0 == ""
    Return
  ${ElseIf} $0 == "error"
    Return
  ${EndIf}
  StrCpy $fedTmpPath $0
  StrCpy $fedFullCheck "0"
  Call FedNormalizePath
  ${If} $fedPathValid == "1"
    System::Call 'user32::SetWindowTextW(p $fedEdit, w "$fedNormPath")'
    Call FedUpdatePathHint
  ${EndIf}
FunctionEnd


Function FedOnInstallClick
  ${If} $fedBusy != "0"
    Return
  ${EndIf}
  StrCpy $fedBusy "1"
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${BM_CLICK} 0 0
FunctionEnd

; electron-builder 异步生成 include 和 addplugindir，延迟到插件目录就绪后编译页面函数。
!macro customHeader
!ifndef FEDERATION_PREVIEW
; 以管理员身份重启安装器（仅“所有用户”安装且当前非管理员时）
; 调用前设置 $fedNormPath（最终安装目录）与 $fedNoDesktopShortcut（"0"/"1"）
; 输出 $fedElevateResult: "quit" 外层退出等待内层 / "continue" 继续当前实例 / "cancel" 取消或失败
Function FedElevate
  FileOpen $9 "$TEMP\wwaxis-fed-setup.tmp" w
  FileWrite $9 "$fedNormPath$\r$\n"
  FileWrite $9 "$fedNoDesktopShortcut$\r$\n"
  FileClose $9
  ShowWindow $HWNDPARENT ${SW_HIDE}
  !insertmacro UAC_RunElevated
  ${Switch} $0
    ${Case} 0
      ${If} $1 = 1
        ; 内层提权实例已接管安装；保留临时文件供其读取
        StrCpy $fedElevateResult "quit"
        Return
      ${EndIf}
      ${If} $1 = 2
      ${OrIf} $1 = 0
        ; 已是管理员或系统不支持 UAC：继续当前实例
        Delete "$TEMP\wwaxis-fed-setup.tmp"
        ShowWindow $HWNDPARENT ${SW_SHOW}
        BringToFront
        StrCpy $fedElevateResult "continue"
        Return
      ${EndIf}
      ${If} $1 = 3
      ${OrIf} $2 = 0x666666
        MessageBox MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "$(loginWithAdminAccount)"
      ${EndIf}
      ${Break}
    ${Case} 1223
      ${Break}
    ${Case} 1062
      MessageBox MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "Logon service not running"
      ${Break}
    ${Default}
      MessageBox MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "Unable to elevate, error $0"
      ${Break}
  ${EndSwitch}
  Delete "$TEMP\wwaxis-fed-setup.tmp"
  ShowWindow $HWNDPARENT ${SW_SHOW}
  BringToFront
  StrCpy $fedElevateResult "cancel"
FunctionEnd
!endif

Function FedSetupCreate
  !ifndef FEDERATION_PREVIEW
    ${If} ${UAC_IsInnerInstance}
    ${AndIf} ${UAC_IsAdmin}
      ; 提权后的内层实例：沿用外层已确认的目录与快捷方式选择，跳过设置页
      IfFileExists "$TEMP\wwaxis-fed-setup.tmp" 0 fed_setup_inner_none
        FileOpen $9 "$TEMP\wwaxis-fed-setup.tmp" r
        FileRead $9 $fedNormPath
        FileRead $9 $fedNoDesktopShortcut
        FileClose $9
        Delete "$TEMP\wwaxis-fed-setup.tmp"
      fed_setup_inner_trim:
        StrCpy $1 $fedNormPath 1 -1
        ${If} $1 == "$\r"
        ${OrIf} $1 == "$\n"
          StrCpy $fedNormPath $fedNormPath -1
          Goto fed_setup_inner_trim
        ${EndIf}
      fed_setup_inner_trim2:
        StrCpy $1 $fedNoDesktopShortcut 1 -1
        ${If} $1 == "$\r"
        ${OrIf} $1 == "$\n"
          StrCpy $fedNoDesktopShortcut $fedNoDesktopShortcut -1
          Goto fed_setup_inner_trim2
        ${EndIf}
        ${If} $fedNormPath != ""
          StrCpy $INSTDIR $fedNormPath
          Abort
        ${EndIf}
      fed_setup_inner_none:
    ${EndIf}
  !endif
  ${If} ${isUpdated}
    !ifndef FEDERATION_PREVIEW
      ; 更新已有安装时跳过设置页；若为“所有用户”安装且当前非管理员，先提权
      ${If} $fedInstallAll == "1"
      ${AndIfNot} ${UAC_IsAdmin}
        StrCpy $fedNormPath "$INSTDIR"
        StrCpy $fedNoDesktopShortcut "0"
        Call FedElevate
        ${If} $fedElevateResult == "continue"
          Abort
        ${EndIf}
        Quit
      ${EndIf}
    !endif
    Abort
  ${EndIf}
  StrCpy $fedBusy "0"
  Call FedInitLang
  Call FedExtractButtons
  nsDialogs::Create 1018
  Pop $fedDialog
  Call FedScaleLayout
  Call FedCreateFonts
  ; 页面底色与复选框所在深蓝区域一致，透明复选框不露出白色底
  SetCtlColors $fedDialog 0xF3F6FF 0x0C1439
  InitPluginsDir
  SetOutPath $PLUGINSDIR
  File /oname=bg-setup.bmp "${FEDERATION_ASSETS}\bg-setup.bmp"
  ; 标题与“修改路径”链接
  !insertmacro FED_TEXT $fedTmpText "安装位置" "Install Location"
  !insertmacro FED_LABEL $fedTitle 624 190 210 26 "$fedTmpText" "${SS_LEFT}|${SS_CENTERIMAGE}"
  SetCtlColors $fedTitle 0xF3F6FF transparent
  !insertmacro FED_APPLY_FONT $fedTitle $fedFontTitle
  !insertmacro FED_TEXT $fedTmpText "修改路径" "Change Path"
  !insertmacro FED_LABEL $fedLink 846 190 127 26 "$fedTmpText" "${SS_RIGHT}|${SS_CENTERIMAGE}|${SS_NOTIFY}"
  SetCtlColors $fedLink 0x88F2EC transparent
  !insertmacro FED_APPLY_FONT $fedLink $fedFontLink
  ; 路径输入框（背景图中已绘制边框与文件夹图标）
  !insertmacro FED_SCALE4 666 239 295 25
  nsDialogs::CreateControl EDIT "${WS_CHILD}|${WS_VISIBLE}|${WS_CLIPSIBLINGS}|${WS_TABSTOP}|${ES_AUTOHSCROLL}" 0 $R0 $R1 $R2 $R3 ""
  Pop $fedEdit
  SetCtlColors $fedEdit 0xF3F6FF 0x0A1B41
  !insertmacro FED_APPLY_FONT $fedEdit $fedFontPath
  System::Call 'user32::SetWindowTextW(p $fedEdit, w "$INSTDIR")'
  ; 桌面快捷方式复选框
  !insertmacro FED_TEXT $fedTmpText "创建桌面快捷方式" "Create desktop shortcut"
  !insertmacro FED_SCALE4 624 286 310 26
  nsDialogs::CreateControl BUTTON "${WS_CHILD}|${WS_VISIBLE}|${WS_CLIPSIBLINGS}|${WS_TABSTOP}|${BS_AUTOCHECKBOX}|${BS_VCENTER}" 0 $R0 $R1 $R2 $R3 "$fedTmpText"
  Pop $fedChk
  System::Call 'uxtheme::SetWindowTheme(p $fedChk, w "", w "")'
  SendMessage $fedChk ${BM_SETCHECK} ${BST_CHECKED} 0
  SetCtlColors $fedChk 0xF3F6FF transparent
  !insertmacro FED_APPLY_FONT $fedChk $fedFontBody
  ${If} ${isNoDesktopShortcut}
    SendMessage $fedChk ${BM_SETCHECK} 0 0
    EnableWindow $fedChk 0
  ${EndIf}
  ; 最终目标提示与错误提示
  !insertmacro FED_LABEL $fedHint 624 315 349 21 "" "${SS_LEFT}|${SS_CENTERIMAGE}|${SS_NOPREFIX}|${SS_PATHELLIPSIS}"
  SetCtlColors $fedHint 0xBBCAE8 0x0C1439
  !insertmacro FED_APPLY_FONT $fedHint $fedFontSmall
  !insertmacro FED_LABEL $fedError 624 340 349 64 "" "${SS_LEFT}|${SS_NOPREFIX}"
  SetCtlColors $fedError 0xFF9D9D 0x0C1439
  !insertmacro FED_APPLY_FONT $fedError $fedFontSmall
  ShowWindow $fedError ${SW_HIDE}
  ; 青色主按钮
  !insertmacro FED_TEXT $fedTmpText "立即安装" "Install Now"
  !insertmacro FED_PRIMARY_BUTTON
  !insertmacro FED_CREATE_CHROME 0
  StrCpy $fedBgFile "bg-setup.bmp"
  Call FedCreateBackground
  ${NSD_OnClick} $fedLink FedOnBrowse
  ${NSD_OnClick} $fedBtn FedOnInstallClick
  ${NSD_OnChange} $fedEdit FedOnPathChange
  Call FedUpdatePathHint
  nsDialogs::Show
FunctionEnd

Function FedSetupLeave
  ${If} $fedBusy == "2"
    Abort
  ${EndIf}
  System::Call 'user32::GetWindowTextW(p $fedEdit, t.r0, i 1024)'
  StrCpy $fedTmpPath $0
  StrCpy $fedFullCheck "1"
  Call FedNormalizePath
  ${If} $fedPathValid != "1"
    System::Call 'user32::SetWindowTextW(p $fedError, w "$fedPathError")'
    ShowWindow $fedError ${SW_SHOW}
    System::Call 'user32::SetFocus(p $fedEdit)'
    StrCpy $fedBusy "0"
    Abort
  ${EndIf}
  StrCpy $INSTDIR $fedNormPath
  System::Call 'user32::SetWindowTextW(p $fedEdit, w "$fedNormPath")'
  ${If} ${isNoDesktopShortcut}
    StrCpy $fedNoDesktopShortcut "1"
  ${Else}
    SendMessage $fedChk ${BM_GETCHECK} 0 0 $0
    ${If} $0 = ${BST_CHECKED}
      StrCpy $fedNoDesktopShortcut "0"
    ${Else}
      StrCpy $fedNoDesktopShortcut "1"
    ${EndIf}
  ${EndIf}
  !ifndef FEDERATION_PREVIEW
    ${If} $fedInstallAll == "1"
    ${AndIfNot} ${UAC_IsAdmin}
      Call FedElevate
      ${If} $fedElevateResult == "quit"
        Quit
      ${EndIf}
      ${If} $fedElevateResult != "continue"
        StrCpy $fedBusy "0"
        Abort
      ${EndIf}
    ${EndIf}
  !endif
  StrCpy $fedBusy "2"
FunctionEnd

/* ---------- 安装中页（复用原生 instfiles） ---------- */

Function FedInstShow
  Call FedInitLang
  FindWindow $0 "#32770" "" $HWNDPARENT
  StrCmp $fedActivityLive "1" 0 fed_show_new
  ; Never recreate the page's labels/buttons/background in the same live parent,
  ; even if the decorative activity HWND failed or disappeared.
  StrCmp $0 $fedInstDialog fed_show_done
  Call FedInstLeave
  FindWindow $0 "#32770" "" $HWNDPARENT
  fed_show_new:
  StrCpy $fedInstDialog $0
  StrCpy $fedActivityBar ""
  StrCpy $fedActivityRunning ""
  StrCpy $fedDialog $fedInstDialog
  GetDlgItem $fedInstProgress $fedInstDialog 1004
  GetDlgItem $fedInstStatus $fedInstDialog 1006
  GetDlgItem $fedInstLog $fedInstDialog 1016
  StrCpy $fedDetailsOpen "0"
  StrCpy $fedTickState "0"
  StrCpy $fedTimerId ""
  StrCpy $fedInstPhase "active"
  StrCpy $fedInstPhaseShown "active"
  !insertmacro FED_TEXT $fedTextActive "进行中" "Active"
  !insertmacro FED_TEXT $fedTextFinal "收尾" "Final"
  !insertmacro FED_TEXT $fedTextShow "查看详情" "View details"
  !insertmacro FED_TEXT $fedTextHide "收起详情" "Hide details"
  Call FedExtractButtons
  Call FedScaleLayout
  Call FedCreateFonts
  InitPluginsDir
  SetOutPath $PLUGINSDIR
  File /oname=bg-progress.bmp "${FEDERATION_ASSETS}\bg-progress.bmp"
  ; 隐藏原生“Show details”按钮（详情开关由本脚本控件接管）
  GetDlgItem $0 $fedInstDialog 1027
  System::Call 'user32::ShowWindow(p $0, i 0)'
  ; 1004 仍归安装模板：隐藏、移出客户区并使用空区域。即使插件重新显示
  ; 或重置其进度，它也不可能在活动轨道上绘制；不发送任何进度位置。
  ShowWindow $fedInstProgress ${SW_HIDE}
  System::Call 'user32::SetWindowPos(p $fedInstProgress, p 0, i -2, i -2, i 1, i 1, i 0x0094)'
  System::Call 'gdi32::CreateRectRgn(i 0, i 0, i 0, i 0) p.R4'
  ${If} $R4 != 0
    System::Call 'user32::SetWindowRgn(p $fedInstProgress, p $R4, i 0) i.R9'
    ${If} $R9 == 0
      System::Call 'gdi32::DeleteObject(p $R4)'
    ${EndIf}
  ${EndIf}
  ; 独立的可见 HWND 使用 PBS_MARQUEE | PBS_SMOOTH，自己处理 WM_TIMER /
  ; WM_PAINT。它只表示活动，不读取文件大小或原生进度；底轨和高亮同源绘制。
  !insertmacro FED_SCALE4 624 235 349 13
  ; 把系统边框留在可见区域之外，缩小窗口时也留出同样的边距。
  IntOp $R0 $R0 - 2
  IntOp $R1 $R1 - 2
  IntOp $R2 $R2 + 4
  IntOp $R3 $R3 + 4
  System::Call 'user32::CreateWindowExW(i 0, w "msctls_progress32", w "", i 0x44000009, i $R0, i $R1, i $R2, i $R3, p $fedInstDialog, i 4299, p 0, p 0) p.R9'
  StrCpy $fedActivityBar $R9
  IsWindow $fedActivityBar 0 fed_show_status
  System::Call 'uxtheme::SetWindowTheme(p $fedActivityBar, w "", w "")'
  SendMessage $fedActivityBar 0x0409 0 0xEFE87C
  SendMessage $fedActivityBar 0x2001 0 0x563425
  ; 对暂未显示的专用控件裁出 40 段。任一 GDI 操作失败就放弃该控件，
  ; 不显示未裁剪或不完整的轨道。靠真实状态及原生详情继续显示安装情况。
  System::Call 'gdi32::CreateRectRgn(i 0, i 0, i 0, i 0) p.R4'
  StrCmp $R4 0 fed_track_discard
  IntOp $R2 $R2 - 4
  IntOp $R3 $R3 - 2
  StrCpy $R5 0
  ${While} $R5 < 40
    IntOp $R6 $R5 * $R2
    IntOp $R6 $R6 / 40
    IntOp $R5 $R5 + 1
    IntOp $R7 $R5 * $R2
    IntOp $R7 $R7 / 40
    IntOp $R6 $R6 + 2
    IntOp $R7 $R7 + 1
    System::Call 'gdi32::CreateRectRgn(i $R6, i 2, i $R7, i $R3) p.R8'
    StrCmp $R8 0 fed_track_bad_region
    System::Call 'gdi32::CombineRgn(p $R4, p $R4, p $R8, i 2) i.R9'
    System::Call 'gdi32::DeleteObject(p $R8)'
    StrCmp $R9 0 fed_track_bad_region
  ${EndWhile}
  System::Call 'user32::SetWindowRgn(p $fedActivityBar, p $R4, i 1) i.R9'
  StrCmp $R9 0 fed_track_bad_region fed_show_status
  fed_track_bad_region:
  System::Call 'gdi32::DeleteObject(p $R4)'
  fed_track_discard:
  System::Call 'user32::DestroyWindow(p $fedActivityBar)'
  StrCpy $fedActivityBar ""
  fed_show_status:
  ; 原生状态文字：复用为信息行，随真实安装事件更新
  !insertmacro FED_SCALE4 624 263 349 24
  System::Call 'user32::SetWindowPos(p $fedInstStatus, p 0, i $R0, i $R1, i $R2, i $R3, i 0x0004)'
  SetCtlColors $fedInstStatus 0xADBEDE 0x0D143A
  !insertmacro FED_APPLY_FONT $fedInstStatus $fedFontBody
  System::Call 'user32::GetWindowLongW(p $fedInstStatus, i -16) i.R0'
  IntOp $R0 $R0 | 0x4680
  System::Call 'user32::SetWindowLongW(p $fedInstStatus, i -16, i $R0)'
  System::Call 'user32::ShowWindow(p $fedInstStatus, i 5)'
  !insertmacro FED_TEXT $fedTmpText "正在写入应用文件…" "Writing application files…"
  System::Call 'user32::SetWindowTextW(p $fedInstStatus, w "$fedTmpText")'
  ; 原生详情列表：移到面板内，深色配色（COLORREF 为 BGR），默认收起；内容为真实安装记录
  !insertmacro FED_SCALE4 624 292 349 112
  System::Call 'user32::SetWindowPos(p $fedInstLog, p 0, i $R0, i $R1, i $R2, i $R3, i 0x0004)'
  System::Call 'user32::SendMessageW(p $fedInstLog, i 0x1001, i 0, i 0x3A140D)'
  System::Call 'user32::SendMessageW(p $fedInstLog, i 0x1024, i 0, i 0xF3D4C1)'
  System::Call 'user32::SendMessageW(p $fedInstLog, i 0x1026, i 0, i 0x3A140D)'
  !insertmacro FED_APPLY_FONT $fedInstLog $fedFontSmall
  IntOp $R2 $R2 - 8
  System::Call 'user32::SendMessageW(p $fedInstLog, i 0x101E, i 0, i $R2)'
  System::Call 'user32::ShowWindow(p $fedInstLog, i 0)'
  ; 活动条不代表总体百分比；状态行仍保留原生文件级信息。
  !insertmacro FED_TEXT $fedTmpText "安装活动（非总进度）" "Activity (not total)"
  !insertmacro FED_W32_LABEL $fedTitle 624 193 220 27 0x54000200 4200
  SetCtlColors $fedTitle 0xF3F6FF transparent
  !insertmacro FED_APPLY_FONT $fedTitle $fedFontTitle
  ; 4206 为动态阶段文案，使用与背景接近的不透明底色避免叠印。
  StrCpy $fedTmpText $fedTextActive
  !insertmacro FED_SCALE4 900 193 73 27
  System::Call 'user32::CreateWindowExW(i 0, w "Static", w "$fedTmpText", i 0x54000202, i $R0, i $R1, i $R2, i $R3, p $fedInstDialog, i 4206, p 0, p 0) p.R9'
  StrCpy $fedPct $R9
  SetCtlColors $fedPct 0x88F2EC 0x0E163A
  !insertmacro FED_APPLY_FONT $fedPct $fedFontPct
  !insertmacro FED_CREATE_CHROME_W32 1
  ; 保留自动复选框的切换语义，BS_PUSHLIKE | BS_BITMAP 去掉多余的方框。
  StrCpy $fedTmpText $fedTextShow
  Call FedRenderButton
  StrCpy $fedShowBmp $R8
  StrCpy $fedTmpText $fedTextHide
  Call FedRenderButton
  StrCpy $fedHideBmp $R8
  !insertmacro FED_SCALE4 624 410 349 53
  System::Call 'user32::CreateWindowExW(i 0, w "Button", w "$fedTextShow", i 0x54011F83, i $R0, i $R1, i $R2, i $R3, p $fedInstDialog, i 4002, p 0, p 0) p.R9'
  StrCpy $fedInstBtn $R9
  SendMessage $fedInstBtn 0x00F7 0 $fedShowBmp
  StrCpy $fedBgFile "bg-progress.bmp"
  Call FedCreateBackgroundW32
  StrCpy $fedActivityLive "1"
  IsWindow $fedActivityBar 0 fed_show_controls
  System::Call 'user32::SetWindowPos(p $fedActivityBar, p 0, i 0, i 0, i 0, i 0, i 0x0053) i.R9'
  StrCmp $R9 0 fed_show_start_failed
  ; PBM_SETMARQUEE only starts the activity clock, it never sets a position.
  SendMessage $fedActivityBar 0x040A 1 100 $fedActivityRunning
  StrCmp $fedActivityRunning "1" fed_show_controls
  fed_show_start_failed:
  ; A failed start is not "progress"; discard the decorative child only.
  System::Call 'user32::DestroyWindow(p $fedActivityBar)'
  StrCpy $fedActivityBar ""
  StrCpy $fedActivityRunning ""
  fed_show_controls:
  ; 旧回调只管理详情和阶段文案，不推进活动动画。
  ; 回调只用内置指令与本脚本私有变量，不使用寄存器 / 栈 / 插件调用
  ${StdUtils.TimerCreate} $fedTimerId FedInstTick 100
  StrCmp $fedTimerId "error" fed_show_timer_error
  StrCmp $fedTimerId "0" fed_show_timer_error fed_show_done
  fed_show_timer_error:
  StrCpy $fedTimerId ""
  fed_show_done:
FunctionEnd

Function FedInstTick
  StrCmp $fedActivityLive "1" 0 fed_tick_end
  IsWindow $fedInstDialog 0 fed_tick_end
  IsWindow $fedInstBtn 0 fed_tick_end
  GetDlgItem $fedActivityCheck $fedInstDialog 4002
  StrCmp $fedActivityCheck $fedInstBtn 0 fed_tick_end
  IfAbort 0 fed_tick_details
  ; After a real abort keep the native error/details available, without motion.
  StrCmp $fedActivityRunning "1" 0 fed_tick_details
  GetDlgItem $fedActivityCheck $fedInstDialog 4299
  StrCmp $fedActivityCheck $fedActivityBar 0 fed_tick_details
  IsWindow $fedActivityBar 0 fed_tick_details
  SendMessage $fedActivityBar 0x040A 0 0
  StrCpy $fedActivityRunning ""
  fed_tick_details:
  SendMessage $fedInstBtn ${BM_GETCHECK} 0 0 $fedTickState
  StrCmp $fedTickState $fedDetailsOpen fed_tick_phase
  StrCpy $fedDetailsOpen $fedTickState
  StrCmp $fedTickState "1" fed_tick_show
    ShowWindow $fedInstLog ${SW_HIDE}
    SendMessage $fedInstBtn ${WM_SETTEXT} 0 "STR:$fedTextShow"
    SendMessage $fedInstBtn 0x00F7 0 $fedShowBmp
    Goto fed_tick_phase
  fed_tick_show:
    ShowWindow $fedInstLog ${SW_SHOW}
    SendMessage $fedInstBtn ${WM_SETTEXT} 0 "STR:$fedTextHide"
    SendMessage $fedInstBtn 0x00F7 0 $fedHideBmp
  fed_tick_phase:
  ; 两个原生进度写入者共享 1004；只有真实模板阶段钩子能切换文案。
  StrCmp $fedInstPhase $fedInstPhaseShown fed_tick_end
  StrCmp $fedInstPhase "finalizing" 0 fed_tick_end
  StrCpy $fedTickText $fedTextFinal
  SendMessage $fedPct ${WM_SETTEXT} 0 "STR:$fedTickText" $fedTickState
  StrCmp $fedTickState "0" fed_tick_end
  StrCpy $fedInstPhaseShown $fedInstPhase
  fed_tick_end:
  Return
FunctionEnd

Function FedInstLeave
  StrCpy $fedActivityLive ""
  ${If} $fedTimerId != ""
    ${StdUtils.TimerDestroy} $fedTmpText $fedTimerId
    StrCpy $fedTimerId ""
  ${EndIf}
  IsWindow $fedInstDialog 0 fed_leave_clear
  IsWindow $fedActivityBar 0 fed_leave_clear
  GetDlgItem $fedActivityCheck $fedInstDialog 4299
  StrCmp $fedActivityCheck $fedActivityBar 0 fed_leave_clear
  SendMessage $fedActivityBar 0x040A 0 0
  System::Call 'user32::DestroyWindow(p $fedActivityBar)'
  fed_leave_clear:
  StrCpy $fedActivityBar ""
  StrCpy $fedActivityRunning ""
  StrCpy $fedInstDialog ""
  StrCpy $fedInstBtn ""
  StrCpy $fedInstPhase ""
  StrCpy $fedInstPhaseShown ""
FunctionEnd

Function .onGUIEnd
  ; A cancelled dialog can be destroyed without visiting the normal leave hook.
  StrCmp $fedActivityLive "1" 0 fed_gui_end
  Call FedInstLeave
  fed_gui_end:
FunctionEnd

Function .onInstFailed
  ; Do not navigate or change the installation result. Keep native errors and
  ; the details toggle on screen; stop only the decorative activity.
  StrCmp $fedActivityLive "1" 0 fed_failed_end
  IsWindow $fedInstDialog 0 fed_failed_end
  IsWindow $fedActivityBar 0 fed_failed_end
  GetDlgItem $fedActivityCheck $fedInstDialog 4299
  StrCmp $fedActivityCheck $fedActivityBar 0 fed_failed_end
  SendMessage $fedActivityBar 0x040A 0 0
  StrCpy $fedActivityRunning ""
  fed_failed_end:
FunctionEnd

!ifndef FEDERATION_PREVIEW
; Only the actual files-written hook calls this function. Preserve the
; template worker's existing error flag and never use its registers/stack data.
Function FedDeliverFinalPhase
  IfSilent fed_hook_done
  StrCmp $fedActivityLive "1" 0 fed_hook_done
  IfErrors fed_hook_had_error
  Call FedTryFinalLabel
  ClearErrors
  Return
  fed_hook_had_error:
  Call FedTryFinalLabel
  SetErrors
  fed_hook_done:
FunctionEnd

Function FedTryFinalLabel
  IsWindow $fedInstDialog 0 fed_hook_return
  IsWindow $fedPct 0 fed_hook_return
  GetDlgItem $fedHookLabel $fedInstDialog 4206
  StrCmp $fedHookLabel $fedPct 0 fed_hook_return
  StrCmp $fedInstPhaseShown "finalizing" fed_hook_return
  SendMessage $fedHookLabel ${WM_SETTEXT} 0 "STR:$fedTextFinal" $fedHookResult /TIMEOUT=100
  StrCmp $fedHookResult "1" 0 fed_hook_return
  StrCpy $fedInstPhaseShown "finalizing"
  fed_hook_return:
FunctionEnd
!endif

/* ---------- 安装完成页 ---------- */

Function FedOnFinishClick
  ${If} $fedBusy != "0"
    Return
  ${EndIf}
  ; 忽略进度页解压期间排队的点击，避免刚进入完成页就被误触发退出
  System::Call 'kernel32::GetTickCount() i.R0'
  IntOp $R0 $R0 - $fedFinishTick
  ${If} $R0 < 400
    Return
  ${EndIf}
  StrCpy $fedBusy "1"
  EnableWindow $fedBtn 0
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${BM_CLICK} 0 0
FunctionEnd

Function FedFinishCreate
  StrCpy $fedBusy "0"
  StrCpy $fedLaunched "0"
  Call FedInitLang
  Call FedExtractButtons
  nsDialogs::Create 1018
  Pop $fedDialog
  Call FedScaleLayout
  Call FedCreateFonts
  SetCtlColors $fedDialog 0xF3F6FF 0x0D143A
  InitPluginsDir
  SetOutPath $PLUGINSDIR
  File /oname=bg-finish.bmp "${FEDERATION_ASSETS}\bg-finish.bmp"
  ; 标题与说明
  !insertmacro FED_TEXT $fedTmpText "安装完成" "Installation Complete"
  !insertmacro FED_LABEL $fedTitle 624 189 349 36 "$fedTmpText" "${SS_LEFT}|${SS_CENTERIMAGE}"
  SetCtlColors $fedTitle 0xF3F6FF transparent
  !insertmacro FED_APPLY_FONT $fedTitle $fedFontTitleBig
  !insertmacro FED_TEXT $fedTmpText "准备就绪，开始编排你的第一条轴。" "Ready to plan your first rotation."
  !insertmacro FED_LABEL $fedHint 624 231 349 23 "$fedTmpText" "${SS_LEFT}|${SS_CENTERIMAGE}|${SS_NOPREFIX}"
  SetCtlColors $fedHint 0xADBEDE transparent
  !insertmacro FED_APPLY_FONT $fedHint $fedFontBody
  ; 完成后启动复选框（runAfterFinish=false 时不显示）
  !ifndef HIDE_RUN_AFTER_FINISH
    !insertmacro FED_TEXT $fedTmpText "完成后启动 WWAxis" "Launch WWAxis"
    !insertmacro FED_SCALE4 624 266 310 26
    nsDialogs::CreateControl BUTTON "${WS_CHILD}|${WS_VISIBLE}|${WS_CLIPSIBLINGS}|${WS_TABSTOP}|${BS_AUTOCHECKBOX}|${BS_VCENTER}" 0 $R0 $R1 $R2 $R3 "$fedTmpText"
    Pop $fedRunCheck
    System::Call 'uxtheme::SetWindowTheme(p $fedRunCheck, w "", w "")'
    SendMessage $fedRunCheck ${BM_SETCHECK} ${BST_CHECKED} 0
    SetCtlColors $fedRunCheck 0xF3F6FF transparent
    !insertmacro FED_APPLY_FONT $fedRunCheck $fedFontBody
  !endif
  ; 完成按钮
  !insertmacro FED_TEXT $fedTmpText "完成" "Finish"
  !insertmacro FED_PRIMARY_BUTTON
  !insertmacro FED_CREATE_CHROME 2
  StrCpy $fedBgFile "bg-finish.bmp"
  Call FedCreateBackground
  ${NSD_OnClick} $fedBtn FedOnFinishClick
  System::Call 'kernel32::GetTickCount() i.R0'
  StrCpy $fedFinishTick $R0
  nsDialogs::Show
FunctionEnd

Function FedFinishLeave
  ${If} $fedBusy == "2"
    Abort
  ${EndIf}
  ; 完成页刚显示时忽略队列中的回车 / 默认按钮触发
  System::Call 'kernel32::GetTickCount() i.R0'
  IntOp $R0 $R0 - $fedFinishTick
  ${If} $R0 < 400
    StrCpy $fedBusy "0"
    Abort
  ${EndIf}
  StrCpy $fedBusy "2"
  !ifndef HIDE_RUN_AFTER_FINISH
    ${If} $fedLaunched != "1"
      SendMessage $fedRunCheck ${BM_GETCHECK} 0 0 $0
      ${If} $0 = ${BST_CHECKED}
        StrCpy $fedLaunched "1"
        !ifndef FEDERATION_PREVIEW
          StrCpy $fedLaunchTarget "$fedLaunchLink"
          ${If} $fedLaunchTarget == ""
            StrCpy $fedLaunchTarget "$INSTDIR\${APP_FILENAME}.exe"
          ${EndIf}
          ${If} ${isUpdated}
            StrCpy $fedTmpText "--updated"
          ${Else}
            StrCpy $fedTmpText ""
          ${EndIf}
          ${StdUtils.ExecShellAsUser} $0 "$fedLaunchTarget" "open" "$fedTmpText"
        !endif
      ${EndIf}
    ${EndIf}
  !endif
FunctionEnd

!macroend
!ifdef FEDERATION_PREVIEW
  !insertmacro customHeader
!endif

/* ---------- electron-builder 钩子 ---------- */

; 快捷方式创建前生效：取消勾选时跳过 addDesktopLink，不删除用户已有快捷方式
!ifmacrodef _isNoDesktopShortcut
  !macroundef _isNoDesktopShortcut
  !macro _isNoDesktopShortcut _a _b _t _f
    ${StdUtils.TestParameter} $R9 "no-desktop-shortcut"
    StrCmp "$R9" "true" `${_t}` 0
    StrCmp "$fedNoDesktopShortcut" "1" `${_t}` `${_f}`
  !macroend
!endif

!ifndef FEDERATION_PREVIEW

; 恢复详情输出（模板在安装节开头执行 SetDetailsPrint none），
; 让进度页“查看详情”显示 NSIS / Nsis7z 的真实安装记录；逻辑与原模板一致
!macro customUnInstallCheck
  SetDetailsPrint both
  !insertmacro FED_TEXT $fedTmpText "正在写入应用文件…" "Writing application files…"
  DetailPrint "$fedTmpText"
  IfErrors 0 +3
  DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
  Return
  ${if} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
    DetailPrint `Uninstall was not successful. Uninstaller error code: $R0.`
    SetErrorLevel 2
    Quit
  ${endif}
!macroend

; 应用包解压并写入安装目录后记录真实阶段
!macro customFiles_x64
  ; 原模板解包与复制流程已返回；后续是安装信息与链接等收尾动作。
  StrCpy $fedInstPhase "finalizing"
  Call FedDeliverFinalPhase
  !insertmacro FED_TEXT $fedTmpText "应用文件写入完成：$INSTDIR" "Application files written to: $INSTDIR"
  DetailPrint "$fedTmpText"
!macroend

; 保留 electron-builder 安装逻辑；记录启动目标与真实安装结果
!macro customInstall
  StrCpy $fedLaunchLink "$launchLink"
  !insertmacro FED_TEXT $fedTmpText "安装完成：$INSTDIR" "Installed to: $INSTDIR"
  DetailPrint "$fedTmpText"
  ${If} ${isNoDesktopShortcut}
    !insertmacro FED_TEXT $fedTmpText "桌面快捷方式：已取消" "Desktop shortcut: disabled"
  ${Else}
    !insertmacro FED_TEXT $fedTmpText "桌面快捷方式：已启用" "Desktop shortcut: enabled"
  ${EndIf}
  DetailPrint "$fedTmpText"
!macroend

; 记录安装范围供自定义页判断；提权后的内层实例沿用“所有用户”安装模式；
; 同时按模板 instFilesPre 的规则规范化目录（目录页已省略）
!macro customInit
  ${If} $installMode == "all"
    StrCpy $fedInstallAll "1"
  ${Else}
    StrCpy $fedInstallAll "0"
  ${EndIf}
  ${If} ${UAC_IsInnerInstance}
  ${AndIf} ${UAC_IsAdmin}
    !insertmacro setInstallModePerAllUsers
    StrCpy $fedInstallAll "1"
  ${EndIf}
  ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
  ${If} $0 == ""
    StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
  ${EndIf}
!macroend

; 安装范围页不显示：沿用 initMultiUser 已确定的范围并直接跳过该页；
; 若为“所有用户”且当前非管理员，由该页原有逻辑触发 UAC 提权
!macro customInstallmode
  ${If} $installMode == "all"
    StrCpy $isForceMachineInstall "1"
  ${Else}
    StrCpy $isForceCurrentInstall "1"
  ${EndIf}
!macroend

; 在目录页位置插入自定义安装设置页；并为随后插入的 MUI_PAGE_INSTFILES 提供 SHOW/LEAVE
!macro customPageAfterChangeDir
  Page custom FedSetupCreate FedSetupLeave
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW FedInstShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE FedInstLeave
!macroend

; 自定义完成页（接管启动选项与 --updated / 静默启动语义）
!macro customFinishPage
  Page custom FedFinishCreate FedFinishLeave
!macroend

!endif ; FEDERATION_PREVIEW

!endif ; BUILD_UNINSTALLER
!endif ; FEDERATION_INSTALLER_NSH
