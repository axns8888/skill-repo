'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { DeploymentError, absolute, storage, read, checkPublic } = require('./deployment.cjs');
const digest = text => createHash('sha256').update(text).digest('hex');
const check = (ok, message) => { if (!ok) throw new DeploymentError(message); };
const LIMIT = 128 * 1024;
const stale = '样本已变化，请先重新读取并核对，不要重复写入';
const invalid = '样本格式不正确或存在敏感字段，未保存';
const kinds = ['development','application'];
function validate(input, rules) {
  check(Array.isArray(input) && input.length <= 80 && Buffer.byteLength(JSON.stringify(input)) <= LIMIT, invalid);
  try {
    checkPublic(input);
    rules.validateRows(input);
    for (const row of input) {
      check(Object.getPrototypeOf(row)===Object.prototype && !Object.hasOwn(row,'__proto__'), invalid);
      for (const value of Object.values(row)) if (typeof value==='string') {
        check(value.length<=80 && !/[\\/@:=]|\.\.|[\x00-\x1f]/.test(value),invalid);
      }
    }
  } catch {throw new DeploymentError(invalid);}
}
function readCurrent(file,kind,rules){
  const text=read(file,LIMIT+256);
  if(text===null)return {kind,rows:[],revision:'missing'};
  try {
    const data=JSON.parse(text);
    check(Object.keys(data).sort().join(',')==='kind,rows,version' && data.version===1 && data.kind===kind, invalid);
    validate(data.rows,rules);return {kind,rows:data.rows,revision:digest(text)};
  } catch {throw new DeploymentError('样本文件损坏或版本不兼容，已保留原件，请核实后再试');}
}
function publish(file,dir,kind,rules,rows,revision){
  const tmp=path.join(dir,randomUUID()+'.tmp'), lock=file+'.lock';
  const content=JSON.stringify({version:1,kind,rows})+'\n';
  try {fs.mkdirSync(lock);} catch {throw new DeploymentError('样本被占用，请检查最近一次写入状态');}
  try {
    const current=readCurrent(file,kind,rules);check(current.revision===revision,stale);
    if(current.revision===digest(content))return current;
    fs.writeFileSync(tmp,content,{flag:'wx',mode:0o600,flush:true});
    check(readCurrent(file,kind,rules).revision===revision,stale);
    if(revision==='missing'){fs.linkSync(tmp,file);fs.unlinkSync(tmp);} else fs.renameSync(tmp,file);
    const saved=readCurrent(file,kind,rules);check(saved.revision===digest(content),'写入后内容不一致，请重读原记录');return saved;
  } finally { try {fs.rmSync(tmp,{force:true});} finally {fs.rmdirSync(lock);} }
}
async function run(input){
  const {action,kind,project,scope,revision,rows,confirm,taskId}=input;
  const fields={pilotRead:['kind'],pilotSave:['kind','revision','rows','confirm'],pilotExport:['kind','revision','confirm'],pilotFacts:['taskId']};
  check(Object.hasOwn(fields,action) && Object.keys(input).every(k=>['action','project','scope',...fields[action]].includes(k)), '试点输入不正确');
  check(typeof scope==='string' && (scope==='@local' || /^[a-z][a-z0-9_-]{0,63}\+[a-z][a-z0-9_-]{0,63}$/.test(scope)), '范围无效');
  const root=fs.realpathSync(absolute(project,true));
  if(action==='pilotFacts'){
    check(typeof taskId==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(taskId),'任务编号格式无效');
    return require('./delivery-evidence.cjs').deliveryEvidence({project:root,taskId});
  }
  check(kinds.includes(kind),'未知评估类型');
  const rules=kind==='development'?await import('../../src/lib/delivery-pilot.mjs'):await import('../../src/lib/application-bench.mjs');
  const parent=storage(root), key=digest(JSON.stringify([os.hostname().toLowerCase(),scope,kind]));
  const file=path.join(parent,'pilot-'+key+'.json');
  if(action==='pilotRead')return readCurrent(file,kind,rules);
  check(confirm===true && typeof revision==='string' && /^(?:missing|[a-f0-9]{64})$/.test(revision),'请先读取样本并确认');
  if(action==='pilotSave'){
    validate(rows,rules);
    fs.mkdirSync(parent,{recursive:true,mode:0o700}); check(storage(root)===parent,stale);
    return publish(file,parent,kind,rules,rows,revision);
  }
  // 导出只用已回读样本生成的聚合结果，不包含原始问答、项目路径、会话、工单日志。
  const data=readCurrent(file,kind,rules);check(data.revision===revision,stale);
  check(data.rows.length,'暂无可导出样本');
  const output={version:1,kind,count:data.rows.length,generatedAt:new Date().toISOString(),summary:rules.evaluate(data.rows)};
  const dir=path.join(path.dirname(parent),'pilot-reports');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});check(fs.lstatSync(dir).isDirectory(),'报告目录不可用');
  const name=kind+'-'+randomUUID()+'.json';const bytes=JSON.stringify(output,null,2)+'\n';
  check(readCurrent(file,kind,rules).revision===revision,stale);
  fs.writeFileSync(path.join(dir,name),bytes,{flag:'wx',mode:0o600,flush:true});
  return {name,kind,count:data.rows.length,revision};
}
module.exports={run};