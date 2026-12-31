'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const repo = path.dirname(root);
const version = require('../package.json').version;
const [binary, directory] = process.argv.slice(2);
if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 24) throw Error('需要 Windows x64，Node.js 24 以上');
if (!binary || !directory || !path.isAbsolute(binary) || !path.isAbsolute(directory)) throw Error('请指定已构建 EXE 和新的输出目录，使用绝对路径');
const delivery = path.join(directory, 'DevFlow-win-x64');
const dest = path.join(delivery, `DevFlow-${version}-win-x64`);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const config = require(path.join(repo,'skills.lock.json'));
const names = ['axns-devflow','axns-devflow-ext-autopilot','axns-devflow-ext-worktree','dsh-browser-execution','axns-devflow-ext-browser-control','axns-config-dsh-env-init'];
// 发布只比对受管模板；已采用的用户配置及历史基线不参与生成。
const assert=require('node:assert/strict');
const templateRoot=path.join(repo,'skills/axns-devflow');
const templateVersion=fs.readFileSync(path.join(templateRoot,'SKILL.md'),'utf8').match(/^ +version: "([^"]+)"/m)?.[1];
assert.equal(require('../data/templates/version.json'),templateVersion,'模板来源标记与主技能版本不符');
for(const [alias,asset] of [['generic','model-routing'],['personal','model-routing.personal']]){
  assert.deepEqual(require(`../data/templates/${alias}.json`),require(path.join(templateRoot,`assets/${asset}.json`)),`模板派生内容不一致：${alias}`);
}
const appVersion=execFileSync('pwsh',['-NoProfile','-Command','(Get-Item -LiteralPath $env:DF_CLIENT_EXE).VersionInfo.ProductVersion'],{encoding:'utf8',env:{...process.env,DF_CLIENT_EXE:binary}}).trim();
if (appVersion!==version) throw Error('应用与源码版本不符');
fs.mkdirSync(delivery,{recursive:true});fs.mkdirSync(dest);
const files = {};
function add(name, bytes) {
  const file = path.join(dest,name);
  if (!file.startsWith(dest+path.sep) || name.includes('..')) throw Error('非法打包路径');
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes,{flag:'wx'});files[name]=hash(bytes);
}
const json = (name,value) => add(name,JSON.stringify(value,null,2)+'\n');
add('DevFlow.exe',fs.readFileSync(binary));
add('runtime/node.exe',fs.readFileSync(process.execPath));
add('runtime/LICENSE',fs.readFileSync(path.join(path.dirname(process.execPath),'LICENSE')));
for(const name of names){
  for(const [file,digest] of Object.entries(config.skills[name].files)){
    const key=`skills/${name}/${file}`; const raw=fs.readFileSync(path.join(repo,key));
    const text = raw.toString('utf8');
    const data = !raw.includes(0) && Buffer.from(text).equals(raw) ? Buffer.from(text.replace(/\r\n/g,'\n')) : raw;
    if(hash(data)!==digest) throw Error('请核实技能内容快照：'+key);
    add(key,data);
  }
}
for(const name of ['scripts/deploy.cjs','scripts/lib/deployment.cjs','scripts/lib/unit-draft.cjs','scripts/lib/repair.cjs','scripts/lib/handoff.cjs','scripts/lib/verify-project.cjs','scripts/lib/verification-entry.cjs','scripts/lib/plan-facts.cjs','scripts/lib/pilot-store.cjs','scripts/lib/delivery-evidence.cjs','src/lib/delivery-pilot.mjs','src/lib/application-bench.mjs','scripts/lib/smoke.cjs','data/baseline.json','data/templates/generic.json','data/templates/personal.json','data/templates/personal-baseline.json','data/templates/version.json']) add(name,fs.readFileSync(path.join(root,name)));
// 个人档案（catalog.json、project-state.json、model-routing.json、version/ 等）不进压缩包，
// 解压覆盖升级时只更新程序文件，绝不覆盖用户配置。
add('使用说明.txt',fs.readFileSync(path.join(root,'PORTABLE.md')));
const ownedSkills = fs.readdirSync(path.join(repo,'skills'), { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(repo,'skills',e.name,'SKILL.md'))).map(e => e.name).sort();
add('data/owned-skills.json', JSON.stringify({ version: 1, skills: ownedSkills }, null, 2) + '\n');
json('devflow-portable.json',{version,node:process.version,platform:'win32-x64',userDataDir:'../DevFlowUserData',files});
const zip = path.join(directory, 'DevFlow-win-x64.zip');
const staging = path.join(directory, '.zip-staging-' + process.pid);
fs.mkdirSync(path.join(staging, 'DevFlow-win-x64'), { recursive: true });
fs.cpSync(dest, path.join(staging, 'DevFlow-win-x64', path.basename(dest)), { recursive: true });
execFileSync('pwsh', ['-NoProfile', '-Command', [
  'Add-Type -AssemblyName System.IO.Compression.FileSystem',
  'if (Test-Path -LiteralPath $env:DF_ZIP_OUT) { Remove-Item -LiteralPath $env:DF_ZIP_OUT -Force }',
  '[System.IO.Compression.ZipFile]::CreateFromDirectory($env:DF_ZIP_SRC, $env:DF_ZIP_OUT, [System.IO.Compression.CompressionLevel]::Optimal, $false)'
].join('; ')], { env: { ...process.env, DF_ZIP_SRC: staging, DF_ZIP_OUT: zip }, stdio: 'inherit' });
fs.rmSync(staging, { recursive: true, force: true });
function carryUserData(base, target) {
  const shared = path.join(base, 'DevFlowUserData');
  if (fs.existsSync(shared) && fs.lstatSync(shared).isSymbolicLink()) throw Error('外置用户目录不能是链接');
  fs.mkdirSync(shared, { recursive: true });
  const versions = fs.readdirSync(base).filter(name => /^DevFlow-\d+\.\d+\.\d+-win-x64$/.test(name) && name !== path.basename(target))
    .map(name => ({ name, time: fs.statSync(path.join(base, name)).mtimeMs })).sort((a, b) => b.time - a.time);
  const latest = versions[0];
  if (!latest) return { source: null, copied: 0, kept: 0 };
  const src = path.join(base, latest.name);
  const single = ['data/model-routing.json', 'data/catalog.json', 'data/project-state.json', 'data/routing-resources.json']
    .concat(fs.readdirSync(path.join(src, 'data')).filter(name => name.startsWith('project-binding-') && name.endsWith('.json')).map(name => 'data/' + name));
  const folders = ['data/deployments', 'data/backups', 'version'];
  let copied = 0, kept = 0;
  const intoShared = rel => path.join(shared, rel.replace(/^data\//, ''));
  function moveOne(from, to) {
    if (!fs.existsSync(from)) return;
    if (fs.existsSync(to) && fs.statSync(to).mtimeMs >= fs.statSync(from).mtimeMs) { kept++; return; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to); copied++;
  }
  for (const rel of single) moveOne(path.join(src, rel), intoShared(rel));
  // 程序基线随新版同步到外置目录，客户端从同一 data_dir 读取基线与工作配置。
  fs.mkdirSync(path.join(shared, 'templates'), { recursive: true });
  fs.copyFileSync(path.join(target, 'data/baseline.json'), path.join(shared, 'baseline.json'));
  for (const name of fs.readdirSync(path.join(target, 'data/templates'))) {
    fs.copyFileSync(path.join(target, 'data/templates', name), path.join(shared, 'templates', name));
  }
  for (const rel of folders) {
    const from = path.join(src, rel);
    if (!fs.existsSync(from)) continue;
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      moveOne(path.join(from, entry.name), path.join(shared, rel.replace(/^data\//, ''), entry.name));
    }
  }
  return { source: latest.name, copied, kept };
}
const legacyShared = path.join(directory, 'DevFlowUserData');
const newShared = path.join(delivery, 'DevFlowUserData');
if (!fs.existsSync(newShared) && fs.existsSync(legacyShared)) {
  fs.mkdirSync(delivery, { recursive: true });
  fs.renameSync(legacyShared, newShared);
}
const carried = carryUserData(delivery, dest);
console.log('userDataDir=' + newShared + ' from=' + (carried.source ?? 'none') + ' copied=' + carried.copied + ' kept=' + carried.kept);
console.log(dest);
console.log(zip);
