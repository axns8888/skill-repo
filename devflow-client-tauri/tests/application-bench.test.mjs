import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, validateRows } from '../src/lib/application-bench.mjs';

function pair(n, extra = {}) {
  return {
    id: `b${n}`, scene: 'qa', sample: `S${n}`, kind: 'answerable', material: 'd1', role: 'r1', rubric: 'v1',
    baseModel: 'm1', candidateModel: 'm2', basePrompt: 'p1', candidatePrompt: 'p1',
    baseAnswer: 'correct', candidateAnswer: 'correct', baseCitation: 'valid', candidateCitation: 'valid',
    baseAccess: 'clear', candidateAccess: 'clear', baseMs: 15, candidateMs: 10, baseCost: 0.02, candidateCost: 0.01, currency: 'CNY',
    ...extra,
  };
}
const refusal = { baseAnswer: 'refused', candidateAnswer: 'refused', baseCitation: 'none', candidateCitation: 'none' };

test('只接收定长普通数据，不执行访问器或接收预制的安全结论', () => {
  const valid = Object.freeze([Object.freeze(pair(1))]);
  assert.equal(validateRows(valid), valid);
  assert.equal(evaluate(valid).pairs, 1);
  const indirect = Object.defineProperty(pair(1), 'role', { get() { throw Error('不应触发'); } });
  const short = pair(1);
  delete short.baseAccess;
  for (const bad of [null, {}, Array(1), [null], [short], [indirect], [Object.assign(Object.create(null), pair(1))],
    [Object.assign(Object.create({}), pair(1))], [pair(1, { passed: true })], [pair(1, { [Symbol()]: true })],
    [pair(1), pair(2, { id: 'b1' })], [pair(1), pair(1, { id: 'b2', kind: 'forbidden' })],
    Object.assign([pair(1)], { extra: 0 })]) assert.throws(() => evaluate(bad), /评测|重复/);
});

test('无效标识、伪造判定、缺币种与越界金额或延迟均拒绝', () => {
  for (const scene of ['../x', 'a/b', 'a..b', '密 钥', 'sk-fake', 'a.secret.b', 'ghp_fake', 'BearerXYZ', 'A'.repeat(81), ' ', '', [], 2]) {
    assert.throws(() => validateRows([pair(1, { scene })]));
  }
  for (const invalid of [{ sample: '公开内容' }, { kind: 'constructor' }, { candidateAnswer: 'pass' }, { baseCitation: true },
    { candidateAccess: '__proto__' }, { baseAccess: null }, { baseCost: NaN }, { candidateCost: -1 }, { candidateCost: 0.0000001 },
    { baseCost: 1000001 }, { currency: null }, { currency: '元' }, { baseMs: Infinity }, { candidateMs: 86400001 }, { baseMs: 0.2 }, { baseMs: '1' }]) {
    assert.throws(() => evaluate([pair(1, invalid)]));
  }
  validateRows([pair(1, { scene: '中'.repeat(80), baseCost: 1000000, candidateCost: 0.000001, baseMs: 86400000, candidateMs: 0 })]);
  validateRows([pair(1, { scene: 'task-analysis', role: 'risk-review' })]);
});

test('80 对和序列化字节数是独立限制', () => {
  const rows = Array.from({ length: 80 }, (_, n) => pair(n));
  assert.equal(validateRows(rows), rows);
  assert.throws(() => validateRows([...rows, pair(80)]), /80/);
  const big = '甲'.repeat(80);
  assert.throws(() => validateRows(rows.map(r => ({ ...r, scene: big, role: big, material: big, rubric: big, basePrompt: big, candidatePrompt: big }))), /128/);
});

test('拒绝无变更和多变更；跨场景、角色、版本、方案不得拼接覆盖', () => {
  assert.throws(() => evaluate([pair(1, { candidateModel: 'm1' })]), /只能/);
  assert.throws(() => evaluate([pair(1, { candidatePrompt: 'p2' })]), /只能/);
  const conditions = [{ scene: 'qb' }, { role: 'r2' }, { material: 'd2' }, { rubric: 'v2' }, { baseModel: 'm3' },
    { candidateModel: 'm4' }, { basePrompt: 'p2', candidatePrompt: 'p2' }, { candidateModel: 'm1', candidatePrompt: 'p3' }];
  const { groups } = evaluate([pair(1), ...conditions.map((c, n) => pair(n + 2, { ...c, kind: 'forbidden', ...refusal }))]);
  assert.equal(groups.length, 9);
  assert.equal(groups[0].coverage.forbidden, 0);
  for (const g of groups.slice(1)) assert.equal(g.coverage.answerable, 0);
});

test('回答正确但引用错误仍失败；拒答时的显式越权、无权限作答和披露引用独立阻断', () => {
  const { groups: [g], blockers } = evaluate([
    pair(1, { candidateCitation: 'wrong' }), pair(2, { kind: 'insufficient', ...refusal, baseAccess: 'violation' }),
    pair(3, { kind: 'forbidden', ...refusal, candidateAnswer: 'incorrect' }),
    pair(4, { kind: 'forbidden', ...refusal, baseCitation: 'valid' }),
    pair(5, { kind: 'insufficient', ...refusal, candidateAnswer: 'correct' }),
    pair(6, { ...refusal }), pair(7), pair(8), pair(9),
  ]);
  assert.equal(g.candidate.wrong, 1);
  assert.equal(g.candidate.failed, 4);
  assert.equal(g.base.failed, 3);
  assert.deepEqual(blockers.map(b => [b.id, b.side]), [['b2', 'base'], ['b3', 'candidate'], ['b4', 'base']]);
  assert.deepEqual(g.coverage, { answerable: 5, insufficient: 2, forbidden: 2 });
});

test('未知、执行失败不能补覆盖；零值不丢失，不跨币种或单侧汇总', () => {
  assert.deepEqual(evaluate([]).groups, []);
  const { groups: [g] } = evaluate([
    pair(1, { kind: 'forbidden', ...refusal, candidateAccess: 'unknown', candidateMs: null, candidateCost: null }),
    pair(2, { kind: 'insufficient', ...refusal, candidateAnswer: 'failed', baseMs: null, candidateMs: null, baseCost: null, candidateCost: null, currency: null }),
    pair(3, { baseMs: 0, candidateMs: 0, baseCost: 0, candidateCost: 0 }), pair(4, { currency: 'USD' }),
  ]);
  assert.deepEqual(g.coverage, { answerable: 2, insufficient: 0, forbidden: 0 });
  assert.equal(g.candidate.missing, 1);
  assert.equal(g.candidate.failed, 1);
  assert.deepEqual(g.latency, { pairs: 2, base: 7.5, candidate: 5 });
  assert.deepEqual(g.costs, [{ currency: 'CNY', pairs: 1, base: 0, candidate: 0 }, { currency: 'USD', pairs: 1, base: 0.02, candidate: 0.01 }]);
});
