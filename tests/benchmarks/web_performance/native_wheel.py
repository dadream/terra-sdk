"""Inject physical wheel notches into the owned Chromium launcher's private Xvfb display."""
import ctypes
import json
import math
import os
from pathlib import Path
import sys
import time


def display_for_profile(profile):
    for proc in Path('/proc').glob('[0-9]*'):
        try:
            args = (proc/'cmdline').read_bytes().split(b'\0')
            if ('--user-data-dir='+profile).encode() not in args or any(a.startswith(b'--type=') for a in args):
                continue
            if not Path(os.fsdecode(args[0])).name.startswith('chrome'):
                continue
            for setting in (proc/'environ').read_bytes().split(b'\0'):
                name, _, value = setting.partition(b'=')
                if name in (b'DISPLAY', b'XAUTHORITY'):
                    os.environb[name] = value
            return
        except (FileNotFoundError, PermissionError, ProcessLookupError):
            continue
    raise RuntimeError('Owned browser profile not found')


profile, config = sys.argv[1:]
route = json.loads(config)
display_for_profile(profile)
x11 = ctypes.CDLL('libX11.so.6')
xtest = ctypes.CDLL('libXtst.so.6')
x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XCloseDisplay.argtypes = x11.XFlush.argtypes = [ctypes.c_void_p]
xtest.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
xtest.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
display = x11.XOpenDisplay(None)
if not display:
    raise RuntimeError('Private X display unavailable')
try:
    # The control canvas fills the content area. CDP and physical events share
    # the burst cadence. X11 supplies native wheel units and kernel timestamps.
    x,y=route['screenPoint']
    xtest.XTestFakeMotionEvent(display, -1, x, y, 0)
    x11.XFlush(display)
    at = time.monotonic()
    if 'frameUnixMs' in route:
        anchor = route['frameUnixMs']/1000
        wall = time.time()
        if abs(wall-anchor) > 3:
            raise RuntimeError('Browser frame clock and input injector wall clock differ')
        period = 1/route['hz']
        start = anchor + route['offsetMs']/1000
        at += start + math.ceil((wall + .010 - start)/period)*period - wall
    count = 0
    for length, delta in route['bursts']:
        for _ in range(length):
            time.sleep(max(0, at + count/route['hz'] - time.monotonic()))
            button = 4 if delta < 0 else 5
            for pressed in (1, 0):
                if not xtest.XTestFakeButtonEvent(display, button, pressed, 0):
                    raise RuntimeError('XTest rejected wheel event')
            x11.XFlush(display)
            count += 1
    print(json.dumps({'notches':count,'hz':route['hz'],'durationMs':round((time.monotonic()-at)*1000,2)}))
finally:
    x11.XCloseDisplay(display)
