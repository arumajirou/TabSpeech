#!/usr/bin/python3
"""指定した拡張IDだけにホストを登録する。sudo不要。"""
import argparse
import json
import os
from pathlib import Path
import re

parser = argparse.ArgumentParser()
parser.add_argument('browser', choices=['chrome', 'chromium', 'edge'])
parser.add_argument('extension_id')
args = parser.parse_args()
if not re.fullmatch('[a-p]{32}', args.extension_id):
    parser.error('invalid extension id')
root = Path.home() / '.local/share/tabspeech-native'
root.mkdir(mode=0o700, parents=True, exist_ok=True)
assert not root.is_symlink()
source = Path(__file__).with_name('host.py').read_bytes()
host = root / 'host.py'
config = {'chrome':'google-chrome','chromium':'chromium','edge':'microsoft-edge'}[args.browser]
folder = Path.home() / '.config' / config / 'NativeMessagingHosts'
folder.mkdir(parents=True, exist_ok=True)
manifest = folder / 'org.tabspeech.media.json'
content = json.dumps({'name':'org.tabspeech.media','description':'TabSpeech media pause','path':str(host),'type':'stdio','allowed_origins':['chrome-extension://' + args.extension_id + '/']}, indent=2).encode() + b'\n'
for path, data in [(host, source), (manifest, content)]:
    if path.is_symlink() or (path.exists() and path.read_bytes() != data):
        raise SystemExit('Existing different file; preserve and inspect: ' + str(path))
for path, data, mode in [(host, source, 0o700), (manifest, content, 0o600)]:
    if not path.exists():
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
        with os.fdopen(fd, 'wb') as out:
            out.write(data)
    print(path)
