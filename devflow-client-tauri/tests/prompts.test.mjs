import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, indexItems, revision } from '../src/lib/prompts.js';

test('normalize pins first, assigns order and timestamps', () => {
  const out = normalize([{ title: '普通', detail: '正文', order: 2 }, { title: '置顶', pinned: true, order: 5 }], new Map(), '2026-12-31T00:00:00Z');
  assert.equal(out.items[0].title, '置顶');
  assert.equal(out.items[0].order, 0);
  assert.equal(out.items[1].order, 1);
  assert.equal(out.items[0].createdAt, out.items[0].updatedAt);
  const edited = out.items.map(i => ({ ...i }));
  edited[0].detail = '升级步骤';
  const next = normalize(edited, indexItems(out.items), '2026-12-31T01:00:00Z');
  assert.equal(next.items[0].createdAt, out.items[0].createdAt);
  assert.equal(next.items[0].updatedAt, '2026-12-31T01:00:00Z');
  assert.notEqual(next.revision, out.revision);
});

test('normalize rejects unknown fields, duplicate ids and oversize', () => {
  assert.throws(() => normalize([{ title: 'a', evil: 1 }]), /未知字段/);
  assert.throws(() => normalize([{ id: 'p-1', title: 'a' }, { id: 'p-1', title: 'b' }]), /重复/);
  assert.throws(() => normalize([{ title: 'x'.repeat(201) }]), /长度/);
  assert.throws(() => normalize([{ title: '' }]), /不能为空/);
});
