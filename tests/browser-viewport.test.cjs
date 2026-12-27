'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const lib = require('../skills/dsh-browser-execution/viewport.cjs');
const { serve } = require('../skills/dsh-browser-execution/calibration.cjs');
const script = require.resolve('../skills/dsh-browser-execution/viewport.cjs');
function fixture(t) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'viewport project '));
  const file = path.join(project, 'browser-settings.json');
  t.after(() => { assert.equal(path.dirname(project), os.tmpdir()); fs.rmSync(project,{recursive:true,force:true}); });
  function cli(...args) {
    return spawnSync(process.execPath,[script,...args],{encoding:'utf8',env:{...process.env,DEVFLOW_VIEWPORT_FILE:file}});
  }
  function read(...args) { const r=cli(...args); assert.equal(r.status,0,r.stderr); return JSON.parse(r.stdout); }
  return { file, project, cli, read };
}
test('defaults and matrix are read-only, temporary selection does not persist', t => {
  const {file,cli,read}=fixture(t);
  assert.deepEqual(read('plan').targets.map(p=>[p.width,p.height]), [[1920,1080]]);
  assert.equal(read('plan','--matrix').targets.length,3);
  assert.equal(read('plan','--width','390','--height','844').targets[0].width,390);
  assert.equal(cli('plan','--width','300').status,1);
  assert.equal(cli('plan','--preset','missing').status,1);
  assert.equal(fs.existsSync(file),false);
});
test('host, project, active profile, scene and task resolve in order and honor revisions', t => {
  const {project,file,cli,read}=fixture(t);
  const {settings,host,revision}=read('settings');
  const ctx = {host,project,profile:'test-profile',scene:'browser_operation'};
  for (const [scope,preset] of [['host','laptop'],['project','office'],['profile','tablet'],['scene','phone']]) {
    settings.overrides.push({scope,key:ctx[scope],preset});
    assert.equal(lib.resolve(settings,ctx).preset.id,preset);
  }
  const payload=JSON.stringify({revision,settings}); const result=read('save','--payload',payload);
  assert.equal(cli('save','--payload',payload).status,2);
  read('bind','--project',project,'--profile',ctx.profile);
  assert.equal(read('plan','--project',project,'--scene','other').source,'profile');
  assert.equal(read('plan','--project',project).source,'scene');
  assert.equal(read('plan','--project',project,'--preset','android').source,'task');
  settings.enabled=false;read('save','--payload',JSON.stringify({revision:result.revision,settings}));
  assert.equal(read('serve').enabled,false);
  const bytes=fs.readFileSync(file);settings.presets[0].width=0;
  assert.equal(cli('save','--payload',JSON.stringify({revision:read('settings').revision,settings})).status,1);
  assert.deepEqual(fs.readFileSync(file),bytes);
});
test('invalid override, dangling presets, duplicate IDs and unknown fields are rejected', () => {
  for (const change of [s=>s.presets.push(s.presets[0]),s=>s.matrix.push('missing'),s=>s.defaultPreset='absent',
    s=>s.overrides.push({scope:'project',key:'../a',preset:'desktop'}),s=>s.presets[0].height=12.2,s=>s.file='outside']) {
    const s=lib.defaults();change(s);assert.throws(()=>lib.validate(s));
  }
});
test('loopback only, random launch path, no target redirect, raw dimensions and safe calibration', async t => {
  const selected=lib.defaults().presets[0]; selected.name='<script>forbidden()</script>';
  const entry=await serve({targets:[selected]});
  t.after(()=>{entry.server.closeAllConnections();entry.server.close();});
  assert.equal(new URL(entry.launcher).hostname,'127.0.0.1');
  assert.equal((await fetch(new URL('/',entry.launcher))).status,404);
  assert.equal((await fetch(entry.launcher+'/7')).status,404);
  assert.equal((await fetch(entry.launcher,{method:'POST'})).status,404);
  const response=await fetch(entry.launcher+'/0'); const page=await response.text();
  assert.equal(response.status,200); assert.match(page,/window[.]resizeTo/); assert.match(page,/1920,1080/);
  assert.doesNotMatch(page,/forbidden/); assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});
test('profile binding accepts versioned host/project names, not invalid dates or paths',t=>{
  const {read,cli,project}=fixture(t);
  const key='office+demo+20261227+0001';
  read('bind','--project',project,'--profile',key);
  assert.equal(read('settings','--project',project).profile,key);
  for(const bad of ['office+demo+20260230+0001','office+demo+20261227+0000','../a+b+20261227+0001']) assert.equal(cli('bind','--project',project,'--profile',bad).status,1);
});
test('project portable settings are effective for plans, not copied into local settings', t=>{
  const {project,read,file,cli}=fixture(t);
  const {saveEnvironment}=require('../skills/axns-devflow/scripts/lib/portable-environment.cjs');
  const browser={...lib.defaults(),defaultPreset:'office',matrix:['phone'],overrides:[{scope:'scene',key:'review',preset:'laptop'}]};
  saveEnvironment(project,{version:1,browser,dsh:{defaultEnabled:false}},'missing');
  const plan=(...args)=>read('plan','--project',project,...args);
  assert.equal(plan().source,'project'); assert.equal(plan().targets[0].width,1440);
  assert.equal(plan('--scene','review').targets[0].width,1366);assert.equal(plan('--matrix').targets[0].width,390);
  assert.equal(plan('--preset','desktop').targets[0].width,1920);
  assert.equal(read('settings','--project',project).settings.defaultPreset,'desktop');assert.equal(fs.existsSync(file),false);
  fs.writeFileSync(path.join(project,'.devflow','environment.json'),'{"version":1,"dsh":{"token":true}}');
  assert.notEqual(cli('plan','--project',project).status,0);
});
