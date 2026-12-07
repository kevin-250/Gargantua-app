; Argus per-user installer. Build with: npm run installer
; The version comes from package.json (build-installer.bat passes /DAppVersion), never hard-coded here.
#ifndef AppVersion
  #error Pass /DAppVersion=x.y.z (npm run installer reads it from package.json)
#endif
#define SrcDir "..\out\Gargantua-win32-x64"

[Setup]
; Never change this GUID: it is how new versions upgrade the existing install in place.
AppId={{FF2EDC5D-2B05-4E6D-9E9A-810D0C7EE8E4}
AppName=Argus
AppVersion={#AppVersion}
AppVerName=Argus {#AppVersion}
; Windows Settings > Apps shows this name; the version has its own line there.
UninstallDisplayName=Argus
AppPublisher=kevin-250
VersionInfoVersion={#AppVersion}
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\Argus
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\gargantua.exe
WizardStyle=modern
OutputDir=..\out\installer
OutputBaseFilename=Argus-Setup-{#AppVersion}
Compression=lzma2/ultra64
SolidCompression=yes
#if Ver < 0x07000000
; Inno Setup 6's compiler is 32-bit: 4 threads at ultra64 run it out of memory (GitHub's Windows machines have 6).
LZMANumBlockThreads=1
#else
LZMANumBlockThreads=4
#endif
; Closes a running Argus before files are replaced on upgrade.
CloseApplications=yes

[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "{#SrcDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

; The app shows as Argus; AppId, exe and the data folder keep the old name so upgrades and user data stay in place.
[InstallDelete]
Type: files; Name: "{autoprograms}\Gargantua.lnk"
Type: files; Name: "{autodesktop}\Gargantua.lnk"

[Icons]
Name: "{autoprograms}\Argus"; Filename: "{app}\gargantua.exe"
Name: "{autodesktop}\Argus"; Filename: "{app}\gargantua.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\gargantua.exe"; Description: "Launch Argus"; Flags: nowait postinstall skipifsilent
; Auto-update runs the installer with /SILENT: reopen the app afterwards (the line above skips silent installs).
Filename: "{app}\gargantua.exe"; Flags: nowait; Check: WizardSilent

[Code]
// Workspaces, settings and logs live in %APPDATA%\Gargantua. Kept unless the user says otherwise.
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Data: String;
begin
  Data := ExpandConstant('{userappdata}\Gargantua');
  if (CurUninstallStep = usPostUninstall) and DirExists(Data) and not UninstallSilent then
    if MsgBox('Also delete your Argus data (workspaces list, settings, usage and logs)?' + #13#10#13#10 + Data + #13#10#13#10 +
              'Your project folders and agent files are never touched.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      DelTree(Data, True, True, True);
end;
