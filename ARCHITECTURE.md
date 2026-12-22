# MEKA FIT CLUB 系统架构（草案）

## 1. 总体结构

```
┌─────────────────────────┐
│ PWA（Next.js，手机和电脑）│
│  - 成员页面               │
│  - 管理员后台             │
│  - Service Worker（离线缓存）│
└──────────┬──────────────┘
           │ HTTPS
┌──────────▼──────────────┐
│ Supabase                 │
│  - Auth（封闭账号）       │
│  - PostgreSQL（业务数据） │
│  - RLS（权限）            │
│  - Storage（照片，私有）  │
│  - Functions（关键业务）   │
│  - 定时任务（pg_cron）    │
└──────────┬──────────────┘
           │
┌──────────▼──────────────┐
│ Web Push（通知）          │
└─────────────────────────┘
```

部署：前端 Vercel；后端 Supabase 托管。不需要自建服务器。

## 2. 前端结构

```
meka-fit-club/
  app/                    路由（Next.js App Router），只负责组装页面
    (member)/             成员页面：home、schedule、checkin、ranking、profile
    (admin)/admin/        管理员后台
    login/
  features/               按业务模块划分
    checkin/
      domain/             纯函数：计时、有效性判断、请假扣减（不依赖 React 和数据库）
      data/               数据访问：调用 Supabase 函数和查询
      ui/                 组件
    schedule/
    rules/
    penalty/
    ranking/
    gamification/         只读取结算结果，不影响考勤
    notifications/
    profile/
    admin/
  design/
    tokens.css            颜色、字号、间距、圆角、动效时长（CSS 变量）
    components/           Button、Card、Nav、Badge、Progress 等基础组件
    icons/
  config/
    features.ts           功能开关
    constants.ts          时区、货币单位名称（游戏币）
  lib/
    supabase/             客户端和服务端初始化
    time.ts               统一的时区处理（Asia/Kuala_Lumpur）
  supabase/
    migrations/           数据库迁移
    seed.sql
  docs/                   项目文档
```

## 3. 分层原则

| 层 | 职责 | 不能做什么 |
|---|---|---|
| UI（components、pages） | 显示和交互 | 不写业务规则，不直接调用数据库 |
| domain（纯函数） | 计算时长、有效性、结算逻辑 | 不访问网络和数据库 |
| data（查询层） | 调用 Supabase 函数和视图 | 不做业务判断 |
| 数据库（函数、约束、RLS） | 最终的数据一致性和权限 | — |

**关键原则**：所有影响记录和游戏币的判断，最终都由数据库函数执行。前端的 domain 函数只用于显示预览，不作为最终依据。

## 4. 关键流程

### 4.1 开始和结束训练
1. 成员点击"开始"，前端调用 `start_session`
2. 数据库写入 `started_at = now()`，状态 `active`
3. 前端显示计时（用 `now() − started_at`，不依赖前端计时器）
4. 成员点击"结束"，调用 `end_session`（V0.2 起不需要上传照片）
5. 数据库计算时长、判断有效性，写入 `status`
6. 如果中途关闭 App，下次打开时检测到 `active` 记录，恢复计时

### 4.2 每周结算（周日 23:59）
1. pg_cron 调用 `settle_week`
2. 对每位有效成员计算应完成次数（扣除批准的请假）、实际完成次数
3. 写入 `period_results`
4. 对力量训练缺席的次数生成 `penalties`（有氧罚款为 0 时不生成）
5. 幂等：已结算的周期跳过
6. 结算后向成员发送通知

### 4.3 豁免 / 补卡 / 请假
1. 成员提交申请，数据库创建 `requests`（状态 `pending`）
2. 通知全体成员（豁免通知不含原因）
3. 管理员审核，调用 `review_request`
4. 通过后更新相关记录，写入审计日志，通知申请人

### 4.4 规则修改
1. 管理员在规则中心修改参数，新增一条 `rule_versions`（不修改旧记录）
2. 新规则从 `effective_from` 开始生效
3. 历史周期保留原规则快照

## 5. 认证与权限

- **账号**：Supabase Auth，关闭公开注册。管理员通过服务端 Admin API 创建账号。
- **首次登入**：`must_change_password = true` 时强制改密码。
- **会话**：Supabase 默认会话，手机上保持登入。
- **角色**：`profiles.role`，RLS 通过 `auth.uid()` 和角色判断权限。
- **停用**：`is_active = false` 时，登入检查阻止进入应用。

## 6. 照片（V0.2 已取消）

- 决定日期：V0.2。训练打卡不需要照片，不上传、不存储健身照片，不申请相机权限。
- 原有的私有 Storage、签名 URL、30 天自动删除设计全部取消。
- 数据库中的 `photo_path`、`photo_required`、`photo_retention_days` 字段不再使用，正式开发时直接不创建。

## 7. 时区

- 数据库存储 `timestamptz`（UTC）。
- 业务日期（周、天）统一按 Asia/Kuala_Lumpur 计算，封装在 `lib/time.ts` 和数据库函数中。
- 前端显示统一用同一时区。

## 8. PWA 设计

- `manifest.json`：应用名称 "MEKA FIT CLUB"、图标、主题色、`display: standalone`。
- Service Worker（Serwist）：缓存静态资源，保证打开速度。不缓存业务数据，避免显示旧的罚款记录。
- iOS 安装引导：检测到 iOS Safari 且未添加到主屏幕时，显示"如何添加到主屏幕"的说明。
- Web Push：仅在 App 添加到主屏幕后请求通知权限。

## 9. 功能开关

`config/features.ts` 中的布尔值控制模块显示，例如：
```ts
export const features = {
  gamificationFire: true,      // 火焰（待讨论，保留）
  gamificationTeamGoal: true,  // 团队进度（待讨论，保留）
  weeklyTitles: false,         // 每周称号（待讨论，默认关闭）
  monthlySummary: true,
  pushNotifications: true,
};
```

## 10. 测试策略

- **domain 单元测试**：计时、有效性、请假扣减、结算计算。重点覆盖：跨周训练、同日多次训练、请假后应完成次数变化、规则修改后的历史数据。
- **数据库测试**：`settle_week` 重复执行结果一致；同一成员同一周期不会重复罚款；RLS 下成员无法读取豁免原因。
- **端到端测试**：打卡流程、补卡审核、周结算、添加到主屏幕。
- **手机测试**：至少在 iPhone 上做一次完整流程（安装、打卡、接收通知）。

## 11. 技术选型说明

| 选择 | 理由 |
|---|---|
| Next.js + TypeScript | 生态成熟，适合 PWA 和后台同时开发 |
| Tailwind + CSS 变量 | 样式集中，便于换肤 |
| Supabase | 免费额度够 10 人使用，自带 Auth、数据库、存储和 RLS，减少自建后端 |
| 数据库函数处理关键逻辑 | 防止前端绕过规则，保证数据一致性 |
| Serwist | 替代已停止维护的 next-pwa |
| Vercel | 与 Next.js 配合最好，部署简单 |

## 12. 注意事项
- Supabase 免费项目如果长期无访问会暂停，每周使用通常不会触发，但上线前需确认。
- iOS 推送要求添加到主屏幕（iOS 16.4 及以上），需要在引导页明确说明。
- 个人数据（照片、伤病原因）属于敏感信息，建议上线前请 HR 或律师确认 PDPA 合规要求。


## V0.3 账务模块
- `prototype/ledger.js`：账务引擎（纯逻辑，不操作页面）。所有金额为非负整数 GC；所有操作接收 `ctx = {now, by, role}`，Owner 操作在引擎内校验角色。
- `prototype/scene-v7.html`：只负责展示与交互，数字与流水全部来自引擎（钱包、Vault、首页预计扣罚、通知、请假、货币管理）。
- `tests/ledger.test.js`：账务引擎自动化测试（`node tests/ledger.test.js`）。
- 正式版需把引擎移到服务端，并使用数据库事务与服务端权限校验；前端不得作为权限依据。
