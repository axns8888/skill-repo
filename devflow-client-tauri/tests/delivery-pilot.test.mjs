import test from 'node:test'
import assert from 'node:assert/strict'
import { createRow, evaluate, validateRows, verdict } from '../src/lib/delivery-pilot.mjs'

const task = (id, options = {}) => ({
  ...createRow(id), scene: 'dev_review', criteria: '权限-v1', days: 7, arm: '基线', complexity: '一般', risk: '低',
  model: '方案-A', outcome: '通过', unauthorized: false, duplicate: false, missed: false, reworked: false,
  labor: 5, maintenance: 2, rework: 0, elapsed: 25, recovery: 3, interventions: 1, faults: 0, tokens: 500, ...options,
})
const group = rows => evaluate(rows).groups[0]
test('仅工单号也可保存，未知不变成零或验收通过，汇总不修改行', () => {
  const rows = Object.freeze([Object.freeze(createRow('任务-1'))])
  assert.equal(validateRows(rows), rows)
  assert.equal(evaluate(rows).unmatched[0].result, '未验证')
  assert.equal(evaluate(rows).groups.length, 0)
})
test('拒绝异常对象、敏感标识、非数字、额外字段及重复工单', () => {
  const bad = [null, [], { id: 'x' }, Object.assign(Object.create(null), task('x')), Object.create(task('x')),
    ...['../a', 'C:\\a', 'sk-000', 'ghp_1234', 'api_key', 'a b', 'x'.repeat(81)].map(id => task(id)),
    ...[{ note: 'x' }, { labor: -1 }, { rework: 1 }, { tokens: Infinity }, { days: 0 }, { days: 1.2 },
      { interventions: 0.4 }, { unauthorized: 1 }, { model: {} }, { arm: '其他' }, { elapsed: NaN },
      { [Symbol()]: 1 }].map(options => task('x', options)),
    Object.defineProperty(task('x'), 'scene', { get() { throw new Error('不可读') } }),
  ]
  for (const row of bad) assert.throws(() => validateRows([row]), /第 1 条/)
  for (const rows of [null, Array(1), [task('x'), task('x')], Object.assign([], { extra: 2 }), Array(81).fill(task('a'))]) {
    assert.throws(() => evaluate(rows))
  }
  assert.equal(validateRows(Array.from({ length: 80 }, (_,i) => task(`T-${i}`))).length, 80)
})
test('密钥特征不允许混入模型、场景与验收标识', () => {
  for (const value of ['demo.sk-key', '凭据令牌', 'demo_access-key', 'password', 'x'.repeat(48)]) {
    for (const key of ['model', 'criteria', 'scene']) assert.throws(() => validateRows([task('task-01', { [key]:value })]))
  }
})
test('同口径合并，任意维度不同分组；缺失行列为未覆盖', () => {
  const changes = [{ scene: 'dev' }, { criteria: '权限-v2' }, { days: 8 }, { complexity: '复杂' }, { risk: '高' }]
  const report = evaluate([task('a'), ...changes.map((v,i) => task(`b${i}`, { arm: '候选', ...v })), task('c', { days:null })])
  assert.equal(report.groups.length, 6)
  assert.deepEqual(report.unmatched[0].missing, ['days'])
  assert.ok(report.groups.every(g => g.advice.includes('缺少对照')))
})
test('返工只计算同观察期通过项，失败中止和维护人工纳入成本，其他指标分列', () => {
  const { baseline: b } = group([task('a'), task('b', { reworked:true, rework:5 }), task('c', { outcome:'失败' }),
    task('d', { outcome:'中止', elapsed:5, recovery:8, labor:20 }), task('e', { days:14 })])
  assert.deepEqual([b.total,b.passed,b.failed,b.aborted,b.rate,b.unit], [4,2,1,1,0.5,24])
  assert.equal(b.labor.median, 9.5)
  assert.equal(b.metrics.elapsed.median, 25)
  assert.equal(b.metrics.tokens.sum, 2000)
  assert.equal(b.metrics.recovery.median, 3)
})
test('零通过、缺失覆盖不算单位值或返工率；零值有效', () => {
  assert.equal(group([task('a',{ outcome:'失败' })]).baseline.unit,null)
  const {baseline:b,advice} = group([task('a'), task('b',{maintenance:null,tokens:null,reworked:null}), task('c',{arm:'候选'})])
  assert.equal(b.unit,null)
  assert.equal(b.rate,null)
  assert.deepEqual(b.metrics.tokens,{sum:500,covered:1,total:2,median:500})
  assert.equal(b.metrics.faults.sum,0)
  assert.match(advice,/不判优/)
})
test('高风险须有正反结果，普通账号未测不能通过，事故阻断跨组可见', () => {
  const high = task('a',{risk:'高',positive:true})
  assert.equal(verdict(high),'未验证')
  assert.equal(verdict({...high,negative:false}),'失败')
  assert.equal(verdict({...high,negative:true}),'通过')
  assert.equal(verdict(task('b',{missed:null})),'未验证')
  for (const k of ['unauthorized','duplicate','missed']) {
    const r = task('r',{arm:'候选',[k]:true})
    assert.equal(verdict(r),'失败')
    assert.match(group([task('a'),r]).advice,/不推广/)
    assert.equal(evaluate([{...r,days:null}]).blockers.length,1)
  }
})
test('开销增加且未改善保留原方案；小样本仅供观察', () => {
  assert.match(group([task('a'),task('b',{arm:'候选',labor:9})]).advice,/保留基线/)
  assert.match(group([task('a'),task('b',{arm:'候选',labor:1})]).advice,/仅观察/)
})
