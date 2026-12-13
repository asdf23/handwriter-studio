import importlib.util
import json
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from handwriter import DialogServer, remove_text_outline, repair_text, validate_svg
from install import install

DOCUMENT = '<svg xmlns="http://www.w3.org/2000/svg"><path id="p" d="M0 0L1 1"/></svg>'


class TransportTests(unittest.TestCase):
    def request(self, server, endpoint, data=None, token=True):
        headers = {'X-Handwriter-Token': server.token if token else 'wrong', 'Content-Type': 'application/json'}
        request = urllib.request.Request(server.origin + endpoint, headers=headers, data=None if data is None else json.dumps(data).encode())
        return urllib.request.urlopen(request, timeout=3)

    def session(self, mode='flow', document=DOCUMENT):
        server = DialogServer(document, ['p'], mode, 'test.svg')
        thread = threading.Thread(target=server.run_dialog)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(lambda: thread.join(timeout=3))
        self.addCleanup(lambda: setattr(server, 'done', True))
        return server

    def test_document_scan_and_cancellation_preserve_verbatim_input(self):
        server = self.session()
        with self.request(server, '/api/document') as response:
            data = json.load(response)
        self.assertEqual(data['svg'], DOCUMENT)
        self.assertEqual(data['selected'], ['p'])
        self.request(server, '/api/cancel', {}).close()
        self.assertEqual(server.result, DOCUMENT)

    def test_token_is_required_and_invalid_save_does_not_commit(self):
        server = self.session()
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.request(server, '/api/document', token=False)
        self.assertEqual(error.exception.code, 403)
        error.exception.close()
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.request(server, '/api/save', {'svg': '<not-svg/>'})
        error.exception.close()
        self.assertFalse(server.done)
        self.assertEqual(server.result, DOCUMENT)
        updated = DOCUMENT.replace('L1 1', 'L2 2')
        self.request(server, '/api/save', {'svg': updated}).close()
        self.assertTrue(server.done)
        self.assertEqual(server.result, updated)

    def test_unsupported_and_malformed_svg_fail_clearly(self):
        for value in (None, '<svg>', '<html/>', '<!DOCTYPE svg><svg/>', DOCUMENT.replace('</svg>', '<g id="p"/></svg>')):
            with self.assertRaises(Exception):
                validate_svg(value)

    def test_qr_mode_serves_its_own_dialog_and_bundled_assets(self):
        server = self.session('qr')
        with self.request(server, '/') as response:
            self.assertIn('Hand-drawn QR Code', response.read().decode())
        for endpoint in ('/qr.js', '/qr.css'):
            with self.request(server, endpoint) as response:
                self.assertEqual(response.status, 200)
                self.assertGreater(len(response.read()), 10)
        with self.request(server, '/api/document') as response:
            self.assertEqual(json.load(response)['mode'], 'qr')
        self.request(server, '/api/cancel', {}).close()
        self.assertEqual(server.result, DOCUMENT)

    def test_repairs_commit_without_saving_and_survive_cancel_close_and_timeout(self):
        document = '<svg xmlns="http://www.w3.org/2000/svg"><path id="p" stroke="blue" d="M0 0L1 1"/><text id="t" stroke="red">日本<tspan stroke="green">語</tspan></text></svg>'
        for ending in ('/api/cancel', '/api/close', 'timeout'):
            with self.subTest(ending=ending):
                server = self.session('convert', document)
                with self.request(server, '/api/fix', {'kind': 'remove-text-outline', 'textId': 't', 'textIndex': 0, 'svg': '<unrelated-browser-draft/>'}) as response:
                    self.assertEqual(json.load(response)['fixedCount'], 1)
                self.assertFalse(server.done)
                self.assertEqual(server.original, document)
                root = ET.fromstring(server.result)
                self.assertEqual(root.find('{http://www.w3.org/2000/svg}path').get('stroke'), 'blue')
                for text in root.iter():
                    if text.tag in ('{http://www.w3.org/2000/svg}text', '{http://www.w3.org/2000/svg}tspan'):
                        self.assertIn('stroke:none!important', text.get('style'))
                committed = server.result
                with self.request(server, '/api/document') as response:
                    data = json.load(response)
                    self.assertEqual(data['svg'], committed)
                    self.assertEqual(data['fixedCount'], 1)
                if ending == 'timeout':
                    server.deadline = 0
                else:
                    self.request(server, ending, {}).close()
                self.assertEqual(server.result, committed)

    def test_invalid_unauthorized_or_wrong_mode_repairs_do_not_change_the_result(self):
        document = '<svg xmlns="http://www.w3.org/2000/svg"><text id="t" stroke="red">hello</text></svg>'
        server = self.session('convert', document)
        for payload, token in (({'kind': 'remove-text-outline', 'textId': 't'}, False),
                               ({'kind': 'unsupported', 'textId': 't'}, True),
                               ({'kind': 'remove-text-outline', 'textId': 'missing'}, True),
                               ({'kind': 'remove-text-outline', 'textId': 'other', 'textIndex': 0}, True),
                               ({'kind': 'remove-text-outline', 'textIndex': -1}, True)):
            with self.assertRaises(urllib.error.HTTPError) as rejected:
                self.request(server, '/api/fix', payload, token=token)
            rejected.exception.close()
            self.assertEqual(server.result, document)
            self.assertFalse(server.fixed_texts)
        other = self.session('qr', document)
        with self.assertRaises(urllib.error.HTTPError) as rejected:
            self.request(other, '/api/fix', {'kind': 'remove-text-outline', 'textId': 't'})
        rejected.exception.close()
        self.assertEqual(other.result, document)

    def test_font_and_outline_repairs_commit_together_and_survive_cancel(self):
        document = '<svg xmlns="http://www.w3.org/2000/svg"><!-- keep --><path id="p" d="M0 0L50 0"/><text id="t" style="font-family:Old;stroke:red;font-size:7px"><textPath href="#p"><tspan style="font-size:4px">日本語</tspan></textPath></text><text id="other">unchanged</text></svg>'
        server = self.session('convert', document)
        payload = {'kind': 'repair-text', 'fixes': ['match-handwriting-font', 'remove-text-outline'], 'fontFamily': 'v41 Drew Hand', 'textId': 't', 'textIndex': 0}
        with self.request(server, '/api/fix', payload) as response:
            self.assertEqual(json.load(response)['fixedCount'], 1)
        repaired = server.result
        self.assertEqual(server.original, document)
        self.assertEqual(repaired, repair_text(document, 't', 0, remove_outline=True, font_family='v41 Drew Hand')[0])
        with self.request(server, '/api/fix', payload) as response:
            self.assertEqual(json.load(response)['fixedCount'], 1)
        self.assertEqual(server.result, repaired)
        self.request(server, '/api/cancel', {}).close()
        self.assertEqual(server.result, repaired)

    def test_invalid_font_repairs_do_not_commit_an_outline_or_browser_draft(self):
        document = '<svg xmlns="http://www.w3.org/2000/svg"><text id="t" stroke="red">hello</text></svg>'
        server = self.session('convert', document)
        for family in (None, '', ' ', 42, 'bad\nfont', 'x' * 1025):
            with self.subTest(family=family):
                with self.assertRaises(urllib.error.HTTPError) as rejected:
                    self.request(server, '/api/fix', {'kind': 'repair-text', 'fixes': ['match-handwriting-font', 'remove-text-outline'], 'fontFamily': family, 'textId': 't', 'svg': '<unrelated-draft/>'})
                rejected.exception.close()
                self.assertEqual(server.result, document)
                self.assertFalse(server.fixed_texts)

    def test_installation_has_no_source_tree_or_node_dependency(self):
        with tempfile.TemporaryDirectory() as directory:
            for upgrade in (False, True):
                with self.subTest(upgrade=upgrade):
                    destination = Path(directory) / ('upgrade' if upgrade else 'fresh')
                    if upgrade:
                        previous = destination / 'handwriter'
                        previous.mkdir(parents=True)
                        for filename in ('handwriter_flow.inx', 'handwriter_flow.py'):
                            (previous / filename).write_text('retired Path Flow')
                        (previous / 'another-tool.inx').write_text('keep this menu tool')
                    target = install(destination)
                    for filename in ('handwriter_convert.inx', 'handwriter.py', 'handwriter_convert.py', 'handwriter_qr.inx', 'handwriter_qr.py', 'web/dialog.js', 'web/dialog.html', 'web/dialog.css', 'web/qr.js', 'web/qr.html', 'web/qr.css', 'web/QR-LICENSES.txt'):
                        self.assertTrue((target / filename).is_file(), filename)
                    self.assertFalse((target / 'handwriter_flow.inx').exists())
                    self.assertFalse((target / 'handwriter_flow.py').exists())
                    descriptor = ET.parse(target / 'handwriter_convert.inx').getroot()
                    ns = {'inx': 'http://www.inkscape.org/namespace/inkscape/extension'}
                    self.assertEqual(descriptor.find('inx:effect', ns).get('implements-custom-gui'), 'true')
                    self.assertEqual(descriptor.find('.//inx:submenu', ns).get('name'), 'Handwriter')
                    qr = ET.parse(target / 'handwriter_qr.inx').getroot()
                    self.assertEqual(qr.find('inx:id', ns).text, 'app.handwriter.hand-drawn-qr')
                    self.assertEqual(qr.find('.//inx:submenu', ns).get('name'), 'Handwriter')
                    if upgrade:
                        self.assertEqual((target / 'another-tool.inx').read_text(), 'keep this menu tool')
                    self.assertFalse((target / 'node_modules').exists())
                    for filename in ('handwriter_plotter.py', 'handwriter_plotter.inx', 'plotter_serial.py', 'web/plotter.html', 'web/plotter.css', 'web/plotter.js'):
                        self.assertTrue((target / filename).is_file(), filename)


class TextRepairTests(unittest.TestCase):
    def test_font_repair_escapes_css_and_xml_and_preserves_other_content(self):
        original = '''<svg xmlns="http://www.w3.org/2000/svg"><!-- keep --><text id="t" style='font-size:7px;fill:#123456'>あ<textPath href="#p"><tspan style="font-size:4px">字</tspan></textPath></text><path id="p" stroke="blue" d="M0 0L50 0"/></svg>'''
        family = 'Writer "quoted" \'筆\' & <test>; \\ font'
        repaired, index = repair_text(original, 't', font_family=family)
        self.assertEqual(index, 0)
        self.assertTrue(repaired.startswith(original[:original.index('<text id="t"')]))
        self.assertTrue(repaired.endswith(original[original.index('<path id="p"'):]))
        before, after = ET.fromstring(original), ET.fromstring(repaired)
        declaration = 'font-family:' + json.dumps(family, ensure_ascii=False) + '!important;-inkscape-font-specification:' + json.dumps(family, ensure_ascii=False) + '!important'
        for old, new in zip(before.iter(), after.iter()):
            self.assertEqual((old.tag, old.text, old.tail), (new.tag, new.text, new.tail))
            if old.tag.split('}')[-1] in ('text', 'textPath', 'tspan'):
                self.assertTrue(new.get('style').endswith(declaration))
                self.assertEqual({k: v for k, v in old.attrib.items() if k != 'style'}, {k: v for k, v in new.attrib.items() if k != 'style'})
            else:
                self.assertEqual(old.attrib, new.attrib)
        self.assertEqual(repair_text(repaired, 't', font_family=family)[0], repaired)

    def test_patch_preserves_namespaces_comments_unicode_and_unrelated_attributes(self):
        original = '''<?xml version="1.0" encoding="UTF-8"?>
<s:svg xmlns:s="http://www.w3.org/2000/svg" xmlns:custom="urn:custom"><!-- keep spacing and prefixes -->
<s:metadata>日本語 &amp; notes</s:metadata><s:path id="p" stroke="red" custom:label="&gt;"/>
<s:text id="target" style="font-family:'a;b';fill:#123456;stroke:black" custom:label="text > label">あ<s:textPath id="tp" href="#p"><s:tspan id="span" style='font-size:4px;stroke:red!important'>字</s:tspan></s:textPath></s:text><s:text id="unrelated" stroke="blue">o</s:text></s:svg>'''
        repaired, index = remove_text_outline(original, 'target', 0)
        self.assertEqual(index, 0)
        self.assertTrue(repaired.startswith(original[:original.index('<s:text id="target"')]))
        self.assertTrue(repaired.endswith(original[original.index('<s:text id="unrelated"'):]))
        before, after = ET.fromstring(original), ET.fromstring(repaired)
        for old, new in zip(before.iter(), after.iter()):
            self.assertEqual((old.tag, old.text, old.tail), (new.tag, new.text, new.tail))
            if old.get('id') in ('target', 'tp', 'span'):
                self.assertIn('stroke:none!important', new.get('style'))
                for key, value in old.attrib.items():
                    if key != 'style':
                        self.assertEqual(new.get(key), value)
            else:
                self.assertEqual(old.attrib, new.attrib)
        self.assertEqual(remove_text_outline(repaired, 'target', 0)[0], repaired)

    def test_anonymous_text_and_empty_tags_are_repairable_without_adding_ids(self):
        original = '<svg xmlns="http://www.w3.org/2000/svg"><text id="other">o</text><text stroke="red"><tspan/></text></svg>'
        repaired, index = remove_text_outline(original, text_index=1)
        texts = list(ET.fromstring(repaired).iter('{http://www.w3.org/2000/svg}text'))
        self.assertEqual(index, 1)
        self.assertIsNone(texts[1].get('id'))
        self.assertEqual(texts[0].attrib, {'id': 'other'})
        self.assertEqual(texts[1][0].get('style'), 'stroke:none!important')
        for target in ({}, {'text_id': 'other', 'text_index': 1}, {'text_index': True}, {'text_id': 'missing'}):
            with self.assertRaises(ValueError):
                remove_text_outline(original, **target)

    @unittest.skipUnless((ROOT.parent / 'docs' / 'design.svg').is_file(), 'The reported SVG is an optional local regression fixture.')
    def test_reported_document_repairs_only_text79_and_its_nested_text_runs(self):
        original = (ROOT.parent / 'docs' / 'design.svg').read_text(encoding='utf-8')
        if not any(e.get('id') == 'text79' for e in ET.fromstring(original).iter()):
            self.skipTest('The optional local document no longer contains the original text79 fixture.')
        repaired, _ = remove_text_outline(original, 'text79')
        before, after = ET.fromstring(original), ET.fromstring(repaired)
        for old, new in zip(before.iter(), after.iter()):
            self.assertEqual((old.tag, old.text, old.tail), (new.tag, new.text, new.tail))
            if old.get('id') in ('text79', 'textPath79', 'tspan79'):
                self.assertIn('stroke:none!important', new.get('style'))
                self.assertEqual({k: v for k, v in old.attrib.items() if k != 'style'}, {k: v for k, v in new.attrib.items() if k != 'style'})
            else:
                self.assertEqual(old.attrib, new.attrib)


if __name__ == '__main__':
    unittest.main()
