#!/usr/bin/env node
'use strict';
// Headless loopback REST entry for the GPUI desktop client.
const page = require('./model-page.cjs');
const opts = page.options(['--headless', ...process.argv.slice(2)]);
page.start(opts).then(({ origin, token, file }) => {
  process.stdout.write(JSON.stringify({ version: 1, origin, token, file }) + '\n');
}).catch(error => {
  process.stderr.write(error.stack || error.message);
  process.exitCode = 1;
});