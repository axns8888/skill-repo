import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, moveVisible, orderKey } from '../src/lib/display-order.js';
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
