#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

export WINCLIP_BENCH_ROOT
WINCLIP_BENCH_ROOT=$(mktemp -d /tmp/winclip-bench.XXXXXX)
results_out="/home/lucaspujia/.gemini/antigravity/brain/4f5789ba-e4cd-4393-9324-b8cb3c7a79fc/scratch/benchmark-results.json"
sys_dbus_pid=""

cleanup() {
    if [ -n "$sys_dbus_pid" ]; then
        kill "$sys_dbus_pid" 2>/dev/null || true
    fi
    rm -rf "$WINCLIP_BENCH_ROOT"
}
trap cleanup EXIT

export XDG_CONFIG_HOME="$WINCLIP_BENCH_ROOT/config"
export XDG_DATA_HOME="$WINCLIP_BENCH_ROOT/data"
export XDG_CACHE_HOME="$WINCLIP_BENCH_ROOT/cache"
export XDG_STATE_HOME="$WINCLIP_BENCH_ROOT/state"
export XDG_RUNTIME_DIR="$WINCLIP_BENCH_ROOT/runtime"
export GSETTINGS_BACKEND=keyfile
export GNOME_SHELL_SESSION_MODE=user
export XDG_CURRENT_DESKTOP=GNOME
export LIBGL_ALWAYS_SOFTWARE=1

runner='winclip-bench@local'
shell_version=$(gnome-shell --version)
shell_major=${shell_version##* }
shell_major=${shell_major%%.*}

run_bench_case() {
    local mode="$1"
    local zip_path="$2"
    local ext_uuid="$3"

    rm -rf "$WINCLIP_BENCH_ROOT/config" "$WINCLIP_BENCH_ROOT/data" "$WINCLIP_BENCH_ROOT/cache" "$WINCLIP_BENCH_ROOT/state" "$WINCLIP_BENCH_ROOT/runtime"
    local ext_dir="$XDG_DATA_HOME/gnome-shell/extensions"
    mkdir -p "$ext_dir/$runner" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME/glib-2.0/settings"
    chmod 700 "$XDG_RUNTIME_DIR"

    cp tests/headless/bench-driver.js "$ext_dir/$runner/extension.js"
    printf '{"uuid":"%s","name":"WinClip bench runner","description":"Bench","shell-version":["%s"],"version":1}\n' \
        "$runner" "$shell_major" > "$ext_dir/$runner/metadata.json"

    if [ -n "$zip_path" ]; then
        mkdir -p "$ext_dir/$ext_uuid"
        unzip -q -o "$zip_path" -d "$ext_dir/$ext_uuid"
        glib-compile-schemas --strict "$ext_dir/$ext_uuid/schemas"
        gsettings set org.gnome.shell enabled-extensions "['$ext_uuid', '$runner']"
    else
        gsettings set org.gnome.shell enabled-extensions "['$runner']"
    fi

    gsettings set org.gnome.shell disabled-extensions '[]'
    gsettings set org.gnome.shell disable-user-extensions false
    gsettings set org.gnome.shell welcome-dialog-last-shown-version "${shell_version##* }"

    if [ -z "$sys_dbus_pid" ]; then
        sys_dbus_pid=$(dbus-daemon --fork --config-file=/usr/share/dbus-1/session.conf --address="unix:path=$WINCLIP_BENCH_ROOT/system_bus_socket" --print-pid)
        export DBUS_SYSTEM_BUS_ADDRESS="unix:path=$WINCLIP_BENCH_ROOT/system_bus_socket"
    fi

    local log_file="$WINCLIP_BENCH_ROOT/bench-${mode}.log"
    timeout 60s dbus-run-session -- env \
        WINCLIP_BENCH_MODE="$mode" \
        WINCLIP_BENCH_UUID="$ext_uuid" \
        gnome-shell --mode=user --headless --wayland --no-x11 --virtual-monitor=1280x900 \
        > "$log_file" 2>&1 || true

    grep 'WINCLIP-BENCH' "$log_file" || true
}

run_bench_case empty "" ""
run_bench_case copyous "/home/lucaspujia/.gemini/antigravity/brain/4f5789ba-e4cd-4393-9324-b8cb3c7a79fc/scratch/baseline-copyous.zip" "copyous@boerdereinar.dev"
run_bench_case winclip "dist/winclip@clipboard-history.dev.zip" "winclip@clipboard-history.dev"
if command -v win11-clipboard-history >/dev/null 2>&1; then
    run_bench_case win11 "" ""
fi

python3 - "$WINCLIP_BENCH_ROOT" "$results_out" <<'PY'
import json, pathlib, shutil, subprocess, sys

root = pathlib.Path(sys.argv[1])
out_path = pathlib.Path(sys.argv[2])
out_path.parent.mkdir(parents=True, exist_ok=True)

data = {}
for mode in ('empty', 'copyous', 'winclip', 'win11'):
    p = root / f'bench-{mode}.json'
    if p.exists():
        data[mode] = json.loads(p.read_text())
    elif mode != 'win11':
        data[mode] = {'error': 'missing'}

win11_app = shutil.which('windows-11-clipboard-history') or shutil.which('win11-clipboard-history')
data['win11_app_installed'] = bool(win11_app)
data['gnome_shell_version'] = subprocess.check_output(['gnome-shell', '--version'], text=True).strip()

out_path.write_text(json.dumps(data, indent=2))
print(json.dumps(data, indent=2))
PY
