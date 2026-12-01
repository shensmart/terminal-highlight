"""Run: .venv/bin/python server/benchmark.py [MiB per scenario]. No disk writes."""
import resource
import sys
import time
from highlight import OutputFilter, Rules

mib = int(sys.argv[1]) if len(sys.argv) > 1 else 8
base = dict(id='ip', name='IP', enabled=True, pattern=r'\b(?:\d{1,3}\.){3}\d{1,3}\b', ignoreCase=False,
            group=0, foreground='#22D3EE', background=None, bold=False, underline=False)
line = b'2026-12-01 10:12:30 INFO peer=192.168.10.25:8080 elapsed=12ms request=abcd1234 completed\n'
chunk = line * (65536 // len(line))
for count in (1, 8, 32):
    rules = [base] + [dict(base, id=str(i), pattern=f'field{i}=(\\d+)', name=str(i)) for i in range(count - 1)]
    output = OutputFilter(Rules(dict(enabled=True, scope='all', namePattern='', rules=rules)))
    iterations = max(1, mib * 1024 * 1024 // len(chunk))
    total = 0
    start = time.perf_counter()
    for _ in range(iterations):
        output.feed(chunk)
        total += len(chunk)
    output.finish()
    elapsed = time.perf_counter() - start
    print(f'{count:2} rules: {total / 1048576:.1f} MiB in {elapsed:.3f}s = {total / 1048576 / elapsed:.2f} MiB/s; peak RSS {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024:.1f} MiB')
