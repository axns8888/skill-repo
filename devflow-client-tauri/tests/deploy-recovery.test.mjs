import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deploy } from '../scripts/lib/deployment.cjs';
import { writeGuard } from '../src/lib/write-guard.mjs';

function session() {
  const data = new Map();
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
}

test('临时项目：响应丢失后重进页面，只读核对签名回执；无差异不重写，回滚仍可用', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-recovery-'));
  const project = path.join(root, 'project'), home = path.join(root, 'backups');
  fs.mkdirSync(project);
  const old = process.env.DEVFLOW_DEPLOY_HOME;
  process.env.DEVFLOW_DEPLOY_HOME = home;
  t.after(() => {
    if (old === undefined) delete process.env.DEVFLOW_DEPLOY_HOME; else process.env.DEVFLOW_DEPLOY_HOME = old;
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('devflow-recovery-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const config = JSON.parse(fs.readFileSync(new URL('../../skills/axns-devflow/assets/model-routing.json', import.meta.url)));
  const options = { initialize: true, associate: true, worktree: false, branch: 'main', autopilot: true, execution: false };
  const run = (action, args = {}) => deploy({ action, project, ...args });
  const history = () => run('history').records;
  const preview = run('preview', { config, options });
  const storage = session(), first = await writeGuard(project, storage);
  let attempts = 0;
  function lost(operationId) {
    attempts++;
    run('apply', { config, options, revision: preview.revision, confirm: true,operationId });
    throw Error('响应中断');
  }
  await assert.rejects(first.submit('apply', preview.files, history(), lost), /响应中断/);
  const again = await writeGuard(project, storage);
  await assert.rejects(again.submit('apply', preview.files, history(), lost), /不可重复提交/);
  assert.equal(attempts, 1);
  assert.equal(run('inspect').projectRevision, run('readProject').projectRevision);
  const reverse = (record,operationId) => run('rollbackPreview', { record,operationId });
  const model = path.join(project, '_plan/model-routing.json');
  const original = fs.readFileSync(model);
  fs.appendFileSync(model, ' ');
  await assert.rejects(again.reconcile(history(), reverse), /部署后项目文件已变化/);
  assert.ok(again.pending());
  fs.writeFileSync(model, original);
  const signed=history()[0];
  assert.throws(()=>reverse(signed.id,'22222222-2222-4222-8222-222222222222'),/回执与本次操作不符/);
  const partition=path.join(home,fs.readdirSync(home).find(n=>/^[a-f0-9]{64}$/.test(n)));
  fs.mkdirSync(path.join(partition,'.lock'));
  await assert.rejects(again.reconcile(history(),reverse),/原操作状态不明/);
  fs.rmdirSync(path.join(partition,'.lock'));
  fs.writeFileSync(path.join(partition,'fixture.pending'),'pending');
  await assert.rejects(again.reconcile(history(),reverse),/未完成的项目备份/);
  fs.unlinkSync(path.join(partition,'fixture.pending'));
  const proof = await again.reconcile(history(), reverse);
  assert.equal(proof.record, history()[0].id);
  const changed={...config,description:'未决操作重试不得产生第二次写入'};
  const retry=run('preview',{config:changed,options:{...options,initialize:false}});
  assert.throws(()=>run('apply',{config:changed,options:{...options,initialize:false},revision:retry.revision,confirm:true,operationId:signed.operationId}),/已有回执/);
  assert.deepEqual(run('readProject').config,config);
  assert.ok(again.pending(), '只读核对不自动解锁');
  assert.equal(history().length, 1);
  assert.ok(run('preview', { config, options }).files.every(row => row.action === 'unchanged'));
  again.clear(proof.id);
  const undo = run('rollbackPreview',{record:proof.record});
  const restored = await again.submit('rollback', undo.files, history(), operationId => run('rollback',
    { record: proof.record, revision: undo.revision, confirm: true,operationId }));
  assert.equal(restored.receipt.verified, true);
  assert.equal(run('readProject').config, null);
  assert.equal((await again.reconcile(history(), reverse)).record, restored.receipt.record);
  again.clear(restored.id);
  assert.equal(again.pending(), null);
  assert.equal(history().length, 2);
});

const files = [{ path: 'private-name', action: 'create' }];
const rows = [{ kind: 'apply', id: 'new' }];
test('确认失效不发送；修订拒绝不误锁；持权不明不放行', async () => {
  const guard = await writeGuard('demo', session());
  await assert.rejects(guard.submit('apply', files, [], () => assert.fail(), () => false), /确认已中断/);
  assert.equal(guard.pending(), null);
  const conflict = '请重新预览并确认，项目或部署内容可能已变化';
  await assert.rejects(guard.submit('apply', files, [], () => Promise.reject(conflict)), /请重新预览/);
  assert.equal(guard.pending(), null);
  await assert.rejects(guard.submit('apply', files, [], () => Promise.reject('当前项目正在部署，请稍后重新预览')), /正在部署/);
  assert.ok(guard.pending());
  await assert.rejects(guard.submit('apply', files, [], () => assert.fail()), /不可重复提交/);
});

const inverse = () => ({ files: [{ path: 'private-name', action: 'delete' }] });
test('旧请求仍执行时不能重发或解锁，失败和缺证据时继续阻断', async () => {
  const storage = session(), a = await writeGuard('one', storage), b = await writeGuard('one', storage);
  const sent = Promise.withResolvers(), finish = Promise.withResolvers();
  let calls = 0;
  const submit = g => g.submit('apply', files, [], () => { calls++; sent.resolve(); return finish.promise; });
  const running = submit(a); await sent.promise;
  assert.throws(() => b.clear(b.pending().id));
  await assert.rejects(b.reconcile(rows, inverse), /尚未结束/);
  await assert.rejects(submit(b), /不可重复提交/);
  finish.resolve({ verified: false });
  await assert.rejects(running, /不可直接重发/);
  const own=rows.map(row=>({...row,operationId:b.pending().id}));
  for (const records of [[],rows,[...own,...own],[{...own[0],kind:'rollback'}]]) {
    await assert.rejects(b.reconcile(records, inverse), /无法唯一对应/);
  }
  await assert.rejects(b.reconcile(own, () => ({ files })), /不一致/);
  await assert.rejects(submit(b), /不可重复提交/);
  assert.equal(calls, 1);
  assert.equal((await writeGuard('other', storage)).pending(), null);
});

test('缓存追加异常保留原回执；无法保存防重标记时不发送', async () => {
  const storage = session(), guard = await writeGuard('private-directory', storage);
  const receipt = { verified: true, record: 'new', files };
  const outcome = await guard.submit('apply', files, [], operationId => {
    receipt.operationId=operationId;
    storage.setItem = () => { throw Error('空间不足'); };
    return receipt;
  });
  assert.equal(outcome.receipt, receipt);
  assert.doesNotMatch(JSON.stringify([...storage.data]), /private/);
  assert.equal((await guard.reconcile([{...rows[0],operationId:receipt.operationId}], inverse)).record, receipt.record);
  guard.clear(outcome.id);
  await assert.rejects(guard.submit('apply', files, [], () => assert.fail('不得发送')), /空间不足/);
});

test('跨重启保留未核实写入；迁移同窗口标记、损坏或多个不明提交一律阻断',async()=>{
  const disk=session(),tab=session();let sends=0;
  const old=await writeGuard('isolated',tab);
  await assert.rejects(old.submit('apply',files,[],()=>{sends++;throw Error('lost')}));
  const original=old.pending();
  const reader=await writeGuard('isolated',disk,tab);assert.deepEqual(reader.pending(),original);assert.equal(tab.data.size,0);
  const reopened=await writeGuard('isolated',disk,session());
  await assert.rejects(reopened.submit('apply',files,[],()=>{sends++}),/不可重复/);assert.equal(sends,1);
  const [key]=disk.data.keys();tab.setItem(key,'corrupt');
  await assert.rejects(writeGuard('isolated',disk,tab),/不同来源/);assert.deepEqual(reopened.pending(),original);
  disk.setItem(key,'{}');assert.throws(()=>reopened.pending());
});
