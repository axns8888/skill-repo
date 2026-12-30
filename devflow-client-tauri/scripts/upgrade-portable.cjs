#!/usr/bin/env node
'use strict';
// 升级便携包时保留用户编辑内容：合并旧包 data/ 与 version/ 到新包。
// 用法：node scripts/upgrade-portable.cjs <旧包目录> <新包目录>
const fs = require('node:fs');
const path = require('node:path');

const [oldDir, newDir] = process.argv.slice(2);
if (!oldDir || !newDir) throw Error('用法：node scripts/upgrade-portable.cjs <旧包目录> <新包目录>');
for (const dir of [oldDir, newDir]) {
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw Error('目录不存在：' + dir);
  if (!fs.existsSync(path.join(dir, 'devflow-portable.json'))) throw Error('不是便携包目录：' + dir);
}

// 受管默认文件由新包提供；历史备份与旧同步缓存不随升级搬运，避免累积脏数据。
const managedFiles = new Set(['baseline.json', 'template-sync-state.json']);
const managedDirs = new Set(['templates', 'backups']);
let copied = 0;

function copyEntry(from, to, rel) {
  const stat = fs.lstatSync(from);
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copyEntry(path.join(from, name), path.join(to, name), rel ? rel + '/' + name : name);
    return;
  }
  if (!stat.isFile()) return;
  // 已有备份不覆盖同名文件，合并保留两份历史。
  if (rel.startsWith('backups/') && fs.existsSync(to)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  copied++;
}

const oldData = path.join(oldDir, 'data'), newData = path.join(newDir, 'data');
if (fs.existsSync(oldData)) {
  for (const name of fs.readdirSync(oldData)) {
    const stat = fs.lstatSync(path.join(oldData, name));
    if (managedFiles.has(name) || (stat.isDirectory() && managedDirs.has(name))) continue;
    copyEntry(path.join(oldData, name), path.join(newData, name), name);
  }
}
const oldVersion = path.join(oldDir, 'version');
if (fs.existsSync(oldVersion)) copyEntry(oldVersion, path.join(newDir, 'version'), 'version');
console.log('已保留用户编辑内容，共合并 ' + copied + ' 个文件到 ' + newDir);
