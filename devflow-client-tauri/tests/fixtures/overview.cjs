const assert = require('node:assert/strict');
const path = require('node:path');
assert.deepEqual(process.argv.slice(2), ['overview', '--project', path.resolve(__dirname, '../../src-tauri')]);
console.log(JSON.stringify({ version: 1, tasks: [], summary: { progress_text: '1/2' }, tree: [{ title: '<示例>' }] }));
