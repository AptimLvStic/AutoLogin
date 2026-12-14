# AutoLogin 设计令牌

## 使用与审阅规则

- 按语义选择令牌。表面区分画布、内容、内嵌区域、浮层与反色区域。文字按信息层级选择前景色。装饰分隔线使用弱边界，需要靠边界识别的控件使用强边界。
- 品牌色用于强调和主要操作。悬停与按下保留各自状态。错误、成功、警告、信息分别使用对应的前景、背景和边界令牌。状态应有图标或文字，颜色不得独立传达含义。
- 字号统一乘以 **--al-font-scale**，行高和字重按内容层级选择。间距、圆角、阴影和动效按各自的语义或尺度选用。
- **html[data-color-mode="dark"]** 启用暗色覆盖。两种主题共用语义令牌名。亮暗主题均应验证焦点、文字、边界和状态。
- 键盘焦点必须具有可见的环或轮廓。触控热区至少为 44×44px。启用减少动效时，三个动效时长均为 0ms，加载状态仍需显示文字。

## 代码审阅检查清单

- [ ] 颜色、字号、间距、圆角、阴影和动效时长均通过令牌取值，禁止硬编码。
- [ ] 按语义使用 **--al-** 令牌，禁止按接近的颜色值选令牌。
- [ ] 状态有可辨认的图标或文字，含义可在没有颜色提示时理解。
- [ ] 键盘焦点有可见的环或轮廓，焦点反馈不能仅依赖颜色变化。
- [ ] 字号乘以 **--al-font-scale**。
- [ ] 触控设备上的实际操作热区至少为 44×44px。
- [ ] **prefers-reduced-motion: reduce** 下三个动效时长均归零，加载仍提供文字。
- [ ] 暗色模式由 **html[data-color-mode]** 驱动，亮暗主题下的对比度均符合约束。
- [ ] 新增令牌须说明适用语义，并确认现有令牌无同义项。
- [ ] 令牌字典与可复制 CSS 的名称、值及条件覆盖一致。

## 令牌字典

可复制 CSS 是共享令牌名称和值的唯一事实源。下表用于查阅，暗色列的「沿用」表示与亮色或通用值相同。触控与减少动效的条件覆盖列在本节末尾。

### 表面

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-bg-canvas`|窗口与侧栏|`#F7F8FA`|`#0F1216`|
|`--al-bg-surface`|内容卡片|`#FFFFFF`|`#161A20`|
|`--al-bg-subtle`|表头与内嵌区|`#F2F4F7`|`#1C2128`|
|`--al-bg-overlay`|浮层与菜单|`#FFFFFF`|`#1F242B`|
|`--al-bg-inverse`|反色提示条|`#101828`|`#2A3038`|
|`--al-bg-hover`|悬停叠层|`rgba(16, 24, 40, 0.04)`|`rgba(255, 255, 255, 0.06)`|
|`--al-bg-active`|按下叠层|`rgba(16, 24, 40, 0.07)`|`rgba(255, 255, 255, 0.10)`|
|`--al-bg-scrim`|模态遮罩|`rgba(16, 24, 40, 0.45)`|`rgba(0, 0, 0, 0.62)`|

### 文字

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-fg-primary`|标题与正文|`#101828`|`#F2F4F7`|
|`--al-fg-secondary`|辅助说明|`#475467`|`#C1C7D0`|
|`--al-fg-tertiary`|时间与元数据|`#5F697B`|`#98A2B3`|
|`--al-fg-disabled`|禁用文字|`#687386`|`#8791A3`|
|`--al-fg-inverse`|反色提示文字|`#FFFFFF`|`#F2F4F7`|

### 边界

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-border-subtle`|弱分隔线|`#EEF0F4`|`rgba(255, 255, 255, 0.06)`|
|`--al-border-default`|卡片边框|`#E4E7EC`|`rgba(255, 255, 255, 0.10)`|
|`--al-border-strong`|输入框与必要边界|`#788294`|`#788599`|

### 品牌

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-accent`|主要操作与链接|`#4A55E0`|`#8D98FF`|
|`--al-accent-hover`|主要操作悬停|`#3F49CC`|`#A3ACFF`|
|`--al-accent-pressed`|主要操作按下|`#353DB0`|`#7B87F5`|
|`--al-accent-subtle`|选中底色|`#EEF0FF`|`rgba(141, 152, 255, 0.14)`|
|`--al-accent-border`|选中描边|`#C7CCFB`|`rgba(141, 152, 255, 0.32)`|
|`--al-accent-on`|实心主按钮文字|`#FFFFFF`|`#101828`|

### 错误

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-danger`|错误文字与图标|`#B42318`|`#FDA29B`|
|`--al-danger-bg`|错误浅底|`#FEF3F2`|`rgba(253, 162, 155, 0.12)`|
|`--al-danger-border`|错误装饰边框|`#FDA29B`|`rgba(253, 162, 155, 0.32)`|
|`--al-danger-strong`|错误强调文字|`#912018`|`#FECDCA`|
|`--al-danger-on`|错误实底上的文字|`#FFFFFF`|`#101828`|

### 成功

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-success`|成功文字与图标|`#067647`|`#75E0A7`|
|`--al-success-bg`|成功浅底|`#ECFDF3`|`rgba(117, 224, 167, 0.12)`|
|`--al-success-border`|成功装饰边框|`#ABEFC6`|`rgba(117, 224, 167, 0.32)`|
|`--al-success-strong`|成功强调文字|`#05603A`|`#A6F4C5`|
|`--al-success-on`|成功实底上的文字|`#FFFFFF`|`#101828`|

### 警告

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-warning`|警告文字与图标|`#B54708`|`#FEC84B`|
|`--al-warning-bg`|警告浅底|`#FFFAEB`|`rgba(254, 200, 75, 0.14)`|
|`--al-warning-border`|警告装饰边框|`#FEDF89`|`rgba(254, 200, 75, 0.34)`|
|`--al-warning-strong`|警告强调文字|`#93370D`|`#FEDF89`|
|`--al-warning-on`|警告实底上的文字|`#FFFFFF`|`#101828`|

### 信息

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-info`|信息文字与图标|`#175CD3`|`#84CAFF`|
|`--al-info-bg`|信息浅底|`#EFF8FF`|`rgba(132, 202, 255, 0.14)`|
|`--al-info-border`|信息装饰边框|`#B2DDFF`|`rgba(132, 202, 255, 0.34)`|
|`--al-info-strong`|信息强调文字|`#1849A9`|`#B2DDFF`|
|`--al-info-on`|信息实底上的文字|`#FFFFFF`|`#101828`|

### 焦点

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-focus-color`|键盘焦点色|`#4A55E0`|`#8D98FF`|
|`--al-focus-ring`|卡片上的双层焦点环|`0 0 0 2px var(--al-bg-surface), 0 0 0 4px var(--al-focus-color)`|沿用|
|`--al-focus-ring-flat`|非卡片背景的焦点环|`0 0 0 3px var(--al-focus-color)`|沿用|

### 字体

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-font-ui`|界面字体|`'Manrope', 'Noto Sans SC', 'Microsoft YaHei UI', system-ui, sans-serif`|沿用|
|`--al-font-mono`|等宽字体|`'Cascadia Code', 'SFMono-Regular', Consolas, monospace`|沿用|
|`--al-font-scale`|用户字号倍率|`1`|沿用|

### 字号

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-text-2xs`|仅装饰计数|`11px`|沿用|
|`--al-text-xs`|状态标签与时间|`12px`|沿用|
|`--al-text-sm`|表格与次要操作|`13px`|沿用|
|`--al-text-base`|正文与按钮|`14px`|沿用|
|`--al-text-lg`|输入与小标题|`16px`|沿用|
|`--al-text-xl`|弹窗标题|`20px`|沿用|
|`--al-text-2xl`|页面标题|`26px`|沿用|
|`--al-text-3xl`|概览数字|`32px`|沿用|
|`--al-text-4xl`|展示大字|`40px`|沿用|

### 行高

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-leading-tight`|大标题|`1.2`|沿用|
|`--al-leading-snug`|小标题|`1.4`|沿用|
|`--al-leading-base`|正文|`1.55`|沿用|
|`--al-leading-loose`|长段落|`1.7`|沿用|

### 字重

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-weight-regular`|常规|`400`|沿用|
|`--al-weight-medium`|强调|`500`|沿用|
|`--al-weight-semibold`|标签与按钮|`600`|沿用|
|`--al-weight-bold`|标题|`700`|沿用|

### 间距

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-space-2`|光学校正|`2px`|沿用|
|`--al-space-4`|图标与小标记|`4px`|沿用|
|`--al-space-6`|紧凑间隔|`6px`|沿用|
|`--al-space-8`|图文间隔|`8px`|沿用|
|`--al-space-12`|字段内部|`12px`|沿用|
|`--al-space-16`|组内间隔|`16px`|沿用|
|`--al-space-24`|卡片内边距|`24px`|沿用|
|`--al-space-32`|页面留白|`32px`|沿用|
|`--al-space-48`|大区块间隔|`48px`|沿用|

### 圆角

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-radius-chip`|徽标|`6px`|沿用|
|`--al-radius-control`|按钮与输入|`8px`|沿用|
|`--al-radius-card`|卡片与菜单|`12px`|沿用|
|`--al-radius-sheet`|弹窗与抽屉|`16px`|沿用|
|`--al-radius-pill`|胶囊与头像|`999px`|沿用|

### 阴影

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-shadow-1`|卡片|`0 1px 2px rgba(16, 24, 40, 0.06), 0 1px 3px rgba(16, 24, 40, 0.10)`|`0 1px 2px rgba(0, 0, 0, 0.32)`|
|`--al-shadow-2`|菜单与气泡|`0 8px 24px -4px rgba(16, 24, 40, 0.12), 0 2px 8px -2px rgba(16, 24, 40, 0.08)`|`0 8px 24px -4px rgba(0, 0, 0, 0.42)`|
|`--al-shadow-3`|抽屉与弹窗|`0 24px 48px -12px rgba(16, 24, 40, 0.18)`|`0 24px 48px -12px rgba(0, 0, 0, 0.55)`|

### 动效

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-duration-fast`|悬停与按下|`120ms`|沿用|
|`--al-duration-base`|菜单展开|`180ms`|沿用|
|`--al-duration-slow`|抽屉进出|`240ms`|沿用|
|`--al-ease-standard`|通用缓动|`cubic-bezier(0.2, 0, 0, 1)`|沿用|
|`--al-ease-entrance`|进入缓动|`cubic-bezier(0.16, 1, 0.3, 1)`|沿用|
|`--al-ease-exit`|退出缓动|`cubic-bezier(0.4, 0, 1, 1)`|沿用|

### 层级

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-z-sticky`|固定表头|`10`|沿用|
|`--al-z-dropdown`|下拉菜单|`100`|沿用|
|`--al-z-overlay`|遮罩|`200`|沿用|
|`--al-z-modal`|模态框|`300`|沿用|
|`--al-z-toast`|消息提示|`400`|沿用|
|`--al-z-tooltip`|工具提示|`500`|沿用|

### 控件

|令牌|用途|亮色或通用值|暗色|
|---|---|---|---|
|`--al-control-h-sm`|紧凑工具条|`28px`|沿用|
|`--al-control-h-md`|常规按钮|`34px`|沿用|
|`--al-control-h-lg`|大按钮|`40px`|沿用|
|`--al-icon-sm`|小图标|`14px`|沿用|
|`--al-icon-md`|常规图标|`16px`|沿用|
|`--al-icon-lg`|大图标|`20px`|沿用|
|`--al-row-h-compact`|紧凑行|`40px`|沿用|
|`--al-row-h-regular`|常规行|`48px`|沿用|
|`--al-row-h-loose`|宽松行|`56px`|沿用|
|`--al-rail-w`|导航栏|`64px`|沿用|
|`--al-panel-w`|分组面板|`264px`|沿用|
|`--al-drawer-w`|编辑抽屉|`560px`|沿用|
|`--al-tap-min`|桌面最小热区|`28px`|沿用|

### 条件覆盖

|令牌|条件|覆盖值|
|---|---|---|
|`--al-tap-min`|`any-pointer: coarse`|`44px`|
|`--al-duration-fast`|`prefers-reduced-motion: reduce`|`0ms`|
|`--al-duration-base`|`prefers-reduced-motion: reduce`|`0ms`|
|`--al-duration-slow`|`prefers-reduced-motion: reduce`|`0ms`|

## 可复制 CSS

```css
:root {
  --al-bg-canvas: #F7F8FA;
  --al-bg-surface: #FFFFFF;
  --al-bg-subtle: #F2F4F7;
  --al-bg-overlay: #FFFFFF;
  --al-bg-inverse: #101828;
  --al-bg-hover: rgba(16, 24, 40, 0.04);
  --al-bg-active: rgba(16, 24, 40, 0.07);
  --al-bg-scrim: rgba(16, 24, 40, 0.45);
  --al-fg-primary: #101828;
  --al-fg-secondary: #475467;
  --al-fg-tertiary: #5F697B;
  --al-fg-disabled: #687386;
  --al-fg-inverse: #FFFFFF;
  --al-border-subtle: #EEF0F4;
  --al-border-default: #E4E7EC;
  --al-border-strong: #788294;
  --al-accent: #4A55E0;
  --al-accent-hover: #3F49CC;
  --al-accent-pressed: #353DB0;
  --al-accent-subtle: #EEF0FF;
  --al-accent-border: #C7CCFB;
  --al-accent-on: #FFFFFF;
  --al-danger: #B42318;
  --al-danger-bg: #FEF3F2;
  --al-danger-border: #FDA29B;
  --al-danger-strong: #912018;
  --al-danger-on: #FFFFFF;
  --al-success: #067647;
  --al-success-bg: #ECFDF3;
  --al-success-border: #ABEFC6;
  --al-success-strong: #05603A;
  --al-success-on: #FFFFFF;
  --al-warning: #B54708;
  --al-warning-bg: #FFFAEB;
  --al-warning-border: #FEDF89;
  --al-warning-strong: #93370D;
  --al-warning-on: #FFFFFF;
  --al-info: #175CD3;
  --al-info-bg: #EFF8FF;
  --al-info-border: #B2DDFF;
  --al-info-strong: #1849A9;
  --al-info-on: #FFFFFF;
  --al-focus-color: #4A55E0;
  --al-focus-ring: 0 0 0 2px var(--al-bg-surface), 0 0 0 4px var(--al-focus-color);
  --al-focus-ring-flat: 0 0 0 3px var(--al-focus-color);
  --al-font-ui: 'Manrope', 'Noto Sans SC', 'Microsoft YaHei UI', system-ui, sans-serif;
  --al-font-mono: 'Cascadia Code', 'SFMono-Regular', Consolas, monospace;
  --al-font-scale: 1;
  --al-text-2xs: 11px;
  --al-text-xs: 12px;
  --al-text-sm: 13px;
  --al-text-base: 14px;
  --al-text-lg: 16px;
  --al-text-xl: 20px;
  --al-text-2xl: 26px;
  --al-text-3xl: 32px;
  --al-text-4xl: 40px;
  --al-leading-tight: 1.2;
  --al-leading-snug: 1.4;
  --al-leading-base: 1.55;
  --al-leading-loose: 1.7;
  --al-weight-regular: 400;
  --al-weight-medium: 500;
  --al-weight-semibold: 600;
  --al-weight-bold: 700;
  --al-space-2: 2px;
  --al-space-4: 4px;
  --al-space-6: 6px;
  --al-space-8: 8px;
  --al-space-12: 12px;
  --al-space-16: 16px;
  --al-space-24: 24px;
  --al-space-32: 32px;
  --al-space-48: 48px;
  --al-radius-chip: 6px;
  --al-radius-control: 8px;
  --al-radius-card: 12px;
  --al-radius-sheet: 16px;
  --al-radius-pill: 999px;
  --al-shadow-1: 0 1px 2px rgba(16, 24, 40, 0.06), 0 1px 3px rgba(16, 24, 40, 0.10);
  --al-shadow-2: 0 8px 24px -4px rgba(16, 24, 40, 0.12), 0 2px 8px -2px rgba(16, 24, 40, 0.08);
  --al-shadow-3: 0 24px 48px -12px rgba(16, 24, 40, 0.18);
  --al-duration-fast: 120ms;
  --al-duration-base: 180ms;
  --al-duration-slow: 240ms;
  --al-ease-standard: cubic-bezier(0.2, 0, 0, 1);
  --al-ease-entrance: cubic-bezier(0.16, 1, 0.3, 1);
  --al-ease-exit: cubic-bezier(0.4, 0, 1, 1);
  --al-z-sticky: 10;
  --al-z-dropdown: 100;
  --al-z-overlay: 200;
  --al-z-modal: 300;
  --al-z-toast: 400;
  --al-z-tooltip: 500;
  --al-control-h-sm: 28px;
  --al-control-h-md: 34px;
  --al-control-h-lg: 40px;
  --al-icon-sm: 14px;
  --al-icon-md: 16px;
  --al-icon-lg: 20px;
  --al-row-h-compact: 40px;
  --al-row-h-regular: 48px;
  --al-row-h-loose: 56px;
  --al-rail-w: 64px;
  --al-panel-w: 264px;
  --al-drawer-w: 560px;
  --al-tap-min: 28px;
}
:root[data-color-mode="dark"] {
  --al-bg-canvas: #0F1216;
  --al-bg-surface: #161A20;
  --al-bg-subtle: #1C2128;
  --al-bg-overlay: #1F242B;
  --al-bg-inverse: #2A3038;
  --al-bg-hover: rgba(255, 255, 255, 0.06);
  --al-bg-active: rgba(255, 255, 255, 0.10);
  --al-bg-scrim: rgba(0, 0, 0, 0.62);
  --al-fg-primary: #F2F4F7;
  --al-fg-secondary: #C1C7D0;
  --al-fg-tertiary: #98A2B3;
  --al-fg-disabled: #8791A3;
  --al-fg-inverse: #F2F4F7;
  --al-border-subtle: rgba(255, 255, 255, 0.06);
  --al-border-default: rgba(255, 255, 255, 0.10);
  --al-border-strong: #788599;
  --al-accent: #8D98FF;
  --al-accent-hover: #A3ACFF;
  --al-accent-pressed: #7B87F5;
  --al-accent-subtle: rgba(141, 152, 255, 0.14);
  --al-accent-border: rgba(141, 152, 255, 0.32);
  --al-accent-on: #101828;
  --al-danger: #FDA29B;
  --al-danger-bg: rgba(253, 162, 155, 0.12);
  --al-danger-border: rgba(253, 162, 155, 0.32);
  --al-danger-strong: #FECDCA;
  --al-danger-on: #101828;
  --al-success: #75E0A7;
  --al-success-bg: rgba(117, 224, 167, 0.12);
  --al-success-border: rgba(117, 224, 167, 0.32);
  --al-success-strong: #A6F4C5;
  --al-success-on: #101828;
  --al-warning: #FEC84B;
  --al-warning-bg: rgba(254, 200, 75, 0.14);
  --al-warning-border: rgba(254, 200, 75, 0.34);
  --al-warning-strong: #FEDF89;
  --al-warning-on: #101828;
  --al-info: #84CAFF;
  --al-info-bg: rgba(132, 202, 255, 0.14);
  --al-info-border: rgba(132, 202, 255, 0.34);
  --al-info-strong: #B2DDFF;
  --al-info-on: #101828;
  --al-focus-color: #8D98FF;
  --al-shadow-1: 0 1px 2px rgba(0, 0, 0, 0.32);
  --al-shadow-2: 0 8px 24px -4px rgba(0, 0, 0, 0.42);
  --al-shadow-3: 0 24px 48px -12px rgba(0, 0, 0, 0.55);
}
@media (any-pointer: coarse) {
  :root { --al-tap-min: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  :root { --al-duration-fast: 0ms; --al-duration-base: 0ms; --al-duration-slow: 0ms; }
}
```

## 附录 A　对比度约束

普通文字至少为 4.5:1。大文字至少为 3:1，即常规字重至少 24 CSS px，或粗体至少约 18.67 CSS px。识别控件和焦点所需的非文字图形，与相邻颜色的对比度至少为 3:1。

下表为指定前景与背景的校验值，表中省略 `--al-` 前缀。对比度按 sRGB 相对亮度计算，透明背景先合成到对应主题的 `--al-bg-surface`。前 14 项为文字组合，最后两项为非文字组合。使用其他底色或叠层时，应按实际合成结果校验。

|前景令牌|背景令牌|亮色|暗色|
|---|---|---:|---:|
|fg-primary|bg-surface|17.75|15.85|
|fg-secondary|bg-surface|7.69|10.27|
|fg-tertiary|bg-canvas|5.21|7.29|
|accent-on|accent|5.73|6.82|
|accent-on|accent-hover|6.92|8.37|
|accent-on|accent-pressed|8.59|5.60|
|danger|danger-bg|6.05|7.16|
|danger-on|danger|6.57|9.14|
|success|success-bg|5.40|8.31|
|success-on|success|5.69|10.97|
|warning|warning-bg|5.20|8.23|
|warning-on|warning|5.43|11.47|
|info|info-bg|5.57|7.33|
|info-on|info|5.99|10.03|
|border-strong|bg-surface|3.88|4.67|
|focus-color|bg-surface|5.73|6.71|

## 附录 B　非共享/运行时变量

以下变量为当前项目中的局部样式或运行时声明，不属于共享设计令牌审阅范围。按现有声明保留，供读者辨认。

```css
:root {
  --canvas-deep: var(--al-bg-subtle);
  --row-entry-step: 35ms;
  --row-entry-max: 8;
  --interface-scale: 1;
  --state-selected-bar: inset 2px 0 0 var(--al-accent);
  --state-disabled-opacity: 0.4;
  --table-header-divider-width: 1px;
  --table-header-divider-height: 18px;
  --table-header-divider-color: color-mix(
    in srgb,
    var(--al-fg-secondary) 22%,
    transparent
  );
  --menu-text: calc(var(--al-text-base) * var(--al-font-scale, 1));
  --menu-label: calc(var(--al-text-xs) * var(--al-font-scale, 1));
  --panel-pad: 0 var(--al-space-24) var(--al-space-24);
  --tracking-tight: -0.02em;
  --tracking-normal: 0;
  --tracking-wide: 0.06em;
  --state-hover-border: color-mix(in srgb, var(--al-fg-primary) 16%, transparent);
}
```
