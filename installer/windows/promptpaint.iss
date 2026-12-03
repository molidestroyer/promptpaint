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
; A running promptpaint (node.exe started by an AI app, or the editor) locks runtime\node.exe. The
; Restart Manager cannot close a window-less node.exe, so PrepareToInstall ends those processes by
; their path (only this folder's node.exe, never another Node.js) and moves a still-locked node.exe aside.
CloseApplications=force
RestartApplications=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName=promptpaint
UninstallDisplayIcon={app}\runtime\node.exe

[Languages]
; English first: it is the main language (and the one used when the system language is neither).
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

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
es.OpenGuide=Abrir la guía de inicio (recomendado)
en.OpenGuide=Open the start guide (recommended)
es.UpdateTitle=Actualizar promptpaint
en.UpdateTitle=Update promptpaint
es.StillOpen=promptpaint sigue abierto en una app de IA (Claude Desktop, Antigravity, Cursor, Codex o Claude Code) y Windows no deja reemplazarlo.%n%nCierra esas apps del todo (también desde el icono junto al reloj) y pulsa Reintentar.
en.StillOpen=promptpaint is still open in an AI app (Claude Desktop, Antigravity, Cursor, Codex or Claude Code) and Windows does not let it be replaced.%n%nClose those apps completely (also from the icon next to the clock) and click Retry.
es.StillOpenStop=No se ha podido actualizar porque promptpaint sigue abierto en una app de IA. Cierra Claude Desktop, Antigravity, Cursor, Codex y Claude Code (o reinicia el ordenador) y abre el instalador otra vez.
en.StillOpenStop=promptpaint could not be updated because it is still open in an AI app. Close Claude Desktop, Antigravity, Cursor, Codex and Claude Code (or restart the computer) and open the installer again.
es.UpdateWelcome=Esto actualiza promptpaint de la versión %1 a la %2. Tus marcas, campañas e imágenes se quedan como están.%n%nSi Claude Desktop está abierto, se cerrará un momento y se volverá a abrir.
en.UpdateWelcome=This updates promptpaint from version %1 to %2. Your brands, campaigns and images stay as they are.%n%nIf Claude Desktop is open, it closes for a moment and opens again.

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
; Last page: open the start guide (big steps and the first message to copy). `setup` writes it into
; %USERPROFILE%\promptpaint.
Filename: "{code:DataFile|promptpaint-start.html}"; Description: "{cm:OpenGuide}"; Flags: postinstall shellexec nowait skipifsilent; Check: DataFileExists('promptpaint-start.html')
; If `setup` could not write the guide, the same checkbox opens the start guide on the website.
Filename: "{code:WebGuide}"; Description: "{cm:OpenGuide}"; Flags: postinstall shellexec nowait skipifsilent; Check: not DataFileExists('promptpaint-start.html')

[UninstallRun]
Filename: "{app}\runtime\node.exe"; Parameters: """{app}\bin\promptpaint.js"" uninstall --close-apps"; WorkingDir: "{app}"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveFromAIApps"

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
var
  ResultText: String;
  MovedNode: String;

function WebGuide(Param: String): String;
begin
  Result := 'https://molidestroyer.github.io/promptpaint/';
  if ActiveLanguage = 'es' then
    Result := Result + '?lang=es';
end;

// Ends every node.exe that runs from this folder (the MCP server that an AI app started, the editor,
// an update in progress). Only node.exe files under {app}: another Node.js on the computer is never touched.
procedure StopRunningCopies;
var
  App, Cmd: String;
  Code: Integer;
begin
  App := ExpandConstant('{app}');
  if not DirExists(App) then
    Exit;
  StringChangeEx(App, '''', '''''', True);
  Cmd := 'Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith(''' + App + '\'', [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue';
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "' + Cmd + '"', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

// The old node.exe must be out of the way before the copy. A running program cannot be deleted, but
// it can be renamed: the new one goes in its place, and the old file is deleted at the end (or at the
// next update if something still runs it). Renamed, not deleted, so a cancel can put it back.
function FreeNodeExe(): Boolean;
var
  Node, Old: String;
  I: Integer;
begin
  Node := ExpandConstant('{app}\runtime\node.exe');
  Result := True;
  if not FileExists(Node) then
    Exit;
  StopRunningCopies;
  Old := Node + '.old-' + GetDateTimeString('yyyymmddhhnnsszzz', #0, #0);
  for I := 1 to 10 do
  begin
    if RenameFile(Node, Old) then
    begin
      MovedNode := Old;
      Exit;
    end;
    Sleep(500);
  end;
  Result := False;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Old: TFindRec;
  Runtime: String;
begin
  Result := '';
  Runtime := ExpandConstant('{app}\runtime\');
  // Leftovers of an earlier update (deleted now that nothing runs them).
  if FindFirst(Runtime + 'node.exe.old-*', Old) then
  begin
    try
      repeat
        DeleteFile(Runtime + Old.Name);
      until not FindNext(Old);
    finally
      FindClose(Old);
    end;
  end;
  while not FreeNodeExe() do
  begin
    if SuppressibleMsgBox(CustomMessage('StillOpen'), mbError, MB_RETRYCANCEL, IDCANCEL) <> IDRETRY then
    begin
      Result := CustomMessage('StillOpenStop');
      Exit;
    end;
  end;
end;

// Cancelled after node.exe was moved aside: put it back, so the old version keeps working.
procedure DeinitializeSetup;
var
  Node: String;
begin
  if MovedNode = '' then
    Exit;
  Node := ExpandConstant('{app}\runtime\node.exe');
  if not FileExists(Node) then
    RenameFile(MovedNode, Node);
end;

function InitializeUninstall(): Boolean;
begin
  StopRunningCopies;
  Result := True;
end;

function DataFile(Name: String): String;
begin
  Result := ExpandConstant('{%USERPROFILE}\promptpaint\') + Name;
end;

function DataFileExists(Name: String): Boolean;
begin
  Result := FileExists(DataFile(Name));
end;

// An update over an older version says so on the first page (same AppId: Inno Setup installs over it).
function PreviousVersion(): String;
begin
  Result := '';
  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{8C1F4E2A-6B7D-4F3E-9A21-5D0C7E3B9F64}_is1', 'DisplayVersion', Result) then
    Result := '';
end;

procedure InitializeWizard;
var
  Prev: String;
begin
  Prev := PreviousVersion();
  if Prev <> '' then
  begin
    WizardForm.WelcomeLabel1.Caption := CustomMessage('UpdateTitle');
    WizardForm.WelcomeLabel2.Caption := FmtMessage(CustomMessage('UpdateWelcome'), [Prev, '{#AppVersion}']);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code, I: Integer;
  F: String;
  Lines: TArrayOfString;
begin
  if CurStep = ssPostInstall then
  begin
    if MovedNode <> '' then
      DeleteFile(MovedNode);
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
    // The box goes under the (long) result text, not on top of it.
    WizardForm.RunList.Top := WizardForm.FinishedLabel.Top + WizardForm.FinishedLabel.Height + ScaleY(12);
  end;
end;
