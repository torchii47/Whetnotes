#!/bin/bash
# Double-click in Finder to open Whetnotes on a Mac.
# First time only, in Terminal:  chmod +x "Open Whetnotes.command"
cd "$(dirname "$0")" || exit 1
if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 is needed. Install it from python.org, or run: xcode-select --install"
  read -r -p "Press Enter to close." _
  exit 1
fi
if ! python3 -c "import webview" >/dev/null 2>&1; then
  echo "Installing pywebview (only needed once)..."
  python3 -m pip install --user pywebview
fi
nohup python3 whetnotes.py >/dev/null 2>&1 &
sleep 1
osascript -e 'tell application "Terminal" to close (every window whose name contains "Open Whetnotes")' >/dev/null 2>&1 &
exit 0
