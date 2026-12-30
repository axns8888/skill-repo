'use strict';
const {verifyProject}=require('./verify-project.cjs');
const {DeploymentError}=require('./deployment.cjs');
const assertRequest = (ok,msg) => { if(!ok) throw new DeploymentError(msg); };
async function run(input) {
  const {action,project,taskId,stage,configHash,confirm}=input;
  if(action==='previewScene')return require('./verify-project.cjs').previewScene(input);
  const testing=action==='smoke';
  const allowed=testing?['action','project','stage','configHash','confirm']:['action','project','taskId'];
  assertRequest((testing||action==='verifyProject') && Object.keys(input).every(k=>allowed.includes(k)), '未识别的核验参数');
  assertRequest(taskId===undefined || (typeof taskId==='string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(taskId)), '任务编号格式无效');
  if(testing) assertRequest(confirm===true && /^P[0-4]$/.test(stage) && typeof configHash==='string' && /^[a-f0-9]{64}$/.test(configHash),'请先核实路由并单独确认测试');
  const report=await verifyProject({project,...(taskId?{taskId}:{})});
  if(!testing)return report;
  assertRequest(report.state==='loaded' && report.configHash===configHash,'项目配置未加载或已变化，请重新验证');
  const route=report.routes.find(r=>r.stage===stage);
  assertRequest(route?.executor==='dsh' && route.provider && route.model,'本次测试只支持已解析的原生路由');
  const result=await require('./smoke.cjs').smoke(input,report);
  const final=await verifyProject({project});
  if (final.state!=='loaded' || final.configHash!==configHash || JSON.stringify(final.routes.find(r=>r.stage===stage))!==JSON.stringify(route)) {
    return {...result,status:'unverified',evidence:'测试期间项目路由已变化，请重新验证，勿沿用旧结果'};
  }
  return result;
}
module.exports={run};
