# terminal-highlight 0.0.2

A Paseo plugin that highlights terminal text using configurable RE2 expressions, colors and styles. The UI supports ordered rules, descriptions, capture groups, color selection and previews. Only newly created manual terminals are wrapped; a terminal name filter is optional.

## Requirements and setup

- Paseo daemon and client 0.18.2–0.18.x.
- A Linux daemon host with Python 3, venv and a compatible prebuilt google-re2 wheel.
- Prepare the dependency once, on the daemon host, after checking `requirements.txt`:

```bash
python3 -m venv "$HOME/.local/share/paseo-terminal-highlight/venv"
"$HOME/.local/share/paseo-terminal-highlight/venv/bin/python" -m pip install --require-hashes --only-binary=:all: -r requirements.txt
```

This explicit setup downloads google-re2 from the configured Python package index. The checked-in SHA-256 hashes pin its official release wheels; the plugin itself does not install or download software. If the runtime is absent, terminal creation continues without highlighting and preview reports an error.

Configure the plugin under Settings → Plugins → terminal-highlight. The default rule highlights IPv4 addresses. Changes affect new terminals; previously opened terminals keep their original rules.

## Limitations

RE2 does not support lookaround or backreferences. Each buffered segment is at most about 16 KiB, with up to 256 match attempts; output can flush after 20 ms, so matches cannot cross line or buffering boundaries. Alternate-screen programs are passed through. Wrapping disables Paseo shell integration for those terminals. Scripts, services and agent-created terminals are excluded; an existing launch wrapper takes precedence.

The local PTY relay sees terminal input and output but does not record or send them. Rule settings and numeric diagnostics remain on the daemon host.

## Development

```bash
npm ci --ignore-scripts
npm run typecheck
npm run test:isolation
npm run generate # after editing server/highlight.py
python -m unittest discover -s server -v
```

The generated `server/highlight-source.ts` embeds the Python relay so managed installations do not depend on a particular checkout path. The Python tests require google-re2 in the Python environment running them.
