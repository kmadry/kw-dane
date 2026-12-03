@echo off
rem Czysty Chrome dla EKW: kopiuje wzorcowy profil (z Tampermonkey + skryptem + sparowaniem),
rem odpala z niego Chrome, a po zamknieciu kasuje kopie (ciasteczka EKW nie zostaja).
rem Pierwszy raz:  ekw-czysty-chrome.bat wzorzec   -> otworzy profil wzorcowy; zainstaluj Tampermonkey i skrypt, sparuj, zamknij Chrome (NIE wchodz tam na EKW).
setlocal
set "WZORZEC=%LOCALAPPDATA%\ekw-wzorzec"
set "TMP_PROFIL=%TEMP%\ekw-profil-%RANDOM%"
set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"

if /i "%~1"=="wzorzec" (
  "%CHROME%" --user-data-dir="%WZORZEC%" --no-first-run
  exit /b
)
if not exist "%WZORZEC%" ( echo Brak wzorca. Uruchom najpierw: %~nx0 wzorzec & exit /b 1 )

xcopy "%WZORZEC%" "%TMP_PROFIL%" /E /I /Q /Y >nul
"%CHROME%" --user-data-dir="%TMP_PROFIL%" --no-first-run --no-default-browser-check "https://przegladarka-ekw.ms.gov.pl/eukw_prz/KsiegiWieczyste/wyszukiwanieKW"
rd /s /q "%TMP_PROFIL%"
