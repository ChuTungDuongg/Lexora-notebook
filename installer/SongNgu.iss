; Compile using installer/Build-Wizard.ps1 after producing a clean, frozen app.
#ifndef PayloadDir
  #define PayloadDir "..\tmp\release\dist\SongNgu"
#endif
#define AppTitle "Song Ngữ Notebook"
#define ReleaseVersion "1.1.0"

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
DisableWelcomePage=no
DisableStartupPrompt=yes
WizardStyle=modern dynamic
SetupIconFile=..\SongNgu.ico
UninstallDisplayIcon={app}\SongNgu.exe
OutputDir=..\output
OutputBaseFilename=SongNgu-Setup-{#ReleaseVersion}-x64
Compression=lzma2/fast
SolidCompression=yes
RestartApplications=no
; An explicit test run under /VERYSILENT should not touch the real uninstall entry.
CreateUninstallRegKey=not IsolatedTest

[Languages]
Name: "vi"; MessagesFile: "compiler:Default.isl,..\tmp\wizard-tools\Vietnamese.isl"

[Messages]
WelcomeLabel1=Cài đặt {#AppTitle}
WelcomeLabel2=Đọc bản gốc tiếng Anh và bản dịch tiếng Việt cạnh nhau.%n%nTrình cài đặt sẽ thêm ứng dụng và mô hình dịch ngoại tuyến vào tài khoản Windows hiện tại. Bạn có thể mở PDF ngay sau khi cài.%n%nNếu muốn dịch bằng OpenAI, hãy nhập khóa API của bạn trong ứng dụng. Dịch qua API có thể phát sinh phí.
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
