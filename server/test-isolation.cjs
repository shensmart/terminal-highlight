// Run with the configured Python runtime: node server/test-isolation.cjs [python]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.dirname(__dirname);
const python = process.argv[2] || path.join(os.homedir(), '.local/share/paseo-terminal-highlight/venv/bin/python');
const entry = fs.readFileSync(path.join(root, 'index.server.ts'), 'utf8');
const source = fs.readFileSync(path.join(__dirname, 'highlight.py'), 'utf8');
const config = { enabled: true, scope: 'all', namePattern: '', rules: [] };
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'highlight-isolation-'));
try {
  const workspace = path.join(directory, 'workspace');
  const modules = path.join(directory, 'modules');
  fs.mkdirSync(workspace);
  fs.mkdirSync(modules);
  const marker = path.join(directory, 'unexpected-import');
  const poison = `open(${JSON.stringify(marker)}, 'w').write('loaded')\nraise RuntimeError('workspace module loaded')\n`;
  for (const folder of [workspace, modules]) {
    for (const module of ['json', 'base64', 're2']) fs.writeFileSync(path.join(folder, module + '.py'), poison);
  }
  const options = { cwd: workspace, encoding: 'utf8', timeout: 5000,
    env: { ...process.env, PYTHONPATH: modules,
      PASEO_HIGHLIGHT_CONFIG: Buffer.from(JSON.stringify(config)).toString('base64') } };
  // Control: this fixture must reproduce unsafe imports without isolated mode.
  const unsafe = spawnSync(python, ['-c', source, '--preview'], { ...options, input: '{}' });
  assert.notEqual(unsafe.status, 0);
  assert(fs.existsSync(marker));
  fs.unlinkSync(marker);
  // Read both launch sites so removing -I from either one fails this test.
  const preview = entry.match(/exec\(python, \[([^\]]+)\]/);
  const relay = entry.match(/wrap: \[python, ([^\]]+)\]/);
  for (const [site, launch] of [['preview', preview], ['relay', relay]]) {
    assert(launch, `${site} launch not found`);
    const args = launch[1].split(',').map(part => part.trim()).map(part => {
      if (part === 'highlightSource') return source;
      return JSON.parse(part);
    });
    assert.equal(args[0], '-I', `${site} must use Python isolated mode`);
    const result = spawnSync(python, site === 'preview' ? args : [...args, '/bin/echo', 'relay-ok'],
      { ...options, input: JSON.stringify({ config, text: '', terminalName: '' }) });
    assert.equal(result.status, 0, result.stderr);
    if (site === 'preview') assert.equal(JSON.parse(result.stdout).error, null);
    else assert.equal(result.stdout.trim(), 'relay-ok');
    assert(!fs.existsSync(marker), `${site} imported a poisoned module`);
  }
  console.log('PASS: both Python launches ignore workspace modules and PYTHONPATH; venv re2 imports successfully');
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
