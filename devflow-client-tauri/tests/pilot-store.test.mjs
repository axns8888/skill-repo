import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createRow} from '../src/lib/delivery-pilot.mjs';
const script=fileURLToPath(new URL('../scripts/deploy.cjs',import.meta.url));
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'devflow-sample-')); const project=path.join(root,'项目'),backup=path.join(root,'client','deployments');fs.mkdirSync(project);
  t.after(()=>{assert.equal(path.dirname(root),os.tmpdir());fs.rmSync(root,{recursive:true,force:true,maxRetries:3})});
  function call(action,fields={},fail=false){
    const data={action,scope:'@local',kind:'development',project,...fields};
    const response=spawnSync(process.execPath,[script],{cwd:project,input:JSON.stringify(data),encoding:'utf8',windowsHide:true,env:{SystemRoot:process.env.SystemRoot,DEVFLOW_DEPLOY_HOME:backup,PATH:''}});
    assert.ifError(response.error);assert.deepEqual(fs.readdirSync(project),[]);
    if(fail){assert.notEqual(response.status,0);assert.equal(response.stdout,'');assert(!response.stderr.includes('DO_NOT_LEAK'));return;}
    assert.equal(response.status,0,response.stderr);return JSON.parse(response.stdout);
  }
  const save=(rows,revision='missing',more={},fail=false)=>call('pilotSave',{rows,revision,confirm:true,...more},fail);
  return {root,project,backup,call,save};
}
test('试点只读不创建目录；明确保存、跨范围隔离、陈旧修订拒绝，汇总不带原文',t=>{
  const {project,backup,call,save}=fixture(t);const blank=call('pilotRead');assert.equal(blank.revision,'missing');assert(!fs.existsSync(backup));
  const one={...createRow('T001'),scene:'quick_fix',risk:'高',arm:'基线',complexity:'简单',days:7,criteria:'acl1',outcome:'通过',positive:true,negative:null,unauthorized:false,duplicate:false,missed:false};
  save([one],'missing',{confirm:false},true);const first=save([one]);assert.deepEqual(call('pilotRead'),first);
  assert.equal(call('pilotRead',{scope:'pc+demo'}).rows.length,0);assert.equal(call('pilotRead',{kind:'application'}).rows.length,0);
  save([],'missing',{},true);save([one,one],first.revision,{},true);save([one],first.revision,{filename:'../override'},true);
  const exported=call('pilotExport',{revision:first.revision,confirm:true});const source=fs.readFileSync(path.join(backup,'pilot-reports',exported.name),'utf8');
  assert(!source.includes(project)&&!source.includes('T001'));assert.equal(JSON.parse(source).summary.groups[0].baseline.unknown,1);
  const second=save([{...one,negative:true}],first.revision);assert.notEqual(first.revision,second.revision);
  call('pilotExport',{revision:first.revision,confirm:true},true);assert.equal(call('history',{scope:undefined,kind:undefined}).records.length,0);
  assert.equal(save([],second.revision).rows.length,0);
});
test('同数据源仅变模型，错误引用和越权单列；损坏和硬链接不得覆盖',t=>{
  const {backup,call,save,root}=fixture(t);
  const pair={id:'B01',sample:'S01',kind:'forbidden',scene:'qa',role:'guest',material:'docs1',rubric:'v1',baseModel:'m1',candidateModel:'m2',basePrompt:'p1',candidatePrompt:'p1',baseAnswer:'refused',candidateAnswer:'correct',baseCitation:'none',candidateCitation:'wrong',baseAccess:'clear',candidateAccess:'clear',baseMs:30,candidateMs:10,baseCost:0.01,candidateCost:0.005,currency:'CNY'};
  const kind='application';const first=save([pair],'missing',{kind});assert.equal(call('pilotRead').rows.length,0);
  const exported=call('pilotExport',{kind,revision:first.revision,confirm:true});
  const doc=JSON.parse(fs.readFileSync(path.join(backup,'pilot-reports',exported.name)));assert.equal(doc.summary.blockers.length,1);assert.equal(doc.summary.groups[0].candidate.failed,1);
  save([{...pair,answer:'DO_NOT_LEAK'}],first.revision,{kind},true);save([{...pair,candidatePrompt:'p2'}],first.revision,{kind},true);
  const target=path.join(backup,fs.readdirSync(backup).find(n=>n.length===64));const file=path.join(target,fs.readdirSync(target).find(n=>n.startsWith('pilot-')));
  fs.writeFileSync(file,'DO_NOT_LEAK');call('pilotRead',{kind},true);save([],first.revision,{kind},true);assert.equal(fs.readFileSync(file,'utf8'),'DO_NOT_LEAK');
  fs.linkSync(file,path.join(root,'second'));call('pilotRead',{kind},true);
});
test('大样本和敏感内容在落盘之前拒绝，不能借评估写入项目',t=>{
  const {call,save,backup,project}=fixture(t);
  for(const bad of [{id:'../DO_NOT_LEAK'},{model:'sk-DO_NOT_LEAK'},{scene:'http://DO_NOT_LEAK'},{question:'DO_NOT_LEAK'}])save([{...createRow('a'),...bad}],'missing',{},true);
  save(Array.from({length:81},(_,i)=>createRow('t'+i)),'missing',{},true);
  call('pilotRead',{scope:'../x'},true);call('pilotRead',{kind:'other'},true);call('pilotRead',{project:path.dirname(backup)},true);
  assert(!fs.existsSync(backup));assert.deepEqual(fs.readdirSync(project),[]);
});
