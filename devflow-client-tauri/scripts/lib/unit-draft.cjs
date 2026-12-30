'use strict';
// 只生成指定场景的标准短单，绝不调用 init / claim / takeover 或写项目目录。
const fs = require('node:fs');
const path = require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {deploy,DeploymentError,absolute,relative,checkPublic,storage}=require('./deployment.cjs');
const {verifyProject}=require('./verify-project.cjs');
const skills = ['../../skills','../../../skills'].map(p=>path.resolve(__dirname,p)).find(dir=>fs.existsSync(path.join(dir,'axns-devflow/scripts/init-workflow.cjs')));
const units=require(path.join(skills,'axns-devflow-ext-autopilot/scripts/lib/units.cjs'));
const catalog=require(path.join(skills,'axns-devflow-ext-autopilot/scripts/lib/model-config.cjs'));
const {safeParents}=require(path.join(skills,'axns-devflow/scripts/lib/portable-environment.cjs'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(value,msg)=>{if(!value)throw new DeploymentError(msg);};
function run(input){
  const {action,project,baseRevision,preset,unit,revision,confirm}=input;
  const allowed=['action','scope','project','baseRevision','preset','unit'];
  const save=action==='unitExport'; if(save)allowed.push('revision','confirm');
  check((save || action==='unitPreview') && Object.keys(input).every(k=>allowed.includes(k)), '只接受短工单草稿字段');
  const root=fs.realpathSync(absolute(project,true));
  const current=deploy({action:'readProject',project:root});
  check(baseRevision===current.projectRevision && current.config && current.config.active_preset===preset, '请重新读取项目，并选择实际活动方案');
  const report=verifyProject({project:root});
  check(report.state==='loaded' && report.configHash===current.modelHash, '项目尚未加载选模，不能生成场景短单');
  const scene=unit?.launch?.scenario;
  check(typeof scene==='string' && Object.hasOwn(current.config.scenarios,scene) && Object.keys(unit.launch).length===1, '请使用项目已有场景，不允许另指定模型或团队');
  check(scene!=='browser_operation', '浏览器操作需使用专用方式，请勿按普通短工单派发');
  try { units.spec(unit);checkPublic(unit);catalog.preview(current.config,preset,scene); }
  catch {throw new DeploymentError('短单格式、预算或场景无效，请核实必填内容及敏感信息');}
  check(unit.budget.max_steps<=1000 && unit.budget.max_minutes<=1440 && !Object.hasOwn(unit.budget,'reserve_tokens'), '请使用合理的步骤和时间上限');
  for(const name of [...unit.inputs,...unit.write_scope]){
    relative(name);
    check(!/^(?:[.]git|[.]devflow|[.]planning|[.]worktrees)(?:\/|$)|(?:^|\/)[.]env(?:[.]|$)|^AGENTS[.]md$|^_plan\/(?:autopilot|active|archive|[.]active_plan|autopilot[.]json|model-routing[.]json)(?:\/|$)/i.test(name) && name.toLowerCase()!==current.modelFile.toLowerCase(),'短单不能指向运行记录、凭据或项目配置');
    const full=path.join(root,name);safeParents(full);const info=fs.lstatSync(full,{throwIfNoEntry:false});
    check(!info || (info.isFile() && info.nlink===1),'只接受独立文件的项目内相对路径');
  }
  const content=JSON.stringify(unit,null,2)+'\n';
  const key=hash(JSON.stringify([root,preset,baseRevision,hash(content)]));
  const result={revision:key,scene,preset,folder:hash(root),name:'unit-'+key+'.json'};
  if(!save)return result;
  check(confirm===true && key===revision,'草稿或来源已变化，请重新核对');
  check(deploy({action:'inspect',project:root}).projectRevision===baseRevision,'项目配置已变化，请重新读取');
  const dir=path.join(storage(root),'work-orders'),file=path.join(dir,result.name);
  safeParents(file);fs.mkdirSync(dir,{recursive:true,mode:0o700});safeParents(file);
  const {read}=require('./deployment.cjs');
  const previous=read(file,32768);
  if(previous===null){
    const tmp=path.join(dir,randomUUID()+'.tmp');
    fs.writeFileSync(tmp,content,{flag:'wx',mode:0o600,flush:true});
    try {fs.linkSync(tmp,file);} finally {fs.unlinkSync(tmp);}
  }
  check(read(file,32768)===content,'已存在的短单内容不同，已停止，不会覆盖');
  return result;
}
module.exports={run};