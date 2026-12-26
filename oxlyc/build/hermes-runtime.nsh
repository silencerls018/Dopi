; All DOPI editions use the same placement, with distinct installation owners.
!ifndef DOPI_HERMES_SUPPORTED_ID
  !if "${APP_ID}" == "com.oxlyc.app"
    !define DOPI_HERMES_SUPPORTED_ID
  !else if "${APP_ID}" == "com.oxlyc.v8"
    !define DOPI_HERMES_SUPPORTED_ID
  !endif
!endif
!ifdef DOPI_HERMES_SUPPORTED_ID
!include LogicLib.nsh
!include FileFunc.nsh
!ifndef DOPI_HERMES_SHARED_DEFINED
!define DOPI_HERMES_SHARED_DEFINED
!define DOPI_HERMES_OWNER_FILE ".dopi-hermes-runtime-owner.ini"
!define DOPI_HERMES_SCHEMA "dopi-hermes-runtime/v1"
Var DopiHermesRoot
Var DopiHermesInstallDir
Var DopiHermesSafety
Var DopiHermesRootItems

!macro DopiHermesSafetyFunctions PREFIX
Function ${PREFIX}DopiHermesPaths
  ; NSIS GetFullPathName fails after the application leaf has been removed.
  System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i ${NSIS_MAX_STRLEN}, w .r0, p 0) i.r1'
  ${If} $1 == 0
  ${OrIf} $1 >= ${NSIS_MAX_STRLEN}
    StrCpy $DopiHermesSafety "unsafe"
    Return
  ${EndIf}
  StrCpy $DopiHermesInstallDir $0
  dopi_trim_separator:
    StrCpy $0 $DopiHermesInstallDir 1 -1
    ${If} $0 == "\"
      StrCpy $DopiHermesInstallDir $DopiHermesInstallDir -1
      Goto dopi_trim_separator
    ${EndIf}
  StrLen $0 $DopiHermesInstallDir
  ; Do not let NSIS truncate the owner path into an unrelated location.
  StrLen $1 ".hermes-runtime\${DOPI_HERMES_OWNER_FILE}"
  IntOp $1 $1 + $0
  ${If} $0 <= 3
  ${OrIf} $1 >= ${NSIS_MAX_STRLEN}
    StrCpy $DopiHermesSafety "unsafe"
    Return
  ${EndIf}
  StrCpy $DopiHermesRoot "$DopiHermesInstallDir.hermes-runtime"
  StrCpy $DopiHermesSafety "ok"
  ${GetParent} $DopiHermesRoot $0
  dopi_ancestor_loop:
    System::Call 'kernel32::GetFileAttributesW(w r0) i.r1'
    ${If} $1 == -1
      StrCpy $DopiHermesSafety "unsafe"
      Return
    ${EndIf}
    IntOp $2 $1 & 0x400
    ${If} $2 != 0
      StrCpy $DopiHermesSafety "unsafe"
      Return
    ${EndIf}
    ${GetParent} $0 $1
    ${If} $1 == ""
    ${OrIf} $1 == $0
      Return
    ${EndIf}
    StrCpy $0 $1
    Goto dopi_ancestor_loop
FunctionEnd

; Enumerate with Win32 + ?e. NSIS FindNext's error flag cannot distinguish EOF
; from access denied, and GetLastError after a separate plugin load is unreliable.
Function ${PREFIX}DopiHermesCheckTree
  Exch $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  StrCpy $1 -1
  StrCpy $5 0
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r3'
  ${If} $3 == -1
    StrCpy $DopiHermesSafety "unsafe"
    Goto dopi_tree_done
  ${EndIf}
  IntOp $4 $3 & 0x400
  ${If} $4 != 0
    StrCpy $DopiHermesSafety "unsafe"
    Goto dopi_tree_done
  ${EndIf}
  IntOp $4 $3 & 0x10
  ${If} $4 == 0
    ${If} $0 == $DopiHermesRoot
      StrCpy $DopiHermesSafety "unsafe"
    ${EndIf}
    Goto dopi_tree_done
  ${EndIf}
  ; WIN32_FIND_DATAW is 592 bytes; cFileName begins at byte 44.
  System::Alloc 592
  Pop $5
  ${If} $5 == 0
    StrCpy $DopiHermesSafety "unsafe"
    Goto dopi_tree_done
  ${EndIf}
  IntOp $6 $5 + 44
  System::Call 'kernel32::FindFirstFileW(w "$0\*.*", p r5) p.r1 ?e'
  Pop $4
  ${If} $1 = -1
    ${If} $4 != 2
    ${AndIf} $4 != 18
      StrCpy $DopiHermesSafety "unsafe"
    ${EndIf}
    Goto dopi_tree_done
  ${EndIf}
  dopi_tree_next:
    System::Call '*$6(&w260 .r2)'
    ${If} $2 != "."
    ${AndIf} $2 != ".."
      ${If} $0 == $DopiHermesRoot
        IntOp $DopiHermesRootItems $DopiHermesRootItems + 1
        System::Call 'kernel32::GetFileAttributesW(w "$0\$2") i.r3'
        IntOp $4 $3 & 0x10
        ${If} $2 == "${DOPI_HERMES_OWNER_FILE}"
          ${If} $4 != 0
            StrCpy $DopiHermesSafety "unsafe"
            Goto dopi_tree_done
          ${EndIf}
        ${ElseIf} $2 == "stable"
        ${OrIf} $2 == "official"
        ${OrIf} $2 == "build"
          ${If} $4 == 0
            StrCpy $DopiHermesSafety "unsafe"
            Goto dopi_tree_done
          ${EndIf}
        ${Else}
          StrCpy $DopiHermesSafety "unsafe"
          Goto dopi_tree_done
        ${EndIf}
      ${EndIf}
      Push "$0\$2"
      Call ${PREFIX}DopiHermesCheckTree
      ${If} $DopiHermesSafety != "ok"
        Goto dopi_tree_done
      ${EndIf}
    ${EndIf}
    System::Call 'kernel32::FindNextFileW(p r1, p r5) i.r3 ?e'
    Pop $4
    ${If} $3 == 0
      ${If} $4 != 18
        StrCpy $DopiHermesSafety "unsafe"
      ${EndIf}
      Goto dopi_tree_done
    ${EndIf}
    Goto dopi_tree_next
  dopi_tree_done:
    ${If} $1 <> -1
      System::Call 'kernel32::FindClose(p r1)'
    ${EndIf}
    ${If} $5 != 0
      System::Free $5
    ${EndIf}
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
FunctionEnd

Function ${PREFIX}DopiHermesValidateOwnedRoot
  Call ${PREFIX}DopiHermesPaths
  ${If} $DopiHermesSafety != "ok"
    Return
  ${EndIf}
  System::Call 'kernel32::GetFileAttributesW(w "$DopiHermesRoot") i.r0 ?e'
  Pop $1
  ${If} $0 == -1
    ${If} $1 == 2
    ${OrIf} $1 == 3
      StrCpy $DopiHermesSafety "absent"
    ${Else}
      StrCpy $DopiHermesSafety "unsafe"
    ${EndIf}
    Return
  ${EndIf}
  StrCpy $DopiHermesRootItems 0
  Push "$DopiHermesRoot"
  Call ${PREFIX}DopiHermesCheckTree
  ${If} $DopiHermesSafety != "ok"
    Return
  ${EndIf}
  ReadINIStr $0 "$DopiHermesRoot\${DOPI_HERMES_OWNER_FILE}" "runtime" "schema"
  ReadINIStr $1 "$DopiHermesRoot\${DOPI_HERMES_OWNER_FILE}" "runtime" "appId"
  ReadINIStr $2 "$DopiHermesRoot\${DOPI_HERMES_OWNER_FILE}" "runtime" "installDir"
  ${If} $0 != "${DOPI_HERMES_SCHEMA}"
  ${OrIf} $1 != "${APP_ID}"
  ${OrIf} $2 != $DopiHermesInstallDir
    StrCpy $DopiHermesSafety "unsafe"
  ${EndIf}
FunctionEnd
!macroend
!endif

!ifdef BUILD_UNINSTALLER
!insertmacro DopiHermesSafetyFunctions "un."
!macro customUnInit
  ; This option never becomes a shortcut for deleting chats or account data.
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "--delete-app-data" $1
  ${IfNot} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "此卸载程序保留聊天、角色和项目数据，不支持删除应用用户数据的参数。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  !ifmacrodef dopiPrivateUnInit
    !insertmacro dopiPrivateUnInit
  !endif
!macroend

!macro customUnInstallSection
Section "un.同时删除 Hermes 运行环境" DopiHermesRuntimeSection
  ; An application upgrade never clears runtime, even in silent selected mode.
  ${If} ${isUpdated}
    DetailPrint "正在更新程序，保留 Hermes 运行环境。"
    Return
  ${EndIf}
  Call un.DopiHermesValidateOwnedRoot
  ${If} $DopiHermesSafety == "absent"
    Return
  ${EndIf}
  ${If} $DopiHermesSafety != "ok"
    MessageBox MB_OK|MB_ICONEXCLAMATION "Hermes 目录的归属或内容无法安全确认，已保留该目录。聊天、角色和项目数据未删除。" /SD IDOK
    SetErrorLevel 2
    Return
  ${EndIf}
  ; Delete only runtime namespaces; never APPDATA, a profile, or a project.
  ClearErrors
  RMDir /r "$DopiHermesRoot\stable"
  RMDir /r "$DopiHermesRoot\official"
  RMDir /r "$DopiHermesRoot\build"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "Hermes 运行环境仍被占用或无权删除，剩余文件已保留。聊天、角色和项目数据未删除。" /SD IDOK
    SetErrorLevel 2
    Return
  ${EndIf}
  Delete "$DopiHermesRoot\${DOPI_HERMES_OWNER_FILE}"
  RMDir "$DopiHermesRoot"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "Hermes 运行环境目录未能完全清理，请关闭相关进程后重试。" /SD IDOK
    SetErrorLevel 2
  ${EndIf}
SectionEnd
!macroend
!else
!insertmacro DopiHermesSafetyFunctions ""
Function DopiHermesPrepareRoot
  Call DopiHermesPaths
  ${If} $DopiHermesSafety != "ok"
    Return
  ${EndIf}
  System::Call 'kernel32::GetFileAttributesW(w "$DopiHermesRoot") i.r0 ?e'
  Pop $1
  ${If} $0 != -1
    ; Existing owned runtimes survive reinstallation and application updates.
    IfFileExists "$DopiHermesRoot\${DOPI_HERMES_OWNER_FILE}" dopi_existing_root
    StrCpy $DopiHermesRootItems 0
    Push "$DopiHermesRoot"
    Call DopiHermesCheckTree
    ${If} $DopiHermesSafety != "ok"
      Return
    ${EndIf}
    ${If} $DopiHermesRootItems != 0
      StrCpy $DopiHermesSafety "unsafe"
      Return
    ${EndIf}
  ${Else}
    ${If} $1 != 2
    ${AndIf} $1 != 3
      StrCpy $DopiHermesSafety "unsafe"
      Return
    ${EndIf}
    ClearErrors
    CreateDirectory "$DopiHermesRoot"
    ${If} ${Errors}
      StrCpy $DopiHermesSafety "unwritable"
      Return
    ${EndIf}
  ${EndIf}
  ; CREATE_NEW protects an existing owner marker even if another instance
  ; created it between our directory check and this write.
  System::Call 'kernel32::CreateFileW(w "$DopiHermesRoot\${DOPI_HERMES_OWNER_FILE}", i 0x40000000, i 0, p 0, i 1, i 0x80, p 0) p.r0'
  ${If} $0 = -1
    StrCpy $DopiHermesSafety "unwritable"
    Return
  ${EndIf}
  ; Unicode BOM makes the Windows INI APIs preserve Chinese install paths.
  FileWriteUTF16LE /BOM $0 "[runtime]$\r$\nschema=${DOPI_HERMES_SCHEMA}$\r$\nappId=${APP_ID}$\r$\n"
  FileWriteUTF16LE $0 "installDir=$DopiHermesInstallDir$\r$\n"
  FileClose $0
  dopi_existing_root:
    Call DopiHermesValidateOwnedRoot
FunctionEnd
!macro customInstall
  ; The companion is optional. Do not adopt a foreign directory or redirect
  ; the runtime into user data. Hermes retries its own checks when requested.
  Call DopiHermesPrepareRoot
  ${If} $DopiHermesSafety != "ok"
    DetailPrint "无法安全准备 Hermes 运行目录，继续安装 Dopi。使用 Hermes 时请检查安装位置和写入权限。"
    ClearErrors
  ${EndIf}
!macroend
!endif
!endif
