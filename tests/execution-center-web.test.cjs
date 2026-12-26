'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname,'../skills/axns-devflow-ext-autopilot/references/model-page.html'),'utf8');
const source = html.split('<script>')[1].split('</script>')[0].replace('__EDITOR_TOKEN__','"test-token"');

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.dataset = {}; }
  set innerHTML(value) { throw Error('Unexpected HTML injection'); }
  set textContent(value) { this.children = [String(value)]; }
  get textContent() { return this.children.map(c=>c.textContent ?? c).join(' '); }
  setAttribute(key,value) { this[key]=value; }
  removeAttribute(key) { delete this[key]; }
  addEventListener(event,fn) { this.events[event]=fn; }
  replaceChildren(...nodes) { this.children=nodes; }
  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  descendants() { return [this,...this.children.flatMap(c=>c.descendants?.() || [])]; }
}

function page() {
  const fields = new Map(), calls = [];
  const get = id => { if(!fields.has(id)) fields.set(id,new Element('div')); return fields.get(id); };
  const document = {getElementById:get, createElement:tag=>new Element(tag),querySelector:get,querySelectorAll:()=>[],addEventListener(){}};
  const response = {ok:true,json:async()=>response.data};
  const context = vm.createContext({document,window:{scrollTo(){},addEventListener(){}},fetch:async(url,options)=>{calls.push({url,...options});return response;}});
  const run = code=>vm.runInContext(code,context);
  run(source.slice(0,source.lastIndexOf('load().catch')));
  return {get,run,calls,response,refresh:get('refreshExecution').events.click};
}

function fixture() {
  const item = {id:'I',title:'复核页面',status:'blocked',status_label:'受阻',owner:'窗口乙',blocker:'需要授权',acceptance:['显示列表'],depends_on:['A'],waiting_for:['B'],unverified_scope:['写操作'],
    evidence:[{assertion:'可见记录',at:'昨天',evidence_file:'report.md'}],history:[{at:'今天',result:'失效',assertion:'旧版本'}]};
  const summary = {total:null,completed:1,in_progress:2,review:1,paused:3,pending:4,blocked:1,progress_text:'进度未知'};
  return {version:1,updated_at:'今天',summary,warnings:['缺少清单'],next_action:'先核对范围',
    tasks:[{title:'项目一',task_id:'T',source:'active',owner:'窗口甲',stage:'验证',blockers:['等待登录'],next_action:'确认权限',summary,items:[item]}],
    tree:[{title:'阶段一',children:[{task_id:'T',title:'项目一',children:[{item_id:'I',title:item.title,children:[]}]}]}]};
}

test('execution navigation performs one authenticated read without loading or saving settings',async()=>{
  assert.ok(html.includes('data-view="execution"') && html.includes('value="execution"'));
  const {get,run,calls,response,refresh}=page();
  response.data=fixture();
  run("doc={draft:true};dirty=settingsDirty=dshDirty=true;showView('execution')");
  assert.match(get('executionStatus').textContent,/正在读取/);
  assert.equal(get('.workspace-toolbar').hidden,true);
  assert.equal(get('executionPanel').hidden,false);
  await refresh();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'/api/execution-center');
  assert.equal(calls[0].method,'GET');
  assert.equal(calls[0].headers['x-devflow-token'],'test-token');
  assert.equal(run('doc.draft && dirty && settingsDirty && dshDirty'),true);
  assert.equal(get('executionLayout').hidden,false);
  assert.match(get('executionOverview').textContent,/进度未知.*已暂停 3.*待复核 1.*缺少清单.*先核对范围/);
  run("doc=null;showView('diagnostics')");
  assert.equal(get('.workspace-toolbar').hidden,false);
  assert.equal(get('executionPanel').hidden,true);
});

test('nested item selection shows evidence, dependencies, history and fresh text without parsing markup',async()=>{
  const {get,response,refresh}=page();
  response.data=fixture();
  await refresh();
  const tree=get('executionTree'), detail=get('executionDetail');
  assert.equal(tree.descendants().filter(n=>n.tag==='details').length,2);
  tree.descendants().find(n=>n.tag==='button' && n.textContent.includes('复核页面')).events.click();
  for(const text of ['窗口甲','窗口乙','等待登录','确认权限','需要授权','显示列表','依赖项 A','正在等待 B','写操作','可见记录','report.md','失效','旧版本']) assert.ok(detail.textContent.includes(text),text);
  const unsafe='<img src=x onerror=alert(1)>';
  response.data.tasks[0].items[0].history[0].assertion=unsafe;
  await refresh();
  assert.ok(detail.textContent.includes(unsafe));
  assert.ok(!detail.textContent.includes('旧版本'));
});

test('empty, failed and retried requests never present stale progress as current',async()=>{
  const {get,response,refresh}=page();
  response.data=fixture();
  await refresh();
  response.ok=false;response.data={error:'private'};
  await refresh();
  assert.match(get('executionStatus').textContent,/读取执行进度失败/);
  assert.equal(get('executionLayout').hidden,true);
  assert.equal(get('executionOverview').textContent,'');
  response.ok=true;response.data={version:1,tasks:[],warnings:[]};
  await refresh();
  assert.match(get('executionStatus').textContent,/暂无执行清单/);
  response.data.warnings.push('未关联项目');
  await refresh();
  assert.match(get('executionStatus').textContent,/无法确认/);
  assert.match(get('executionOverview').textContent,/未关联项目/);
  response.data=fixture();response.data.tree=[];
  await refresh();
  assert.equal(get('executionLayout').hidden,false);
  assert.match(get('executionTree').textContent,/复核页面/);
});
