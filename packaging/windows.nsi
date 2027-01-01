Unicode true
!include "x64.nsh"
!include "LogicLib.nsh"
!define Name "WiFi Test"
!define RegKey "Software\Microsoft\Windows\CurrentVersion\Uninstall\WiFiTest"
Name "${Name}"
Icon "${InputDir}/WiFi Test.ico"
UninstallIcon "${InputDir}/WiFi Test.ico"
OutFile "${Output}"
InstallDir "$LOCALAPPDATA\Programs\WiFi Test"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${Version}.0"
VIAddVersionKey "ProductName" "${Name}"
VIAddVersionKey "FileDescription" "${Name} per-user installer"
VIAddVersionKey "FileVersion" "${Version}"
VIAddVersionKey "ProductVersion" "${Version}"
VIAddVersionKey "Comments" "Git ${Revision}"
VIAddVersionKey "LegalCopyright" "WiFi Test All-in-One contributors"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

!macro CheckClosed
  FindWindow $0 "WiFiTestWindow"
  ${If} $0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "Close WiFi Test before continuing." /SD IDOK
    Abort
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${IsNativeAMD64}
    MessageBox MB_OK|MB_ICONSTOP "This build requires x64 Windows. ARM64 and 32-bit Windows are unsupported." /SD IDOK
    Abort
  ${EndIf}
  !insertmacro CheckClosed
FunctionEnd

Function un.onInit
  !insertmacro CheckClosed
FunctionEnd

Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "${InputDir}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\WiFi Test.lnk" "$INSTDIR\WiFi Test.exe" "" "$INSTDIR\WiFi Test.ico"
  WriteRegStr HKCU "${RegKey}" "DisplayName" "${Name}"
  WriteRegStr HKCU "${RegKey}" "DisplayVersion" "${Version}"
  WriteRegStr HKCU "${RegKey}" "DisplayIcon" "$INSTDIR\WiFi Test.ico"
  WriteRegStr HKCU "${RegKey}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${RegKey}" "NoModify" 1
  WriteRegDWORD HKCU "${RegKey}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\WiFi Test.lnk"
  Delete "$INSTDIR\WiFi Test.exe"
  Delete "$INSTDIR\WiFi Test.ico"
  Delete "$INSTDIR\iperf3.exe"
  Delete "$INSTDIR\cygwin1.dll"
  Delete "$INSTDIR\WiFi-Test-LICENSE.txt"
  Delete "$INSTDIR\Go-LICENSE.txt"
  Delete "$INSTDIR\uqr-LICENSE.txt"
  Delete "$INSTDIR\Preact-LICENSE.txt"
  Delete "$INSTDIR\iperf3-LICENSE.txt"
  Delete "$INSTDIR\Cygwin-LICENSE.txt"
  Delete "$INSTDIR\GPL-3.0.txt"
  Delete "$INSTDIR\LGPL-3.0.txt"
  Delete "$INSTDIR\cygwin-3.6.12-1-src.tar.xz"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${RegKey}"
SectionEnd
