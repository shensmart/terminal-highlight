#!/usr/bin/env python3
"""Bounded RE2 matching and a transparent Linux PTY relay."""
import base64
import codecs
import errno
import fcntl
import json
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import time
import tty

import re2

MAX_LINE = 16384
MAX_MATCHES = 256
IDLE_SECONDS = 0.020
CONTROL = re.compile(rb'[\x00-\x1f\x7f]')
CSI = re.compile(rb'\x1b\[[0-?]*[ -/]*[@-~]')
STRING_END = re.compile(rb'\x07|\x1b\\')
ALT = re.compile(rb'\x1b\[\?([0-9;]+)([hl])')
CSI_END = re.compile(rb'[@-~]')
ESC_END = re.compile(rb'[0-\x7e]')


def compile_pattern(pattern, ignore_case=False):
    options = re2.Options()
    options.log_errors = False
    options.case_sensitive = not ignore_case
    options.max_mem = 2 * 1024 * 1024
    try:
        return re2.compile(pattern, options=options)
    except re2.error as exc:
        message = exc.args[0]
        if isinstance(message, bytes):
            message = message.decode('utf-8', 'replace')
        raise ValueError(f'RE2 正则无效（不支持前后查找和回溯引用）：{message}') from None


class Rules:
    def __init__(self, config):
        self.items = []
        self.name = compile_pattern(config['namePattern']) if config['scope'] == 'name' else None
        self.enabled = config['enabled']
        for index, rule in enumerate(config['rules']):
            try:
                pattern = compile_pattern(rule['pattern'], rule['ignoreCase'])
                if rule['group'] > pattern.groups:
                    raise ValueError(f"捕获组 {rule['group']} 不存在")
                if not any((rule['foreground'], rule['background'], rule['bold'], rule['underline'])):
                    raise ValueError('至少选择一种高亮样式')
            except ValueError as exc:
                raise ValueError(f"{rule['name']}：{exc}") from None
            if rule['enabled']:
                self.items.append((index, pattern, rule))
        self.search_set = None
        if len(self.items) >= 4:
            options = re2.Options()
            options.log_errors = False
            options.max_mem = 8 * 1024 * 1024
            try:
                search_set = re2.Set.SearchSet(options)
                for _, _, rule in self.items:
                    pattern = f"(?i:{rule['pattern']})" if rule['ignoreCase'] else rule['pattern']
                    search_set.Add(pattern)
                search_set.Compile()
                self.search_set = search_set
            except re2.error:
                pass  # The individually bounded patterns remain usable if the combined set is too large.

    def name_matches(self, name):
        return self.name is None or bool(name and self.name.search(name))

    def spans(self, text):
        # Bounded by 32 rules, 16 KiB lines and 256 total match attempts.
        selected = []
        attempts = 0
        candidates = sorted(self.search_set.Match(text) or []) if self.search_set is not None else range(len(self.items))
        for candidate in candidates:
            index, pattern, rule = self.items[candidate]
            for match in pattern.finditer(text):
                attempts += 1
                if attempts > MAX_MATCHES:
                    return sorted(selected), True
                start, end = match.span(rule['group'])
                if start < 0 or start == end:
                    continue
                if not any(start < right and end > left for left, right, _ in selected):
                    selected.append((start, end, index))
        return sorted(selected), False


def style_codes(rule):
    codes = []
    for key, prefix in [('foreground', '38'), ('background', '48')]:
        color = rule[key]
        if color:
            rgb = [int(color[pos:pos + 2], 16) for pos in (1, 3, 5)]
            codes.append(prefix + ';2;' + ';'.join(map(str, rgb)))
    if rule['bold']:
        codes.append('1')
    if rule['underline']:
        codes.append('4')
    return ';'.join(codes).encode('ascii')


class Sgr:
    """Restore the application's SGR attributes after a highlight, including truecolor."""
    def __init__(self):
        self.values = {}

    def update(self, token):
        if not (token.startswith(b'\x1b[') and token.endswith(b'm')):
            return
        raw = token[2:-1].decode('ascii', 'ignore') or '0'
        parts = raw.split(';')
        index = 0
        while index < len(parts):
            part = parts[index] or '0'
            try:
                code = int(part.split(':')[0])
            except ValueError:
                index += 1
                continue
            value = part
            key = None
            if code == 0:
                self.values.clear()
            elif code in (38, 48, 58):
                key = {38: 'fg', 48: 'bg', 58: 'ulcolor'}[code]
                if ':' not in part and index + 1 < len(parts):
                    extra = 4 if parts[index + 1] == '2' else 2 if parts[index + 1] == '5' else 0
                    value = ';'.join(parts[index:index + extra + 1])
                    index += extra
            elif 30 <= code <= 37 or 90 <= code <= 97:
                key = 'fg'
            elif 40 <= code <= 47 or 100 <= code <= 107:
                key = 'bg'
            elif code in (39, 49, 59):
                self.values.pop({39: 'fg', 49: 'bg', 59: 'ulcolor'}[code], None)
            elif code in (1, 2, 3, 4, 5, 6, 7, 8, 9, 21, 53):
                key = str(4 if code == 21 else 5 if code == 6 else code)
            elif code in (22, 23, 24, 25, 27, 28, 29, 55):
                for reset in {22: ('1', '2'), 23: ('3',), 24: ('4',), 25: ('5',),
                              27: ('7',), 28: ('8',), 29: ('9',), 55: ('53',)}[code]:
                    self.values.pop(reset, None)
            elif 10 <= code <= 20 or code in (26, 50, 51, 52, 54, 60, 61, 62, 63, 64, 65, 73, 74, 75):
                # Preserve less common attributes by family as well.
                key = 'font' if code <= 20 else 'proportional' if code in (26, 50) else 'frame' if code in (51, 52, 54) else 'ideogram' if 60 <= code <= 65 else 'script'
            if key:
                self.values[key] = value
            index += 1

    def restore(self):
        return b'\x1b[0' + (b';' + ';'.join(self.values.values()).encode('ascii') if self.values else b'') + b'm'


class OutputFilter:
    def __init__(self, rules):
        self.rules = rules
        self.sgr = Sgr()
        self.pending = b''
        self.tokens = []
        self.size = 0
        self.alt_modes = set()
        self.string_mode = False
        self.control_end = None
        self.decoder = codecs.getincrementaldecoder('utf-8')('surrogateescape')
        self.match_limit_hits = 0
        self.line_limit_hits = 0

    def text(self, data):
        self.size += len(data)
        text = self.decoder.decode(data)
        if text:
            self.tokens.append(text)

    def flush(self, final=False):
        if final:
            rest = self.decoder.decode(b'', final=True)
            if rest:
                self.tokens.append(rest)
        if not self.tokens:
            return b''
        tokens, self.tokens = self.tokens, []
        self.size = 0
        text = ''.join(token for token in tokens if isinstance(token, str))
        # Invalid UTF-8 bytes must still pass through unchanged.
        try:
            text.encode('utf-8')
            spans, limited = self.rules.spans(text)
        except UnicodeEncodeError:
            spans, limited = [], False
        self.match_limit_hits += limited
        out = bytearray()
        position = 0
        span_index = 0
        active = None
        rules = dict((index, rule) for index, _, rule in self.rules.items)
        for token in tokens:
            if isinstance(token, bytes):
                out.extend(token)
                self.sgr.update(token)
                if active is not None:
                    out.extend(b'\x1b[' + style_codes(rules[active]) + b'm')
                continue
            end = position + len(token)
            while position < end:
                while span_index < len(spans) and spans[span_index][1] <= position:
                    span_index += 1
                span = spans[span_index] if span_index < len(spans) else None
                next_active = span[2] if span and span[0] <= position < span[1] else None
                if next_active != active:
                    if active is not None:
                        out.extend(self.sgr.restore())
                    active = next_active
                    if active is not None:
                        out.extend(b'\x1b[' + style_codes(rules[active]) + b'm')
                boundary = min(end, span[1] if active is not None else span[0] if span else end)
                local = position - (end - len(token))
                out.extend(token[local:local + boundary - position].encode('utf-8', 'surrogateescape'))
                position = boundary
        if active is not None:
            out.extend(self.sgr.restore())
        return bytes(out)

    def feed(self, data):
        data = self.pending + data
        self.pending = b''
        out = bytearray()
        index = 0
        while index < len(data):
            if self.control_end is not None:
                match = self.control_end.search(data, index)
                end = match.end() if match else len(data)
                out.extend(data[index:end])
                index = end
                if match:
                    self.control_end = None
                continue
            if self.string_mode:
                match = STRING_END.search(data, index)
                if match is None:
                    tail = len(data) - (1 if data.endswith(b'\x1b') else 0)
                    out.extend(data[index:tail])
                    self.pending = data[tail:]
                    return bytes(out)
                out.extend(data[index:match.end()])
                index = match.end()
                self.string_mode = False
                continue
            control = CONTROL.search(data, index)
            end = control.start() if control else len(data)
            if end > index:
                if self.alt_modes:
                    out.extend(data[index:end])
                else:
                    # Enforce the byte bound even when a read contains one enormous line.
                    start = index
                    while start < end:
                        stop = min(end, start + MAX_LINE - self.size)
                        self.text(data[start:stop])
                        start = stop
                        if self.size >= MAX_LINE:
                            self.line_limit_hits += 1
                            out.extend(self.flush())
                index = end
            if index == len(data):
                break
            if data[index] == 27:
                if index + 1 == len(data):
                    self.pending = data[index:]
                    break
                if data[index + 1] in (80, 88, 93, 94, 95):
                    out.extend(self.flush(final=True))
                    out.extend(data[index:index + 2])
                    index += 2
                    self.string_mode = True
                    continue
                if data[index + 1] == 91:
                    match = CSI.match(data, index)
                    if not match:
                        if len(data) - index < 4096:
                            self.pending = data[index:]
                            break
                        out.extend(self.flush(final=True))
                        out.extend(data[index:])
                        self.control_end = CSI_END
                        break
                    token = match.group()
                    index = match.end()
                else:
                    # ESC intermediates such as charset designations are atomic.
                    end = index + 1
                    while end < len(data) and 0x20 <= data[end] <= 0x2F:
                        end += 1
                    if end == len(data):
                        if end - index < 4096:
                            self.pending = data[index:]
                        else:
                            out.extend(self.flush(final=True))
                            out.extend(data[index:])
                            self.control_end = ESC_END
                        break
                    token = data[index:end + 1]
                    index = end + 1
                if token.startswith(b'\x1b[') and token.endswith(b'm') and not self.alt_modes:
                    self.tokens.append(token)
                    self.size += len(token)
                    if self.size >= MAX_LINE:
                        out.extend(self.flush())
                else:
                    out.extend(self.flush(final=True))
                    out.extend(token)
                    self.sgr.update(token)
                    alt = ALT.fullmatch(token)
                    if alt:
                        for mode in alt[1].split(b';'):
                            if mode in (b'47', b'1047', b'1049'):
                                if alt[2] == b'h':
                                    self.alt_modes.add(mode)
                                else:
                                    self.alt_modes.discard(mode)
            else:
                # CR, cursor edits and other controls end a matching segment; tabs remain text.
                if data[index] == 9 and not self.alt_modes:
                    self.text(b'\t')
                else:
                    out.extend(self.flush(final=True))
                    out.append(data[index])
                index += 1
        return bytes(out)

    def buffered_raw(self):
        return b''.join(token.encode('utf-8', 'surrogateescape') if isinstance(token, str) else token
                        for token in self.tokens) + self.decoder.getstate()[0] + self.pending

    def finish(self):
        return self.flush(final=True) + self.pending


def write_all(fd, data):
    view = memoryview(data)
    while view:
        count = os.write(fd, view)
        view = view[count:]


def relay(config, command):
    rules = Rules(config)
    if not os.isatty(0) or not os.isatty(1) or not rules.items or not config['enabled']:
        os.execvp(command[0], command)
    original = termios.tcgetattr(0)
    pid, fd = pty.fork()
    if pid == 0:
        os.execvp(command[0], command)

    def resize(*_):
        try:
            size = fcntl.ioctl(0, termios.TIOCGWINSZ, struct.pack('HHHH', 0, 0, 0, 0))
            fcntl.ioctl(fd, termios.TIOCSWINSZ, size)
        except OSError:
            pass

    def hangup(*_):
        try:
            os.kill(pid, signal.SIGHUP)
        except ProcessLookupError:
            pass

    signal.signal(signal.SIGWINCH, resize)
    signal.signal(signal.SIGHUP, hangup)
    signal.signal(signal.SIGTERM, hangup)
    resize()
    tty.setraw(0)
    output = OutputFilter(rules)
    filtering = True
    deadline = None
    stats_dir = os.environ.get('PASEO_HIGHLIGHT_STATS_DIRECTORY', os.path.join(os.path.expanduser('~'), '.cache', 'paseo-terminal-highlight'))
    stats_path = os.path.join(stats_dir, str(os.getpid()) + '.json')
    last_stats = -5.0

    def report_stats():
        nonlocal last_stats
        now = time.monotonic()
        if now - last_stats < 5:
            return
        last_stats = now
        try:
            os.makedirs(stats_dir, mode=0o700, exist_ok=True)
            with open(stats_path + '.tmp', 'w') as stream:
                json.dump(dict(pid=os.getpid(), lineLimits=output.line_limit_hits,
                               matchLimits=output.match_limit_hits, degraded=not filtering), stream)
            os.replace(stats_path + '.tmp', stats_path)
        except OSError:
            pass

    report_stats()
    try:
        while True:
            timeout = min(5.0, max(0, deadline - time.monotonic())) if deadline is not None else 5.0
            ready, _, _ = select.select([0, fd], [], [], timeout)
            if 0 in ready:
                data = os.read(0, 65536)
                if not data:
                    hangup()
                    break
                write_all(fd, data)
            if fd in ready:
                try:
                    data = os.read(fd, 65536)
                except OSError as exc:
                    if exc.errno != errno.EIO:
                        raise
                    break
                if not data:
                    break
                if filtering:
                    buffered = output.buffered_raw()
                    try:
                        result = output.feed(data)
                    except Exception:
                        # Nothing from this read was emitted yet: replay the pre-read snapshot exactly once.
                        result = buffered + data
                        filtering = False
                    write_all(1, result)
                    if filtering and output.size and deadline is None:
                        deadline = time.monotonic() + IDLE_SECONDS
                    if not filtering or not output.size:
                        deadline = None
                else:
                    write_all(1, data)
            if deadline is not None and time.monotonic() >= deadline:
                buffered = output.buffered_raw()
                try:
                    result = output.flush()
                except Exception:
                    result = buffered
                    filtering = False
                write_all(1, result)
                deadline = None
            report_stats()
        if filtering:
            buffered = output.buffered_raw()
            try:
                result = output.finish()
            except Exception:
                result = buffered
            write_all(1, result)
    finally:
        termios.tcsetattr(0, termios.TCSADRAIN, original)
        os.close(fd)
        try:
            os.unlink(stats_path)
        except OSError:
            pass
    _, status = os.waitpid(pid, 0)
    if os.WIFSIGNALED(status):
        sys.exit(128 + os.WTERMSIG(status))
    sys.exit(os.waitstatus_to_exitcode(status))


def preview(payload):
    try:
        rules = Rules(payload['config'])
        spans, limited = [], False
        text = payload.get('text', '')
        # Preview plain text with the same line/byte boundaries as the relay, not multiline regex semantics.
        for segment in re.finditer(r'[^\x00-\x08\x0a-\x1f\x7f]+', text):
            raw = segment.group().encode('utf-8')
            decoder = codecs.getincrementaldecoder('utf-8')()
            offset = segment.start()
            for start in range(0, len(raw), MAX_LINE):
                piece = decoder.decode(raw[start:start + MAX_LINE], final=start + MAX_LINE >= len(raw))
                matches, hit_limit = rules.spans(piece)
                remaining = MAX_MATCHES - len(spans)
                spans.extend((left + offset, right + offset, index) for left, right, index in matches[:remaining])
                limited |= hit_limit or len(matches) > remaining
                offset += len(piece)
                if len(spans) >= MAX_MATCHES:
                    limited |= start + MAX_LINE < len(raw) or segment.end() < len(text)
                    break
            if len(spans) >= MAX_MATCHES:
                break
        # React Native string offsets use UTF-16 code units, RE2 uses Unicode code points.
        offsets = [0]
        for char in text:
            offsets.append(offsets[-1] + (2 if ord(char) > 0xFFFF else 1))
        return {'error': None, 'nameMatches': rules.name_matches(payload.get('terminalName', '')),
                'spans': [{'start': offsets[start], 'end': offsets[end], 'rule': index} for start, end, index in spans],
                'truncated': limited}
    except ValueError as exc:
        return {'error': str(exc), 'nameMatches': False, 'spans': [], 'truncated': False}


if __name__ == '__main__':
    if sys.argv[1:] == ['--preview']:
        print(json.dumps(preview(json.load(sys.stdin)), ensure_ascii=False))
    else:
        try:
            config = json.loads(base64.b64decode(os.environ.pop('PASEO_HIGHLIGHT_CONFIG')))
            Rules(config)
        except Exception:
            os.execvp(sys.argv[1], sys.argv[1:])
        relay(config, sys.argv[1:])
