'use strict';
// Builds only a temporary test crate. The production executable includes neither a test command nor this page script.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const cwd=path.resolve(__dirname,'..'), pkg=fs.realpathSync(process.argv[2]);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'devflow-webview-')),src=path.join(temp,'src-tauri'),app=path.join(temp,'portable'),project=path.join(temp,'项目甲');
const read=f=>fs.readFileSync(f,'utf8'), write=(f,s)=>fs.writeFileSync(f,s,{flag:'wx'});
const manifest=JSON.parse(read(path.join(pkg,'devflow-portable.json')));assert.equal(manifest.version,'0.2.2');
fs.mkdirSync(src);fs.mkdirSync(app);fs.mkdirSync(project);
for(const file of Object.keys(manifest.files)){
  if(file==='DevFlow.exe')continue;
  assert(!file.includes('..')&&!path.isAbsolute(file)&&!file.includes(':'));
  const input=path.join(pkg,file),out=path.join(app,file);
  assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(input)).digest('hex'),manifest.files[file]);
  fs.mkdirSync(path.dirname(out),{recursive:true});fs.copyFileSync(input,out);
}
fs.copyFileSync(path.join(pkg,'devflow-portable.json'),path.join(app,'devflow-portable.json'));
for(const name of ['build.rs','Cargo.lock','icons','capabilities','src'])fs.cpSync(path.join(cwd,'src-tauri',name),path.join(src,name),{recursive:true,filter:f=>f!==path.join(cwd,'src-tauri','src','lib.rs')});
write(path.join(src,'Cargo.toml'),read(path.join(cwd,'src-tauri/Cargo.toml'))+'\n[[bin]]\nname="devflow-acceptance"\npath="src/main.rs"\n');
const cfg=JSON.parse(read(path.join(cwd,'src-tauri','tauri.conf.json')));
cfg.identifier='com.devflow.check'+Date.now();Object.assign(cfg.app.windows[0],{visible:false,focus:false,skipTaskbar:true});
write(path.join(src,'tauri.conf.json'),JSON.stringify(cfg));
const code=read(path.join(cwd,'src-tauri','src','lib.rs')).replace('pub fn run() {',[
  '#[tauri::command]',
  'fn acceptance_done(app: tauri::AppHandle, value: serde_json::Value){',
  '  let dir = std::env::current_exe().unwrap();',
  '  std::fs::write(dir.parent().unwrap().join("ui-report.json"),serde_json::to_vec(&value).unwrap()).unwrap();',
  '  app.exit(0);',
  '}',
  'pub fn run() {'
].join('\n')).replace('service_info, config_load,','acceptance_done, service_info, config_load,');
write(path.join(src,'src','lib.rs'),code);
fs.cpSync(path.join(cwd,'dist'),path.join(temp,'dist'),{recursive:true,filter:f=>f!==path.join(cwd,'dist','index.html')});
write(path.join(temp,'dist','index.html'),read(path.join(cwd,'dist','index.html')).replace('</body>','<script type="module" src="/acceptance.js"></script></body>'));
const test=read(path.join(__dirname,'native-webview-steps.js')).replace('TEST_PROJECT',JSON.stringify(project));
write(path.join(temp,'dist','acceptance.js'),test);
console.log('验收目录',temp);
const build=cp.spawnSync('cargo',['build','--bin','devflow-acceptance','--release','--offline','--locked','--manifest-path',path.join(src,'Cargo.toml'),'--features','tauri/custom-protocol'],{cwd,stdio:'inherit',windowsHide:true});assert.equal(build.status,0);
const exe=path.join(app,'DevFlow-test.exe');fs.copyFileSync(path.join(process.env.CARGO_TARGET_DIR,'release/devflow-acceptance.exe'),exe);
const run=cp.spawnSync(exe,[],{cwd:app,windowsHide:true,timeout:105000,env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(temp,'Webview'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--disable-background-timer-throttling --disable-renderer-backgrounding',DSH_HOME:path.join(temp,'host'),USERPROFILE:path.join(temp,'host'),APPDATA:path.join(temp,'host/AppData/Roaming'),LOCALAPPDATA:path.join(temp,'host/AppData/Local')}});
assert.ifError(run.error);assert.equal(run.status,0);
const receipt=JSON.parse(read(path.join(app,'ui-report.json')));console.log(JSON.stringify(receipt));assert.equal(receipt.status,'passed');
assert(!fs.existsSync(path.join(project,'.devflow','environment.json')));
assert.equal(JSON.parse(read(path.join(project,'_plan/autopilot.json'))).execution.enabled,false);
assert.equal(fs.readdirSync(path.join(app,'data')).filter(f=>f.startsWith('project-binding-')).length,0);
