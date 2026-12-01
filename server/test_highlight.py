import copy
import json
import os
import pty
import select
import signal
import sys
import termios
import time
import unittest
from pathlib import Path

from highlight import MAX_LINE, MAX_MATCHES, OutputFilter, Rules, preview

RULE = dict(id='ip', name='IP', enabled=True, pattern=r'\b(?:\d{1,3}\.){3}\d{1,3}\b',
            ignoreCase=False, group=0, foreground='#22D3EE', background=None, bold=False, underline=False)
CONFIG = dict(enabled=True, scope='all', namePattern='', rules=[RULE])
COLOR = b'\x1b[38;2;34;211;238m'


def filtered(chunks, config=CONFIG):
    output = OutputFilter(Rules(config))
    result = b''.join(output.feed(chunk) for chunk in chunks) + output.finish()
    return result, output


class TestHighlight(unittest.TestCase):
    def test_split_unicode_ip_and_original_style(self):
        data = '中文😀 \x1b[31m192.168.10.25 后续\x1b[0m\n'.encode()
        for size in (1, 2, 7, 65536):
            result, _ = filtered([data[i:i + size] for i in range(0, len(data), size)])
            self.assertEqual(result, '中文😀 \x1b[31m'.encode() + COLOR + b'192.168.10.25\x1b[0;31m' + ' 后续\x1b[0m\n'.encode())

    def test_escape_sequences_and_alternate_screen(self):
        data = b'\x1b]8;;http://192.168.1.1\x1b\\link\x1b]8;;\x07\n\x1b[?1049h192.168.1.1\x1b[?1049l'
        self.assertEqual(filtered([bytes([byte]) for byte in data])[0], data)
        giant_string = b'\x1b]0;' + b'192.168.1.1' * 20000 + b'\x1b\\'
        self.assertEqual(filtered([giant_string[:40000], giant_string[40000:]])[0], giant_string)
        for prefix, padding, final in [(b'\x1b(', b'(', b'B'), (b'\x1b[', b'1;', b'm')]:
            parser = OutputFilter(Rules(CONFIG))
            parts = [prefix + padding * 3000, padding * 3000, final + b'plain\n']
            received = b''
            for part in parts:
                received += parser.feed(part)
                self.assertLess(len(parser.pending), 4096)
            received += parser.finish()
            self.assertEqual(received, b''.join(parts))

    def test_sgr_within_match_and_priority(self):
        result, _ = filtered([b'192.\x1b[48;2;1;2;3m168.1.1 ok\n'])
        self.assertIn(b'\x1b[0;48;2;1;2;3m ok', result)
        config = copy.deepcopy(CONFIG)
        config['rules'] = [dict(RULE, pattern='192.168', background='#FF0000'), RULE]
        spans, _ = Rules(config).spans('192.168.1.1')
        self.assertEqual(spans, [(0, 7, 0)])

    def test_groups_name_validation_and_bad_regex(self):
        config = copy.deepcopy(CONFIG)
        config.update(scope='name', namePattern='日志|API')
        config['rules'][0].update(pattern=r'ip=(\d+)', group=1)
        result = preview(dict(config=config, text='😀 ip=123', terminalName='API'))
        self.assertEqual(result['spans'], [dict(start=6, end=9, rule=0)])
        self.assertTrue(result['nameMatches'])
        self.assertFalse(Rules(config).name_matches(''))
        config['rules'][0]['pattern'] = '(?<=a)b'
        self.assertIsNotNone(preview(dict(config=config, text='', terminalName=''))['error'])
        config['rules'][0].update(pattern='(x)', group=2)
        with self.assertRaises(ValueError):
            Rules(config)

    def test_matching_limits_no_dropped_bytes_and_invalid_utf8(self):
        config = copy.deepcopy(CONFIG)
        config['rules'][0]['pattern'] = 'x'
        result, output = filtered([b'x' * (MAX_LINE * 3)], config)
        self.assertEqual(result.replace(COLOR, b'').replace(b'\x1b[0m', b''), b'x' * (MAX_LINE * 3))
        self.assertEqual(output.line_limit_hits, 3)
        self.assertGreater(output.match_limit_hits, 0)
        self.assertLessEqual(result.count(COLOR), 3 * MAX_MATCHES)
        self.assertEqual(filtered([b'\xff\xfe\n'])[0], b'\xff\xfe\n')
        config['rules'][0]['pattern'] = '(a+)+$'
        start = time.monotonic()
        filtered([b'a' * MAX_LINE + b'!\n'], config)
        self.assertLess(time.monotonic() - start, 1)

    def test_preview_line_semantics_and_total_render_limit(self):
        config = copy.deepcopy(CONFIG)
        config['rules'][0]['pattern'] = 'a.*b'
        self.assertEqual(preview(dict(config=config, text='a\nb', terminalName=''))['spans'], [])
        config['rules'][0]['pattern'] = 'x'
        result = preview(dict(config=config, text='x\n' * 4096, terminalName=''))
        self.assertEqual(len(result['spans']), MAX_MATCHES)
        self.assertTrue(result['truncated'])

    def test_combined_search_preserves_priority_and_case(self):
        config = copy.deepcopy(CONFIG)
        config['rules'] = [dict(RULE, id=str(i), pattern=pattern, ignoreCase=i == 2)
                           for i, pattern in enumerate(['absent', 'abc', 'ABC', '(a+)+$'])]
        combined = Rules(config)
        self.assertIsNotNone(combined.search_set)
        expected = combined.spans('abc ABC')
        combined.search_set = None
        self.assertEqual(expected, combined.spans('abc ABC'))
        self.assertEqual(expected[0], [(0, 3, 1), (4, 7, 2)])

    def test_pty_interaction_resize_ctrl_c_and_exit(self):
        import base64
        pid, fd = pty.fork()
        if pid == 0:
            os.environ['PASEO_HIGHLIGHT_CONFIG'] = base64.b64encode(json.dumps(CONFIG).encode()).decode()
            os.execv(sys.executable, [sys.executable, str(Path(__file__).with_name('highlight.py')), '/bin/bash', '--noprofile', '--norc', '-i'])
        output = b''

        def wait_for(needle):
            nonlocal output
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                if select.select([fd], [], [], .1)[0]:
                    try:
                        part = os.read(fd, 65536)
                    except OSError:
                        break
                    output += part
                    if needle in output:
                        return
            self.fail(f'missing {needle!r}: {output[-1000:]!r}')

        try:
            wait_for(b'bash-')
            import fcntl
            import struct
            fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', 37, 101, 0, 0))
            os.write(fd, b"printf '192.168.1.1\\n'; stty size\n")
            wait_for(b'37 101')
            self.assertIn(COLOR + b'192.168.1.1', output)
            os.write(fd, b'sleep 30\n')
            time.sleep(.1)
            os.write(fd, b'\x03')
            os.write(fd, b"printf 'CTRL_OK\\n'\n")
            wait_for(b'CTRL_OK\r\n')
            os.write(fd, b'exit 7\n')
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                done, status = os.waitpid(pid, os.WNOHANG)
                if done:
                    self.assertEqual(os.waitstatus_to_exitcode(status), 7)
                    pid = 0
                    break
                time.sleep(.02)
            self.assertEqual(pid, 0, 'wrapper did not exit')
        finally:
            os.close(fd)
            if pid:
                os.kill(pid, signal.SIGKILL)
                os.waitpid(pid, 0)


if __name__ == '__main__':
    unittest.main()
