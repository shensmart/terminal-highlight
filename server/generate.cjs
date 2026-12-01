const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'highlight.py'), 'utf8');
fs.writeFileSync(path.join(__dirname, 'highlight-source.ts'), '// Generated from highlight.py; run npm run generate after editing it.\nexport const highlightSource = ' + JSON.stringify(source) + ';\n');
