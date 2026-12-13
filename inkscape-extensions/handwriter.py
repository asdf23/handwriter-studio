#!/usr/bin/env python3
"""Inkscape effect transport; only the Python standard library is required."""
import argparse
import hmac
import json
import os
import re
import secrets
import sys
import time
import webbrowser
import xml.etree.ElementTree as ET
from xml.parsers import expat
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

SVG = 'http://www.w3.org/2000/svg'
WEB = Path(__file__).resolve().parent / 'web'
MAX_BYTES = 100 * 1024 * 1024
START_TAG = re.compile(rb'<(?:[^>\'\"]|\"[^\"]*\"|\'[^\']*\')*>', re.DOTALL)
ATTRIBUTE = re.compile(rb'([^\s=<>/\"\']+)\s*=\s*([\"\'])(.*?)\2', re.DOTALL)


def validate_svg(raw):
    if not isinstance(raw, str) or len(raw.encode('utf-8')) > MAX_BYTES:
        raise ValueError('The SVG is missing or exceeds 100 MiB.')
    if '<!DOCTYPE' in raw.upper() or '<!ENTITY' in raw.upper():
        raise ValueError('SVG document type declarations are unsupported. Save as Inkscape SVG first.')
    root = ET.fromstring(raw)
    if root.tag != '{%s}svg' % SVG:
        raise ValueError('Expected an SVG document.')
    ids = [e.get('id') for e in root.iter() if e.get('id')]
    if len(ids) != len(set(ids)):
        raise ValueError('The document has duplicate object identifiers.')
    return raw


def repair_text(raw, text_id=None, text_index=None, *, remove_outline=False, font_family=None):
    """Patch only text start tags, preserving all other original SVG bytes."""
    validate_svg(raw)
    declarations = []
    if remove_outline:
        declarations.append('stroke:none!important')
    if font_family is not None:
        if not isinstance(font_family, str) or not font_family.strip() or len(font_family) > 1024 or any(ord(c) < 32 or ord(c) == 127 for c in font_family):
            raise ValueError('Choose a valid handwriting font family.')
        family = json.dumps(font_family, ensure_ascii=False)
        declarations.extend(('font-family:' + family + '!important', '-inkscape-font-specification:' + family + '!important'))
    if not declarations:
        raise ValueError('Choose a text repair.')
    # Either quote can delimit the original style attribute. Escape both while
    # leaving the rest of the source tag (including its formatting) untouched.
    declaration = ';'.join(declarations).replace('&', '&amp;').replace('<', '&lt;').replace('"', '&quot;').replace("'", '&apos;').encode('utf-8')
    if text_id is not None and (not isinstance(text_id, str) or not text_id):
        raise ValueError('Choose an original text object to repair.')
    if text_index is not None and (type(text_index) is not int or text_index < 0):
        raise ValueError('Invalid original text index.')
    if text_id is None and text_index is None:
        raise ValueError('Choose an original text object to repair.')
    data, patches = raw.encode('utf-8'), []
    parser = expat.ParserCreate(namespace_separator='|')
    depth, index, target_depth, found_index = 0, -1, None, None
    text_tags = {SVG + '|' + tag for tag in ('text', 'textPath', 'tspan', 'a')}

    def start(name, attrs):
        nonlocal depth, index, target_depth, found_index
        depth += 1
        if name == SVG + '|text':
            index += 1
            matches = index == text_index if text_index is not None else attrs.get('id') == text_id
            if matches:
                if text_id is not None and attrs.get('id') != text_id:
                    raise ValueError('The original text object changed. Reopen the extension.')
                target_depth, found_index = depth, index
        if target_depth is None or name not in text_tags:
            return
        offset = parser.CurrentByteIndex
        match = START_TAG.match(data, offset)
        if not match:
            raise ValueError('Cannot locate the text start tag.')
        tag = match.group()
        style = next((a for a in ATTRIBUTE.finditer(tag) if a[1] == b'style'), None)
        if style:
            if style[3].rstrip().endswith(declaration):
                return
            value = style[3] + (b';' if style[3] else b'') + declaration
            patches.append((offset + style.start(3), offset + style.end(3), value))
        else:
            # Insert before / in an empty tag, otherwise immediately before >.
            end = len(tag) - 2 if tag.endswith(b'/>') else len(tag) - 1
            patches.append((offset + end, offset + end, b' style="' + declaration + b'"'))

    def end(_name):
        nonlocal depth, target_depth
        if depth == target_depth:
            target_depth = None
        depth -= 1

    parser.StartElementHandler, parser.EndElementHandler = start, end
    parser.Parse(data, True)
    if found_index is None:
        raise ValueError('The text object is not in the original document. Save the new page and reopen the extension first.')
    for start, end, replacement in reversed(patches):
        data = data[:start] + replacement + data[end:]
    return validate_svg(data.decode('utf-8')), found_index


def remove_text_outline(raw, text_id=None, text_index=None):
    return repair_text(raw, text_id, text_index, remove_outline=True)


class DialogServer(HTTPServer):
    def __init__(self, svg, selected, mode, name):
        super().__init__(('127.0.0.1', 0), Handler)
        self.token = secrets.token_urlsafe(32)
        self.original = self.result = svg
        self.fixed_texts = set()
        self.selected, self.mode, self.name = selected, mode, name
        self.done = False
        self.deadline = time.monotonic() + 120
        self.timeout = 1
        self.origin = 'http://127.0.0.1:%s' % self.server_port
        self.url = self.origin + '/#' + self.token
        if mode == 'plotter':
            from plotter_serial import Plotter
            self.plotter = Plotter()

    def server_close(self):
        if hasattr(self, 'plotter'):
            self.plotter.close()
        super().server_close()

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(10)
        return connection, address

    def run_dialog(self):
        while not self.done and time.monotonic() < self.deadline:
            self.handle_request()
        return self.result


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, body, kind='application/json'):
        encoded = body.encode('utf-8') if isinstance(body, str) else body
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(encoded)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src data:; frame-src 'self' about:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(encoded)

    def authorized(self):
        token = self.headers.get('X-Handwriter-Token', '')
        if self.path.startswith('/api/close?'):
            token = parse_qs(urlparse(self.path).query).get('token', [''])[0]
        return hmac.compare_digest(token, self.server.token) and self.headers.get('Origin', self.server.origin) == self.server.origin

    def do_GET(self):
        if self.path.startswith('/api/plotter/') and self.server.mode == 'plotter':
            if not self.authorized():
                return self.reply(403, 'Invalid dialog token.', 'text/plain')
            if self.path == '/api/plotter/ports':
                return self.reply(200, json.dumps(self.server.plotter.port_provider()))
            if self.path == '/api/plotter/status':
                return self.reply(200, json.dumps(self.server.plotter.snapshot()))
            if self.path == '/api/plotter/settings':
                try:
                    settings = json.loads(plotter_settings_file().read_text(encoding='utf-8'))
                except (OSError, ValueError):
                    settings = {}
                return self.reply(200, json.dumps(settings))
            return self.reply(404, 'Not found.', 'text/plain')
        if self.path == '/api/document':
            if not self.authorized():
                return self.reply(403, 'Invalid dialog token.', 'text/plain')
            self.server.deadline = time.monotonic() + 90
            return self.reply(200, json.dumps(dict(svg=self.server.result, selected=self.server.selected, mode=self.server.mode, name=self.server.name, fixedCount=len(self.server.fixed_texts))))
        name = {'/': {'qr': 'qr.html', 'plotter': 'plotter.html'}.get(self.server.mode, 'dialog.html'), '/dialog.js': 'dialog.js', '/dialog.css': 'dialog.css', '/qr.js': 'qr.js', '/qr.css': 'qr.css', '/plotter.js': 'plotter.js', '/plotter.css': 'plotter.css'}.get(self.path)
        if self.path == '/favicon.ico':
            return self.reply(204, b'')
        if not name:
            return self.reply(404, 'Not found.', 'text/plain')
        file = WEB / name
        if not file.is_file():
            return self.reply(500, 'Missing dialog bundle. Run node build.mjs before installing.', 'text/plain')
        return self.reply(200, file.read_bytes(), {'html': 'text/html; charset=utf-8', 'js': 'text/javascript', 'css': 'text/css'}[file.suffix[1:]])

    def do_POST(self):
        if not self.authorized():
            return self.reply(403, 'Invalid dialog token.', 'text/plain')
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if length < 0 or length > MAX_BYTES:
                raise ValueError('Request exceeds 100 MiB.')
            body = json.loads(self.rfile.read(length) or b'{}')
            path = urlparse(self.path).path
            if not isinstance(body, dict):
                raise ValueError('Expected a JSON object.')
            if path.startswith('/api/plotter/') and self.server.mode == 'plotter':
                plotter = self.server.plotter
                if path == '/api/plotter/connect':
                    result = plotter.connect(body)
                elif path == '/api/plotter/disconnect':
                    plotter.disconnect()
                    result = plotter.snapshot()
                elif path == '/api/plotter/start':
                    result = plotter.start(body)
                elif path == '/api/plotter/stop':
                    result = plotter.stop()
                elif path == '/api/plotter/settings':
                    if len(json.dumps(body)) > 20000:
                        raise ValueError('Settings exceed 20 KiB.')
                    file = plotter_settings_file()
                    file.parent.mkdir(parents=True, exist_ok=True)
                    temporary = file.with_suffix('.tmp')
                    temporary.write_text(json.dumps(body, indent=2), encoding='utf-8')
                    temporary.replace(file)
                    result = {}
                else:
                    return self.reply(404, 'Not found.', 'text/plain')
                self.server.deadline = time.monotonic() + 90
                return self.reply(200, json.dumps(result))
            if path == '/api/fix':
                if self.server.mode != 'convert':
                    raise ValueError('Text repairs are only available in Stroke Conversion.')
                fixes = ['remove-text-outline'] if body.get('kind') == 'remove-text-outline' else body.get('fixes') if body.get('kind') == 'repair-text' else None
                if not isinstance(fixes, list) or not fixes or any(f not in ('remove-text-outline', 'match-handwriting-font') for f in fixes):
                    raise ValueError('Choose a supported text repair.')
                family = body.get('fontFamily') if 'match-handwriting-font' in fixes else None
                if 'match-handwriting-font' in fixes and family is None:
                    raise ValueError('Choose a valid handwriting font family.')
                repaired, index = repair_text(self.server.result, body.get('textId'), body.get('textIndex'), remove_outline='remove-text-outline' in fixes, font_family=family)
                self.server.result = repaired
                self.server.fixed_texts.add(index)
                self.server.deadline = time.monotonic() + 90
                return self.reply(200, json.dumps(dict(fixedCount=len(self.server.fixed_texts))))
            if path == '/api/save':
                if self.server.mode == 'plotter':
                    raise ValueError('The plotter extension never modifies the Inkscape document. Use Return.')
                self.server.result = validate_svg(body.get('svg'))
                self.server.done = True
            elif path in ('/api/cancel', '/api/close'):
                if self.server.mode == 'plotter':
                    self.server.plotter.close()
                self.server.done = True
            elif path != '/api/heartbeat':
                return self.reply(404, 'Not found.', 'text/plain')
            self.server.deadline = time.monotonic() + 90
            return self.reply(200, '{}')
        except (OSError, ValueError, ET.ParseError) as error:
            return self.reply(400, str(error), 'text/plain')


def plotter_settings_file():
    base = Path(os.environ.get('APPDATA') or os.environ.get('XDG_CONFIG_HOME') or Path.home() / '.config')
    return base / 'handwriter' / 'plotter.json'


def main(mode):
    parser = argparse.ArgumentParser(description='Handwriter Inkscape browser dialog')
    parser.add_argument('input', nargs='?')
    parser.add_argument('--id', action='append', default=[])
    parser.add_argument('--selected-nodes', action='append', default=[])
    parser.add_argument('--output')
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--url-file')
    args, _ = parser.parse_known_args()
    try:
        raw = Path(args.input).read_text(encoding='utf-8') if args.input else sys.stdin.read()
        validate_svg(raw)
        with DialogServer(raw, args.id, mode, Path(args.input).name if args.input else 'Current Inkscape document') as server:
            if args.url_file:
                Path(args.url_file).write_text(server.url, encoding='utf-8')
            if args.no_browser:
                print('Open Handwriter: ' + server.url, file=sys.stderr, flush=True)
            elif not webbrowser.open(server.url, new=1):
                print('Open this dialog in your browser: ' + server.url, file=sys.stderr, flush=True)
            result = server.run_dialog()
        if args.output:
            Path(args.output).write_text(result, encoding='utf-8')
        else:
            sys.stdout.write(result)
    except (OSError, ValueError, ET.ParseError) as error:
        print('Handwriter: ' + str(error), file=sys.stderr)
        return 1
    return 0
