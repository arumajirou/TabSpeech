#!/usr/bin/python3
"""ブラウザのMPRIS一時停止のみを許可するNative Messagingホスト。"""
import json
import os
import re
import struct
import subprocess
import sys
import time

PLAYER = '/usr/bin/playerctl'
ALLOWED = re.compile(r'(?:chromium|chrome|google-chrome|firefox|edge|microsoft-edge|brave|vivaldi|opera)(?:\.[A-Za-z0-9_-]+)*\Z')


def call(args, deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError('media deadline')
    return subprocess.run([PLAYER, *args], capture_output=True, text=True,
                          timeout=min(2, remaining), check=False, env={**os.environ, 'LC_ALL':'C'})


def pause_media():
    deadline = time.monotonic() + 10
    result = call(['--list-all'], deadline)
    if result.returncode and 'No players found' not in result.stderr:
        raise RuntimeError('player enumeration failed')
    names = sorted(set(n for n in result.stdout.splitlines() if ALLOWED.fullmatch(n)))
    if len(names) > 16:
        raise RuntimeError('too many players')
    paused = 0
    for name in names:
        args = ['--player=' + name]
        state = call([*args, 'status'], deadline)
        if state.returncode:
            raise RuntimeError('player status failed')
        if state.stdout.strip() != 'Playing':
            continue
        if call([*args, 'pause'], deadline).returncode:
            raise RuntimeError('pause failed')
        for _ in range(5):
            state = call([*args, 'status'], deadline)
            if not state.returncode and state.stdout.strip() in ('Paused', 'Stopped'):
                paused += 1
                break
            time.sleep(0.1)
        else:
            raise RuntimeError('pause not confirmed')
    return {'ok': True, 'paused': paused}


def main():
    try:
        header = sys.stdin.buffer.read(4)
        if len(header) != 4:
            return
        size = struct.unpack('=I', header)[0]
        if not 0 < size <= 4096:
            raise ValueError('invalid size')
        data = sys.stdin.buffer.read(size)
        if len(data) != size or json.loads(data) != {'op': 'pause'}:
            raise ValueError('invalid operation')
        response = pause_media()
    except (ValueError, OSError, RuntimeError, TimeoutError, subprocess.SubprocessError):
        response = {'ok': False}
    encoded = json.dumps(response).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('=I', len(encoded)) + encoded)
    sys.stdout.buffer.flush()


if __name__ == '__main__':
    main()
