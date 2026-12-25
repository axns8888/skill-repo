#!/usr/bin/env node
'use strict';
// Compatibility entry. New callers use the tool-neutral controller.cjs.
const controller = require('../../axns-devflow-ext-autopilot/scripts/controller.cjs');
if (require.main === module) controller.main();
module.exports = controller;
