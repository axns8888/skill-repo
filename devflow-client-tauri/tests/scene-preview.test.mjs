import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createServer} from 'node:http';
import {deploy} from '../scripts/lib/deployment.cjs';
import {run} from '../scripts/lib/verification-entry.cjs';
import catalog from '../../skills/axns-devflow-ext-autopilot/scripts/lib/model-config.cjs';
import {sceneIds} from '../../skills/axns-devflow/scripts/lib/scene-guide.cjs';
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'df-scene-')), project=path.join(root,'project');
  const prev=process.env.DEVFLOW_DEPLOY_HOME;process.env.DEVFLOW_DEPLOY_HOME=path.join(root,'backup');
  t.after(()=>{if(prev===undefined)delete process.env.DEVFLOW_DEPLOY_HOME;else process.env.DEVFLOW_DEPLOY_HOME=prev;assert.equal(path.dirname(root),os.tmpdir());fs.rmSync(root,{recursive:true,force:true})});
  fs.mkdirSync(project);const config=JSON.parse(fs.readFileSync(new URL('../../skills/axns-devflow/assets/model-routing.personal.json',import.meta.url),'utf8'));
  const save=(name,data)=>fs.writeFileSync(path.join(project,name),JSON.stringify(data));
  const active=config.active_preset;config.scenarios.custom_audit={label:'自定义核对',description:'保留用户定义'};
  config.presets.compare_test={label:'验收对照',description:'同场景使用另一启用模型',default:{tier:Object.keys(config.models).find(id=>config.models[id].enabled && config.models[id].executor==='dsh' && id!==config.presets[active].default.tier)}};
  const input={project,config,options:{initialize:true,associate:true,branch:'main',worktree:false,autopilot:true,execution:false}};
  const plan=deploy({action:'preview',...input});deploy({action:'apply',...input,confirm:true,revision:plan.revision});
  const state=()=>deploy({action:'readProject',project});
  const simulate=(scene,extra={})=>run({action:'previewScene',project,scene,preset:active,sensitive:false,baseRevision:state().projectRevision,...extra});
  return {project,state,simulate,save,config};
}
test('原有19种场景和自定义场景只读试算，不更换项目预设或生成派发记录',async t=>{
  const {state,simulate,config,project}=fixture(t),before=state();assert.equal(sceneIds.length,19);
  for(const scene of Object.keys(config.scenarios)){
    const view=await simulate(scene);assert.equal(view.available,true,scene);
    const expected=catalog.preview(config,config.active_preset,scene);
    if(scene!=='browser_operation'||config.scenarios[scene].browser?.mode==='subagent')assert(view.resource.includes(expected.route.model));
    assert(view.stop&&view.read&&view.evidence&&view.action);
  }
  const normal=await simulate('quick_fix'),other=await simulate('quick_fix',{preset:'compare_test'});
  assert.notEqual(normal.resource,other.resource);assert.equal(normal.evidence,other.evidence);assert.match(other.source,/未切换/);
  assert.match((await simulate('custom_audit')).read,/自定义/);
  await assert.rejects(simulate('missing'),/场景未登记/);await assert.rejects(simulate('quick_fix',{confirm:true}),/参数/);
  await assert.rejects(simulate('quick_fix',{baseRevision:'a'.repeat(64)}),/已变化/);
  assert.deepEqual(state(),before);assert.equal(fs.existsSync(path.join(project,'_plan/autopilot')),false);
});
test('同模型不等于同验收：普通用户越权可推翻管理员成功，保留清单及人工验收',async t=>{
  const {save,simulate}=fixture(t);
  save('_plan/prompts/acceptance.json',{version:1,human_acceptance:{enabled:true,blocking:true}});
  save('_plan/autopilot.json',{version:1,execution:{enabled:false,adapter:'session',require_progress_manifest:true}});
  const small=await simulate('quick_fix'),sensitive=await simulate('quick_fix',{sensitive:true});
  assert.equal(sensitive.resource,small.resource);assert.match(small.action,/原输入/);assert.match(sensitive.evidence,/普通账号被拒/);
  assert.match(small.guard,/清单/);assert.match(small.guard,/人工验收/);assert.match(sensitive.stop,/未验/);
  // 固定测试身份只存在于回环样例，不测试或更改用户的实际认证服务。
  const sample=async allow=>{
    const service=createServer((req,res)=>{const key=req.headers['x-test-session'];const role=new Map([['a','admin'],['b','member']]).get(key);
      if(!role)return res.writeHead(401).end();if(!allow(role))return res.writeHead(403).end();res.end('fixture')});
    await new Promise((ok,fail)=>service.on('error',fail).listen(0,'127.0.0.1',ok));
    try{return await Promise.all(['a','b','missing'].map(async k=>{const r=await fetch('http://127.0.0.1:'+service.address().port+'/restricted',{headers:{'x-test-session':k}});await r.text();return r.status}))}
    finally{service.closeAllConnections();service.close()}
  };
  assert.deepEqual(await sample(role=>!!role),[200,200,401]);assert.deepEqual(await sample(role=>role==='admin'),[200,403,401]);
});