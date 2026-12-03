#!/usr/bin/env bash
# Czysty Chrome dla EKW (Linux/macOS): kopia wzorcowego profilu -> Chrome -> kasowanie kopii.
# Pierwszy raz:  ./ekw-czysty-chrome.sh wzorzec   (zainstaluj Tampermonkey + skrypt, sparuj, zamknij; nie wchodz tam na EKW)
set -e
WZORZEC="${EKW_WZORZEC:-$HOME/.ekw-wzorzec}"
CHROME="${CHROME:-$(command -v google-chrome || command -v chromium || echo '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')}"
if [ "$1" = "wzorzec" ]; then exec "$CHROME" --user-data-dir="$WZORZEC" --no-first-run; fi
[ -d "$WZORZEC" ] || { echo "Brak wzorca. Uruchom najpierw: $0 wzorzec"; exit 1; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cp -a "$WZORZEC/." "$TMP/"
"$CHROME" --user-data-dir="$TMP" --no-first-run --no-default-browser-check \
  "https://przegladarka-ekw.ms.gov.pl/eukw_prz/KsiegiWieczyste/wyszukiwanieKW"
