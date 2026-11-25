@echo off
rem Packages the app, then compiles installer\gargantua.iss into out\installer\Gargantua-Setup-<version>.exe
setlocal
cd /d "%~dp0.."

call npm run package || exit /b 1

for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set "VERSION=%%v"

set "ISCC="
for %%d in ("%ProgramFiles%\Inno Setup 7" "%ProgramFiles(x86)%\Inno Setup 7" "%LOCALAPPDATA%\Programs\Inno Setup 7" "%ProgramFiles%\Inno Setup 6" "%ProgramFiles(x86)%\Inno Setup 6" "%LOCALAPPDATA%\Programs\Inno Setup 6") do (
  if not defined ISCC if exist "%%~d\ISCC.exe" set "ISCC=%%~d\ISCC.exe"
)
if not defined ISCC (
  echo Inno Setup not found. Install it with: winget install JRSoftware.InnoSetup
  exit /b 1
)

"%ISCC%" /Q "/DAppVersion=%VERSION%" installer\gargantua.iss || exit /b 1

for %%f in ("out\installer\Gargantua-Setup-%VERSION%.exe") do (
  set /a MB=%%~zf / 1048576
  echo.
  echo Installer: %%~ff
  call echo Size: %%MB%% MB ^(%%~zf bytes^)
)
