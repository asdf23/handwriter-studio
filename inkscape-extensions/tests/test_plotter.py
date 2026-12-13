import json
import os
from pathlib import Path
import queue
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from handwriter import DialogServer
from plotter_serial import Plotter, PosixSerial


class SimulatedSerial:
    """A controller test double; never discovers or opens real serial hardware."""
    def __init__(self, reply=True):
        self.writes = []
        self.incoming = queue.Queue()
        self.reply = reply
        self.closed = False

    def write(self, data):
        self.writes.append(data)
        if data == b'?':
            self.incoming.put(b'<Idle|MPos:0,0,0>\r\n')
        elif self.reply and data.endswith(b'\n'):
            self.incoming.put(b'ok\n')

    def read(self, count=4096):
        try:
            return self.incoming.get(timeout=.02)
        except queue.Empty:
            return b''

    def reset_input_buffer(self):
        pass

    def close(self):
        self.closed = True


class PlotterTests(unittest.TestCase):
    def connected(self, serial=None):
        serial = serial or SimulatedSerial()
        plotter = Plotter(lambda: [dict(device='test', label='Simulation')], lambda device, baud: serial)
        plotter.connect(dict(device='test', baud=115200, connectDelay=0))
        self.addCleanup(plotter.close)
        return plotter, serial

    def start(self, plotter, **changes):
        data = dict(lines=['G21', 'G90', 'M5', 'G1 X1 Y1 F300'], protocol='grbl', ackTimeout=1, color='#123456', kind='plot')
        data.update(changes)
        return plotter.start(data)

    def finish(self, plotter):
        plotter.thread.join(timeout=3)
        self.assertFalse(plotter.thread.is_alive())
        return plotter.snapshot()

    def test_stream_waits_for_ack_and_actual_grbl_idle(self):
        plotter, serial = self.connected()
        self.start(plotter)
        state = self.finish(plotter)
        self.assertEqual(state['phase'], 'complete')
        self.assertEqual(state['sent'], 4)
        self.assertEqual(serial.writes[-1], b'?')

    def test_no_ack_prevents_next_line_and_stop_clears_controller_queue(self):
        plotter, serial = self.connected(SimulatedSerial(False))
        self.start(plotter)
        for _ in range(50):
            if serial.writes:
                break
            time.sleep(.01)
        self.assertEqual(serial.writes, [b'G21\n'])
        with self.assertRaises(ValueError):
            self.start(plotter)
        plotter.stop()
        state = self.finish(plotter)
        self.assertEqual(state['phase'], 'stopped')
        self.assertIn(b'!\x18', serial.writes)
        with self.assertRaisesRegex(ValueError, 'Reconnect'):
            self.start(plotter)

    def test_controller_error_timeout_and_restart_abort_the_job(self):
        for response in (b'error:20\n', b'ALARM:1\n', b'Grbl 1.1h\n', b''):
            with self.subTest(response=response):
                plotter, serial = self.connected(SimulatedSerial(False))
                serial.incoming.put(response)
                self.start(plotter)
                state = self.finish(plotter)
                self.assertEqual(state['phase'], 'error')
                self.assertLess(state['sent'], 4)
                self.assertEqual(serial.writes[-1], b'!\x18')

    def test_marlin_completion_and_emergency_stop(self):
        plotter, serial = self.connected()
        self.start(plotter, protocol='marlin', lines=['G21', 'M400'])
        self.assertEqual(self.finish(plotter)['phase'], 'complete')
        self.assertEqual(serial.writes, [b'G21\n', b'M400\n'])
        serial.reply = False
        self.start(plotter, protocol='marlin')
        time.sleep(.03)
        plotter.stop()
        self.finish(plotter)
        self.assertEqual(serial.writes[-1], b'M112\n')

    def test_auto_home_waits_for_ack_before_sending_later_motion(self):
        plotter, serial = self.connected(SimulatedSerial(False))
        before_home = ['M400', 'M280 P0 S30', 'G4 P50']
        lines = before_home + ['G28 X Y', 'M400', 'G1 X10 Y10 F3000']
        self.start(plotter, protocol='marlin', kind='home', lines=lines)
        for index in range(4):
            for _ in range(100):
                if len(serial.writes) > index:
                    break
                time.sleep(.005)
            self.assertEqual(serial.writes, [(line + '\n').encode() for line in lines[:index + 1]])
            if index < 3:
                serial.incoming.put(b'ok\n')
        # A stalled homing command must not release any later movement.
        time.sleep(.03)
        self.assertEqual(serial.writes[-1], b'G28 X Y\n')
        serial.reply = True
        serial.incoming.put(b'ok\n')
        state = self.finish(plotter)
        self.assertEqual(state['phase'], 'complete')
        self.assertEqual(state['message'], 'Auto home finished.')
        self.assertEqual(serial.writes, [(line + '\n').encode() for line in lines])

    def test_plot_is_not_finished_until_its_final_home_has_completed(self):
        plotter, serial = self.connected(SimulatedSerial(False))
        lines = ['M280 P0 S30', 'G4 P50', 'G28 X Y', 'M400']
        self.start(plotter, protocol='marlin', lines=lines)
        for index in range(len(lines)):
            for _ in range(100):
                if len(serial.writes) > index:
                    break
                time.sleep(.005)
            state = plotter.snapshot()
            self.assertTrue(state['busy'])
            self.assertNotEqual(state['phase'], 'complete')
            serial.incoming.put(b'ok\n')
        state = self.finish(plotter)
        self.assertEqual(state['phase'], 'complete')
        self.assertIn('returned home with the pen raised', state['message'])
        self.assertIn('> G28 X Y', state['log'])

    def test_device_and_payload_validation_do_not_write_to_serial(self):
        plotter, serial = self.connected()
        with self.assertRaises(ValueError):
            plotter.connect(dict(device='/tmp/arbitrary-file', baud=115200))
        for patch_data in (dict(lines=[]), dict(lines=['G0\nM3']), dict(lines=['x' * 80]), dict(protocol='unknown'), dict(color=['red', 'blue']), dict(ackTimeout=0)):
            with self.assertRaises(ValueError):
                self.start(plotter, **patch_data)
        self.assertEqual(serial.writes, [])

    @unittest.skipUnless(os.name == 'posix', 'POSIX serial adapter')
    def test_native_serial_adapter_round_trips_through_pseudo_terminal(self):
        import pty
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        serial = PosixSerial(os.ttyname(slave), 115200)
        self.addCleanup(serial.close)
        serial.write(b'G1 X10 Y10\n')
        self.assertEqual(os.read(master, 100), b'G1 X10 Y10\n')
        os.write(master, b'ok\n')
        self.assertEqual(serial.read(), b'ok\n')


class PlotterTransportTests(unittest.TestCase):
    def request(self, path, data=None, token=True):
        headers = {'X-Handwriter-Token': self.server.token if token else 'wrong', 'Content-Type': 'application/json'}
        return urllib.request.urlopen(urllib.request.Request(self.server.origin + path, headers=headers, data=None if data is None else json.dumps(data).encode()), timeout=5)

    def setUp(self):
        self.original = '<svg xmlns="http://www.w3.org/2000/svg"><path stroke="red" d="M0 0L1 1"/></svg>'
        self.server = DialogServer(self.original, [], 'plotter', 'test.svg')
        serial = SimulatedSerial()
        self.server.plotter = Plotter(lambda: [dict(device='simulation', label='Simulation')], lambda *_: serial)
        self.thread = threading.Thread(target=self.server.run_dialog)
        self.thread.start()

    def tearDown(self):
        self.server.done = True
        self.thread.join(timeout=3)
        self.server.server_close()

    def test_plotter_assets_settings_and_return_preserve_original(self):
        for path in ('/', '/plotter.css', '/plotter.js'):
            with self.request(path) as response:
                self.assertGreater(len(response.read()), 100)
        with self.assertRaises(urllib.error.HTTPError) as rejected:
            self.request('/api/plotter/ports', token=False)
        self.assertEqual(rejected.exception.code, 403)
        rejected.exception.close()
        with tempfile.TemporaryDirectory() as temp, patch('handwriter.plotter_settings_file', return_value=Path(temp) / 'plotter.json'):
            self.request('/api/plotter/settings', dict(penUp='M280 P0 S45')).close()
            with self.request('/api/plotter/settings') as response:
                self.assertEqual(json.load(response)['penUp'], 'M280 P0 S45')
        with self.assertRaises(urllib.error.HTTPError) as rejected:
            self.request('/api/save', dict(svg=self.original.replace('red', 'blue')))
        rejected.exception.close()
        self.assertFalse(self.server.done)
        self.request('/api/cancel', {}).close()
        self.assertEqual(self.server.result, self.original)

    def test_serial_routes_stream_and_return_stop_job(self):
        self.request('/api/plotter/connect', dict(device='simulation', baud=115200, connectDelay=0)).close()
        self.server.plotter.serial.reply = False
        self.request('/api/plotter/start', dict(lines=['G21', 'G1 X1 Y1'], color='#112233', kind='box', protocol='grbl', ackTimeout=1)).close()
        self.request('/api/cancel', {}).close()
        self.assertFalse(self.server.plotter.snapshot()['busy'])
        self.assertEqual(self.server.result, self.original)


if __name__ == '__main__':
    unittest.main()
