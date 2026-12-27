import test from 'node:test';
import assert from 'node:assert/strict';
import {sceneModelOptions,independentCopy,providerRows,providerChoices,resourceGuard} from '../src/lib/routing-resources.js';
test('copy requires target identity and does not share tools, IDs or references',()=>{
  const office={host:'office',id:'Local-A',label:'同名',executors:['dsh'],enabled:true,description:'说明'};
  const models={x:{label:'one',enabled:true,executor:'dsh',provider:office.id},y:{label:'two',executor:'codex',provider:office.id,enabled:false}};
  const copy=independentCopy({...office,refs:[models.x],key:'legacy'});
  assert.deepEqual(copy,{host:'',id:'',label:'同名',executors:['dsh'],enabled:true,description:'说明'});
  copy.host='home';copy.id='home-B';copy.executors.push('claude');
  assert.deepEqual(office.executors,['dsh']);assert.equal(models.x.provider,'Local-A');
  const rows=providerRows([office,copy],models,'home');
  assert.deepEqual(providerChoices(rows,'dsh').map(p=>p.id),['home-B']);
  assert.equal(rows.find(p=>p.id==='home-B').refs.length,0);
  assert.deepEqual(resourceGuard(office,null,models),['x','y']);
});

test('scene choices identify the executor, model, provider and display name, excluding inactive models',()=>{
  const route={executor:'dsh',model:'test-v1',provider:'sp-test',enabled:true};
  const models={a:{...route,label:'计划'},b:{...route,label:'执行'},off:{...route,label:'停用',enabled:false}};
  assert.deepEqual(sceneModelOptions(models),[{id:'a',label:'DSH 原生 · test-v1 · sp-test · 计划'},{id:'b',label:'DSH 原生 · test-v1 · sp-test · 执行'}]);
  assert.deepEqual(sceneModelOptions({off:models.off}),[]);
});
