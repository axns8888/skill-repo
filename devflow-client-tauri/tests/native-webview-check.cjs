'use strict';
// Builds only a temporary test crate. The production executable includes neither a test command nor this page script.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const cwd=path.resolve(__dirname,'..'), pkg=fs.realpathSync(process.argv[2]);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'devflow-webview-')),src=path.join(temp,'src-tauri'),app=path.join(temp,'portable'),project=path.join(temp,'项目甲');
const restartProject=path.join(temp,'重启样本'), broken=path.join(temp,'损坏样本');
const shortOrder={id:'native-filter-check',goal:'核查隔离样本筛选',accept:'筛选后只显示匹配样本',negative:'普通账号拒绝越权且原记录未改变'};
const read=f=>fs.readFileSync(f,'utf8'), write=(f,s)=>fs.writeFileSync(f,s,{flag:'wx'});
const manifest=JSON.parse(read(path.join(pkg,'devflow-portable.json')));assert.equal(manifest.version,require('../package.json').version);
for(const dir of [src,app,project,restartProject,broken])fs.mkdirSync(dir);
for(const file of Object.keys(manifest.files)){
  if(file==='DevFlow.exe')continue;
  assert(!file.includes('..')&&!path.isAbsolute(file)&&!file.includes(':'));
  const input=path.join(pkg,file),out=path.join(app,file);
  assert.equal(createHash('sha256').update(fs.readFileSync(input)).digest('hex'),manifest.files[file]);
  fs.mkdirSync(path.dirname(out),{recursive:true});fs.copyFileSync(input,out);
}
fs.copyFileSync(path.join(pkg,'devflow-portable.json'),path.join(app,'devflow-portable.json'));
for(const name of ['build.rs','Cargo.lock','icons','capabilities','src'])fs.cpSync(path.join(cwd,'src-tauri',name),path.join(src,name),{recursive:true,filter:f=>f!==path.join(cwd,'src-tauri','src','lib.rs')});
write(path.join(src,'Cargo.toml'),read(path.join(cwd,'src-tauri/Cargo.toml'))+'\n[[bin]]\nname="devflow-acceptance"\npath="src/main.rs"\n');
const cfg=JSON.parse(read(path.join(cwd,'src-tauri','tauri.conf.json')));
cfg.identifier='com.devflow.check'+Date.now();Object.assign(cfg.app.windows[0],{visible:false,focus:false,skipTaskbar:true});
write(path.join(src,'tauri.conf.json'),JSON.stringify(cfg));
function replaceOnce(text,needle,replacement){
  assert.equal(text.split(needle).length,2,`临时程序注入点已变化：${needle}`);
  return text.replace(needle,()=>replacement);
}
let code=read(path.join(cwd,'src-tauri','src','lib.rs'));
code=replaceOnce(code,'pub fn run() {',[
  'fn acceptance_path(name: &str) -> std::path::PathBuf {',
  '  std::env::current_exe().unwrap().parent().unwrap().join(name)',
  '}',
  'fn acceptance_phase() -> String { std::env::var("DEVFLOW_ACCEPTANCE_PHASE").unwrap() }',
  '#[tauri::command]',
  'fn acceptance_state() -> Value {',
  '  serde_json::json!({"phase":acceptance_phase(),"pid":std::process::id(),"nativeCompleted":acceptance_path("interrupted-write.json").is_file()})',
  '}',
  'fn acceptance_log(payload: &Value) -> Result<(), String> {',
  '  use std::io::Write;',
  '  static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());',
  '  let _locked = LOCK.lock().map_err(|e| e.to_string())?;',
  '  let mut audit = std::fs::OpenOptions::new().create(true).append(true)',
  '    .open(acceptance_path(&format!("{}-calls.jsonl",acceptance_phase()))).map_err(|e| e.to_string())?;',
  '  let item = serde_json::json!({"action":payload["action"],"operationId":payload["operationId"],"record":payload["record"]});',
  '  writeln!(audit, "{}",item).map_err(|e| e.to_string())',
  '}',
  '#[tauri::command]',
  'fn acceptance_done(app: tauri::AppHandle, value: serde_json::Value){',
  '  std::fs::write(acceptance_path(&format!("{}-report.json",acceptance_phase())),serde_json::to_vec(&value).unwrap()).unwrap();',
  '  app.exit(0);',
  '}',
  'pub fn run() {'
].join('\n'));
code=replaceOnce(code,'service_info, config_load,','acceptance_done, acceptance_state, service_info, config_load,');
// Keep the real deployment path and drop only the response from the one designated request.
code=replaceOnce(code,'  portable::deploy(&app, payload).await',[
  '  let observed = payload["project"].as_str() == Some(std::env::var("DEVFLOW_ACCEPTANCE_PROJECT").unwrap().as_str());',
  '  if observed { acceptance_log(&payload)?; }',
  '  if observed && acceptance_phase()=="initial" && payload["action"]=="apply" {',
  '    let operation_id = payload["operationId"].clone();',
  '    let result = portable::deploy(&app, payload).await?;',
  '    let dest = acceptance_path("interrupted-write.json");',
  '    let tmp = dest.with_extension("tmp");',
  '    let proof = serde_json::json!({"operationId":operation_id,"receipt":result});',
  '    std::fs::write(&tmp,serde_json::to_vec(&proof).unwrap()).map_err(|e| e.to_string())?;',
  '    std::fs::rename(tmp,dest).map_err(|e| e.to_string())?;',
  '    return std::future::pending().await;',
  '  }',
  '  portable::deploy(&app, payload).await',
].join('\n'));
write(path.join(src,'src','lib.rs'),code);
fs.cpSync(path.join(cwd,'dist'),path.join(temp,'dist'),{recursive:true,filter:f=>f!==path.join(cwd,'dist','index.html')});
write(path.join(temp,'dist','index.html'),read(path.join(cwd,'dist','index.html')).replace('</body>','<script type="module" src="/acceptance.js"></script></body>'));
write(path.join(broken,'model-routing.json'),'{invalid-json');
const test=read(path.join(__dirname,'native-webview-steps.js')).replace('TEST_PROJECT',()=>JSON.stringify(project))
  .replace('DAMAGED_PROJECT',()=>JSON.stringify(broken)).replace('RESTART_PROJECT',()=>JSON.stringify(restartProject))
  .replace('SHORT_ORDER_FIXTURE',()=>JSON.stringify(shortOrder));
write(path.join(temp,'dist','acceptance.js'),test);
console.log('验收目录',temp);
const build=cp.spawnSync('cargo',['build','--bin','devflow-acceptance','--release','--offline','--locked','--manifest-path',path.join(src,'Cargo.toml'),'--features','tauri/custom-protocol'],{cwd,stdio:'inherit',windowsHide:true});assert.equal(build.status,0);
const exe=path.join(app,'DevFlow-test.exe');fs.copyFileSync(path.join(process.env.CARGO_TARGET_DIR,'release/devflow-acceptance.exe'),exe);
const env={...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(temp,'Webview'),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--disable-background-timer-throttling --disable-renderer-backgrounding',
  DSH_HOME:path.join(temp,'host'),USERPROFILE:path.join(temp,'host'),APPDATA:path.join(temp,'host/AppData/Roaming'),
  LOCALAPPDATA:path.join(temp,'host/AppData/Local'),DEVFLOW_ACCEPTANCE_PROJECT:restartProject};
function runStage(phase){
  // spawnSync waits for the real executable to exit; do not overlap WebView profile owners.
  const run=cp.spawnSync(exe,[],{cwd:app,windowsHide:true,timeout:105000,env:{...env,DEVFLOW_ACCEPTANCE_PHASE:phase}});
  assert.ifError(run.error);assert.equal(run.status,0,phase);
  const receipt=JSON.parse(read(path.join(app,phase+'-report.json')));
  console.log(JSON.stringify(receipt));assert.equal(receipt.status,'passed',phase);
  assert.equal(receipt.phase,phase);assert.equal(receipt.pid,run.pid);
  return receipt;
}
function calls(phase){return read(path.join(app,phase+'-calls.jsonl')).trim().split('\n').map(line=>JSON.parse(line));}
function snapshot(dir){
  return fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(item=>item.isFile()).map(item=>{
    const file=path.join(item.parentPath,item.name);
    return [path.relative(dir,file),createHash('sha256').update(fs.readFileSync(file)).digest('hex'),fs.statSync(file,{bigint:true}).mtimeNs];
  }).sort(([left],[right])=>left.localeCompare(right));
}
const first=runStage('initial');
const lost=JSON.parse(read(path.join(app,'interrupted-write.json')));
assert.equal(lost.receipt.verified,true);assert.match(lost.receipt.record,/^[0-9a-f]{64}$/);
assert.equal(first.pending.id,lost.operationId);assert.equal(lost.receipt.operationId,lost.operationId);
assert.equal(first.pending.kind,'apply');assert.deepEqual(first.pending.before,[]);assert(!Object.hasOwn(first.pending,'record'));
const writes=calls('initial').filter(x=>['apply','rollback','repairApply'].includes(x.action));
assert.deepEqual(writes,
  [{action:'apply',operationId:lost.operationId,record:null}]);
const home=path.join(app,'data/deployments');
const recordFile=lost.receipt.record+'.json';
const locations=fs.readdirSync(home,{recursive:true}).filter(n=>path.basename(n)===recordFile);
assert.equal(locations.length,1);
const recordDir=path.dirname(path.join(home,locations[0]));
const projectRecords=()=>fs.readdirSync(recordDir).filter(n=>/^[0-9a-f]{64}\.json$/.test(n));
assert.deepEqual(projectRecords(),[recordFile]);
const stored=JSON.parse(read(path.join(recordDir,recordFile)));
assert.equal(stored.kind,'apply');assert.equal(stored.operationId,lost.operationId);
assert.equal(JSON.parse(read(path.join(restartProject,'_plan/autopilot.json'))).execution.enabled,false);
assert(fs.existsSync(path.join(restartProject,'_plan/model-routing.json')));
const before=[snapshot(restartProject),snapshot(home)];
const resumed=runStage('resumed');
assert.notEqual(resumed.pid,first.pid);assert.deepEqual(resumed.pending,first.pending);
assert.equal(resumed.record,lost.receipt.record);
const restartedCalls=calls('resumed');
const writeAfterRestart=restartedCalls.filter(x=>!['inspect','readProject','history','verifyProject','repairList','rollbackPreview','preview'].includes(x.action));
assert.deepEqual(writeAfterRestart,[],
  '重启后不应发出任何写入操作');
assert.deepEqual(restartedCalls.filter(x=>x.action==='preview'||x.action==='rollbackPreview'),[
  {action:'rollbackPreview',operationId:lost.operationId,record:lost.receipt.record},
  {action:'rollbackPreview',operationId:lost.operationId,record:lost.receipt.record},
  // 确认框打开期间也可能发生外部变更，解除保护前须再只读复核同一事务。
  {action:'rollbackPreview',operationId:lost.operationId,record:lost.receipt.record},
  {action:'preview',operationId:null,record:null},
  {action:'rollbackPreview',operationId:null,record:lost.receipt.record},
]);
assert.deepEqual([snapshot(restartProject),snapshot(home)],before,'只读核对和后续预览不得改写项目或新增历史记录');
assert.deepEqual(projectRecords(),[recordFile]);
assert(!fs.existsSync(path.join(project,'.devflow','environment.json')));
assert.deepEqual(JSON.parse(read(path.join(broken,'model-routing.json'))),JSON.parse(read(path.join(app,'data/baseline.json'))));
assert.deepEqual(fs.readdirSync(broken),['model-routing.json']);
const workOrders=fs.readdirSync(home,{recursive:true}).filter(n=>path.basename(path.dirname(n))==='work-orders'&&/^unit-[0-9a-f]{64}\.json$/.test(path.basename(n)));
assert.equal(workOrders.length,1);
const exported=JSON.parse(read(path.join(home,workOrders[0])));
assert.equal(exported.id,shortOrder.id);assert.equal(exported.goal,shortOrder.goal);
assert.deepEqual(exported.launch,{scenario:'quick_fix'});assert.deepEqual(exported.write_scope,[]);
assert.deepEqual(exported.done_when.slice(0,2),[shortOrder.accept,shortOrder.negative]);
assert(!fs.readdirSync(project,{recursive:true}).some(n=>path.basename(n)===path.basename(workOrders[0])));
const backups=fs.readdirSync(home,{recursive:true}).filter(n=>/repair-.+\.bak$/.test(n));
assert.equal(backups.length,1);assert.equal(read(path.join(home,backups[0])),'{invalid-json');
assert.equal(JSON.parse(read(path.join(project,'_plan/autopilot.json'))).execution.enabled,false);
assert.equal(fs.readdirSync(path.join(app,'data')).filter(f=>f.startsWith('project-binding-')).length,0);
console.log(JSON.stringify({restart:{firstPid:first.pid,resumedPid:resumed.pid,record:resumed.record,
  operationId:lost.operationId,writes:writes.length,restartedWrites:writeAfterRestart.length,history:projectRecords().length}}));
