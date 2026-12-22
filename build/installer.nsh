; CloudNest installer customization.
;
; Electron 43+ verifies at startup that the Windows AppContainer sandbox can read
; its installation directory. Some Windows profiles have inherited AppContainer
; package SIDs on a folder without the corresponding ALL APPLICATION PACKAGES /
; ALL RESTRICTED APPLICATION PACKAGES read+execute entries. In that state the
; installed app exits immediately with 0x80000003. Grant only read+execute (RX)
; on the application directory after installation so the sandboxed renderer/GPU
; processes can read their own modules. No write permission is granted.

!macro customInstall
  DetailPrint "Granting sandbox read access to the application directory..."
  nsExec::ExecToLog 'icacls "$INSTDIR" /grant "*S-1-15-2-1:(OI)(CI)(RX)" "*S-1-15-2-2:(OI)(CI)(RX)" /T /C /Q'
  Pop $0
!macroend
