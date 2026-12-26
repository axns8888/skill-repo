# 项目执行中心与跨环境接续

## 查看项目与工单

在配置中心打开「项目执行中心」，或在终端使用下列命令。网页与桌面客户端 0.1.20 均读取同一份只读总览；桌面端需要通用技能目录中已安装的本版本以及可用的 Node.js。

```powershell
$r = Join-Path $env:USERPROFILE '.agents/skills/axns-devflow-ext-autopilot/scripts/runner.cjs'
$id = '20261226-example'
node $r overview --project .
node $r brief --project . --id $id
node $r progress --project . --id $id
node $r view --project . --id $id --format markdown
```

总览、摘要和进度查询不领取窗口；`view` 仅用于手动重建当前工单缓存。活动任务在初始化、派发、接管、心跳、证据、暂停与恢复、失败、让渡、人工决定、检查点和结案等写入后，在原锁内从新事实计算缓存。源文件在 `_plan/process/<编号>/`，展示文件在 `_plan/autopilot/<编号>/progress-view.json` 与同名 Markdown。若返回 `view_warning`，先读真实记录，修复缓存目录后重建，切勿因刷新失败重发业务操作。外部手动编辑不触发后台监听。

## 多级目录

`_plan/project-tree.json` 是可选的版本化排列索引，不保存进度或持权。无索引时按工单和验收项组织。每个节点使用唯一编号和标题；验收叶引用已有工单及验收项。层级最多 32 层，节点不超过一万个。

```json
{
  "version": 1,
  "tree": [
    {
      "id": "phase",
      "title": "交付阶段",
      "children": [
        {
          "id": "package",
          "title": "权限核实",
          "children": [
            {
              "id": "task",
              "title": "核对角色",
              "children": [
                {
                  "id": "batch",
                  "title": "首批样本",
                  "task_id": "20261226-example",
                  "item_id": "check"
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

同一工单的同一验收项重复挂载只计一次；不同工单的同名项互相独立。未映射项另外列出，损坏、无清单或范围冲突不显示百分比。已归档项只查阅，不进入待执行队列。

## 跨环境迁移

1. 在原机交还活动窗口，再运行预览；确认后将脱敏检查点写到原工单目录。它属于项目文件，可能触发原交接快照门禁，不自动重基线。

```powershell
node $r checkpoint --project . --id $id
node $r checkpoint --project . --id $id --confirm
```

2. 经审核一起传输项目配置、工单清单、短单、树索引、检查点和经脱敏的必要证据原始字节；不要迁移 `_plan/autopilot/`、本地凭据或活动持权。摘要校验用于发现内容变更，不证明来源真实。提交、清单或证据字节变化可能导致待复核。
3. 新环境先只读查总览，确认旧执行者已经停止并按宿主约定登记原工单，再执行下列命令。确认本地接续不领取窗口、不恢复原登录或业务通过。

```powershell
node $r checkpoint --project . --id $id --resume
node $r checkpoint --project . --id $id --resume --confirm
```

4. 本地尚无阶段时按实际阶段执行 `init`，只选合法短单。只复用已确认、有可重验文件且一对一映射的过程前置；业务项需重新取证。暂停只能按明确指令用 `blocker --item <验收项> --resume` 解除。只读历史不作为开窗依据。

## 旧项目诊断与恢复

候选文件须相对原工单目录，使用与执行清单相同的版本 1 结构；必须人工核对顺序和依赖。诊断与预览不写入，恢复仅支持缺失或损坏的清单。

```powershell
node $r progress doctor --project . --id $id
node $r progress recover --project . --id $id --preview --candidate candidate.json
# 确认预览和范围，使用预览返回的 revision
node $r progress recover --project . --id $id --apply --candidate candidate.json --revision <预览修订号> --confirm
# 仅在需要撤销时，使用应用后返回的新 revision
node $r progress recover --project . --id $id --rollback --revision <应用修订号> --confirm
```

备份位于本地运行态，回滚前复查内容和持权；恢复不会改旧回执、重置失败次数、改写阶段或自动派发。

## 重复阻断

控制器将任务、动作、派发、配置、窗口和阻断事实摘要写入运行态的 `loop-guard.json`。结果未知只允许有限只读核查，事实没有变化时停止重复唤醒；仍须保留窗口和原派发编号。明确核实后按既有 `recover`、`interrupt`、`retry` 协议恢复，不能清锁或删除防循环记录绕过限制。
