import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {healthReport,planModelChange} from '../src/lib/model-health.js';
import {parse,compile,removeModel} from '../src/lib/config-engine.js';
function fixture(){const d=parse(fs.readFileSync(new URL('../data/baseline.json',import.meta.url),'utf8'));
  d.models.a={label:'A',enabled:true,executor:'dsh',provider:'local',model:'a',supports_vision:true,reasoning:'medium',supported_reasoning:['medium','high']};
  d.models.b={...d.models.a,label:'B',model:'b'};
  d.presets={main:{label:'主',description:'主方案',default:{tier:'a'},scenarios:{planning:{tier:'a',reasoning:'high'}}},child:{label:'子',description:'子方案',default:{tier:'a',team:{enabled:true,mode:'subagent'}},scenarios:{}}};
  d.active_preset='main';d.dsh={child_preset:'child',scenarios:['implementation'],native_reasoning_models:[]};return d;}
test('deleting and disabling require replacements; preserve teams, native policy and inheritance',()=>{
 const d=fixture(), before=structuredClone(d);assert.throws(()=>removeModel({...d,presets:{...d.presets,main:{...d.presets.main,default:{tier:'b'}}}},'a'),/场景/);for(const action of ['delete','disable','replace']){
  assert.throws(()=>planModelChange(d,'a',{action}),/替代/);
  const {doc,after}=planModelChange(d,'a',{action,target:'b'});assert.ok(after.presets.every(p=>p.ready));
  assert.equal(compile(doc).dsh_children.scenes[0].tier,'b');assert.deepEqual(doc.presets.child.default.team,d.presets.child.default.team);
  assert.deepEqual(doc.presets.main.scenarios.planning,{tier:'b',reasoning:'high'});assert.equal(doc.presets.main.scenarios.implementation,undefined);
  if(action==='delete')assert.ok(!doc.models.a);else assert.equal(doc.models.a.enabled,action==='replace');
 }assert.deepEqual(d,before);
});
test('protected presets, missing vision, invalid executor and depth cannot slip through',()=>{
 const d=fixture();for(const key of ['main','child'])assert.throws(()=>planModelChange(d,'a',{action:'delete',retire:[key],target:'b'}),/不得移除/);
 d.scenarios.browser_operation.browser={mode:'subagent'};d.models.b.supports_vision=false;assert.throws(()=>planModelChange(d,'a',{target:'b'}),/图像/);
 d.models.b.supports_vision=true;d.models.b.executor='codex';assert.throws(()=>planModelChange(d,'a',{target:'b'}),/执行|原生/);
 d.models.b.executor='dsh';d.models.b.supported_reasoning=['medium'];assert.throws(()=>planModelChange(d,'a',{target:'b'}),/推理深度/);
});
test('remove only explicitly selected unused preset and native reference; detect blocked child dependency',()=>{
 const d=fixture();d.models.a.enabled=false;d.presets.spare={...d.presets.main};assert.equal(healthReport(d).presets.filter(p=>p.ready).length,0);
 assert.throws(()=>planModelChange(d,'a',{action:'delete',retire:['spare'],protectedPreset:'spare',target:'b'}),/不得移除/);
 const {doc}=planModelChange(d,'a',{action:'delete',retire:['spare'],target:'b'});assert.ok(!doc.presets.spare);
  doc.models.old={...doc.models.b,executor:'codex'};doc.dsh.native_reasoning_models=['old'];
  assert.deepEqual(planModelChange(doc,'old',{action:'delete'}).doc.dsh.native_reasoning_models,[]);
});
test('historical preset IDs do not impose hidden executor restrictions',()=>{
 const d=fixture();
 d.presets.codex_only={label:'Codex',description:'历史编号',default:{tier:'a'},scenarios:{}};
 assert.ok(compile(d,'codex_only'));
 const {doc}=planModelChange(d,'a',{action:'replace',target:'b'});
 assert.equal(doc.presets.codex_only.default.tier,'b');
 assert.ok(healthReport(doc).presets.every(p=>p.ready));
});
