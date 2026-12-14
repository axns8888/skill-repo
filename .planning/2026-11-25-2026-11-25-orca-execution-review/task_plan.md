# Task Plan: Orca 主动自动换窗需求评审

## Goal
完成执行闭环需求评审，并按用户补充实施与工具解耦匹配的配置模板、生成入口和升级说明。

## Next Step
本批追加实施及验证完成；交付通用入口、CLI/Multica 口径与模板调整。真实平台/Multica 自动接入及其他候选功能维持独立待验收/待实施。

## Current Phase
Phase 6

## Phases

### Phase 1: Requirements & Discovery
- [x] 读取新需求、适用技能与仓库约定。
- [x] 确认本轮为评审范围，保留用户暂存变更。
- **Status:** complete

### Phase 2: Planning & Structure
- [x] 核对已有实现、配置和测试覆盖。
- **Status:** complete

### Phase 3: Implementation
- [x] 纳入 DSH 非必选及工具不得阻塞整体流程的补充，修订方案。
- [x] 实施配置模板、生成入口及必要规则，保留模型路由和执行开关。
- **Status:** complete

### Phase 4: Testing & Verification
- [x] 验证生成文件、配置 Schema、既有项目保留行为与规定检查。
- **Status:** complete

### Phase 5: Delivery
- [x] 交付模板改动、验证结果和真实平台限制。
- **Status:** complete

## Decisions Made
| Decision | Rationale |
|----------|-----------|
| 复用已有 runner / bridge / controller | 新需求要求优先补齐执行闭环，而非重写状态机。 |
| 区分外机实测、当前静态审查和待验收项 | 需求附带外机路径，本轮无法直接复取原始证据。 |
| 实施授权已扩展到配置模板 | 用户明确要求模板匹配最新变化；本轮实施模板及其生成/使用规则，不扩展到平台部署、账号或安装副本同步。 |

| 工具依能力组合，DSH 可选 | 用户明确工具缺陷不能阻塞完整流程，当前由 Orca 提供所需会话生命周期。 |

## Errors Encountered
| Error | Resolution |
|-------|------------|
| 合并读取输出过长发生截断 | 改用按文件、按段和定向搜索。 |

### Phase 6: 用户补充与调用边界修订
- [x] 读取四份新需求记录；CLI 明确为 Bash/PowerShell 终端执行，Multica 为可选工具。
- [x] 统一控制器入口及模板口径，保留合法旧入口兼容性。
- [x] 核实自动回归与文档/锁文件一致性。
- **Status:** complete
