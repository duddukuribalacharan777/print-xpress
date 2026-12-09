; PrintXpress Windows Desktop Agent — Inno Setup Installer Script
; Produces: PrintXpress-Setup.exe
; Installs the standalone PrintXpressAgent.exe, SumatraPDF silent engine,
; creates Desktop and Start Menu shortcuts, registers Windows Startup (HKCU Run),
; closes any running PrintXpress instance automatically on upgrade, and provides a clean Uninstaller.

#define MyAppName "PrintXpress Desktop App"
#define MyAppVersion "3.8.2"
#define MyAppPublisher "PrintXpress"
#define MyAppURL "https://printxpress.in"
#define MyAppExeName "PrintXpressAgent.exe"

[Setup]
AppId={{8F6C2B44-592E-4A93-9C4D-7D2599D5B44A}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
DefaultDirName={autopf}\PrintXpress
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\dist
OutputBaseFilename=PrintXpress-Setup
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
CloseApplications=force
RestartApplications=yes
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#MyAppExeName}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: checkedonce
Name: "startup"; Description: "Start PrintXpress automatically when Windows starts"; GroupDescription: "Background Printing Service:"; Flags: checkedonce

[Files]
Source: "..\dist\PrintXpressAgent.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\PrintXpressNative.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\main.py"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\gui_app.py"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\background_service.py"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\printer_discovery.py"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\pdf_engine.py"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\ledger.py"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\security_store.py"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\http_client.py"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\diagnostics.py"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\requirements.txt"; DestDir: "{app}\src"; Flags: ignoreversion
Source: "..\bin\*"; DestDir: "{app}\bin"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "PrintXpressDesktopAgent"; ValueData: """{app}\{#MyAppExeName}"" --background"; Flags: uninsdeletevalue; Tasks: startup

[UninstallRun]
Filename: "{app}\PrintXpressNative.exe"; Parameters: "--uninstall"; Flags: runhidden skipifdoesntexist; RunOnceId: "PrintXpressNativeWipe"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\src\__pycache__"
Type: filesandordirs; Name: "{localappdata}\PrintXpressAgent\logs"
Type: files; Name: "{localappdata}\PrintXpressAgent\credentials.dpapi"
Type: files; Name: "{localappdata}\PrintXpressAgent\credentials.dpapi.tmp"
Type: files; Name: "{localappdata}\PrintXpressAgent\agent_ledger.sqlite3"
Type: files; Name: "{localappdata}\PrintXpressAgent\job_ledger.sqlite3"
Type: files; Name: "{localappdata}\PrintXpress\config.ini"
Type: dirifempty; Name: "{localappdata}\PrintXpressAgent"
Type: dirifempty; Name: "{localappdata}\PrintXpress"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
