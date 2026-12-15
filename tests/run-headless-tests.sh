#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

export WINCLIP_TEST_ROOT
WINCLIP_TEST_ROOT=$(mktemp -d /tmp/winclip-headless.XXXXXX)
keep_tmp="${WINCLIP_KEEP_TMP:-0}"
sys_dbus_pid=""
cleanup() {
    if [ -n "$sys_dbus_pid" ]; then
        kill "$sys_dbus_pid" 2>/dev/null || true
    fi
    if [ "$keep_tmp" = 0 ] && [ -f "$WINCLIP_TEST_ROOT/PASS" ]; then
        rm -rf "$WINCLIP_TEST_ROOT"
    fi
}
trap cleanup EXIT

export XDG_CONFIG_HOME="$WINCLIP_TEST_ROOT/config"
export XDG_DATA_HOME="$WINCLIP_TEST_ROOT/data"
export XDG_CACHE_HOME="$WINCLIP_TEST_ROOT/cache"
export XDG_STATE_HOME="$WINCLIP_TEST_ROOT/state"
export XDG_RUNTIME_DIR="$WINCLIP_TEST_ROOT/runtime"
export GSETTINGS_BACKEND=keyfile
export GNOME_SHELL_SESSION_MODE=user
export XDG_CURRENT_DESKTOP=GNOME
export LIBGL_ALWAYS_SOFTWARE=1
export SHELL_DEBUG=backtrace-warnings

uuid='winclip@clipboard-history.dev'
runner='winclip-test@local'
zip_path="dist/${uuid}.zip"
test -f "$zip_path" || { echo "Missing $zip_path; run make build first" >&2; exit 1; }

extension_dir="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$extension_dir/$uuid" "$extension_dir/$runner" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME/glib-2.0/settings"
chmod 700 "$XDG_RUNTIME_DIR"

sys_dbus_pid=$(dbus-daemon --fork --config-file=/usr/share/dbus-1/session.conf --address="unix:path=$WINCLIP_TEST_ROOT/system_bus_socket" --print-pid)
export DBUS_SYSTEM_BUS_ADDRESS="unix:path=$WINCLIP_TEST_ROOT/system_bus_socket"

unzip -q -o "$zip_path" -d "$extension_dir/$uuid"
glib-compile-schemas --strict "$extension_dir/$uuid/schemas"

cp tests/prefs-check.js "$WINCLIP_TEST_ROOT/prefs-check.js"
cp tests/headless/clipboard-target.py "$WINCLIP_TEST_ROOT/clipboard-target.py"
cp tests/headless/driver.js "$extension_dir/$runner/extension.js"

shell_version=$(gnome-shell --version)
shell_major=${shell_version##* }
shell_major=${shell_major%%.*}
printf '{"uuid":"%s","name":"WinClip headless test runner","description":"Isolated test runner","shell-version":["%s"],"version":1}\n' \
    "$runner" "$shell_major" > "$extension_dir/$runner/metadata.json"

gsettings set org.gnome.shell enabled-extensions "['$uuid', '$runner']"
gsettings set org.gnome.shell disabled-extensions '[]'
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell welcome-dialog-last-shown-version "${shell_version##* }"

log_file="$WINCLIP_TEST_ROOT/headless.log"
status=0
timeout 75s dbus-run-session -- gnome-shell \
    --mode=user \
    --headless \
    --wayland \
    --no-x11 \
    --virtual-monitor=1280x900 \
    --virtual-monitor=1920x1080 \
    > "$log_file" 2>&1 || status=$?

grep 'WINCLIP-TEST' "$log_file" || true

if [ ! -f "$WINCLIP_TEST_ROOT/PASS" ]; then
    echo "FAIL: WinClip headless integration tests failed (exit $status). Log: $log_file" >&2
    cat "$WINCLIP_TEST_ROOT/FAIL" 2>/dev/null || true
    tail -n 60 "$log_file" >&2
    exit 1
fi

python3 - "$log_file" "$extension_dir/$uuid" <<'PY'
import pathlib, re, sys

log_path = pathlib.Path(sys.argv[1])
ext_path = sys.argv[2]
lines = log_path.read_text(encoding='utf-8', errors='replace').splitlines()

blocks, current = [], []
for line in lines:
    if re.match(r'^(?:\(.*?\):\s+.*?\*\*:|JS ERROR:|Unhandled promise rejection|== Stack trace)', line):
        if current:
            blocks.append('\n'.join(current))
        current = [line]
    elif current and (line.startswith(' ') or line.startswith('\t') or '@' in line):
        current.append(line)
    else:
        if current:
            blocks.append('\n'.join(current))
            current = []
        blocks.append(line)
if current:
    blocks.append('\n'.join(current))

sev_re = re.compile(r'(?:\bCRITICAL\b|\bWARNING\b|\bJS ERROR\b|Unhandled promise rejection)')
winclip_re = re.compile(
    r'(?:winclip@clipboard-history\.dev|winclip-test@local|WinClip|Copyous|' + re.escape(ext_path) + r')'
)

bad = []
for b in blocks:
    if 'WINCLIP-TEST' in b and 'WINCLIP-TEST FAIL' not in b:
        continue
    if 'WINCLIP-TEST FAIL' in b or (sev_re.search(b) and winclip_re.search(b)):
        bad.append(b)

if bad:
    sys.stderr.write(f'FAIL: WinClip warnings/errors found in {log_path}:\n')
    for item in bad[:10]:
        sys.stderr.write(item + '\n---\n')
    sys.exit(1)
print('PASS: zero WinClip warnings/criticals/JS errors in headless log')
PY
