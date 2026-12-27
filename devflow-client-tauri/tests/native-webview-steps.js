// Compiled into the disposable integration test only. No keyboard, desktop input, external browser or live project.
const target=TEST_PROJECT, invoke=window.__TAURI_INTERNALS__.invoke, steps=[];
const text=()=>document.body.innerText.replace(/\s+/g,' ');
const has=s=>text().includes(s);
const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label&&!b.disabled);
let at='启动';
async function until(label,test){
  at=label;const end=performance.now()+13500;
  while(!test()){if(performance.now()>end)throw Error('timeout');await new Promise(r=>setTimeout(r,80));}
}
async function act(label){await until(label,()=>button(label));button(label).click();steps.push(label);}
async function go(route,ready){location.hash='#/'+route;await until(route,ready);}
async function run(){
  await until('初始化模型',()=>has('已保存') && document.querySelector('.overview-home'));
  await go('deploy',()=>document.querySelector('#local-project:not(:disabled)'));
  const path=document.querySelector('#local-project');path.value=target;path.dispatchEvent(new Event('input',{bubbles:true}));
  await act('读取目录');await act('绑定当前目录');await until('确认绑定',()=>has('已绑定：'));
  await act('新项目快速接入');await act('预览部署变更');await act('确认写入项目并验证');
  await until('五阶段加载',()=>has('已写入，文件核验通过') && has('路由已加载') && has('P4'));steps.push('已加载五阶段');
  await act('同步到草稿');await until('反向同步',()=>has('项目草稿'));
  await go('browser-settings',()=>button('应用到草稿'));await act('应用到草稿');await until('浏览器纳入',()=>has('草稿已包含浏览器设置'));
  await go('dsh',()=>button('填入默认值'));await act('填入默认值');await act('应用到草稿');await until('期望值纳入',()=>has('已纳入'));
  await go('deploy',()=>has('已绑定：')&&has('当前方案：')&&has('路由已加载'));steps.push('再进入自动回读');
  await act('预览部署变更');await act('确认写入项目并验证');
  await until('设置落地',()=>has('已写入，文件核验通过')&&has('DSH 本机设置')&&has('路由已加载'));
  const snapshot=await invoke('project_deployment',{payload:{action:'readProject',project:target}});
  if(!snapshot.environment?.browser || Object.keys(snapshot.environment?.dsh||{}).length!==6)throw Error('环境未写入');steps.push('双设置回读');
  await act('预览部署变更');await until('相同配置',()=>has('无差异，无需写入'));steps.push('重复部署无变更');
  await act('预览回滚');await act('确认回滚并验证');await until('回滚复验',()=>has('已回滚，文件核验通过') && has('路由已加载'));
  await act('解除绑定');await until('已解除',()=>has('未绑定。'));
  return {status:'passed',steps};
}
run().catch(e=>({status:'failed',at,steps,message:String(e).slice(0,130),view:text().slice(0,850)})).then(value=>invoke('acceptance_done',{value}));
