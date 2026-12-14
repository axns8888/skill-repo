#!/usr/bin/env node
'use strict';
// Compatibility entry. New callers use the tool-neutral controller.cjs.
const controller = require('./controller.cjs');
if (require.main === module) controller.main();
module.exports = controller;
