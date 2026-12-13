#!/usr/bin/env python3
"""Install the built extension folder into Inkscape's User extensions directory."""
import argparse
import shutil
from pathlib import Path


def install(destination):
    source = Path(__file__).resolve().parent
    if not all((source / name).is_file() for name in ('web/dialog.js', 'web/qr.js', 'web/plotter.js')):
        raise SystemExit('Build first: node build.mjs (requires character-modder npm dependencies).')
    target = destination.expanduser().resolve() / 'handwriter'
    if target == source:
        raise SystemExit('Choose your Inkscape User extensions directory, not the source directory.')
    target.mkdir(parents=True, exist_ok=True)
    for name in ('handwriter.py', 'handwriter_convert.py', 'handwriter_convert.inx', 'handwriter_qr.py', 'handwriter_qr.inx', 'handwriter_plotter.py', 'handwriter_plotter.inx', 'plotter_serial.py'):
        shutil.copy2(source / name, target / name)
    shutil.copytree(source / 'web', target / 'web', dirs_exist_ok=True)
    # Remove only the retired extension's registration and installed launcher.
    # Shared assets and other tools in the Handwriter menu remain intact.
    for name in ('handwriter_flow.inx', 'handwriter_flow.py'):
        (target / name).unlink(missing_ok=True)
    print('Installed Handwriter in ' + str(target))
    print('Restart Inkscape, then open Extensions → Handwriter.')
    return target


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--destination', type=Path, required=True, help='User extensions directory shown in Inkscape Preferences → System')
    install(parser.parse_args().destination)
