; The program goes to drive D if there is one. Nobody chooses the folder: an update and the
; uninstaller delete everything in it, so it must never be one that also holds songs.
!macro customInit
  ${if} ${FileExists} "D:\*.*"
  ${andIf} $perUserInstallationFolder == ""
    StrCpy $INSTDIR "D:\Programs\music-ide"
  ${endIf}
!macroend
