#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const argv=process.argv.slice(2);
if(argv.length!==1||!argv[0]||argv[0].startsWith('-')){console.error('用法：node inspect.mjs <项目根目录>');process.exit(1);}
const root=path.resolve(argv[0]);
if(!fs.existsSync(root)||!fs.lstatSync(root).isDirectory()||fs.realpathSync(root)!==root){console.error('项目根目录不可用或含链接；请提供实际路径');process.exit(1);}
const files=new Set(['AGENTS.md','model-routing.json','_plan/model-routing.json','_plan/autopilot.json','.devflow/settings.json','.devflow/model-template.json','_plan/prompts/acceptance.json','_plan/.active_plan']);
const markers={child_preset:/\bchild_preset\b/,active_preset:/\bactive_preset\b/,team:/\bteam\b/,autopilot:/\bautopilot\b/,workspace:/\btask_workspace\b/,integration_branch:/\bintegration_branch\b/,legacy_adapter:/\b(?:command|orca)\b/i,template:/\btemplate\b/i};
const warnings=[], signals=[];
function read(relative){
  const full=path.join(root,relative);
  for(let cur=full;cur!==root;cur=path.dirname(cur)){
    try { const s=fs.lstatSync(cur);if(s.isSymbolicLink()||(cur===full?!s.isFile():!s.isDirectory())){warnings.push({path:relative,reason:'path_type_or_link'});return null;} }
    catch(error){if(error.code!=='ENOENT')warnings.push({path:relative,reason:error.code??'unreadable'});return null;}
  }
  try{
    const s=fs.statSync(full);if(s.size>2_000_000){warnings.push({path:relative,reason:'size_limit'});return null;}
    return fs.readFileSync(full);
  }catch(error){warnings.push({path:relative,reason:error.code??'unreadable'});return null;}
}
for(const relative of files){
  const data=read(relative);if(!data)continue;
  const text=data.toString('utf8');
  const found=[];text.split(/\r?\n/).forEach((line,i)=>{for(const [kind,regex] of Object.entries(markers)){if(found.length<80&&regex.test(line))found.push({line:i+1,kind});}});
  signals.push({path:relative,size:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex'),signals:found});
}
process.stdout.write(JSON.stringify({schema:'axns-devflow-migrate.inventory.v1',mode:'read-only',root,filesExamined:signals.length,signals,warnings,notes:['只检查固定项目配置入口，不输出文件原文或配置值。','另行核实显式模型表路径、任务登记、运行会话及验收证据；本报告不是运行态证明。']},null,2)+'\n');
