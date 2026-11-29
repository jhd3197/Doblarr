; Windows installer for a portable tree built by build-portable.ps1.
; Pass /DAppName=Doblarr /DAppVersion=0.2.0 /DAppBranch=main
;      /DSourceDir=... /DOutputDir=... /DAppId={{GUID}
#ifndef AppName
  #define AppName "Doblarr"
#endif
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef AppBranch
  #define AppBranch "main"
#endif
#ifndef SourceDir
  #define SourceDir "..\..\dist-win\portable"
#endif
#ifndef OutputDir
  #define OutputDir "..\..\dist-win"
#endif
#ifndef AppId
  #define AppId "{{7e4d19c8-3a6a-4e2b-9c1f-2b8a0d4e6f31}"
#endif
#ifndef Launcher
  #define Launcher AppName + ".bat"
#endif

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppName}
AppPublisherURL=https://github.com/jhd3197/Doblarr
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename={#AppName}.{#AppBranch}.{#AppVersion}.win-x64-installer
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequiredOverridesAllowed=dialog
UninstallDisplayIcon={app}\{#Launcher}
LicenseFile={#SourceDir}\LICENSE.txt

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#Launcher}"; WorkingDir: "{app}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#Launcher}"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#Launcher}"; Description: "Start {#AppName}"; Flags: nowait postinstall skipifsilent
