'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const team = '@deepseek-ai/dsh-agent-team';
const known = /^ +defaultEnabled: (true|false)[ \t]*(?:#.*)?$/;

// Use the current distribution's Electron environment for ASAR, never a guessed install.
function installedEntry(env) {
  if (!path.isAbsolute(env.DSH_INSTALL_DIR || '')) throw Error('未提供实际 DSH 安装路径');
  const files = ['dsh-base/cordis.patch.yml','dsh-agent-team/README.md'].map(file => path.join(env.DSH_INSTALL_DIR, '..', file));
  let source;
  if (files[0].includes('.asar' + path.sep)) {
    if (!path.isAbsolute(env.DSH_NODE_EXECUTABLE || '')) throw Error('缺少当前 DSH 的 ASAR 读取环境');
    const code = "const fs=require('node:fs'); process.stdout.write(JSON.stringify(process.argv.slice(1).map(f=>fs.readFileSync(f,'utf8'))));";
    const result = spawnSync(env.DSH_NODE_EXECUTABLE, ['-e', code, ...files], {env:{...env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:8000,windowsHide:true,maxBuffer:1024*1024});
    if (result.status !== 0) throw Error('无法读取当前 DSH 内置配置；未修改本机配置');
    source = JSON.parse(result.stdout);
  } else source = files.map(file => fs.readFileSync(file,'utf8'));
  const [base, readme] = source;
  const item = base.match(/^    - id: agent-team\r?\n      name: '@deepseek-ai\/dsh-agent-team'\r?\n      config:\r?\n((?:        [^\r\n]+\r?\n)+)/m);
  if (!item || !/\bdefaultEnabled: true\b/.test(readme) || !/^    - id: tool-agent-team\s*$/m.test(base)) throw Error('无法确认当前 DSH 支持团队默认值；未修改本机配置');
  const config = item[1].trimEnd().split(/\r?\n/).map(line=>line.slice(4));
  if (!config.every(line=>/^    [A-Za-z][A-Za-z0-9]*: (?:[0-9]+|true|false)$/.test(line))) throw Error('内置团队配置结构变化；未修改本机配置');
  return config.filter(line=>!known.test(line));
}

// Only touch this entry's scalar. Unknown overrides are never rewritten.
function updatePatch(text, baseConfig, enabled) {
  const desired = String(enabled);
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const top = lines.map((line,i)=>/^\uFEFF?- /.test(line)?i:-1).filter(i=>i>=0);
  const rows = top.filter(i=>/^\uFEFF?- id: agent-team[ \t]*(?:#.*)?$/.test(lines[i]));
  if (rows.length>1 || lines.some((line,i)=>/^\s*- id:\s*['"]?agent-team(?:['"]|\s|$)/.test(line)&&!rows.includes(i))) throw Error('团队条目存在重复或不支持的结构');
  if (!rows.length) {
    if (!top.length || !lines.slice(0,top[0]).every(line=>/^\uFEFF?\s*(?:#.*)?$/.test(line))) throw Error('配置不是已知的 DSH 补丁列表');
    const header = ['- id: agent-team', "  name: '"+team+"'", '  config:', ...baseConfig, '    defaultEnabled: '+desired,''].join(nl);
    const offset = lines.slice(0,top[0]).join(nl).length+(top[0]?nl.length:0);
    const start = offset===0&&text.startsWith('\uFEFF')?1:offset;
    return text.slice(0,start)+header+nl+text.slice(start);
  }
  const start = rows[0], end = top.find(i=>i>start)??lines.length;
  const block = lines.slice(start+1,end);
  const name = block.find(line=>/^  name:/.test(line));
  if (name && !/^  name: ['"]?@deepseek-ai\/dsh-agent-team['"]?[ \t]*(?:#.*)?$/.test(name)) throw Error('团队条目指向不同组件');
  if (block.some(line=>/^  (disabled|insert):/.test(line))) throw Error('团队条目含显式启停或插入，保留本机设置');
  const config = block.findIndex(line=>/^  config:[ \t]*(?:#.*)?$/.test(line));
  if (config<0 || block.filter(line=>/^  config:/.test(line)).length!==1) throw Error('无法安全合并团队条目的现有配置');
  const stop = block.findIndex((line,i)=>i>config&&/^  \S/.test(line));
  const children = block.slice(config+1,stop<0?undefined:stop);
  if (!children.every(line=>/^(?:\s*(?:#.*)?|    [A-Za-z][A-Za-z0-9]*: (?:[0-9]+|true|false)[ \t]*(?:#.*)?)$/.test(line))) throw Error('团队配置使用了不支持的结构');
  const found = children.map((line,i)=>/^ {4}defaultEnabled:/.test(line)?i:-1).filter(i=>i>=0);
  if (found.length>1||found.length&&!known.test(children[found[0]])) throw Error('团队默认值不明确');
  if (found.length && children[found[0]].match(known)[1]===desired) return text;
  if (found.length) {
    const i=start+2+config+found[0];
    lines[i]=lines[i].replace(/defaultEnabled: (true|false)/,'defaultEnabled: '+desired);
  } else lines.splice(start+2+config,0,'    defaultEnabled: '+desired);
  return lines.join(nl);
}

function applyDshTeamDefault({env=process.env,dryRun=false}={}) {
  try {
    const desiredFile = env.DEVFLOW_DSH_DESIRED_FILE || path.join(os.homedir(), '.dsh', 'devflow-dsh-settings.json');
    const desired = JSON.parse(fs.readFileSync(desiredFile, 'utf8'));
    if (desired?.version === 1 && Object.hasOwn(desired.expected ?? {}, 'defaultEnabled')) return {status:'skipped',message:'已由 DSH 参数表与 axns-config-dsh-env-init 接管，跳过旧默认脚本写入'};
  } catch {}
  const dir=env.DSH_PROFILE_DIR;
  if (!dir) return {status:'skipped',message:'当前未在 DSH 配置环境中运行'};
  if (!path.isAbsolute(dir)) throw Error('DSH_PROFILE_DIR 不是绝对路径');
  const file=path.join(dir,'cordis.patch.yml');
  if (!fs.lstatSync(file).isFile()) throw Error('DSH 配置不是普通文件');
  const baseConfig=installedEntry(env);
  const before=fs.readFileSync(file);
  const original=before.toString('utf8');
  if (!Buffer.from(original,'utf8').equals(before)) throw Error('DSH 配置不是 UTF-8');
  const {dsh:{teamDefaultEnabled:enabled}}=JSON.parse(fs.readFileSync(path.join(__dirname,'../../assets/host-defaults.json'),'utf8'));
  if(typeof enabled!=='boolean') throw Error('基础配置 dsh.teamDefaultEnabled 必须为布尔值');
  const updated=updatePatch(original,baseConfig,enabled);
  if (updated===original) return {status:'unchanged',file,enabled};
  if (dryRun) return {status:'would-update',file,enabled};
  if (original.includes('\r\n') && original.replaceAll('\r\n','').includes('\n')) throw Error('DSH 配置行尾格式混用；为保留原文件未写入');
  const suffix='.devflow-team-'+randomUUID();
  const backup=file+suffix+'.bak', staging=file+suffix+'.tmp';
  const mode=fs.statSync(file).mode & 0o777;
  fs.writeFileSync(backup,before,{flag:'wx',mode});
  try {
    fs.writeFileSync(staging,updated,{encoding:'utf8',flag:'wx',mode});
    if (!fs.lstatSync(file).isFile()||!fs.readFileSync(file).equals(before)) throw Error('DSH 配置已变化，请重新执行初始化');
    fs.renameSync(staging,file);
  } finally { if (fs.existsSync(staging)) fs.unlinkSync(staging); }
  return {status:'updated',file,backup,enabled};
}
function reportDshTeamDefault(dryRun = false) {
  try {
    const result=applyDshTeamDefault({dryRun});
    const value=result.enabled?'开启':'关闭';
    if(result.status==='skipped') console.log('DSH Team 默认值：跳过（'+result.message+'）');
    if(result.status==='unchanged') console.log('DSH Team 默认值：已'+value+'，无需改动。');
    if(result.status==='would-update') console.log('DSH Team 默认值：将'+value+'（预览，不写入）。');
    if(result.status==='updated') console.log('DSH Team 默认值：已'+value+'；备份 '+result.backup+'。重新启动 DSH 后通过新根会话验证。');
    return result.status;
  } catch(error) {
    console.error('DSH Team 默认值未应用：'+error.message);
    return 'failed';
  }
}
if(require.main===module) {
  const args=process.argv.slice(2);
  if(args.length>1 || (args.length===1&&args[0]!=='--dry-run')) {console.error('只支持 --dry-run');process.exitCode=1;}
  else if(reportDshTeamDefault(args.length>0)==='failed') process.exitCode=1;
}
module.exports = { applyDshTeamDefault, updatePatch, reportDshTeamDefault };
