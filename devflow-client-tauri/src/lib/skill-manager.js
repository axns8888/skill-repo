import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFileSync } from 'node:child_process';

const MAX_OUTPUT = 8192;
const TARGETS = [['Gitee', 'gitee.com'], ['GitHub', 'github.com'], ['npm', 'registry.npmjs.org']];

export function versionOf(dir) {
  const file = path.join(dir, 'SKILL.md');
  if (!fs.existsSync(file)) return '';
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*version:\s*['"]?([^'"\r\n]+)/.exec(line);
    if (m) return m[1].trim();
  }
  return '';
}

export function statusOf(local, latest) { if (!latest) return 'unknown'; if (!local) return 'missing'; return local === latest ? 'current' : 'outdated'; }

export function latestVersions(names) {
  const safe = names.filter(n => /^[a-z0-9_-]+$/i.test(n));
  if (!safe.length) return {};
  const quoted = safe.map(n => ["'", n, "'"].join("")).join(",");
  const script = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $names = @(" + quoted + "); foreach ($n in $names) { try { $r = Invoke-WebRequest -Uri ('https://gitee.com/sdtckj/skill-repo/raw/main/skills/' + $n + '/SKILL.md') -TimeoutSec 6 -UseBasicParsing; $line = $r.Content -split '`n' | Where-Object { $_ -match '^\s*version:' } | Select-Object -First 1; $v = if ($line) { ($line -replace '^\s*version:\s*', '').Trim([char]34, [char]39) } else { '' }; Write-Output ($n + '`t' + $v) } catch { Write-Output ($n + '`t') } }";
  const text = execFileSync('powershell', [' -NoProfile'.trim(), '-Command', script], { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
  const map = {};
  for (const line of text.split(/\r?\n/)) { const i = line.indexOf('\t'); if (i > 0) map[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  return map;
}

export function inventory(ownedFile, installedDir = path.join(os.homedir(), '.agents', 'skills'), refreshLatest = false) {
  const owned = JSON.parse(fs.readFileSync(ownedFile, 'utf8'));
  const names = (owned.skills ?? []).filter(name => typeof name === 'string' && !name.includes('..') && !/[\\/:]/.test(name));
  const latest = refreshLatest ? latestVersions(names) : {};
  const skills = names.map(name => {
    const dir = path.join(installedDir, name);
    const version = versionOf(dir);
    const file = path.join(dir, 'SKILL.md');
    const modifiedAt = fs.existsSync(file) ? fs.statSync(file).mtime.toISOString() : null;
    return { name, installed: !!version, version, latestVersion: latest[name] ?? '', status: statusOf(version, latest[name] ?? ''), modifiedAt };
  });
  return { targetDir: installedDir, skills };
}

export function diff(before, after) {
  const map = new Map((after.skills ?? []).map(i => [i.name, i]));
  return (before.skills ?? []).map(item => {
    const next = map.get(item.name);
    const status = !next?.version ? 'missing' : (next.version !== item.version || next.modifiedAt !== item.modifiedAt ? 'updated' : 'unchanged');
    return { name: item.name, before: item.version ?? '', after: next?.version ?? '', status };
  });
}

export function vpnProbe() {
  const script = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and ($_.InterfaceDescription -match 'TUN|Wintun|TAP|Clash|WireGuard') } | Select-Object -ExpandProperty Name";
  const text = execFileSync('powershell', [' -NoProfile'.trim(), '-Command', script], { encoding: 'utf8', timeout: 12000, stdio: ['ignore', 'pipe', 'ignore'] });
  const adapters = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  return { ok: adapters.length > 0, adapters };
}

export function networkProbe() {
  const check = ([label, host]) => new Promise(resolve => {
    const socket = net.createConnection({ host, port: 443, timeout: 3000 });
    const done = ok => { socket.destroy(); resolve({ target: label, ok }); };
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
  return Promise.all(TARGETS.map(check)).then(results => ({ ok: results.every(r => r.ok), results }));
}

export function update(confirm, ownedFile, cwd = os.homedir()) {
  if (confirm !== true) throw Error('请先确认再执行技能更新');
  const before = inventory(ownedFile);
  const output = execFileSync('cmd', ['/C', 'npx skills update -y 2>&1'], { cwd, encoding: 'utf8', timeout: 240000, stdio: ['ignore', 'pipe', 'pipe'] })
    .toString().slice(0, MAX_OUTPUT);
  const after = inventory(ownedFile);
  return { command: 'npx skills update -y', output, before, after, changes: diff(before, after) };
}
