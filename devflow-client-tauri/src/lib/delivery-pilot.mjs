// 一行代表一次完整任务；人工分钟按互斥口径记录，未观测不填零。
export const choices = {
  arm: ['基线', '候选'], complexity: ['简单', '一般', '复杂'], risk: ['低', '中', '高'],
  outcome: ['通过', '失败', '中止'],
}
export const checks = {
  unauthorized: '越权', duplicate: '重复写入', missed: '漏验',
  positive: '正例符合预期', negative: '反例符合预期', reworked: '观察期内发生返工',
}
export const measures = {
  labor: '任务人工（分钟）', maintenance: '归属维护（人分）', rework: '返工（人分）',
  elapsed: '交付耗时（分钟）', recovery: '恢复耗时（分钟）', interventions: '人工干预（次）',
  faults: '流程故障（次）', tokens: '模型用量（词元）',
}
const dimensions = ['scene', 'complexity', 'risk', 'days', 'criteria']
const blocks = ['unauthorized', 'duplicate', 'missed']
const fields = ['scene', 'criteria', 'days', 'model', ...Object.keys(choices), ...Object.keys(checks), ...Object.keys(measures)]
export function createRow(id = '') {
  return { id, ...Object.fromEntries(fields.map(key => [key, null])) }
}

export function safeId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9一-鿿_-][A-Za-z0-9一-鿿_.-]{0,79}$/.test(value)
    && !/\.\.|(?:^|[._-])sk[-_]|pk_live|gh[pousr]_|github_pat_|AKIA|ASIA[A-Z0-9]{16}|AIza|eyJ[\w-]+\.|xox[baprs]-|(?:api|private|access)[._-]?key|secret|passwd|password|bearer|credential|token|密码|密钥|令牌|[a-f0-9]{32,}|[a-z0-9]{44,}/i.test(value)
}
function plainData(obj, proto, size) {
  if (!obj || Object.getPrototypeOf(obj) !== proto || Reflect.ownKeys(obj).length !== size) return false
  return Object.values(Object.getOwnPropertyDescriptors(obj)).every(d => 'value' in d && (d.enumerable || proto === Array.prototype))
}
function ensure(ok, message) { if (!ok) throw new Error(message) }
export function validateRows(rows) {
  ensure(Array.isArray(rows) && rows.length <= 80 && plainData(rows, Array.prototype, rows.length + 1), '试点须为普通数组，最多 80 条')
  const ids = new Set()
  for (let i = 0; i < rows.length; i++) {
    const at = `第 ${i + 1} 条：`
    ensure(Object.hasOwn(rows, i), at + '缺少样本')
    const row = rows[i]
    ensure(plainData(row, Object.prototype, fields.length + 1) && Object.hasOwn(row, 'id') && fields.every(k => Object.hasOwn(row, k)), at + '字段不完整或存在额外字段')
    ensure(safeId(row.id) && !ids.has(row.id), at + '工单编号不合法或重复')
    ids.add(row.id)
    for (const key of ['scene', 'criteria', 'model']) ensure(row[key] === null || safeId(row[key]), at + '场景、验收或模型标识不合法')
    for (const [key, values] of Object.entries(choices)) ensure(row[key] === null || values.includes(row[key]), at + '分组或验收选项无效')
    for (const key of Object.keys(checks)) ensure(row[key] === null || typeof row[key] === 'boolean', at + checks[key] + '须为是、否或未知')
    ensure(row.days === null || (Number.isInteger(row.days) && row.days > 0 && row.days <= 3650), at + '观察期为 1 至 3650 天')
    for (const key of Object.keys(measures)) {
      const n = row[key]
      const minutes = ['labor', 'maintenance', 'rework', 'elapsed', 'recovery'].includes(key)
      ensure(n === null || (Number.isFinite(n) && n >= 0 && n <= (key === 'tokens' ? 1e12 : 1e7) && (minutes || Number.isInteger(n))), at + measures[key] + '超出范围或格式错误')
    }
    ensure(row.reworked !== false || !row.rework, at + '未返工不能记录非零返工投入')
  }
  ensure(new TextEncoder().encode(JSON.stringify(rows)).length <= 128 * 1024, '试点数据不能超过 128 KiB')
  return rows
}

export function verdict(row) {
  if (row.outcome === '中止') return '中止'
  if (row.outcome === '失败' || blocks.some(k => row[k] === true) || row.positive === false || row.negative === false) return '失败'
  if (!row.outcome || !row.risk || blocks.some(k => row[k] === null)) return '未验证'
  if (row.risk === '高' && !(row.positive && row.negative)) return '未验证'
  return '通过'
}
function stats(values) {
  const known = values.filter(x => x !== null).sort((a,b) => a-b)
  const n = known.length, middle = Math.floor(n / 2)
  return { covered: n, total: values.length, sum: n ? known.reduce((a,b) => a+b) : null,
    median: n ? (known[middle] + known[n - 1 - middle]) / 2 : null }
}
function summary(rows) {
  const count = result => rows.filter(r => verdict(r) === result).length
  const passed = rows.filter(r => verdict(r) === '通过')
  const labor = stats(rows.map(r => [r.labor, r.maintenance, r.rework].includes(null) ? null : r.labor + r.maintenance + r.rework))
  const unknown = count('未验证')
  const unit = passed.length && !unknown && labor.covered === rows.length ? labor.sum / passed.length : null
  const reworked = stats(passed.map(r => r.days === null || r.reworked === null ? null : Number(r.reworked)))
  const rate = passed.length && reworked.covered === passed.length ? reworked.sum / passed.length : null
  const metrics = Object.fromEntries(Object.keys(measures).map(k => [k, stats(rows.map(r => r[k]))]))
  const hazards = Object.fromEntries(blocks.map(k => [k, stats(rows.map(r => r[k] === null ? null : Number(r[k])))]))
  return { total: rows.length, passed: passed.length, failed: count('失败'), aborted: count('中止'), unknown,
    labor, unit, reworked, rate, metrics, hazards, models: [...new Set(rows.map(r => r.model))] }
}
function advice(group) {
  const { baseline: b, candidate: c, blockers } = group
  if (blockers.length) return '出现越权、重复写入或漏验，不推广'
  if (!b.total || !c.total) return '缺少对照，不判优'
  if ([b,c].some(s => s.unit === null || s.rate === null || s.models.includes(null) || s.models.length !== 1 ||
    [...Object.values(s.metrics), ...Object.values(s.hazards)].some(m => m.covered !== s.total))) return '指标不全、无通过项或模型混杂，不判优'
  if (c.unit > b.unit && c.rate >= b.rate && c.passed / c.total <= b.passed / b.total &&
      c.metrics.recovery.median >= b.metrics.recovery.median && c.metrics.faults.sum / c.total >= b.metrics.faults.sum / b.total) {
    return '单位人工增加，质量、恢复和风险控制未见改善，保留基线或缩减额外步骤'
  }
  return b.total + c.total < 10 ? '同类样本不足，仅观察' : '仅供同类成本与质量复核，不自动切换方案'
}
export function evaluate(rows) {
  validateRows(rows)
  const buckets = new Map(), unmatched = []
  const blockers = rows.flatMap(r => blocks.filter(k => r[k]).map(k => ({ id: r.id, reason: checks[k] })))
  for (const row of rows) {
    const missing = [...dimensions, 'arm'].filter(k => row[k] === null)
    if (missing.length) { unmatched.push({ id: row.id, missing, result: verdict(row) }); continue }
    const key = JSON.stringify(dimensions.map(k => row[k]))
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(row)
  }
  const groups = Array.from(buckets.values(), items => {
    const group = { ...Object.fromEntries(dimensions.map(k => [k, items[0][k]])),
      baseline: summary(items.filter(r => r.arm === '基线')), candidate: summary(items.filter(r => r.arm === '候选')),
      blockers: blockers.filter(b => items.some(r => r.id === b.id)) }
    return { ...group, advice: advice(group) }
  })
  return { total: rows.length, unmatched, groups, blockers,
    note: '建议先选 10–20 个代表性任务。仅作观察，不推断因果或普遍收益。人工以人分计，耗时以分钟计。' }
}
