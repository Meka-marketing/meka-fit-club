# MEKA FIT CLUB 数据库设计（草案）

数据库：Supabase（PostgreSQL）。时间统一用 `timestamptz`，业务日期用 `date`（按 Asia/Kuala_Lumpur 计算）。
金额统一用整数，单位为"游戏币"（1 RM = 1 游戏币，不做小数）。

## 1. 表结构

### profiles（成员资料）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | 与 auth.users.id 相同 |
| display_name | text | 昵称 |
| avatar_path | text null | 头像在 Storage 中的路径 |
| role | text | `admin` / `member` |
| is_active | boolean | 停用后不能登入 |
| must_change_password | boolean | 管理员重置密码后为 true |
| created_at | timestamptz | |

### rule_versions（规则版本，只增不改）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| effective_from | date | 生效日期（周一） |
| strength_weekly_target | int | 力量每周次数，默认 4 |
| cardio_weekly_target | int | 有氧每周次数，默认 1 |
| strength_fine | int | 力量每次缺席罚款，默认 100 |
| cardio_fine | int | 有氧每次缺席罚款，默认 0 |
| min_duration_min | int | 最低训练分钟，默认 30 |
| checkin_start_time | time | 允许开始时间，默认 05:00 |
| checkin_end_time | time | 默认 23:59 |
| settle_weekday | int | 周日 = 7，默认 7 |
| settle_time | time | 默认 23:59 |
| created_by | uuid FK profiles | |
| created_at | timestamptz | |

约束：只允许 INSERT，不允许 UPDATE 或 DELETE（用触发器或 RLS 实现）。

### schedules（个人周计划）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| member_id | uuid FK profiles | |
| weekday | int | 1-7（周一至周日） |
| start_time | time | |
| category | text | `strength` / `cardio` |
| note | text null | |
| valid_from | date | |
| valid_to | date null | |

团队训练安排使用同一张表，`member_id` 为 null 表示团队活动。

### sessions（训练记录）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| member_id | uuid FK profiles | |
| category | text | `strength` / `cardio` |
| started_at | timestamptz | 服务器写入 |
| ended_at | timestamptz null | 结束时写入，未结束时为 null |
| business_date | date | 按 KL 时区计算的训练日期 |
| duration_min | int null | 结束时计算 |
| note | text null | |
| status | text | `active` / `valid` / `invalid` / `pending_review` |
| invalid_reason | text null | 如：时长不足、不在允许时段 |
| source | text | `live`（实时）/ `backfill`（补卡） |
| rule_version_id | uuid FK | 记录时使用的规则版本 |
| created_at | timestamptz | |

约束：同一成员同一天同一类别最多一条 `valid` 记录（部分唯一索引），确保同一天多次训练只计一次。
约束：同一成员只能有一个 `active` 训练。

### requests（补卡 / 请假 / 豁免）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| member_id | uuid FK profiles | |
| kind | text | `backfill` / `leave` / `exemption` |
| category | text null | 请假和补卡时需要，豁免可为空 |
| target_date | date | 涉及的日期 |
| reason | text | 豁免原因仅管理员可见 |
| status | text | `pending` / `approved` / `rejected` / `cancelled` |
| reviewed_by | uuid null | |
| reviewed_at | timestamptz null | |
| review_note | text null | |
| created_at | timestamptz | |

请假必须在 `target_date` 之前提交（服务端校验）。

### periods（结算周期）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| kind | text | `week` / `month` |
| starts_on | date | 周一 或 月初 |
| ends_on | date | 周日 或 月末 |
| settled_at | timestamptz null | |
| rule_version_id | uuid FK | 结算时使用的规则 |

约束：unique(kind, starts_on)。

### period_results（结算快照）
| 字段 | 类型 | 说明 |
|---|---|---|
| period_id | uuid FK | |
| member_id | uuid FK | |
| strength_target | int | 当期应完成次数（已扣除批准的请假） |
| strength_done | int | |
| cardio_target | int | |
| cardio_done | int | |
| completion_rate | numeric(5,2) | 用于排行 |
| streak_weeks | int | 连续达标周数（按周） |
| primary key | (period_id, member_id) | |

### penalties（游戏币记录）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| member_id | uuid FK | |
| period_id | uuid FK | |
| category | text | `strength` / `cardio` / `manual` |
| reason | text | 例如"力量训练缺席 1 次" |
| amount | int | 正数为扣除，负数为调整返还 |
| status | text | `unsettled` / `settled` / `waived` / `adjusted` |
| status_changed_by | uuid null | |
| status_changed_at | timestamptz null | |
| status_note | text null | |
| created_at | timestamptz | |

约束：unique(member_id, period_id, category) 且 category 不为 `manual`，防止重复结算。

### team_goals（团队目标）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| period_id | uuid FK | |
| reward_text | text | 奖励文字，例如"老板请喝奶茶" |
| target_sessions | int | 默认 = 人数 × 每人周目标，自动计算 |
| is_auto | boolean | 默认 true |

### weekly_titles（每周称号）
V1 只保留"打卡王"等称号的数据结构，规则待讨论后再定。
| 字段 | 类型 | 说明 |
|---|---|---|
| period_id | uuid FK | |
| title_code | text | |
| member_id | uuid FK | |
| PK | (period_id, title_code) | |

### notifications（站内通知）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| recipient_id | uuid FK | |
| kind | text | |
| body | text | 不含豁免原因 |
| read_at | timestamptz null | |
| created_at | timestamptz | |

### push_subscriptions（推送订阅）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| member_id | uuid FK | |
| endpoint | text unique | |
| keys | jsonb | |
| created_at | timestamptz | |

### audit_logs（审计日志）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigserial PK | |
| actor_id | uuid null | |
| action | text | 如 `rule.create`、`penalty.waive`、`request.approve` |
| target_table | text | |
| target_id | uuid null | |
| before | jsonb null | |
| after | jsonb null | |
| created_at | timestamptz | |

### app_settings（系统设置，单行）
| 字段 | 类型 | 说明 |
|---|---|---|
| key | text PK | 如 `timezone`、`feature_flags` |
| value | jsonb | |

## 2. 关键业务规则在数据库中的实现

- **训练有效性**：结束训练时由数据库函数 `end_session(id)` 计算时长和有效性，写入 `status`。
- **结算**：`settle_week(starts_on)` 函数在周日 23:59 由定时任务调用，对每位有效成员生成 `period_results` 和 `penalties`。函数是幂等的：已有结算记录则跳过，唯一约束兜底。
- **请假扣减**：应完成次数 = 规则次数 − 该周批准的请假次数（按类别）。
- **补卡**：只能补当周或上周（在结算前），且需要审核通过后才生成 `valid` 记录。
- **规则快照**：结算时把 `rule_version_id` 写入 `periods` 和 `penalties`，之后规则修改不影响历史。

## 3. 行级安全（RLS）概要

| 表 | 成员 | 管理员 |
|---|---|---|
| profiles | 读：全部（昵称、头像）；改：自己（昵称、头像） | 全部读写 |
| sessions | 读写自己的；读团队的 | 全部 |
| requests | 读写自己的；`reason` 仅本人和管理员可见 | 全部 |
| rule_versions | 读 | 新增 |
| penalties | 读自己的；团队总额通过视图提供 | 全部读写 |
| period_results | 读全部（排行用） | 全部 |
| audit_logs | 不可见 | 读 |

成员不能直接写 `penalties`、`period_results`、`sessions.status`，这些只能通过数据库函数写入。

## 4. 视图与函数（供前端使用）

- `v_team_progress`：本周团队完成次数
- `v_my_dashboard`：当前用户的本周进度、火焰、排名、本月罚款
- `v_leaderboard_week` / `v_leaderboard_month`
- `end_session(id)` / `start_session(category, note)`
- `submit_request(...)` / `review_request(id, decision, note)`
- `settle_week(starts_on)`（定时任务）

## 5. 迁移与版本

- 使用 Supabase CLI 管理 migration，每个变更一个文件，文件名带时间戳。
- 初始 migration 包含所有表、索引、约束、RLS 策略和函数。
- `rule_versions` 的初始数据在 seed 文件中插入。

## 6. 待确认后再细化
- 通知的生成时机（由数据库触发器还是应用层发送）


## V0.3 账务数据（原型 localStorage：`meka.ledger.v3`）
完整说明见 `V0.3_CHANGELOG.md` 第三节。集合：members、clubRules、memberRules、ruleHistory、wallets、vault、vaultGoal、txs（货币流水）、pending（待补扣款）、pendingRefunds（待退款）、leaves（请假）、settlements（每周结算批次与明细）、notices（通知）、audit（Owner 操作）、opKeys（防重复提交）。
原型阶段数据仅保存在本机，不是正式数据库；正式版需迁移到服务端事务表并由服务端校验权限。
