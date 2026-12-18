; Compile using installer/Build-Wizard.ps1 after producing a clean, frozen app.
#ifndef PayloadDir
  #define PayloadDir "..\tmp\release\dist\SongNgu"
#endif
#define AppTitle "Lexora"
#define ReleaseVersion "1.2.0"
#define MinimumInstalledVersion "1.2.0"

[Setup]
AppId={{F27E949E-BB31-4637-9464-28BE90B1D9B6}
AppName={#AppTitle}
AppVersion={#ReleaseVersion}
AppPublisher=Chu Nguyen Tung Duong
VersionInfoVersion={#ReleaseVersion}.0
VersionInfoDescription=Trình cài đặt {#AppTitle}
VersionInfoProductName={#AppTitle}
VersionInfoCompany=Chu Nguyen Tung Duong
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DefaultDirName={localappdata}\Programs\SongNguNotebook
DefaultGroupName={#AppTitle}
DisableProgramGroupPage=yes
DisableDirPage=no
UsePreviousAppDir=yes
UsePreviousTasks=yes
AppendDefaultDirName=no
DirExistsWarning=no
DisableWelcomePage=no
DisableStartupPrompt=yes
WizardStyle=modern dynamic
SetupIconFile=..\SongNgu.ico
UninstallDisplayIcon={app}\SongNgu.exe
OutputDir=..\output
OutputBaseFilename=SongNgu-Setup-{#ReleaseVersion}-x64
Compression=lzma2/fast
SolidCompression=yes
CloseApplications=no
RestartApplications=no
; An explicit test run under /VERYSILENT should not touch the real uninstall entry.
CreateUninstallRegKey=not IsolatedTest

[Languages]
Name: "vi"; MessagesFile: "compiler:Default.isl,..\tmp\wizard-tools\Vietnamese.isl"

[Messages]
WelcomeLabel1=Cài đặt hoặc cập nhật {#AppTitle}
WelcomeLabel2=Nếu đã cài Song Ngữ hoặc Lexora từ phiên bản 1.2.0, hãy dùng bộ cài cùng phiên bản hoặc mới hơn để cập nhật ngay trong thư mục cũ. Thư viện, bản dịch và ghi chú của tài khoản Windows này sẽ được giữ lại.%n%nTrước khi cập nhật, hãy chờ các tác vụ hoàn tất rồi đóng Lexora.%n%nTrên máy mới, bạn có thể khôi phục sách từ tệp ZIP trong Thư viện.
WizardSelectDir=Chọn thư mục cài đặt
SelectDirDesc=Bạn muốn cài đặt hoặc cập nhật Lexora ở đâu?
SelectDirLabel3=Để cập nhật, nhấn “Duyệt...” và chọn thư mục cũ chứa SongNgu.exe.
SelectDirBrowseLabel=Để cài mới, chọn thư mục trống hoặc tạo thư mục mới. Không chọn thư mục chứa sách.
WizardSelectTasks=Tạo lối tắt
SelectTasksDesc=Bạn muốn mở ứng dụng từ đâu?
SelectTasksLabel2=Ứng dụng sẽ có trong menu Bắt đầu. Bạn cũng có thể tạo lối tắt trên màn hình nền.
FinishedHeadingLabel=Đã cài đặt {#AppTitle}
FinishedLabel=Chọn PDF trong thư viện hoặc kéo tệp PDF vào cửa sổ ứng dụng để bắt đầu. Khi chưa kết nối OpenAI, ứng dụng dịch ngay trên máy.
ConfirmUninstall=Bạn muốn gỡ %1 khỏi máy tính?%n%nThư viện PDF, bản dịch và thiết lập cá nhân của bạn sẽ được giữ lại.

[Tasks]
Name: "desktopicon"; Description: "Tạo lối tắt trên màn hình nền"

[Files]
Source: "{#PayloadDir}\SongNgu.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PayloadDir}\_internal\*"; DestDir: "{app}\_internal"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\LICENSE"; DestDir: "{app}"; DestName: "LICENSE.txt"; Flags: ignoreversion

[UninstallDelete]
Type: files; Name: "{app}\SongNgu.version"

[Icons]
Name: "{userprograms}\{#AppTitle}"; Filename: "{app}\SongNgu.exe"; WorkingDir: "{app}"; Check: not WizardSilent
Name: "{userdesktop}\{#AppTitle}"; Filename: "{app}\SongNgu.exe"; WorkingDir: "{app}"; Tasks: desktopicon; Check: not WizardSilent

[Run]
Filename: "{app}\SongNgu.exe"; WorkingDir: "{app}"; Description: "Mở {#AppTitle}"; Flags: nowait postinstall skipifsilent

[Code]
function IsolatedTest: Boolean;
begin
  Result := WizardSilent and (ExpandConstant('{param:ISOLATEDTEST|0}') = '1');
end;

function IsEmptyDir(const Dir: String): Boolean;
var
  Entry: TFindRec;
begin
  Result := False;
  if not FindFirst(AddBackslash(Dir) + '*', Entry) then Exit;
  try
    repeat
      if (Entry.Name <> '.') and (Entry.Name <> '..') then Exit;
    until not FindNext(Entry);
    Result := True;
  finally
    FindClose(Entry);
  end;
end;

function CanReplace(const FileName: String): Boolean;
var
  Stream: TFileStream;
begin
  try
    { Open for read/write with exclusive sharing. Never truncate or kill a reader. }
    Stream := TFileStream.Create(FileName, $0012);
    Stream.Free;
    Result := True;
  except
    Result := False;
  end;
end;

function CheckTarget(const Location: String): String;
var
  Dir, Parent, Root, Exe, Stamp, UnsupportedVersion: String;
  Saved: AnsiString;
  Installed, Incoming, MinimumInstalled: Int64;
begin
  Dir := RemoveBackslashUnlessRoot(ExpandFileName(Location));
  Parent := Dir;
  repeat
    if CompareText(Parent, ExpandConstant('{localappdata}\SongNgu\library')) = 0 then begin
      Result := 'Đây là thư mục lưu sách. Hãy chọn thư mục cài đặt ứng dụng.';
      Exit;
    end;
    if CompareText(ExtractFileName(Parent), '_internal') = 0 then begin
      Result := 'Hãy chọn thư mục chứa SongNgu.exe, không chọn thư mục _internal.';
      Exit;
    end;
    if (Parent <> Dir) and FileExists(AddBackslash(Parent) + 'SongNgu.exe') then begin
      Result := 'Bạn đã chọn thư mục con. Hãy chọn thư mục chứa SongNgu.exe để cập nhật.';
      Exit;
    end;
    Root := Parent;
    Parent := ExtractFileDir(Parent);
  until (Parent = Root) or (Parent = '');

  Result := '';
  if not DirExists(Dir) or IsEmptyDir(Dir) then Exit;
  Root := AddBackslash(Dir);
  Exe := Root + 'SongNgu.exe';
  Stamp := Root + 'SongNgu.version';
  Result := 'Thư mục này đã có dữ liệu và không nhận diện được bản cài Lexora. Hãy chọn thư mục có SongNgu.exe hoặc thư mục trống.';
  if not (FileExists(Exe) and FileExists(Root + '_internal\SongNgu.ico') and
    FileExists(Root + 'unins000.dat')) then Exit;
  if not ((FileExists(Root + '_internal\songngu\desktop_session.pyd') and
    FileExists(Root + '_internal\songngu\reader_assets.pyd')) or
    (FileExists(Root + '_internal\desktop_session.pyd') and
    FileExists(Root + '_internal\reader_assets.pyd'))) then Exit;

  UnsupportedVersion := 'Bộ cài chỉ cập nhật Lexora từ phiên bản 1.2.0. Hãy chọn thư mục trống để cài mới.';
  Result := UnsupportedVersion;
  if not FileExists(Stamp) then Exit;

  Result := 'Không đọc được phiên bản Lexora trong thư mục đã chọn.';
  if not LoadStringFromFile(Stamp, Saved) then Exit;
  if not StrToVersion(Trim(String(Saved)), Installed) then Exit;
  if not StrToVersion('{#MinimumInstalledVersion}', MinimumInstalled) then Exit;
  if not StrToVersion('{#ReleaseVersion}', Incoming) then Exit;
  if ComparePackedVersion(Installed, MinimumInstalled) < 0 then begin
    Result := UnsupportedVersion;
    Exit;
  end;
  if ComparePackedVersion(Installed, Incoming) > 0 then begin
    Result := 'Thư mục này đã có bản Lexora mới hơn. Hãy dùng bộ cài cùng phiên bản hoặc mới hơn.';
    Exit;
  end;
  if not CanReplace(Exe) then begin
    Result := 'Lexora đang chạy hoặc tệp ứng dụng đang bị khóa. Hãy chờ các tác vụ hoàn tất rồi đóng ứng dụng. Nếu vừa đóng, hãy đợi khoảng 2 phút rồi thử lại.';
    Exit;
  end;
  Result := '';
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Problem: String;
begin
  Result := True;
  if (CurPageID <> wpSelectDir) or WizardSilent then Exit;
  Problem := CheckTarget(WizardDirValue);
  Result := Problem = '';
  if not Result then MsgBox(Problem, mbError, MB_OK);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  { Recheck at the last possible point, including command-line installs. }
  Result := CheckTarget(ExpandConstant('{app}'));
  if Result <> '' then Log(Result);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    if not SaveStringToFile(ExpandConstant('{app}\SongNgu.version'), '{#ReleaseVersion}', False) then
      RaiseException('Không lưu được phiên bản Lexora.');
end;
