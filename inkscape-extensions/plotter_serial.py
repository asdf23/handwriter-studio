"""Loopback plotter bridge. Standard library serial on macOS/Linux; optional pySerial on Windows."""
import glob
import os
import re
import select
import stat
import threading
import time


def serial_ports():
    ports = {}
    try:
        from serial.tools.list_ports import comports
        ports.update((p.device, {'device': p.device, 'label': p.description or p.device}) for p in comports())
    except ImportError:
        pass
    if os.name == 'posix':
        patterns = ['/dev/cu.*'] if os.uname().sysname == 'Darwin' else ['/dev/ttyUSB*', '/dev/ttyACM*', '/dev/ttyS*', '/dev/serial/by-id/*']
        real = {os.path.realpath(p) for p in ports}
        for pattern in patterns:
            for device in sorted(glob.glob(pattern)):
                if os.path.realpath(device) not in real:
                    ports[device] = {'device': device, 'label': os.path.basename(device)}
                    real.add(os.path.realpath(device))
    return sorted(ports.values(), key=lambda p: p['device'])


class PosixSerial:
    def __init__(self, device, baud):
        import termios
        import tty
        speed = getattr(termios, 'B' + str(baud), None)
        if speed is None:
            raise ValueError('This system does not support the selected baud rate.')
        self.fd = os.open(device, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        self.original = None
        try:
            if not stat.S_ISCHR(os.fstat(self.fd).st_mode):
                raise ValueError('Expected a serial character device.')
            if hasattr(termios, 'TIOCEXCL'):
                import fcntl
                fcntl.ioctl(self.fd, termios.TIOCEXCL)
            self.original = termios.tcgetattr(self.fd)
            tty.setraw(self.fd)
            options = termios.tcgetattr(self.fd)
            options[4] = options[5] = speed
            options[2] |= termios.CLOCAL | termios.CREAD
            if hasattr(termios, 'CRTSCTS'):
                options[2] &= ~termios.CRTSCTS
            termios.tcsetattr(self.fd, termios.TCSANOW, options)
        except Exception:
            self.close()
            raise

    def write(self, data):
        deadline = time.monotonic() + 2
        while data:
            if time.monotonic() > deadline:
                raise TimeoutError('Serial write timed out.')
            if select.select([], [self.fd], [], .05)[1]:
                try:
                    data = data[os.write(self.fd, data):]
                except BlockingIOError:
                    pass

    def read(self, count=4096):
        if not select.select([self.fd], [], [], .05)[0]:
            return b''
        try:
            data = os.read(self.fd, count)
        except BlockingIOError:
            return b''
        if not data:
            raise OSError('The serial device disconnected.')
        return data

    def reset_input_buffer(self):
        import termios
        termios.tcflush(self.fd, termios.TCIFLUSH)

    def close(self):
        if getattr(self, 'fd', None) is not None:
            import termios
            try:
                if self.original is not None:
                    termios.tcsetattr(self.fd, termios.TCSANOW, self.original)
                if hasattr(termios, 'TIOCNXCL'):
                    import fcntl
                    fcntl.ioctl(self.fd, termios.TIOCNXCL)
            except OSError:
                pass
            finally:
                os.close(self.fd)
                self.fd = None


def open_serial(device, baud):
    try:
        import serial
    except ImportError:
        if os.name == 'posix':
            return PosixSerial(device, baud)
        raise ValueError("Windows serial requires pySerial in Inkscape's Python interpreter (python -m pip install pyserial).")
    return serial.Serial(device, baudrate=baud, timeout=.05, write_timeout=2, **({'exclusive': True} if os.name == 'posix' else {}))


class Plotter:
    def __init__(self, port_provider=serial_ports, serial_factory=open_serial):
        self.port_provider, self.serial_factory = port_provider, serial_factory
        self.serial = None
        self.device = ''
        self.thread = None
        self.cancel = threading.Event()
        self.lock = threading.RLock()
        self.buffer = b''
        self.protocol = 'grbl'
        self.state = dict(connected=False, busy=False, phase='disconnected', sent=0, total=0, message='Choose a serial device.', log=[])

    def snapshot(self):
        with self.lock:
            return dict(self.state, device=self.device, log=list(self.state['log']))

    def update(self, **values):
        with self.lock:
            self.state.update(values)

    def log(self, value):
        with self.lock:
            self.state['log'] = (self.state['log'] + [value])[-30:]

    def connect(self, data):
        if self.state['busy']:
            raise ValueError('Stop the current job before changing the connection.')
        device, baud = data.get('device'), data.get('baud', 115200)
        delay = data.get('connectDelay', 2)
        if device not in {p['device'] for p in self.port_provider()}:
            raise ValueError('Select an available serial device and refresh the list if it was unplugged.')
        if type(baud) is not int or baud not in (1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 250000, 460800, 500000, 921600, 1000000):
            raise ValueError('Unsupported baud rate.')
        if type(delay) not in (int, float) or not 0 <= delay <= 10:
            raise ValueError('Invalid connection delay.')
        self.disconnect()
        self.serial = self.serial_factory(device, baud)
        self.device, self.buffer = device, b''
        self.ready_at = time.monotonic() + delay
        self.update(connected=True, phase='ready', message='Connected. Check the pen commands and work origin before plotting.', log=[])
        return self.snapshot()

    def start(self, data):
        if not self.serial:
            raise ValueError('Connect to a plotter first.')
        if self.state['busy']:
            raise ValueError('A plot is already running.')
        if self.state['phase'] in ('stopped', 'error'):
            raise ValueError('Reconnect and check the plotter position after a stop or error.')
        lines = data.get('lines')
        protocol, timeout = data.get('protocol'), data.get('ackTimeout', 120)
        if protocol not in ('grbl', 'marlin') or type(timeout) not in (int, float) or not 1 <= timeout <= 600:
            raise ValueError('Invalid serial protocol or acknowledgement timeout.')
        if not isinstance(lines, list) or not 1 <= len(lines) <= 500000:
            raise ValueError('Send between 1 and 500,000 G-code lines.')
        limit = 79 if protocol == 'grbl' else 240
        if any(not isinstance(line, str) or not line.strip() or len(line) > limit or re.search(r'[^\x20-\x7e]', line) for line in lines):
            raise ValueError('G-code lines must be printable ASCII, at most %s characters.' % limit)
        if data.get('kind') not in ('plot', 'box', 'pen-up', 'pen-down', 'home') or not re.fullmatch(r'#[0-9a-fA-F]{6}', str(data.get('color', ''))):
            raise ValueError('A single pen color and job type are required.')
        self.protocol = protocol
        self.cancel.clear()
        self.update(busy=True, phase='running', kind=data['kind'], sent=0, total=len(lines), message='Sending %s…' % data['kind'], log=[])
        self.thread = threading.Thread(target=self._run, args=(list(lines), timeout), daemon=True)
        self.thread.start()
        return self.snapshot()

    def _responses(self):
        self.buffer += self.serial.read(4096)
        if len(self.buffer) > 65536:
            raise ValueError('Serial response exceeded 64 KiB without a newline.')
        lines = []
        while b'\n' in self.buffer or b'\r' in self.buffer:
            match = re.search(b'[\r\n]', self.buffer)
            line, self.buffer = self.buffer[:match.start()], self.buffer[match.end():]
            if line:
                value = line.decode('ascii', errors='replace').strip()
                lines.append(value)
                self.log(value)
        return lines

    def _check(self, reply):
        lower = reply.lower()
        if lower.startswith(('error', 'alarm', '!!', 'resend:', 'rs ')) or 'unknown command' in lower:
            raise ValueError('Plotter: ' + reply)
        if lower.startswith(('grbl ', 'start')):
            raise ValueError('The controller restarted during the job. Reconnect and check its position.')

    def _run(self, lines, timeout):
        try:
            # Opening USB serial may reset the controller. Wait for its startup before sending.
            if self.cancel.wait(max(0, self.ready_at - time.monotonic())):
                return
            self.serial.reset_input_buffer()
            self.buffer = b''
            for index, line in enumerate(lines):
                if self.cancel.is_set():
                    return
                with self.lock:
                    if self.cancel.is_set():
                        return
                    self.serial.write((line + '\n').encode('ascii'))
                    self.log('> ' + line)
                deadline = time.monotonic() + timeout
                acknowledged = False
                while not acknowledged:
                    if self.cancel.is_set():
                        return
                    if time.monotonic() > deadline:
                        raise TimeoutError('No acknowledgement for command %s: %s' % (index + 1, line))
                    for reply in self._responses():
                        self._check(reply)
                        if re.match(r'^ok(?:\s|$)', reply, re.I):
                            acknowledged = True
                self.update(sent=index + 1)
            if self.protocol == 'grbl':
                self.update(phase='draining', message='Commands accepted; waiting for the plotter to finish moving…')
                deadline, next_query = time.monotonic() + timeout, 0
                idle = False
                while not idle:
                    if self.cancel.is_set():
                        return
                    if time.monotonic() > deadline:
                        raise TimeoutError('The plotter did not report Idle after the last command.')
                    if time.monotonic() >= next_query:
                        with self.lock:
                            if not self.cancel.is_set():
                                self.serial.write(b'?')
                        next_query = time.monotonic() + .2
                    for reply in self._responses():
                        self._check(reply)
                        if reply.startswith('<Idle'):
                            idle = True
            kind = self.state.get('kind', 'plot')
            messages = {
                'pen-up': 'Pen up command finished. Check the physical pen position.',
                'pen-down': 'Pen down command finished. Check the physical pen position.',
                'home': 'Auto home finished.',
                'box': 'Finished. Test box complete with the pen raised.',
                'plot': 'Finished. Plot complete; returned home with the pen raised. You can change the pen and select another color.',
            }
            self.update(phase='complete', message=messages[kind])
        except Exception as error:
            # Do not silently keep streaming after a firmware error or timeout.
            self._halt()
            self.update(phase='error', message=str(error))
        finally:
            if self.cancel.is_set() and self.state['phase'] != 'error':
                self.update(phase='stopped', message='Stopped. Reconnect and check position and pen height before plotting again.')
            self.update(busy=False)

    def _halt(self):
        self.cancel.set()
        with self.lock:
            if self.serial:
                try:
                    self.serial.write(b'!\x18' if self.protocol == 'grbl' else b'M112\n')
                except (OSError, ValueError):
                    pass

    def stop(self):
        if self.state['busy']:
            self._halt()
        return self.snapshot()

    def disconnect(self):
        if self.state['busy']:
            self._halt()
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=3)
        with self.lock:
            if self.serial:
                self.serial.close()
                self.serial = None
            self.device = ''
            self.update(connected=False, busy=False, phase='disconnected', message='Disconnected.')

    def close(self):
        self.disconnect()
