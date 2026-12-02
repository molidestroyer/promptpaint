; promptpaint for Windows: one .exe with the program and its own Node.js.
; Installs for the current user only (no administrator), in %LOCALAPPDATA%\Programs\promptpaint.
; After copying, it runs `promptpaint setup --close-apps`: closes Claude Desktop if it is open, adds
; promptpaint to every AI app found, opens Claude Desktop again, and shows the result on the last page.
; Build (after `node dist/scripts/build-installer.js --platform win`):
;   ISCC.exe /DAppVersion=0.5.0 installer\windows\promptpaint.iss   → release\promptpaint-windows.exe
; Not signed: see installer/README.md (SmartScreen warning and what signing costs).

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#define StageDir "..\..\release\installer\win\app"

[Setup]
AppId={{8C1F4E2A-6B7D-4F3E-9A21-5D0C7E3B9F64}
AppName=promptpaint
AppVersion={#AppVersion}
AppVerName=promptpaint {#AppVersion}
AppPublisher=promptpaint
AppPublisherURL=https://molidestroyer.github.io/promptpaint/
AppSupportURL=https://github.com/molidestroyer/promptpaint/issues
AppUpdatesURL=https://github.com/molidestroyer/promptpaint/releases/latest
DefaultDirName={localappdata}\Programs\promptpaint
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
OutputDir=..\..\release
OutputBaseFilename=promptpaint-windows
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; A running promptpaint (node.exe started by an AI app) locks its files: close it to update.
CloseApplications=force
RestartApplications=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName=promptpaint
UninstallDisplayIcon={app}\runtime\node.exe

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Messages]
es.WelcomeLabel2=Esto instala promptpaint y lo conecta con tus apps de IA (Claude Desktop, Claude Code, Codex, Antigravity o Cursor). No necesitas instalar nada más.%n%nSi Claude Desktop está abierto, se cerrará un momento y se volverá a abrir.
en.WelcomeLabel2=This installs promptpaint and connects it to your AI apps (Claude Desktop, Claude Code, Codex, Antigravity or Cursor). You do not need to install anything else.%n%nIf Claude Desktop is open, it closes for a moment and opens again.

[CustomMessages]
es.Configuring=Conectando promptpaint con tus apps de IA...
en.Configuring=Connecting promptpaint to your AI apps...
es.UpdateIcon=Actualizar promptpaint
en.UpdateIcon=Update promptpaint
es.UninstallIcon=Desinstalar promptpaint
en.UninstallIcon=Uninstall promptpaint
es.ShowSkillZip=Mostrar el archivo de la skill en la carpeta
en.ShowSkillZip=Show the skill file in its folder
es.OpenGuide=Abrir la guía de inicio (recomendado)
en.OpenGuide=Open the start guide (recommended)

[InstallDelete]
; An update starts from clean program files (your data live in %USERPROFILE%\promptpaint).
Type: filesandordirs; Name: "{app}\dist"
Type: filesandordirs; Name: "{app}\node_modules"
Type: filesandordirs; Name: "{app}\components"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\promptpaint\{cm:UpdateIcon}"; Filename: "{app}\runtime\node.exe"; Parameters: """{app}\bin\promptpaint.js"" update --dialog"; WorkingDir: "{app}"; Flags: runminimized
Name: "{autoprograms}\promptpaint\{cm:UninstallIcon}"; Filename: "{uninstallexe}"

[Run]
; Last page: open the start guide (big steps, the first message to copy, the skill upload) and, if wanted,
; show the skill ZIP. `setup` writes both into %USERPROFILE%\promptpaint.
Filename: "{code:DataFile|promptpaint-start.html}"; Description: "{cm:OpenGuide}"; Flags: postinstall shellexec nowait skipifsilent; Check: DataFileExists('promptpaint-start.html')
Filename: "{win}\explorer.exe"; Parameters: "/select,""{code:DataFile|promptpaint-skill.zip}"""; Description: "{cm:ShowSkillZip}"; Flags: postinstall nowait skipifsilent unchecked; Check: DataFileExists('promptpaint-skill.zip')

[UninstallRun]
Filename: "{app}\runtime\node.exe"; Parameters: """{app}\bin\promptpaint.js"" uninstall --close-apps"; WorkingDir: "{app}"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveFromAIApps"

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
var
  ResultText: String;

function DataFile(Name: String): String;
begin
  Result := ExpandConstant('{%USERPROFILE}\promptpaint\') + Name;
end;

function DataFileExists(Name: String): Boolean;
begin
  Result := FileExists(DataFile(Name));
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code, I: Integer;
  F: String;
  Lines: TArrayOfString;
begin
  if CurStep = ssPostInstall then
  begin
    WizardForm.StatusLabel.Caption := CustomMessage('Configuring');
    F := ExpandConstant('{tmp}\promptpaint-setup.txt');
    Exec(ExpandConstant('{app}\runtime\node.exe'),
      '"' + ExpandConstant('{app}\bin\promptpaint.js') + '" setup --close-apps --lang ' + ActiveLanguage + ' --result-file "' + F + '"',
      ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code);
    // The file is UTF-8 with a BOM, which LoadStringsFromFile reads as UTF-8.
    if LoadStringsFromFile(F, Lines) then
      for I := 0 to GetArrayLength(Lines) - 1 do
        ResultText := ResultText + Lines[I] + #13#10;
  end;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and (ResultText <> '') then
  begin
    WizardForm.FinishedLabel.Caption := ResultText;
    WizardForm.AdjustLabelHeight(WizardForm.FinishedLabel);
    // The skill boxes go under the (long) result text, not on top of it.
    WizardForm.RunList.Top := WizardForm.FinishedLabel.Top + WizardForm.FinishedLabel.Height + ScaleY(12);
  end;
end;
