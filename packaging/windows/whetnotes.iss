; The Windows installer, made with Inno Setup 6 (jrsoftware.org/isinfo.php). Build it after PyInstaller:
;     iscc /DAppVersion=1.2.0 /DTag=v1.2.0 packaging\windows\whetnotes.iss
; It installs for the current user only (no administrator needed) into their own Programs folder, so Whetnotes
; can update itself there. Notes are kept in Documents\Whetnotes and are never touched by installing or removing it.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef Tag
  #define Tag "dev"
#endif

[Setup]
AppId={{CD54730D-75D1-4407-BAA6-C8CFFC5CD37E}
AppName=Whetnotes
AppVersion={#AppVersion}
AppVerName=Whetnotes {#AppVersion}
AppPublisher=Rowan Ainsbury
AppPublisherURL=https://github.com/torchii47/Whetnotes
AppSupportURL=https://github.com/torchii47/Whetnotes/issues
AppCopyright=© 2026 Rowan Ainsbury. Apache License 2.0.
DefaultDirName={localappdata}\Programs\Whetnotes
DisableDirPage=auto
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
SourceDir=..\..
OutputDir=.
OutputBaseFilename=Whetnotes-{#Tag}-windows-setup
SetupIconFile=packaging\build\icon.ico
UninstallDisplayIcon={app}\Whetnotes.exe
UninstallDisplayName=Whetnotes
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no

[Tasks]
Name: "desktopicon"; Description: "Put a shortcut on the desktop"; Flags: unchecked

[InstallDelete]
; a new version's libraries replace the old ones completely
Type: filesandordirs; Name: "{app}\_internal"

[Files]
Source: "dist\Whetnotes\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Whetnotes"; Filename: "{app}\Whetnotes.exe"
Name: "{autodesktop}\Whetnotes"; Filename: "{app}\Whetnotes.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Whetnotes.exe"; Description: "Open Whetnotes"; Flags: nowait postinstall skipifsilent

[UninstallRun]
; close Whetnotes (it may be in the tray) so its files can be removed
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM Whetnotes.exe"; Flags: runhidden; RunOnceId: "CloseWhetnotes"

[UninstallDelete]
; the "Start with Windows" shortcut Whetnotes makes for itself
Type: files; Name: "{userstartup}\Whetnotes.lnk"
; and what an interrupted update left beside the app
Type: filesandordirs; Name: "{app}\..\.whetnotes-update"
