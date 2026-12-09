#!/bin/bash
# Makes the Linux AppImage and .deb from PyInstaller's dist/Whetnotes. Run from the repository's top folder, after
# python packaging/make_icon.py and pyinstaller packaging/whetnotes.spec:
#     packaging/linux/make-packages.sh v1.2.0 [appimage|deb]
# Writes Whetnotes-<version>-linux.AppImage and Whetnotes-<version>-linux-<arch>.deb into the current folder
# (or just the one named). The AppImage step downloads appimagetool from GitHub.
set -euo pipefail
TAG="${1:?give the version, e.g. v1.2.0}"
ONLY="${2:-all}"
VERSION="${TAG#v}"
[[ "$VERSION" =~ ^[0-9] ]] || VERSION="0.0.0"
MACHINE="$(uname -m)"
DEBARCH="$(case "$MACHINE" in x86_64) echo amd64;; aarch64) echo arm64;; *) echo "$MACHINE";; esac)"
DIST="dist/Whetnotes"
ICONS="packaging/build/icons"
DESKTOP="packaging/linux/whetnotes.desktop"
[ -x "$DIST/Whetnotes" ] || { echo "Build Whetnotes with PyInstaller first ($DIST/Whetnotes is missing)"; exit 1; }
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

add_icons() {    # $1: the usr/share folder to put them in
  for d in "$ICONS"/*x*; do
    [ -f "$d/whetnotes.png" ] || continue
    mkdir -p "$1/icons/hicolor/$(basename "$d")/apps"
    cp "$d/whetnotes.png" "$1/icons/hicolor/$(basename "$d")/apps/whetnotes.png"
  done
  mkdir -p "$1/applications"
  cp "$DESKTOP" "$1/applications/whetnotes.desktop"
}

# ---- AppImage: one file that runs on most distributions
if [ "$ONLY" != "deb" ]; then
APPDIR="$WORK/Whetnotes.AppDir"
mkdir -p "$APPDIR/usr/lib/whetnotes"
cp -a "$DIST"/. "$APPDIR/usr/lib/whetnotes/"
add_icons "$APPDIR/usr/share"
cp "$DESKTOP" "$APPDIR/whetnotes.desktop"
cp "$ICONS/256x256/whetnotes.png" "$APPDIR/whetnotes.png"
cp "$ICONS/256x256/whetnotes.png" "$APPDIR/.DirIcon"
cat > "$APPDIR/AppRun" <<'RUN'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
exec "$HERE/usr/lib/whetnotes/Whetnotes" "$@"
RUN
chmod +x "$APPDIR/AppRun"
TOOL="$WORK/appimagetool"
curl -fsSL -o "$TOOL" "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-$MACHINE.AppImage"
chmod +x "$TOOL"
chmod -R u+rwX,go+rX,go-w "$APPDIR"
ARCH="$MACHINE" "$TOOL" --appimage-extract-and-run --no-appstream "$APPDIR" "Whetnotes-$TAG-linux.AppImage"
ls -la "Whetnotes-$TAG-linux.AppImage"
fi
[ "$ONLY" = "appimage" ] && exit 0

# ---- .deb: installs into /opt/whetnotes, with a menu entry, icons and a "whetnotes" command
ROOT="$WORK/deb"
mkdir -p "$ROOT/DEBIAN" "$ROOT/opt/whetnotes" "$ROOT/usr/bin" "$ROOT/usr/share/doc/whetnotes"
cp -a "$DIST"/. "$ROOT/opt/whetnotes/"
ln -s /opt/whetnotes/Whetnotes "$ROOT/usr/bin/whetnotes"
add_icons "$ROOT/usr/share"
cat LICENSE NOTICE > "$ROOT/usr/share/doc/whetnotes/copyright"
SIZE="$(du -sk "$ROOT/opt" "$ROOT/usr" | awk '{s += $1} END {print s}')"
cat > "$ROOT/DEBIAN/control" <<CONTROL
Package: whetnotes
Version: $VERSION
Section: editors
Priority: optional
Architecture: $DEBARCH
Installed-Size: $SIZE
Maintainer: Rowan Ainsbury <203095928+torchii47@users.noreply.github.com>
Depends: libc6
Recommends: python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1 | gir1.2-webkit2-4.0, gir1.2-ayatanaappindicator3-0.1, git, libnotify-bin
Homepage: https://github.com/torchii47/Whetnotes
Description: Notes and checklists kept as plain Markdown files
 Whetnotes is a notes and to-do app with a paper-notebook look. Every note and
 checklist is an ordinary Markdown file in a folder you choose: checklists with
 due dates and reminders, linked notes, flashcards, citations, canvases, and
 syncing through a cloud folder or a private GitHub repository.
CONTROL
chmod -R u+rwX,go+rX,go-w "$ROOT"        # readable by everyone, whatever the files' permissions were here
dpkg-deb --build --root-owner-group "$ROOT" "Whetnotes-$TAG-linux-$DEBARCH.deb" >/dev/null
ls -la "Whetnotes-$TAG-linux-$DEBARCH.deb"
