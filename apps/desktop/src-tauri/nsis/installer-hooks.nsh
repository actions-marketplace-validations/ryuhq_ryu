; Tauri NSIS installer hooks for every Ryu desktop bundle (Ryu, Ryu (Dev),
; Ryu Bot and standalone app builds all inherit `bundle.windows.nsis` from
; tauri.conf.json).
;
; Tauri keeps the installer's own registry key under the publisher:
; `Software\<bundle.publisher>\<productName>`. Its default value is the install
; folder, which the next installer restores and the reinstall page uninstalls
; from. Until `bundle.publisher` was set, Tauri used the identifier's second
; segment (`ai.amajor.ryu.*`), so that key and the Control Panel "Publisher"
; read "amajor". The hooks below move a folder recorded under that legacy key
; to the current one, so an upgrade keeps a custom install folder and the
; reinstall page still uninstalls the right copy.
;
; Tauri includes this file before it defines ${MANUFACTURER} and
; ${PRODUCTNAME}, so the publisher is spelled out here and the product name is
; read at run time through $(^Name). apps/desktop/src/lib/installer-publisher.test.ts
; pins RYU_PUBLISHER_KEY to `bundle.publisher` and the legacy key to the
; identifier's second segment.

!define RYU_PUBLISHER_KEY "Software\A Major Pte. Ltd."
!define RYU_LEGACY_PUBLISHER_KEY "Software\amajor"

; Copies the install folder recorded under the legacy key to the current key
; and points $INSTDIR at it. Does nothing when the current key already records
; a folder or there is no legacy key, so a folder the user picks afterwards on
; the directory page is kept.
Function RyuAdoptLegacyInstallLocation
  Push $0
  ReadRegStr $0 SHCTX "${RYU_PUBLISHER_KEY}\$(^Name)" ""
  StrCmp $0 "" 0 ryu_adopt_done
  ReadRegStr $0 SHCTX "${RYU_LEGACY_PUBLISHER_KEY}\$(^Name)" ""
  StrCmp $0 "" ryu_adopt_done
  WriteRegStr SHCTX "${RYU_PUBLISHER_KEY}\$(^Name)" "" $0
  StrCpy $INSTDIR $0
  ryu_adopt_done:
  Pop $0
FunctionEnd

; Drops a verbatim `\\?\` (or `\\?\UNC\`) prefix from $INSTDIR. The in-app
; updater of 0.5.4 and earlier passes /D= the canonical form of its own
; folder, which carries that prefix. The installer would record it as the
; install folder, and Windows shell links cannot hold such a path: the next
; install restores it and writes Start Menu and Desktop shortcuts with an
; empty target. Plain paths keep every later install and uninstall working.
; Only `\\?\X:\` (X a drive letter) and `\\?\UNC\` have a plain form; any
; other verbatim path (`\\?\Volume{...}\`, `\\?\GLOBALROOT\...`) is kept as
; given, since dropping its prefix would leave a relative path.
Function RyuPlainInstallDir
  Push $0
  Push $1
  Push $2
  StrCpy $0 $INSTDIR 8
  StrCmp $0 "\\?\UNC\" 0 ryu_plain_drive
  StrCpy $0 $INSTDIR "" 8
  StrCpy $INSTDIR "\\$0"
  Goto ryu_plain_done
  ryu_plain_drive:
  StrCpy $0 $INSTDIR 4
  StrCmp $0 "\\?\" 0 ryu_plain_done
  StrCpy $0 $INSTDIR 2 5
  StrCmp $0 ":\" 0 ryu_plain_done
  ; StrCmp ignores case, so one pass over A to Z also matches a to z.
  StrCpy $0 $INSTDIR 1 4
  StrCmp $0 "" ryu_plain_done
  StrCpy $1 "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
  ryu_plain_letter:
  StrCpy $2 $1 1
  StrCmp $2 "" ryu_plain_done
  StrCmp $0 $2 0 ryu_plain_next_letter
  StrCpy $INSTDIR $INSTDIR "" 4
  Goto ryu_plain_done
  ryu_plain_next_letter:
  StrCpy $1 $1 "" 1
  Goto ryu_plain_letter
  ryu_plain_done:
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; Installer art (scripts/installer-art/render.mjs draws it from SVG; the .svg
; next to each bitmap is the source). bundle.windows.nsis.sidebarImage is the
; welcome and finish pages' 164x314 sidebar and headerImage the 150x57 banner
; on every other page, the uninstaller's included. MUI stretches each bitmap
; to its control, so at 125%, 150% and 200% display scale the 1x art would
; come out blocky: the functions below swap in the copy drawn at the window's
; scale. ${__FILEDIR__} is this file's folder (src-tauri\nsis), so the paths do
; not depend on where makensis runs. On Windows before 10 1607 there is no
; GetDpiForWindow, the call yields no number and the 1x art stays.
!define RYU_ART_DIR "${__FILEDIR__}\..\windows"

; Art on the right of the header, the side Windows wizards keep it on, so the
; page title starts at the left edge.
!define MUI_HEADERIMAGE_RIGHT

; The uninstaller's icon. Tauri's NSIS template sets only the installer's icon
; (MUI_ICON, from bundle.windows.nsis.installerIcon), so uninstall.exe kept the
; stock NSIS icon. Both use the app icon with clear space round it
; (scripts/installer-art/render.mjs), not the edge-to-edge app icon.
!ifndef MUI_UNICON
  !define MUI_UNICON "${RYU_ART_DIR}\installer-icon.ico"
!endif

; Swaps in the sidebar and header drawn at the window's scale. MUI's
; .onGUIInit has already unpacked the 1x sidebar to modern-wizard.bmp (the
; welcome page reads it when it is first shown) and loaded the 1x header into
; control 1046, so the header is reloaded here. Only the UI runs .onGUIInit,
; so /S installs skip it. 96 dpi is 100%; halfway points pick the nearest
; drawn scale.
!macro RYU_ART_FOR_SCALE UN
  Push $0
  System::Call "user32::GetDpiForWindow(p $HWNDPARENT) i .r0"
  IntCmp $0 168 ryu_${UN}art200 0 ryu_${UN}art200
  IntCmp $0 132 ryu_${UN}art150 0 ryu_${UN}art150
  IntCmp $0 108 ryu_${UN}art125 0 ryu_${UN}art125
  Goto ryu_${UN}art_done
  ryu_${UN}art200:
    !insertmacro RYU_ART_SWAP "${UN}" "-200"
    Goto ryu_${UN}art_done
  ryu_${UN}art150:
    !insertmacro RYU_ART_SWAP "${UN}" "-150"
    Goto ryu_${UN}art_done
  ryu_${UN}art125:
    !insertmacro RYU_ART_SWAP "${UN}" "-125"
  ryu_${UN}art_done:
  Pop $0
!macroend

; The uninstaller has no welcome or finish page, so it swaps the header only.
!macro RYU_ART_SWAP UN SCALE
  !if "${UN}" == ""
    File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${RYU_ART_DIR}\installer-sidebar${SCALE}.bmp"
  !endif
  File "/oname=$PLUGINSDIR\modern-header.bmp" "${RYU_ART_DIR}\installer-header${SCALE}.bmp"
  SetBrandingImage /IMGID=1046 /RESIZETOFIT "$PLUGINSDIR\modern-header.bmp"
!macroend

Function RyuInstallerArtForScale
  !insertmacro RYU_ART_FOR_SCALE ""
FunctionEnd

Function un.RyuInstallerArtForScale
  !insertmacro RYU_ART_FOR_SCALE "un"
FunctionEnd
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.RyuInstallerArtForScale

; Interactive and passive (updater) runs: adopt the legacy folder before the
; reinstall and directory pages read the key, then swap in the art for the
; window's scale. Modern UI calls this from .onGUIInit, which runs after
; Tauri's .onInit has set its default $INSTDIR, so a verbatim folder restored
; from the key is made plain before the directory page shows it.
Function RyuGuiInit
  Call RyuAdoptLegacyInstallLocation
  Call RyuPlainInstallDir
  Call RyuInstallerArtForScale
FunctionEnd
!define MUI_CUSTOMFUNCTION_GUIINIT RyuGuiInit

; Silent runs (/S) have no GUI init, so adopt the folder here instead, before
; any file is copied. In GUI runs the key is already set and this is a no-op.
; The folder is made plain here too because silent runs (the updater's) are
; where a verbatim /D= arrives, and Tauri writes the key, the uninstall entry
; and the shortcuts from $INSTDIR after this hook.
!macro NSIS_HOOK_PREINSTALL
  Call RyuAdoptLegacyInstallLocation
  Call RyuPlainInstallDir
  SetOutPath $INSTDIR
!macroend

; After a successful install the current key records the folder, so drop the
; legacy key (and its parent once no other Ryu product uses it).
; Then tell the shell to refresh its icons: Windows caches them by file path,
; so after an upgrade Explorer could go on drawing the old uninstall.exe icon.
!macro NSIS_HOOK_POSTINSTALL
  DeleteRegKey SHCTX "${RYU_LEGACY_PUBLISHER_KEY}\$(^Name)"
  DeleteRegKey /ifempty SHCTX "${RYU_LEGACY_PUBLISHER_KEY}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x0000, p 0, p 0)'
!macroend
