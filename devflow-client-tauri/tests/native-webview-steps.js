// Compiled into the disposable integration test only. No keyboard, desktop input, external browser or live project.
const target=TEST_PROJECT, restartTarget=RESTART_PROJECT, invoke=window.__TAURI_INTERNALS__.invoke, steps=[];
const shortOrder=SHORT_ORDER_FIXTURE;
const text=()=>document.body.innerText.replace(/\s+/g,' ');
const has=s=>text().includes(s);
const labeledButtons=label=>[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()===label);
const findButton=label=>labeledButtons(label)[0];
const button=label=>labeledButtons(label).find(b=>!b.disabled);
let at='启动';
async function until(label,test){
  at=label;const end=performance.now()+13500;
  while(!await test()){if(performance.now()>end)throw Error('timeout');await new Promise(r=>setTimeout(r,80));}
}
async function act(label){await until(label,()=>button(label));button(label).click();steps.push(label);}
async function go(route,ready){location.hash='#/'+route;await until(route,ready);}
async function option(label,name){
  const el=document.querySelector('input[aria-label="'+label+'"]');if(!el)throw Error(label);
  el.closest('.el-select__wrapper').click();
  const find=()=>[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.offsetWidth && e.textContent.trim().startsWith(name));
  await until(name,find);find().click();steps.push(label+'：'+name);
}
const state=()=>invoke('acceptance_state');
function pendingMark(){
  const keys=Object.keys(localStorage).filter(k=>k.startsWith('devflow:deploy:pending:'));
  if(keys.length>1)throw Error('临时样本出现多个防重标记');
  return keys.length?JSON.parse(localStorage.getItem(keys[0])):null;
}
const setDirectory=project=>{
  const input=document.querySelector('#local-project');
  input.value=project;input.dispatchEvent(new Event('input',{bubbles:true}));
};
async function exportShortOrder(){
  const read=action=>invoke('project_deployment',{payload:{action,project:target}});
  const before=await read('readProject');
  const history=JSON.stringify((await read('history')).records);
  await act('生成短工单');
  const fields={'短单编号':shortOrder.id,'本次目标':shortOrder.goal,'可验证的完成条件':shortOrder.accept};
  const fill=(label,value)=>{
    const input=document.querySelector(`.draft-shell input[aria-label="${label}"]`);
    if(!input)throw Error(`短单表单缺少${label}`);
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
  };
  await until('高风险短单表单',()=>has('风险反例（必填）')&&findButton('校验短工单'));
  for(const [label,value] of Object.entries(fields))fill(label,value);
  await Promise.resolve();
  if(button('校验短工单') || button('导出到本机'))throw Error('高风险短单缺少反例不应放行');
  fill('风险反例',shortOrder.negative);
  await act('校验短工单');
  await until('校验后仅生成短单预览',()=>document.querySelector('.draft-shell pre')?.textContent.includes(shortOrder.id)&&button('导出到本机'));
  const draft=JSON.parse(document.querySelector('.draft-shell pre').textContent);
  if(draft.launch.scenario!=='quick_fix' || !draft.done_when.includes(shortOrder.negative) || has('尚未登记或派发。'))throw Error('短单草稿内容错误或未经确认已导出');
  await act('导出到本机');await act('确认导出');
  await until('原生短工单导出完成',()=>has('已导出')&&has('尚未登记或派发'));
  await act('关闭');await until('短工单表单已关闭',()=>!has('场景短工单草案'));
  if((await read('readProject')).projectRevision!==before.projectRevision || JSON.stringify((await read('history')).records)!==history){
    throw Error('短工单导出不应修改项目或部署历史');
  }
  steps.push('高风险短单填反例并确认导出，不登记、不派发、不写项目');
}
async function loseResponse(){
  setDirectory(restartTarget);
  await act('读取目录');await act('绑定当前目录');await until('绑定重启样本',()=>has('已绑定：')&&has(restartTarget));
  if(pendingMark()!==null)throw Error('必须从空白防重状态开始');
  await act('新项目快速接入');await act('预览部署变更');await act('确认写入项目并验证');
  await until('原生写入完成，页面响应仍被挂起',async()=>(await state()).nativeCompleted);
  const pending=pendingMark();
  if(!pending || pending.kind!=='apply' || pending.record!==undefined || !has('写入并核验中…') || has('已写入，文件核验通过')){
    throw Error('前端不应收到写入回执或解除标记');
  }
  steps.push('原生完成写入，页面未收到响应即关闭程序');
  return {pending};
}
function attemptBlockedPreviews(){
  for(const label of ['预览部署变更','预览回滚']){
    const control=findButton(label);
    if(!control?.disabled)throw Error(label+' 未受防重状态阻止');
    control.click();
  }
  if(findButton('确认写入项目并验证') || findButton('确认回滚并验证'))throw Error('阻断期间不应展示可提交的预览');
}
async function recoverAfterRestart(){
  const pending=pendingMark();
  if(!pending || pending.record!==undefined || sessionStorage.getItem('native-check-reload')!==null){
    throw Error('新进程未从持久存储恢复无回执标记，或仍在旧窗口');
  }
  await go('deploy',()=>has('已绑定：') && has(restartTarget) && button('重读目录并核对原记录'));
  if(!has('上次写入尚未核对') || !has('不可直接重发'))throw Error('未显示不能重发的保护提示');
  attemptBlockedPreviews();steps.push('新进程恢复标记并拒绝部署和回滚预览');
  const records=[...document.querySelectorAll('.deploy .record code')].map(el=>el.textContent.trim());
  if(records.length!==1 || !/^[0-9a-f]{64}$/.test(records[0]))throw Error('恢复前必须只有一条原操作记录');
  const [record]=records;
  await act('重读目录并核对原记录');await until('只读核对返回原记录',()=>button('已核实，恢复预览'));
  if(pendingMark()?.id!==pending.id || !has(`核对了记录 ${record} 和文件现状`))throw Error('只读核对未绑定原记录或提前解锁');
  await act('仍不确定');
  await until('取消核对后仍保持锁定',()=>!button('已核实，恢复预览') && button('重读目录并核对原记录'));
  if(pendingMark()?.id!==pending.id || !has('不可直接重发'))throw Error('未确认不能清除标记');
  attemptBlockedPreviews();steps.push('只读核对及取消确认均不可解除保护');
  await act('重读目录并核对原记录');await act('已核实，恢复预览');
  await until('人工确认只解除保护',()=>has('已人工确认；后续变更须重新预览') && button('预览部署变更') && !pendingMark());
  if(has('不可直接重发') || findButton('确认写入项目并验证') || findButton('确认回滚并验证'))throw Error('不能自动恢复旧确认或重发');
  await act('预览部署变更');await act('取消预览');
  await act('预览回滚');await until('确认后可重新生成回滚预览',()=>button('确认回滚并验证'));await act('取消预览');
  await act('解除绑定');await until('重启样本已解除绑定',()=>has('未绑定。'));
  steps.push('人工确认后只恢复新预览，不自动提交');
  return {pending,record};
}
async function runInitial(){
  const selector='input[aria-label="搜索方案"]';
  if(!sessionStorage.getItem('native-check-reload')){
    await until('初始化模型',()=>has('已保存') && document.querySelector('.overview-home'));
    await go('profiles',()=>document.querySelector(selector));
    const search=document.querySelector(selector);
    search.value='筛选-023';search.dispatchEvent(new Event('input',{bubbles:true}));
    await go('diagnostics',()=>document.querySelector('.overview-home'));
    await go('profiles',()=>document.querySelector(selector));
    if(document.querySelector(selector).value!=='筛选-023')throw Error('重入后筛选条件丢失');
    sessionStorage.setItem('native-check-reload','1');location.reload();return new Promise(()=>{});
  }
  await until('同窗口刷新',()=>has('已保存') && document.querySelector(selector));
  if(document.querySelector(selector).value!=='筛选-023')throw Error('刷新后筛选条件丢失');
  steps.push('重入保留筛选条件','整页刷新后复核原输入');await act('重置');
  await until('重置清空筛选',()=>document.querySelector(selector).value==='');
  await go('advanced',()=>button('升级提示词'));await act('升级提示词');
  await until('提示词只读',()=>document.querySelector('textarea[aria-label="项目升级提示词原文"]')?.readOnly);await act('关闭');
  await until('关闭提示词',()=>!has('项目升级提示词'));await act('检查模板更新');
  await until('模板来源摘要',()=>has('模板差异') && has('内容摘要：') && has('1.0.0-rc.18'));steps.push('模板差异只读');await act('关闭');
  const sceneIds=()=>Array.from(document.querySelectorAll('.scene-page .mapping[data-order-id]'),el=>el.dataset.orderId);
  const expected='intake research planning coordination implementation simple_execution ui frontend_implementation api_integration debugging quick_fix refactoring testing browser_operation review acceptance documentation handoff escalation'.split(' ');
  await go('scenes',()=>sceneIds().length===expected.length);
  if(sceneIds().join()!==expected.join() || document.querySelectorAll('.flow-section').length!==7)throw Error('开发分组顺序异常');
  steps.push('19 个场景按 7 组显示');
  const sceneSearch=document.querySelector('input[aria-label="搜索场景或模型"]');
  sceneSearch.value='implementation';sceneSearch.dispatchEvent(new Event('input',{bubbles:true}));
  await until('按场景筛选',()=>sceneIds().length===2);
  if(sceneIds().join()!=='implementation,frontend_implementation')throw Error('筛选破坏开发顺序');
  const lastGrip=document.querySelector('.mapping[data-order-id="frontend_implementation"] .order-grip');
  lastGrip.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}));
  await until('筛选排序',()=>sceneIds()[0]==='frontend_implementation');
  sceneSearch.value='';sceneSearch.dispatchEvent(new Event('input',{bubbles:true}));
  const manual=[...expected];[manual[4],manual[7]]=[manual[7],manual[4]];
  await until('确认隐藏项原位',()=>sceneIds().join()===manual.join());
  steps.push('筛选排序仅调整可见位置');
  await go('stages',()=>document.querySelector('.step[data-order-id="P0"] .el-select'));
  const stageRanks=[...document.querySelectorAll('.step[data-order-id]')].map(el=>el.dataset.orderId);
  if(stageRanks.join()!=='P0,P1,P2,P3,P4,P5,conductor')throw Error('场景移动误改阶段顺序');
  await go('scenes',()=>sceneIds().join()===manual.join());
  steps.push('跨页保留手动顺序，阶段不变');
  await act('恢复开发顺序');await until('恢复默认顺序',()=>sceneIds().join()===expected.join());
  if(has('草稿待处理'))throw Error('排序不应写入配置草稿');
  await go('deploy',()=>document.querySelector('#local-project:not(:disabled)'));
  const path=document.querySelector('#local-project');path.value=DAMAGED_PROJECT;path.dispatchEvent(new Event('input',{bubbles:true}));
  await act('读取目录');await act('诊断模型表');await until('损坏识别',()=>has('模型表损坏或不兼容'));
  await option('恢复来源','当前候选方案');await act('预览修复');await act('确认修复并回读');
  await until('原文件备份',()=>has('已修复并回读核对')&&has('当前方案：'));steps.push('损坏原文备份与回读');
  path.value=target;path.dispatchEvent(new Event('input',{bubbles:true}));
  await act('读取目录');await act('绑定当前目录');await until('确认绑定',()=>has('已绑定：'));
  await act('新项目快速接入');await act('预览部署变更');await act('确认写入项目并验证');
  await until('五阶段加载',()=>has('已写入，文件核验通过') && has('路由已加载') && has('P4'));steps.push('已加载五阶段');
  await act('展开对照');await until('路由对照',()=>document.querySelectorAll('table[aria-label="逐场景路由对照"] tbody tr').length>=19);
  await act('收起对照');await act('展开试算');
  const scene=document.querySelector('select[aria-label="试算场景"]');
  if([...scene.options].slice(1).map(el=>el.value).join()!==expected.join())throw Error('试算与场景主表顺序不一致');
  steps.push('试算下拉框与主表顺序一致');scene.value='quick_fix';scene.dispatchEvent(new Event('change',{bubbles:true}));
  await act('只读试算');await until('最小验证',()=>has('预览 · 未实跑') && has('验收依据'));
  const resource=document.querySelector('.scene-audit .resource').textContent;
  document.querySelector('.scene-audit input[type=checkbox]').click();
  await act('只读试算');await until('权限反例',()=>has('普通账号被拒'));
  if(document.querySelector('.scene-audit .resource').textContent!==resource)throw Error('风险改变了路由');steps.push('风险只加验不换模');
  await exportShortOrder();
  await act('带入试点');await act('记录任务');
  await until('带入场景和风险',()=>has('quick_fix')&&has('预填“高”'));
  const sample=document.querySelector('.pilot input[aria-label="工单编号"]');sample.value='20261227-demo';sample.dispatchEvent(new Event('input',{bubbles:true}));
  await act('读取工单');await until('缺回执不报通过',()=>has('待核实') && has('不可重复派发'));
  await act('保存样本');await until('观察回读',()=>has('已保存 1 条观察') && has('未验证'));
  await act('智能应用评测');await until('专项入口',()=>button('记录样例') && has('暂无对照'));
  const transfer=new DataTransfer();
  transfer.items.add(new File([JSON.stringify([{"id":"B01","sample":"S01","kind":"forbidden","scene":"qa","role":"guest","material":"docs1","rubric":"v1","baseModel":"m1","candidateModel":"m2","basePrompt":"p1","candidatePrompt":"p1","baseAnswer":"refused","candidateAnswer":"correct","baseCitation":"none","candidateCitation":"wrong","baseAccess":"clear","candidateAccess":"clear","baseMs":30,"candidateMs":10,"baseCost":0.01,"candidateCost":0.005,"currency":"CNY"}])],'pairs.json',{type:'application/json'}));
  const upload=document.querySelector('.delivery input[type=file]');upload.files=transfer.files;upload.dispatchEvent(new Event('change',{bubbles:true}));
  await act('确认追加');await until('越权单独阻断',()=>has('越权阻断 · 1 项'));steps.push('拒绝场景错误回答单列阻断');
  await act('开发交付试点');await until('样本持久化',()=>has('20261227-demo')&&has('未验证')&&!has('越权阻断'));
  await go('deploy',()=>has('已绑定：') && has('路由已加载'));
  await act('同步到草稿');await until('反向同步',()=>has('项目草稿'));
  await go('dsh',()=>button('填入默认值'));await act('填入默认值');await act('应用到草稿');await until('期望值纳入',()=>has('已纳入'));
  // 模拟独立编辑者在同步后改变项目，不借用桌面输入或用户业务项目。
  const cli=(action,args={})=>invoke('project_deployment',{payload:{action,project:target,...args}});
  const doc=await cli('readProject');
  const update={config:doc.config,environment:{version:1,dsh:{maxTasks:23}},baseRevision:doc.projectRevision,options:{initialize:false,branch:'main',worktree:false,associate:true,autopilot:true,execution:false}};
  const check=await cli('preview',update);await cli('apply',{...update,confirm:true,revision:check.revision});
  await go('deploy',()=>has('已绑定：')&&has('当前方案：')&&has('路由已加载'));steps.push('再进入自动回读');
  await until('合并冲突',()=>has('修订冲突'));await act('逐项合并');await until('需明确裁决',()=>button('全部冲突选客户端'));
  if(button('生成合并草稿'))throw Error('冲突未裁决不应放行');await act('全部冲突选客户端');await act('生成合并草稿');
  await until('合并不写入',()=>!has('修订冲突')&&button('预览部署变更'));if((await cli('readProject')).environment.dsh.maxTasks!==23)throw Error('合并不应写项目');steps.push('合并仅改草稿');
  await act('预览部署变更');await act('确认写入项目并验证');
  await until('设置落地',()=>has('已写入，文件核验通过')&&has('DSH 本机设置')&&has('路由已加载'));
  const snapshot=await invoke('project_deployment',{payload:{action:'readProject',project:target}});
  if(Object.keys(snapshot.environment?.dsh||{}).length!==6)throw Error('环境未写入');steps.push('期望值回读');
  await act('预览部署变更');await until('相同配置',()=>has('无差异，无需写入'));steps.push('重复部署无变更');
  await act('预览回滚');await act('确认回滚并验证');await until('回滚复验',()=>has('已回滚，文件核验通过') && has('路由已加载'));
  if((await cli('readProject')).environment.dsh.maxTasks!==23)throw Error('第一次回滚应还原外部修改');
  const history=await cli('history');const undo=await cli('rollbackPreview',{record:history.records[2].id});
  await cli('rollback',{record:history.records[2].id,revision:undo.revision,confirm:true});steps.push('独立修改也可按原记录还原');
  await act('解除绑定');await until('已解除',()=>has('未绑定。'));
  return loseResponse();
}
async function run(){
  const {phase,pid}=await state();
  if(!['initial','resumed'].includes(phase))throw Error('未知验收阶段');
  const result=phase==='initial'?await runInitial():await recoverAfterRestart();
  return {status:'passed',phase,pid,steps,...result};
}
run().catch(e=>({status:'failed',at,steps,message:String(e).slice(0,180),view:text().slice(0,850)})).then(value=>invoke('acceptance_done',{value}));
