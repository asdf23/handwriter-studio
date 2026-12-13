"""Browser fixture with a simulated serial device. Not part of the installed extension."""
from pathlib import Path
import json
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from handwriter import DialogServer
from plotter_serial import Plotter
from test_plotter import SimulatedSerial
source, url_file, output, serial_file = map(Path, sys.argv[1:])
with DialogServer(source.read_text(), [], 'plotter', source.name) as server:
    serial = SimulatedSerial()
    server.plotter = Plotter(lambda: [dict(device='simulation', label='Simulated plotter')], lambda *_: serial)
    url_file.write_text(server.url)
    output.write_text(server.run_dialog())
    serial_file.write_text(json.dumps([data.decode('ascii') for data in serial.writes]))
