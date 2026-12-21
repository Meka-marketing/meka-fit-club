# MEKA FIT CLUB 动态背景场景架构（草案 v0.1）

视觉方向：Detailed Pixel Art / 32-bit 像素风格的健身房场景作为背景。前景 UI 保持现代、清晰，不像素化。
正式美术素材由你们另外提供，V1 使用占位素材和 CSS / Canvas 实现。

## 1. 核心原则

1. **背景与业务分离**：背景场景只读取"当前主题"和"动效设置"，不读取任何业务数据。页面和功能模块不 import 背景代码。
2. **一次挂载，全程保留**：背景组件放在根布局（root layout），页面切换只替换前景内容，背景不重新加载。
3. **分层渲染**：每一层职责单一，层之间互不干扰。未来加角色、装备、宠物、Boss 时只增加层，不改已有层。
4. **可关闭、可降级**：动效可以关闭；系统要求减少动态效果、低性能设备或后台标签页时，自动切换为静态背景。
5. **前景可读性优先**：背景永远不能降低文字对比度。

## 2. 分层结构（由下到上）

```
┌──────────────────────────────────────────┐
│ L7  UI 前景（卡片、按钮、文字）             │  ← 业务页面，半透明深色卡片
├──────────────────────────────────────────┤
│ L6  氛围遮罩（渐变压暗、暗角、雾）          │  ← 保证可读性
├──────────────────────────────────────────┤
│ L5  角色与装备层（V1 预留，不渲染）          │  ← 未来：角色、装备、宠物
├──────────────────────────────────────────┤
│ L4  天气层（雨、雾、雪，Canvas）            │  ← 可开关
├──────────────────────────────────────────┤
│ L3  光效层（灯光扫过、窗光，CSS 动画）       │  ← 可开关
├──────────────────────────────────────────┤
│ L2  场景道具层（器械、墙面、地面剪影）       │  ← 静态图片
├──────────────────────────────────────────┤
│ L1  远景层（健身房墙面、窗户、整体构图）     │  ← 静态图片，按主题切换
├──────────────────────────────────────────┤
│ L0  基础色层（主题渐变底色）                 │  ← CSS 渐变，无需下载
└──────────────────────────────────────────┘
```

| 层 | 实现方式 | 是否可关闭 | V1 状态 |
|---|---|---|---|
| L0 基础色 | CSS 渐变 | 不需要 | 实现 |
| L1 远景 | WebP / AVIF 图片 | 不需要 | 占位图 |
| L2 道具 | 透明 PNG / WebP | 不需要 | 占位图 |
| L3 光效 | CSS 动画（transform / opacity） | 是 | 实现 |
| L4 天气 | Canvas（雨）| 是 | 实现（仅雨） |
| L5 角色装备 | 预留插槽 | — | 不渲染 |
| L6 遮罩 | CSS 渐变 | 不需要 | 实现 |
| L7 UI | 业务组件 | — | 已有 |

## 3. 组件结构

```
design/scene/
  BackgroundScene.tsx        根组件，挂载在根布局，负责组合各层
  layers/
    BaseLayer.tsx            L0
    FarLayer.tsx             L1
    PropsLayer.tsx           L2
    LightLayer.tsx           L3
    WeatherLayer.tsx         L4（内部包含 RainCanvas）
    CharacterLayer.tsx       L5（V1 返回 null，只保留插槽）
    ScrimLayer.tsx           L6
  config/
    themes.ts                主题定义（早晨、下午、黄昏、深夜）
    weather.ts               天气定义（晴、雨）
    manifest.ts              素材清单（路径、尺寸、回退色）
  state/
    sceneSettings.ts         动效设置（开 / 关 / 减少）和性能检测
  scene.css                  场景专用样式（使用 Token 变量）
public/scene/
  {themeId}/far.webp         远景素材（按主题）
  {themeId}/props.webp       道具素材（按主题）
  placeholder/               V1 占位素材
```

**根布局挂载方式（示意）**
```tsx
// app/layout.tsx
<body>
  <BackgroundScene />        // 只挂载一次，页面切换不卸载
  <main className="ui-layer">{children}</main>   // 业务页面
</body>
```

## 4. 主题与天气配置

主题（时间段）和天气分开配置，可以组合：

```ts
// config/themes.ts（示意）
export const themes = {
  morning:   { label: '早晨', base: ['#1A2332', '#2A3A4F'], lightTint: '#FFD9A0', lightOpacity: 0.35 },
  afternoon: { label: '下午', base: ['#15191F', '#22272F'], lightTint: '#FFFFFF', lightOpacity: 0.25 },
  dusk:      { label: '黄昏', base: ['#2A1E2E', '#3B2A33'], lightTint: '#FF9E6B', lightOpacity: 0.40 },
  night:     { label: '深夜', base: ['#07090D', '#10141B'], lightTint: '#8EC5FF', lightOpacity: 0.20 },
};

// config/weather.ts（示意）
export const weathers = {
  clear: { label: '晴', rain: false, fog: 0 },
  rain:  { label: '雨', rain: true,  fog: 0.1, rainDensity: 80 },
};
```

**主题来源**（优先级从高到低）：
1. 成员手动选择（个人设置）
2. 管理员在规则中心设置的默认主题
3. 按 Asia/Kuala_Lumpur 的时间自动判断（早晨 05–11、下午 11–17、黄昏 17–19、深夜其他时间）

天气 V1 固定为"晴"。未来可接入真实天气，但这是 V2 的内容。

## 5. 动效控制

### 5.1 三种模式
| 模式 | 行为 |
|---|---|
| `full` | 光效和雨水动画全部开启 |
| `reduced` | 静态背景，无动画 |
| `off` | 同 reduced，同时不加载 Canvas |

### 5.2 自动降级规则
- 系统开启"减少动态效果"（`prefers-reduced-motion: reduce`）→ 自动使用 `reduced`
- 设备性能较低（`navigator.hardwareConcurrency` ≤ 4，或首 3 秒平均帧率低于 45fps）→ 自动使用 `reduced`
- 页面进入后台（`visibilitychange`）→ 暂停所有动画和 Canvas 循环，回到前台恢复
- 成员可以在"个人中心 → 设置"中手动选择模式，选择保存在本机（localStorage）

### 5.3 性能约束
- 光效只使用 `transform` 和 `opacity` 动画，避免触发重排。
- 雨水粒子最多 100 个，Canvas 帧率上限 30fps。
- 背景图片使用 WebP / AVIF，按设备分辨率选择，DPR 上限 2。
- 所有动画循环在 `reduced` 模式下完全停止，不只是隐藏。
- 全局只允许一个动画循环（requestAnimationFrame），由 WeatherLayer 管理。

## 6. 可读性规则

- **前景卡片**：`background: rgba(20, 23, 28, 0.72)`，并使用 `backdrop-filter: blur(8px)`。
- **低性能模式**：`backdrop-filter` 在部分手机上开销较大，低性能模式下卡片使用不透明的 `--color-surface`。
- **遮罩**：L6 使用顶部和底部的渐变压暗，确保页面文字对比度满足 WCAG AA。
- **不闪烁**：光效和闪电（如有）不超过 3 次/秒，避免光敏性癫痫风险。
- **背景不承载信息**：背景中不放任何文字或数字，所有信息都在 L7 显示。

## 7. 状态与数据流

```
用户设置（个人中心）─┐
系统偏好（reduced）──┼─→ sceneSettings（全局状态）─→ BackgroundScene
主题来源（管理员/时间）┘                                  │
                                                        ↓
                                              各层只读取自己需要的字段
```

- `BackgroundScene` 只订阅 `sceneSettings`，不订阅业务数据。
- 页面切换不改变 `sceneSettings`，因此背景不会重新渲染。
- 使用 React 的 `memo` 包住各层，避免无关更新导致重绘。

## 8. 未来扩展位置

### 8.1 角色、装备、宠物（L5）
- `CharacterLayer` 接收一个数组：`[{ id, kind: 'character' | 'pet' | 'equipment', sprite, anchor, state }]`
- V1 中数组为空，组件返回 null。
- 未来的角色形象、装备和宠物都通过这个插槽加入，不影响 L1–L4。

### 8.2 Boss 与战斗场景
- Boss 和战斗属于 V2 以后的功能。
- 建议做成独立的场景配置（`battleScene`），复用同一套图层系统，但不与日常背景混用。
- 战斗场景可以是独立路由，也可以是覆盖层，但不修改日常背景的配置。

### 8.3 更多主题和天气
- 新增主题或天气只需在 `config/` 中加一条配置，并提供对应的素材。
- 素材缺失时，回退到 L0 的渐变色，页面仍然可用。

### 8.4 游戏引擎
- V1 不引入游戏引擎。
- 如果将来需要复杂的角色动画和战斗，可以考虑 Phaser 或 PixiJS，但只在战斗场景中使用，不影响日常页面。

## 9. 素材规范（给你们提供美术时参考）

| 项目 | 规范 |
|---|---|
| 远景 | 1290 × 2796 像素（iPhone 竖屏），WebP，单张不超过 300 KB |
| 道具 | 透明背景，WebP，按层分开 |
| 风格 | 32-bit，像素大小统一，颜色数量控制在 64 色以内以保持统一 |
| 命名 | `public/scene/{theme}/{layer}.webp`，例如 `dusk/far.webp` |
| 桌面端 | 远景可以用同一张图，居中裁剪，不需要单独出图 |

## 10. 占位素材（V1）

V1 使用以下占位方式，正式素材到位后替换文件即可，代码不需要修改：
- L0：按主题的渐变色
- L1：用 CSS 画出的简单墙面和窗户轮廓
- L2：用 CSS 画出的器械剪影（哑铃架、跑步机轮廓）
- L3：窗户光束的缓慢扫动动画
- L4：Canvas 雨水粒子

## 11. 测试清单

- [ ] 页面之间切换时，背景组件不重新挂载（可以通过在组件中加一个计数器验证）
- [ ] 开启"减少动态效果"后，所有动画停止
- [ ] 切换到后台后，Canvas 和动画暂停；回到前台后恢复
- [ ] 四种主题下，所有文字对比度满足 WCAG AA
- [ ] 低性能模式下，卡片使用不透明背景
- [ ] iPhone Safari 上，背景图片和 Canvas 不造成明显卡顿
- [ ] 素材缺失时，页面正常显示渐变背景

## 12. 与其他文档的关系

- 颜色和动效时长仍然来自 `DESIGN_SYSTEM.md` 的 Token。背景专用的颜色只放在 `config/themes.ts`。
- 页面结构不变，见 `PRODUCT_REQUIREMENTS.md` 和 `DESIGN_SYSTEM.md`。
- 背景的动效开关在"个人中心 → 设置"中，需要更新 Profile 的线框图。
