'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { read } = require('./deployment.cjs');
const stat = name => fs.lstatSync(name,{throwIfNoEntry:false});
const ensure = ok => {if(!ok) throw Error('invalid pointer');};
// 两类指针不互为后备。只读小指针和目标元数据，不加载计划正文或运行项目命令。
function planChecks(project, {worktree, enabled, execution}) {
  const result=[];
  const push=(label,status,detail)=>result.push({label,status,detail});
  const skills=['../../skills','../../../skills'].map(dir=>path.resolve(__dirname,dir)).find(dir=>stat(path.join(dir,'axns-devflow/scripts/init-workflow.cjs'))?.isFile());
  const {id}=require(path.join(skills,'axns-devflow-ext-autopilot/scripts/lib/core.cjs'));
  const {safeParents}=require(path.join(skills,'axns-devflow/scripts/lib/portable-environment.cjs'));
  const file=name=>path.join(project,name);
  function metadata(name){safeParents(name);const s=stat(name);ensure(!s || (s.isFile() && s.nlink===1));return s;}
  let manual=false;
  try {
    const ptr=file('.planning/.active_plan'), value=read(ptr,1024);
    if(value===null)push('手动计划','unknown','未发现手动计划指针；不代表没有开发任务。');
    else {
      const name=value.trim();
      ensure(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,159}$/u.test(name) && !name.endsWith('.') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:[.]|$)/i.test(name));
      const plan=file(`.planning/${name}/task_plan.md`);
      const a=metadata(plan);ensure(a?.size && value===read(ptr,1024) && a.ino===metadata(plan)?.ino);
      manual=true;push('手动计划','pass','存在手动主计划。仅检查指针与文件，不推断完成进度。');
    }
  } catch {push('手动计划','warn','手动计划指针异常或目标不可用，请核实唯一计划入口。不改写调度记录。');}
  if(!enabled){push('调度登记','unknown','未启用调度扩展，不推断历史任务状态。');return result;}
  try {
    let count=0;
    if(worktree){
      const dir=file('_plan/active'); safeParents(path.join(dir,'entry'));
      if(stat(dir)){
        const list=()=>fs.readdirSync(dir).filter(n=>n.endsWith('.pointer')).sort();
        const names=list();ensure(names.length<=256);
        for(const name of names){
          const task=name.slice(0,-8); id(task);
          const pointer=JSON.parse(read(path.join(dir,name),32768));
          ensure(pointer?.task_id===task && pointer.branch==='task/'+task && pointer.worktree===file('.worktrees/'+task));
          count++;
        }
        ensure(JSON.stringify(names)===JSON.stringify(list()));
      }
    } else {
      const pointer=file('_plan/.active_plan'), active=read(pointer,512);
      if(active?.trim()){id(active.trim());count=1;}
      ensure(active===read(pointer,512));
    }
    push('调度登记',count?'pass':'unknown',count?`发现 ${count} 个登记指针，执行与持权状态需按工单回执核实。`:
      manual?'存在手动计划，暂无已登记调度任务。':'暂无已登记调度任务，不代表项目没有工作。');
  } catch {push('调度登记','warn','登记指针异常或变化，数量未知。仅核实原记录，不推断交权或重复派发。');}
  push('执行事实','unknown',execution?'派发开关已开，不证明执行者已启动。请按编号核对原回执。':'自动执行已关闭，不代表旧执行者已停止。');
  return result;
}
module.exports={planChecks};