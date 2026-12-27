import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse, scenarioSelection } from '../src/lib/config-engine.js';
import { renameModels, modelReferences } from '../src/lib/model-rename.js';
const baseline = () => parse(fs.readFileSync(new URL('../data/baseline.json', import.meta.url),'utf8'));

test('rename all presets, explicit and inherited routes, native flags; do not rename unrelated equal strings',()=>{
  const d = baseline(); const id='codex_main';
  d.models[id].provider=id; d.models[id].model=id; d.models[id].label=id;
  d.presets.mixed.scenarios.implementation={tier:id,reasoning:'medium'};
  d.dsh.native_reasoning_models=[id];
  d.scenarios.browser_operation.browser={mode:'workflow',workflow:id};
  const before=structuredClone(d), refs=modelReferences(d,id);
  assert.ok(refs.native && refs.defaults.includes('codex_only'));
  assert.ok(refs.affected.some(v=>v.inherited && v.stages.length));
  const next=renameModels(d,{codex_main:'coding',plan_astra:'planning'});
  assert.deepEqual(d,before);assert.deepEqual(next.models.coding,before.models.codex_main);
  assert.deepEqual(next.dsh.native_reasoning_models,['coding']);
  assert.equal(next.presets.mixed.scenarios.implementation.reasoning,'medium');
  assert.equal(next.presets.mixed.scenarios.planning.tier,'planning');
  assert.deepEqual(next.scenarios,before.scenarios);assert.deepEqual(next.stage_scenarios,before.stage_scenarios);
  for (const [name,p] of Object.entries(d.presets)) for(const k of Object.keys(d.scenarios)) {
    const old= scenarioSelection(d,p,k), now=scenarioSelection(next,next.presets[name],k);
    assert.deepEqual(d.models[old.tier],next.models[now.tier]);
  }
});
test('reject invalid, duplicate, unknown or reserved IDs atomically',()=>{
  const d=baseline(), original=structuredClone(d);
  for(const change of [{missing:'new'},{codex_main:'Bad ID'},{codex_main:'constructor'},{codex_main:'claude_main'},{codex_main:'codex_main'},{plan_astra:'same',codex_main:'same'}]) assert.throws(()=>renameModels(d,change));
  assert.deepEqual(original,d);
});
test('renaming a disabled or unused model does not activate it or change routing',()=>{
  const d=baseline();d.models.idle={...d.models.codex_main,enabled:false};
  assert.equal(modelReferences(d,'idle').affected.length,0);
  const n=renameModels(d,{idle:'standby'});assert.equal(n.models.standby.enabled,false);assert.deepEqual(n.presets,d.presets);
});
