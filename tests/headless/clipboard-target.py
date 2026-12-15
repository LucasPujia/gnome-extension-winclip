"""Real GTK4/Wayland target app for headless GNOME Shell WinClip integration tests."""
import json
from pathlib import Path
import struct
import sys
import zlib
import gi

gi.require_version('Gtk', '4.0')
gi.require_version('Gdk', '4.0')
from gi.repository import Gdk, GLib, Gtk

root = Path(sys.argv[1])
app = Gtk.Application(application_id='dev.winclip.IntegrationTarget')
last_command = None


def make_png(r: int = 0x00, g: int = 0x78, b: int = 0xD4) -> bytes:
    def chunk(kind: bytes, contents: bytes) -> bytes:
        return struct.pack('!I', len(contents)) + kind + contents + struct.pack('!I', zlib.crc32(kind + contents))

    pixel = bytes([r, g, b])
    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('!2I5B', 16, 16, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress((b'\0' + pixel * 16) * 16))
    png += chunk(b'IEND', b'')
    return png


def activate(application: Gtk.Application) -> None:
    window = Gtk.ApplicationWindow(application=application, title='WinClip integration target')
    view = Gtk.TextView()
    buffer = view.get_buffer()
    window.set_child(view)
    window.set_default_size(640, 360)
    window.present()
    view.grab_focus()
    clipboard = window.get_display().get_clipboard()

    def report() -> None:
        start, end = buffer.get_bounds()
        tmp = root / 'target.json.tmp'
        tmp.write_text(json.dumps({'text': buffer.get_text(start, end, True), 'ack': last_command}))
        tmp.replace(root / 'target.json')

    buffer.connect('changed', lambda *_: report())

    def poll() -> bool:
        global last_command
        request = root / 'command.json'
        if not request.exists():
            return True
        command = json.loads(request.read_text())
        if command['id'] == last_command:
            return True
        action = command['action']
        if action == 'copy':
            clipboard.set_content(Gdk.ContentProvider.new_for_value(command['text']))
        elif action == 'image':
            png = make_png()
            clipboard.set_content(Gdk.ContentProvider.new_for_bytes('image/png', GLib.Bytes.new(png)))
        elif action == 'file':
            sample_path = Path(command['path'])
            sample_path.write_text('winclip sample file content\n')
            uri_list = f'{sample_path.as_uri()}\r\n'.encode('utf-8')
            clipboard.set_content(Gdk.ContentProvider.new_for_bytes('text/uri-list', GLib.Bytes.new(uri_list)))
        elif action == 'reset':
            buffer.set_text('')
            view.grab_focus()
        elif action == 'quit':
            application.quit()
            return False
        last_command = command['id']
        report()
        return True

    GLib.timeout_add(25, poll)
    report()


app.connect('activate', activate)
app.run([sys.argv[0]])
