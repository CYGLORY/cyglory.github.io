# Token Pulse 模型分析小时明细设计

## 目标

增强模型分析页的时间与模型明细能力。在保留过去 7、30、90 天范围的同时增加今天和昨天；单日模式在数据源真实支持时显示小时级输入/输出 Token 趋势，并增加范围 KPI 和模型明细表。

## 分析任务与交付形态

- 分析任务：Usage 时间变化、模型比较与单日运营监控。
- 数据形态：每日或小时级时间序列，加模型维度排名表。
- 交付形态：现有浏览器运营看板中的全局时间筛选和模型分析详情页。
- 主路线：现有 `/api/usage` 返回自适应粒度数据，一次请求驱动 KPI、趋势和模型表。
- 回退路线：当前连接集合不完整支持小时数据时，静默隐藏小时趋势，继续显示真实 KPI 和模型明细。

## 全局时间范围

现有日期下拉框增加以下选项，并在所有页面可用：

- 今天
- 昨天
- 过去 7 天
- 过去 30 天
- 过去 90 天

默认仍为过去 30 天。客户端状态使用 `range`，合法值为 `today | yesterday | 7 | 30 | 90`。URL 使用 `range` 参数；默认 30 天时省略。读取 URL 时继续兼容旧 `days=7|30|90` 参数，没有合法新旧参数时回退到 30 天。

所有 Usage 与 CSV 导出请求传递 `range`。日期边界由服务端按照 `USAGE_TIMEZONE` 计算，不依赖电脑、手机或浏览器本地时区。当前配置为 `Asia/Shanghai`。

## Usage API 契约

`GET /api/usage` 新增 `range=today|yesterday|7|30|90`。现有 `start`、`end` 继续作为兼容输入；新客户端只发送 `range`。服务端查询对象包含：

- `range`
- `start`
- `end`
- `days`
- `granularity: hour | day`
- 现有 `model`、`connection` 和 `force`

响应保持现有 `data.summary`、`data.daily`、`data.models`、`data.projects`、`data.apiKeys` 和 `data.availableModels`，并新增：

```json
{
  "data": {
    "hourly": [
      {
        "timestamp": "2026-07-13T00:00:00.000Z",
        "inputTokens": 0,
        "outputTokens": 0,
        "cachedInputTokens": 0,
        "requestCount": 0,
        "estimatedCost": null
      }
    ]
  },
  "meta": {
    "range": "today",
    "granularity": "hour",
    "hourlyAvailable": true,
    "timezone": "Asia/Shanghai"
  }
}
```

多日范围返回 `hourly: []`、`granularity: day`。单日范围即使没有 Usage 记录，只要所选连接都支持小时粒度，`hourlyAvailable` 仍为 `true`，前端显示现有空数据状态。

`hourly[].timestamp` 统一使用 UTC ISO 字符串；前端依据 `meta.timezone` 格式化为当地 `HH:mm`。只有显式 `range=today|yesterday` 触发小时粒度，兼容的 `start/end` 请求继续使用每日粒度，避免改变旧客户端行为。

## 数据源行为

### OpenAI 兼容连接

今天和昨天使用 `bucket_width=1h`，按现有模型、项目和 API Key 维度分组。服务端将小时 records 同时聚合为范围 summary、模型明细、项目/API Key 归因和 `data.hourly`。小时序列以配置时区对齐：

- 今天从 00:00 到当前小时；不补未来小时。
- 昨天从 00:00 到 23:00。
- 已经过但上游没有 bucket 的小时补 0，表示该小时无记录。

7、30、90 天继续使用 `bucket_width=1d` 和现有每日聚合。

### TokenPro 连接

TokenPro `/v1/usage` 真实响应只提供 `daily_usage` 和 `model_stats`，没有小时字段。今天和昨天仍以对应单日请求获取 summary、模型、项目和 API Key 数据，但返回 `hourlyAvailable: false`、`hourly: []`。

TokenPro 的小时能力限制不显示通知、警告、占位面板或解释文字。单日模型筛选也不生成现有“趋势不可拆分”警告；多日模型筛选继续沿用现有警告行为。

### 多连接聚合

小时趋势采用全有或全无规则：当前连接筛选范围内只要包含一个 `hourlyAvailable: false` 的连接，聚合结果即为 `hourlyAvailable: false` 且 `hourly: []`。不静默排除 TokenPro 后展示部分曲线，避免小时图与 KPI 总量不一致。

所有支持小时数据的连接按同一配置时区和小时 timestamp 合并。KPI、模型表和归因始终汇总全部当前连接，不受小时图是否可用影响。

### 演示数据

没有真实连接时，演示模式为今天和昨天生成确定性的小时 records，并标记为支持小时数据，用于验证界面；这不改变任何真实连接的能力判断。

## 模型分析页面

### KPI

模型分析页在内容顶部显示 5 个 KPI：

- 总 Token
- 输入 Token
- 输出 Token
- 缓存 Token
- 请求数

KPI 使用当前时间范围、模型筛选和连接筛选后的真实 summary。缓存数据不可区分来源时只显示已有 `cachedInputTokens`，不推导缓存命中率。

### 趋势图

趋势图改为全宽主图：

- `granularity: day`：继续显示原有每日输入/输出趋势。
- `granularity: hour` 且 `hourlyAvailable: true`：显示小时输入/输出趋势。
- `granularity: hour` 且 `hourlyAvailable: false`：完全不输出趋势 section。

小时图使用真实小时位置。X 轴最多显示约 6 个均匀分布的 `HH:mm` 标签，避免 24 个标签重叠；所有数据点通过键盘聚焦和 SVG `<title>` 提供精确日期、小时、输入和输出数值。图表标题使用“小时 Token 趋势”或“每日 Token 趋势”，副文案与粒度一致。

不增加参考图中的缓存创建、缓存读取或缓存命中率曲线，不增加双 Y 轴，也不复制其视觉风格。

### 模型明细表

现有模型排行列表替换为全宽模型明细表，按总 Token 降序，列为：

- 模型
- 总 Token
- 输入 Token
- 输出 Token
- 请求数
- 成本
- 占比

成本缺失时显示“不可用”，不估算。模型筛选为单模型时表格只显示该模型。表头保持静态，数值使用等宽数字并保留现有紧凑格式。

## 页面布局与移动端

桌面端阅读顺序为 KPI、全宽趋势（若可用）、全宽模型表。趋势隐藏时，模型表直接位于 KPI 下方，不保留空白区域。

其他页面在今天/昨天模式继续使用 `data.daily`，因此趋势若存在只显示该单日汇总；小时级图表仅属于模型分析页。

390 像素移动端：

- KPI 使用两列网格；最后一个 KPI 可占单列，不通过拉伸字体填满空间。
- 小时图保持完整宽度，只显示关键小时标签。
- 模型表使用现有横向滚动容器，不压缩长模型名称或数值列。
- 时间范围、模型、连接、自动刷新和导出控件继续保持现有无溢出布局。

## 状态、刷新与错误

自动刷新、倒计时、手动刷新、stale 数据和 401 登录跳转行为保持不变。选择时间范围后：

1. 更新 URL 状态。
2. 清除旧自动刷新目标。
3. 请求新范围数据。
4. 请求完成后从完整自动刷新间隔重新计时。

单个连接失败时沿用现有部分连接策略。小时能力不足不是错误，不生成 warning。小时数据为空但能力受支持时显示趋势空状态；小时能力不支持时不输出趋势 section。

## 文件边界

- `lib/range.mjs`：范围合法化、旧参数兼容、配置时区的今天/昨天日期与小时边界。
- `lib/usage.mjs`：从小时 records 生成 summary、daily、hourly、模型与归因。
- `lib/tokenpro.mjs`：输出小时能力元数据并抑制单日小时限制警告。
- `lib/demo.mjs`：为单日演示模式生成确定性的小时 records。
- `lib/multi-usage.mjs`：合并小时 buckets 并执行全有或全无能力规则。
- `server.mjs`：解析 range、选择上游 bucket、返回新增 meta，并让 CSV 使用同一范围。
- `app/app.js`：URL range 状态、全局范围选项、模型 KPI、小时/每日趋势和模型明细表。
- `app/styles.css`：模型详情布局、KPI 和响应式表格/图表。
- `app/index.html`：提升前端缓存版本。
- `test/`：范围、小时聚合、TokenPro 能力、多连接合并和现有兼容测试。
- `README.md`：记录范围、小时数据源差异和静默隐藏规则。

## 验收标准

1. 全局范围下拉框包含今天、昨天、7、30、90 天，默认 30 天。
2. 旧 `days=7|30|90` URL 仍可恢复，后续写入使用新 range 状态。
3. 服务端按照 `USAGE_TIMEZONE` 计算今天和昨天，跨午夜测试稳定。
4. OpenAI 单日请求使用 `1h` bucket，多日仍使用 `1d`。
5. TokenPro 单日 KPI 和模型表有真实数据，小时趋势静默隐藏。
6. 全部连接包含 TokenPro 时小时趋势静默隐藏，不展示部分连接曲线。
7. 支持小时数据时，今天不显示未来小时，昨天覆盖完整 24 小时。
8. 模型分析页显示 5 个 KPI、粒度正确的全宽趋势和 7 列模型明细表。
9. 小时 X 轴标签不重叠，数据点可通过键盘读取精确小时和值。
10. 桌面和 390 像素移动端无横向页面溢出、遮挡或不可操作控件。
11. 自动刷新倒计时、筛选、CSV、stale 回退和登录保护无回归。
12. 自动化测试、构建、浏览器控制台和敏感信息扫描通过。

## 非目标

- 不为 TokenPro 估算、平均分配或本地采样小时数据。
- 不新增独立小时 API、SSE 或 WebSocket。
- 不增加模型占比环图、缓存命中率或双 Y 轴。
- 不静默排除不支持小时数据的连接后展示部分趋势。
- 不改变 API Key、连接管理、认证或预算计算协议。
