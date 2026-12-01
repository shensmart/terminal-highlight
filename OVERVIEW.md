# Terminal highlight

Highlight text in new manually created Paseo terminals using regular expressions, foreground and background colors, bold, and underline. Rules can be enabled, ordered and previewed in the settings screen.

The plugin wraps selected terminal shells with a local PTY relay and uses RE2 to match output. Rules are stored on the daemon host; changes apply to new terminals. Matching can be limited to terminal names.

Requires Paseo 0.18.2 to 0.18.x and a Linux daemon with Python 3 and a separately prepared virtual environment containing the pinned google-re2 dependency. See the README for setup. The plugin does not automatically download or install dependencies.

The relay processes terminal input and output on the daemon host. It does not store or transmit terminal text. The plugin stores rule settings and local numeric diagnostic counts. No external accounts or network access are required after the dependency is prepared.

RE2 does not support lookaround or backreferences. Matches cannot cross line or buffering boundaries; alternate-screen applications are passed through. Wrapped terminals do not use Paseo shell integration. Scripts, services and agent-created terminals are not wrapped. Existing launch wrappers take precedence.
