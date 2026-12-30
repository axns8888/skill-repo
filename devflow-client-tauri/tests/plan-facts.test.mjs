import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {planChecks} from '../scripts/lib/plan-facts.cjs';
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'devflow-plan-check-'));
  t.after(()=>{assert.equal(path.dirname(root),os.tmpdir());fs.rmSync(root,{recursive:true,force:true})});
  const file=f=>path.join(root,f);
  const write=(f,text)=>{fs.mkdirSync(path.dirname(file(f)),{recursive:true});fs.writeFileSync(file(f),text)};
  const get=(opts={})=>planChecks(root,{worktree:false,enabled:true,execution:true,...opts});
  return {file,write,get};
}
test('手动计划不是调度任务，执行开关不能证明启动',t=>{
  const {get,write}=fixture(t);assert.equal(get()[0].status,'unknown');
  write('.planning/.active_plan','样例');write('.planning/样例/task_plan.md','sensitive plan text');
  assert.match(get()[1].detail,/存在手动计划，暂无已登记/);assert.equal(get()[2].status,'unknown');
  write('_plan/.active_plan','261227-A01-order');assert.match(get()[1].detail,/1 个登记/);
  assert.doesNotMatch(JSON.stringify(get()),/order|样例|sensitive/);assert.equal(get({enabled:false})[1].status,'unknown');
});
test('手动指针越界、损坏、硬链接或丢失不伪报状态',t=>{
  const {file,write,get}=fixture(t);
  for(const s of ['../outside','miss','x'.repeat(1050)]) {write('.planning/.active_plan',s);assert.equal(get()[0].status,'warn');}
  write('.planning/.active_plan','safe');write('.planning/safe/task_plan.md','private');fs.linkSync(file('.planning/safe/task_plan.md'),file('linked'));
  assert.equal(get()[0].status,'warn');write('_plan/.active_plan','../bad');assert.equal(get()[1].status,'warn');
});
test('隔离工作区登记按指针核验，异常记录不冒充零任务',t=>{
  const {file,write,get}=fixture(t),task='261227-A01-order',name='_plan/active/'+task+'.pointer';
  write(name,JSON.stringify({task_id:task,worktree:file('.worktrees/'+task),branch:'task/'+task}));
  assert.equal(get({worktree:true})[1].status,'pass');write(name,'{}');assert.equal(get({worktree:true})[1].status,'warn');
});