import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arrange, moveVisible, orderKey, sceneGroup, sceneRows, sceneReferences } from '../src/lib/display-order.js';
test('ordering filtered rows only exchanges visible slots without mutating workflow data',()=>{
  const ids=Object.freeze(['a','hidden','b','other','c']);
  assert.deepEqual(moveVisible(ids,['a','b','c'],2,0),['c','hidden','a','other','b']);
  assert.deepEqual(moveVisible(ids,ids,0,4),['hidden','b','other','c','a']);
  assert.equal(moveVisible(ids,ids,0,-1),ids);assert.equal(moveVisible(ids,['c','a'],0,1),ids);
  assert.deepEqual(arrange(ids,['c','deleted','b'],v=>v),['c','b','a','hidden','other']);
  assert.deepEqual(arrange(ids,[],v=>v),ids);
});
test('menu order is global but stage, model and preset preferences are scoped',()=>{
  const a={host:'home',project:'demo'}, b={host:'office',project:'demo'};
  assert.equal(orderKey('menu:models',a),orderKey('menu:models',b));
  for (const name of ['stages','models','scenes','presets']) {
    assert.notEqual(orderKey(name,a),orderKey(name,b));assert.notEqual(orderKey(name,a),orderKey(name,null));
    assert.notEqual(orderKey(name,a),orderKey(name,{...a,project:'other'}));
  }
});

const expected = 'intake research planning coordination implementation simple_execution ui frontend_implementation api_integration debugging quick_fix refactoring testing browser_operation review acceptance documentation handoff escalation'.split(' ');
test('默认顺序覆盖现有19场景，输入键序和展示顺序不影响模型与阶段',()=>{
  const doc=JSON.parse(readFileSync(new URL('../data/baseline.json',import.meta.url),'utf8'));
  const original=JSON.stringify(doc);
  for (const ids of [Object.keys(doc.scenarios), [...expected].reverse(), [...expected].sort()]) {
    const rows=Object.freeze(ids.map(id=>Object.freeze({id})));
    assert.deepEqual(sceneRows(rows,[],undefined,doc.stage_scenarios).map(r=>r.id),expected);
    assert.deepEqual(sceneRows(rows,['review','deleted','intake']).map(r=>r.id),['review','intake',...expected.filter(id=>id!=='review'&&id!=='intake')]);
    assert.deepEqual(rows.map(r=>r.id),ids);
  }
  assert.equal(JSON.stringify(doc),original);
});
test('模板和自定义场景稳定插入，旧表不自动补项，筛选移动后可恢复开发顺序',()=>{
  const ids=['local_z','acceptance','testing','review','custom_p1','database_migration','intake','security_review','deployment','local_a'];
  const stages={P1:'custom_p1',P4:'acceptance'};
  const flow=sceneRows(ids,[],id=>id,stages);
  assert.deepEqual(flow,['intake','custom_p1','database_migration','testing','review','security_review','acceptance','deployment','local_z','local_a']);
  assert.equal(sceneGroup('custom_p1',stages),'方案规划');assert.equal(sceneGroup('local_a',stages),'项目自定义');
  const manual=moveVisible(flow,['intake','review','deployment'],2,0);
  assert.deepEqual(sceneRows(ids,manual,id=>id,stages),manual);
  assert.deepEqual(sceneRows(ids,[],id=>id,stages),flow);
  assert.deepEqual(sceneRows([],['deleted']),[]);
});
test('跨方案检查不混排，默认项优先，相同场景的多项警告保持相对顺序',()=>{
  const rows = [{preset:'b',scene:'review'},{preset:'b',scene:'intake',n:1},{preset:'b',scene:''},{preset:'b',scene:'intake',n:2},{presetId:'a',scene:'review'},{presetId:'a',scene:'planning'}];
  assert.deepEqual(sceneReferences(rows,expected),[rows[2],rows[1],rows[3],rows[0],rows[5],rows[4]]);
});

test('新模板按已有七组插入，不重排原有场景，不向旧表补项，手动顺序优先', () => {
  const groups = {
    需求调研: 'intake research requirements_analysis',
    方案规划: 'planning architecture_design database_design coordination',
    开发实现: 'implementation simple_execution ui frontend_implementation backend_implementation data_access_implementation database_migration',
    联调修复: 'api_integration debugging quick_fix refactoring performance_optimization',
    测试复核: 'testing automated_regression browser_operation review security_review',
    验收交付: 'acceptance user_acceptance documentation deployment release_deployment',
    交接与升级: 'incident_response handoff escalation',
  };
  const ids = Object.values(groups).flatMap(group => group.split(' '));
  const input = Object.freeze([...ids].reverse());
  const flow = sceneRows(input, [], id => id);
  assert.deepEqual(flow, ids);
  for (const [label, group] of Object.entries(groups)) {
    assert.deepEqual(flow.filter(id => sceneGroup(id) === label), group.split(' '));
  }
  assert.deepEqual(flow.filter(id => expected.includes(id)), expected);
  const saved = ['review', 'incident_response', 'intake'];
  assert.deepEqual(sceneRows(expected, saved, id => id), ['review', 'intake', ...expected.filter(id => !saved.includes(id))]);
  assert.deepEqual(sceneRows(input, saved, id => id), [...saved, ...flow.filter(id => !saved.includes(id))]);
});
