// 持久标记仅包含摘要和回执编号。不是跨设备的执行锁，不因重启、心跳或时间流逝解锁。
const running = new Set();
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(text))), byte => byte.toString(16).padStart(2, '0')).join('');
const inverse = { create: 'delete', delete: 'create', update: 'update' };
const changes = (files, reverse = false) => digest(JSON.stringify(files.filter(f => f.action !== 'unchanged')
  .map(f => [f.path, reverse ? inverse[f.action] : f.action]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));

export async function writeGuard(directoryKey, storage = localStorage, legacy = globalThis.sessionStorage) {
  const key = 'devflow:deploy:pending:' + await digest(directoryKey);
  // 恢复旧窗口的未决标记时先确认写入成功，绝不覆盖另一未决提交。
  const old = legacy && legacy !== storage ? legacy.getItem(key) : null;
  if (old != null) {
    const current=storage.getItem(key);
    if (current === null) storage.setItem(key,old);
    if (storage.getItem(key)!==old) throw Error('存在不同来源的未决操作，先人工核实');
    legacy.removeItem(key);
  }
  function pending() {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    const item = JSON.parse(raw);
    if (typeof item?.id !== 'string' || !/^[0-9a-f-]{36}$/.test(item.id) || !Array.isArray(item.before) ||
        !item.before.every(v=>typeof v==='string') || new Set(item.before).size!==item.before.length ||
        !/^[0-9a-f]{64}$/.test(item.expected) || !['apply','rollback'].includes(item.kind) ||
        (item.record!==undefined && typeof item.record!=='string')) throw Error();
    return item;
  }
  function clear(id) {
    if (running.has(key) || pending()?.id !== id) throw Error();
    storage.removeItem(key);
  }
  async function submit(kind, files, before, send, current = () => true) {
    const item = { id: crypto.randomUUID(), kind, before: before.map(r => r.id), expected: await changes(files), correlated: true };
    if (running.has(key) || pending()) throw '前次操作待核对，不可重复提交。';
    if (!current()) throw '确认已中断，未发出请求。';
    storage.setItem(key, JSON.stringify(item));
    if (pending()?.id !== item.id) throw Error();
    running.add(key);
    try {
      let receipt;
      try { receipt = await send(item.id); }
      catch (error) {
        // 仅认可部署程序在获取写锁前明确拒绝的修订冲突。中断、持权不明和未知错误均保留标记。
        if (error === '请重新预览并确认，项目或部署内容可能已变化'
            || error === '项目配置已变化，请重新读取项目后再预览，避免覆盖他人的修改') {
          if (pending()?.id === item.id) storage.removeItem(key);
        }
        throw error;
      }
      if (receipt?.verified !== true || receipt.operationId!==item.id || !receipt.record || !Array.isArray(receipt.files)) {
        throw '未通过文件核验，不可直接重发。';
      }
      // 追加编号失败不能吞掉已取得的原始回执；提交前的标记仍在。
      try { if(pending()?.id===item.id) storage.setItem(key, JSON.stringify({ ...item, record: receipt.record })); } catch { /* 仍可按差异核对 */ }
      return { receipt, id: item.id };
    } finally { running.delete(key); }
  }
  async function reconcile(rows, preview) {
    const item = pending();
    if (!item || running.has(key)) throw '原操作尚未结束或状态已变化，请等待并重新核对。';
    if(item.correlated!==true) throw '旧版未决记录缺少同一操作的关联证据，请保留现场并人工核查。';
    const added = rows.filter(row => row.operationId === item.id && !item.before.includes(row.id));
    const row = added[0];
    if (added.length !== 1 || row.kind !== item.kind || (item.record && item.record !== row.id)
        || !item.before.every(id => rows.some(r => r.id === id))) {
      throw '无法唯一对应原操作的历史回执，请人工核查执行状态及本地备份。';
    }
    // 只读回滚预览由原生层验证签名及每个变更文件的现状；绝不执行回滚。
    const result = await preview(row.id,item.id);
    if (await changes(result.files, true) !== item.expected) throw '原预览与记录中的变更不一致，请人工核查。';
    if(pending()?.id!==item.id || running.has(key))throw '核对期间操作状态已变，请重新读取。';
    return { id: item.id, record: row.id };
  }
  return { pending, submit, reconcile, clear };
}
