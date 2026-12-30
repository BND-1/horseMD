; Custom NSIS hooks for HorseMD.
;
; 1) Adds an "Open with HorseMD" entry to the right-click menu of folders, so a
;    whole directory can be opened as a workspace straight from Explorer.
; 2) Makes uninstall SURGICAL: it removes only the files we installed, so a file
;    the user saved inside the install folder (e.g. a Markdown note next to the
;    app) is preserved instead of being wiped by a blanket "RMDir /r $INSTDIR".
;
; 3) Installs into the folder it was given, blanks and all (see below).
;
; Registry entries are written under HKCU\Software\Classes (per-user) so they
; work without admin rights, matching the per-user install.

;
; An update starts this installer with `/D=<folder of the running app>`
; (main/update-core.js). NSIS wants that last and without quotes and reads it
; to the end of the line, but electron-builder's multiUser.nsh reads it again
; with StdUtils.GetParameter, which stops at the first blank: HorseMD in
; C:\Program Files\HorseMD was updated into C:\Program, and Windows warns about
; a folder of that name at every start (user reports 2026-12-30). So "D" is read
; here, by NSIS's own rule. In the installer, not in the app: the versions out
; there start it the same way.
; A copy that such an update left in C:\Program (or C:\Program1, the name
; Windows offers to give it), or in C:\Users\Zhang for "Zhang San", goes back to
; the ordinary folder.
!ifndef BUILD_UNINSTALLER
!macro customHeader
  Var /GLOBAL hmCutDir
  !undef StdUtils.GetParameter
  !define StdUtils.GetParameter '!insertmacro hmGetParameter'
!macroend

!macro hmGetParameter out name default
  !if "${name}" == "D"
    !insertmacro hmInstallDir ${out}
  !else
    !insertmacro _StdU_GetParameter ${out} "${name}" "${default}"
  !endif
!macroend

; $1 = the part of ${path} before its first blank, "" when it has none.
!macro hmBeforeBlank path
  StrCpy $1 ""
  StrCpy $2 0
  ${Do}
    StrCpy $3 "${path}" 1 $2
    ${If} $3 == ""
      ${ExitDo}
    ${ElseIf} $3 == " "
      StrCpy $1 "${path}" $2
      ${ExitDo}
    ${EndIf}
    IntOp $2 $2 + 1
  ${Loop}
!macroend

; ${out} = the folder to install into, "" = the one $INSTDIR already has
; (the registry's, else the default).
!macro hmInstallDir out
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  System::Call 'kernel32::GetCommandLine() t .r0'
  StrCpy $4 ""
  StrCpy $2 0
  ${Do}
    StrCpy $3 $0 4 $2
    ${If} $3 == ""
      ${ExitDo}
    ${ElseIf} $3 == " /D="
    ${OrIf} $3 == '"/D='
      IntOp $2 $2 + 4
      StrCpy $4 $0 "" $2
      ; In quotes (typed by hand): up to the closing one.
      StrCpy $1 $4 1
      ${If} $1 == '"'
        StrCpy $4 $4 "" 1
      ${EndIf}
      ${If} $1 == '"'
      ${OrIf} $3 == '"/D='
        StrCpy $2 0
        ${Do}
          StrCpy $3 $4 1 $2
          ${If} $3 == '"'
          ${OrIf} $3 == ""
            StrCpy $4 $4 $2
            ${ExitDo}
          ${EndIf}
          IntOp $2 $2 + 1
        ${Loop}
      ${EndIf}
      ${ExitDo}
    ${EndIf}
    IntOp $2 $2 + 1
  ${Loop}

  ; $0 = where it goes now, $3 = the ordinary folder of this kind of install.
  StrCpy $0 $4
  ${If} $0 == ""
    StrCpy $0 $INSTDIR
  ${EndIf}
  ${If} $installMode == "all"
    StrCpy $3 "$PROGRAMFILES64\${APP_FILENAME}"
  ${Else}
    StrCpy $3 "$LOCALAPPDATA\Programs\${APP_FILENAME}"
  ${EndIf}
  Push $3
  !insertmacro hmBeforeBlank "$PROGRAMFILES64"
  ${If} $1 != ""
    ${If} $0 == $1
    ${OrIf} $0 == "$11"
      StrCpy $hmCutDir $0
    ${EndIf}
  ${EndIf}
  !insertmacro hmBeforeBlank "$LOCALAPPDATA"
  ${If} $1 != ""
  ${AndIf} $0 == $1
    StrCpy $hmCutDir $0
  ${EndIf}
  Pop $3
  ${If} $hmCutDir != ""
  ${AndIf} $0 == $hmCutDir
    StrCpy $4 $3
  ${EndIf}

  StrCpy $R9 $4
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  StrCpy ${out} $R9
!macroend
!endif

!macro customInstall
  ; The folder a cut path had made: ours in C:\Program(1), only the folder
  ; itself (when empty) anywhere else.
  ${If} $hmCutDir != ""
  ${AndIf} $hmCutDir != $INSTDIR
    StrCpy $R8 $hmCutDir "" 2
    ${If} $R8 == "\Program"
    ${OrIf} $R8 == "\Program1"
      !insertmacro hmRemoveShippedFiles $hmCutDir
    ${EndIf}
    SetOutPath $INSTDIR
    RMDir $hmCutDir
  ${EndIf}

  ; Right-clicking a folder
  WriteRegStr HKCU "Software\Classes\Directory\shell\HorseMD" "" "Open with HorseMD"
  WriteRegStr HKCU "Software\Classes\Directory\shell\HorseMD" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WriteRegStr HKCU "Software\Classes\Directory\shell\HorseMD\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  ; Right-clicking the empty background inside a folder
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\HorseMD" "" "Open with HorseMD"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\HorseMD" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\HorseMD\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%V"'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\Directory\shell\HorseMD"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\HorseMD"
!macroend

; Replaces electron-builder's default "RMDir /r $INSTDIR" — which would wipe the
; WHOLE install folder. Because the install directory is now user-selectable
; (allowToChangeInstallationDirectory), a user might install into a folder that
; also holds their own files. So removal is SURGICAL in BOTH cases — update and
; real uninstall — deleting only the files we shipped. The wildcard deletes cover
; Electron's entire payload (exe, *.dll/*.pak/*.bin/*.dat, locales/, resources/
; incl. app.asar, swiftshader/), so updates still get a clean slate; anything the
; user added (notes, etc.) is left untouched, and the final non-recursive RMDir
; removes the folder only if it ends up empty.
!macro hmRemoveShippedFiles dir
  Delete "${dir}\${APP_EXECUTABLE_FILENAME}"
  Delete "${dir}\${UNINSTALL_FILENAME}"
  Delete "${dir}\*.dll"
  Delete "${dir}\*.pak"
  Delete "${dir}\*.bin"
  Delete "${dir}\*.dat"
  Delete "${dir}\*.json"
  Delete "${dir}\*.html"
  Delete "${dir}\*.txt"
  Delete "${dir}\uninstallerIcon.ico"
  RMDir /r "${dir}\locales"
  RMDir /r "${dir}\resources"
  RMDir /r "${dir}\swiftshader"
!macroend

!macro customRemoveFiles
  ${if} ${isUpdated}
    ; Update / overwrite-install: surgical removal (keep user files), then the
    ; installer writes the new version's files back in.
    !insertmacro hmRemoveShippedFiles $INSTDIR
  ${else}
    ; Real uninstall: same surgical removal, then drop the folder if it's empty.
    ; (The uninstaller stands in it: Windows keeps a folder in use.)
    !insertmacro hmRemoveShippedFiles $INSTDIR
    SetOutPath $TEMP
    RMDir "$INSTDIR"
  ${endif}
!macroend
