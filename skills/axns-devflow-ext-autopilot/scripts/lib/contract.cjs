'use strict';
// Runner identity and command contract; shared by dispatch, takeover and callbacks.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const CONTRACT_VERSION = 2;
const COMMANDS = [
  'init', 'prepare', 'claim', 'tick', 'takeover', 'yield', 'resume-yield', 'brief', 'plan',
  'progress', 'heartbeat', 'complete', 'fail', 'handoff', 'retry', 'recover', 'interrupt',
  'finish', 'precheck', 'automation', 'rebaseline', 'route',
  'progress-policy', 'blocker', 'evidence', 'view', 'recovery-draft', 'human-decision', 'overview', 'checkpoint', 'progress-doctor', 'progress-recover'
];

function identity() {
  const runner_path = path.resolve(__dirname, '../runner.cjs');
  const runner_sha256 = createHash('sha256').update(fs.readFileSync(runner_path)).digest('hex');
  return { version: CONTRACT_VERSION, runner_path, runner_sha256, commands: COMMANDS };
}

function parseContract(opts) {
  if (opts['runner-contract']) {
    let value;
    try { value = JSON.parse(opts['runner-contract']); } catch { throw new Error('runner-contract 需要 JSON 字符串'); }
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== CONTRACT_VERSION ||
        typeof value.runner_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.runner_sha256) ||
        typeof value.runner_path !== 'string' || !value.runner_path.trim()) throw new Error('runner_incompatible: runner-contract 格式无效');
    return value;
  }
  if (opts['runner-sha256'] || opts['runner-path']) {
    const sha = opts['runner-sha256'];
    if (typeof sha !== 'string' || !/^[a-f0-9]{64}$/.test(sha)) throw new Error('runner_incompatible: --runner-sha256 无效');
    return { version: CONTRACT_VERSION, runner_path: opts['runner-path'] || null, runner_sha256: sha, commands: COMMANDS };
  }
  return null;
}

function assertCompatible(expected, actual, label = 'callback') {
  if (!expected) return { status: 'legacy_unverified', expected: null, actual: actual ?? null };
  if (!actual) return { status: 'legacy_unverified', expected, actual: null };
  if (actual.version !== expected.version || actual.runner_sha256 !== expected.runner_sha256 ||
      (actual.runner_path && expected.runner_path && path.resolve(actual.runner_path) !== path.resolve(expected.runner_path))) {
    const error = new Error('runner_incompatible: ' + label + ' 使用与派发记录不同的 runner 版本或安装副本');
    error.code = 'AXNS_RUNNER_INCOMPATIBLE';
    throw error;
  }
  return { status: 'verified', version: actual.version, runner_sha256: actual.runner_sha256 };
}

function routeEvidence(route, source, detail = {}) {
  return {
    executor: route?.executor ?? null, provider: route?.provider ?? null, model: route?.model ?? null,
    reasoning: route?.reasoning ?? null, source, verified: source !== 'config_declared', ...detail
  };
}

module.exports = { CONTRACT_VERSION, COMMANDS, identity, parseContract, assertCompatible, routeEvidence };
