#ifndef Stage
#error Specify the staging folder with /DStage=...
#endif

[Setup]
AppId={{0CD84E27-C759-4403-984D-33EB91A0D78B}
AppName=湖畔 · 仰恩
AppVersion=0.12
AppVerName=湖畔 · 仰恩 0.12
AppPublisher=YEU Lakeside
AppSupportURL=https://github.com/lileikeji/yeu/issues
DefaultDirName={localappdata}\Programs\YEU Lakeside
DefaultGroupName=湖畔 · 仰恩
DisableProgramGroupPage=yes
DisableDirPage=no
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
UninstallDisplayIcon={app}\YEU-Lakeside.exe
SetupIconFile={#Stage}\Lake.ico
OutputDir={#Stage}\output
OutputBaseFilename=YEU-Lakeside-0.12-Setup
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
WizardSizePercent=115
VersionInfoVersion=0.12.0.0

[LangOptions]
LanguageName=简体中文
LanguageID=$0804
DialogFontName=Microsoft YaHei UI
DialogFontSize=9

[Messages]
SetupAppTitle=安装
SetupWindowTitle=%1 安装向导
UninstallAppTitle=卸载
UninstallAppFullTitle=卸载 %1
ButtonBack=上一步(&B)
ButtonNext=下一步(&N)
ButtonInstall=安装(&I)
ButtonOK=确定
ButtonCancel=取消
ButtonYes=是(&Y)
ButtonNo=否(&N)
ButtonFinish=完成(&F)
ButtonBrowse=浏览(&B)…
ButtonWizardBrowse=浏览(&R)…
WelcomeLabel1=欢迎安装 [name]
WelcomeLabel2=Windows x64  离线体验版%n%n安装程序会在本机生成 144 个高清地表分区，全程无需联网。请为系统临时目录预留 4 GB，为游戏目录预留 4 GB。如果两者在同一磁盘，请预留 8 GB。%n%n进入游戏后按回车出发，按 M 打开地图，按 F2 调整画质。
WizardSelectDir=选择游戏位置
SelectDirDesc=请选择 [name] 的安装目录
SelectDirLabel3=将安装到以下文件夹。
SelectDirBrowseLabel=点击“下一步”继续。点击“浏览”可以更改位置。
DiskSpaceGBLabel=游戏安装后约占 [gb] GB。
DiskSpaceMBLabel=游戏安装后约占 [mb] MB。
WizardSelectTasks=选择快捷方式
SelectTasksDesc=选择需要创建的快捷方式
SelectTasksLabel2=完成选择后，点击“下一步”继续。
WizardReady=准备安装
ReadyLabel1=已准备好安装 [name]。
ReadyLabel2a=点击“安装”开始。生成高清地表需要几分钟，请耐心等待。
ReadyLabel2b=点击“安装”开始。
ReadyMemoDir=游戏目录
ReadyMemoTasks=快捷方式
WizardPreparing=准备安装
WizardInstalling=正在安装
InstallingLabel=正在安装 [name]，请稍候。
StatusExtractFiles=正在写入游戏文件…
StatusCreateDirs=正在创建目录…
StatusCreateIcons=正在创建快捷方式…
StatusSavingUninstall=正在保存卸载信息…
StatusRunProgram=正在完成安装…
FinishedHeadingLabel=[name] 已安装
FinishedLabel=可以从开始菜单中打开游戏。进入后按回车出发。
FinishedLabelNoIcons=安装已完成，可以从游戏目录启动。
ClickFinish=点击“完成”退出安装向导。
ConfirmUninstall=要卸载 %1 及其所有组件吗？
UninstalledAll=%1 已卸载。
WizardUninstalling=正在卸载
StatusUninstalling=正在移除游戏文件…

[Tasks]
Name: "desktopicon"; Description: "在桌面创建「湖畔 · 仰恩」快捷方式"

[Files]
Source: "{#Stage}\BakeGround\*"; DestDir: "{tmp}\BakeGround"; Flags: dontcopy recursesubdirs
Source: "{#Stage}\datas\*"; DestDir: "{tmp}\datas"; Flags: dontcopy
Source: "{#Stage}\game\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
#include Stage + "\tiles.iss"

[Icons]
Name: "{group}\湖畔 · 仰恩"; Filename: "{app}\YEU-Lakeside.exe"; WorkingDir: "{app}"
Name: "{group}\使用说明"; Filename: "{app}\使用说明.txt"
Name: "{userdesktop}\湖畔 · 仰恩"; Filename: "{app}\YEU-Lakeside.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\YEU-Lakeside.exe"; WorkingDir: "{app}"; Description: "启动「湖畔 · 仰恩」"; Flags: nowait postinstall skipifsilent

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Status: TOutputMarqueeProgressWizardPage;
  ResultCode: Integer;
begin
  Result := '';
  Status := CreateOutputMarqueeProgressPage('正在生成校园高清地表', '共 144 个分区，生成需要几分钟。完成后将自动开始安装。');
  Status.Show;
  try
    Status.Animate;
    ExtractTemporaryFiles('{tmp}\BakeGround\*');
    ExtractTemporaryFiles('{tmp}\datas\*');
    if not Exec(ExpandConstant('{tmp}\BakeGround\BakeGround.exe'),
      ExpandConstant('"{tmp}\datas" "{tmp}\baked"'), ExpandConstant('{tmp}'),
      SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then
      Result := '高清地表生成失败，请检查系统盘可用空间。错误码 ' + IntToStr(ResultCode);
  finally
    Status.Hide;
  end;
end;
