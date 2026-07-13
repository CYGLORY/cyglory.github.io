# Token Pulse

Token Pulse 是一个用于查看 OpenAI 兼容 Usage API Token 使用量的运营看板。默认提供确定性演示数据，配置服务端环境变量后无需修改前端代码即可连接真实接口。

## 功能

- 总 Token、成本、预算使用率和请求数。
- 今天、昨天、过去 7/30/90 天的全局日期范围。
- 输入/输出 Token 小时或日趋势。
- 模型总量、输入、输出、缓存和请求 KPI，以及模型用量明细表。
- 项目和 API Key 归因。
- 多 TokenPro / OpenAI 兼容连接的添加、验证、重命名、删除、汇总与单连接筛选。
- 预算预测与告警状态。
- 日期、模型筛选与 URL 状态恢复；旧版 `days=7|30|90` 链接仍可读取。
- 可配置自动刷新、手动刷新、stale 数据回退和 CSV 导出。
- 桌面与移动端响应式布局。

## 运行

项目没有第三方运行依赖，需要 Node.js 20 或更高版本。

```powershell
node server.mjs
```

打开 [http://localhost:4173](http://localhost:4173)。

## 自动刷新

看板首次访问默认每 30 秒自动刷新，可在顶部筛选栏切换为关闭、5 秒、30 秒或 60 秒。选择保存在当前浏览器的本地存储中，下次访问会恢复上次设置，不会写入分享 URL 或服务端配置。

自动刷新会绕过服务端 60 秒新鲜缓存并请求上游最新数据；5 秒模式会产生较频繁的 Usage API 调用。浏览器进入后台或手机锁屏时自动暂停，回到页面后立即刷新一次。现有手动刷新按钮始终可用，手动刷新完成后会重新计算下一次自动刷新时间。

自动刷新控件会显示精确状态：正常计时为 `N 秒后刷新`，请求期间为 `正在刷新…`，页面在后台时为 `已暂停`，关闭自动刷新时为 `已关闭`。倒计时根据下一次刷新目标时间计算，页面进入后台时暂停；每次手动或自动请求完成后，都会按所选间隔重新开始倒计时。

## 手机局域网访问

手机与电脑连接同一可信局域网后，可将服务监听地址设为 `0.0.0.0`：

```dotenv
HOST=0.0.0.0
DASHBOARD_ACCESS_PASSWORD=your-strong-dashboard-password
```

服务会拒绝在没有访问密码时监听非本机地址。启动后，可用 `Get-NetIPAddress -AddressFamily IPv4` 查询电脑当前的局域网 IPv4 地址，并在手机上打开 `http://<局域网IPv4>:4173`。例如当前地址为 `192.168.31.189` 时，访问 `http://192.168.31.189:4173`，输入看板访问密码即可。访问密码只保存在 `.env.local`，不会进入 URL、日志、构建产物或 ZIP。

局域网使用 HTTP，只适用于可信家庭或办公网络。不要在公共 Wi-Fi 上开放，也不要把端口转发到互联网。

## 配置 TokenPro 真实接口

项目会自动读取被 Git 忽略的 `.env.local`：

```dotenv
USAGE_API_ADAPTER=tokenpro
USAGE_CONNECTION_NAME=默认连接
USAGE_API_BASE_URL=https://tokenpro.work
USAGE_API_KEY=your-tokenpro-api-key
USAGE_TIMEZONE=Asia/Shanghai
MONTHLY_BUDGET_USD=1000
```

启动服务后，`/api/health` 应返回 `mode: live`，看板状态显示“API 已连接”。TokenPro 适配器使用其公开 Key Usage 接口 `/v1/usage`，支持真实日趋势、模型排行、成本和请求量。TokenPro 不提供项目维度，因此项目归因使用连接名称；API Key 只显示后四位掩码。

TokenPro 不提供按模型拆分的日趋势。选择单模型时，KPI 和模型明细切换到该模型，日趋势会隐藏并显示明确说明。

TokenPro `/v1/usage` 也不提供小时 bucket。选择“今天”或“昨天”时，看板仍展示真实 KPI 和模型明细，但会静默隐藏小时趋势，不显示空图或提示，也不会估算、平均分配或在本地采样小时用量。汇总多个连接时，只要所选成功连接中包含 TokenPro，整个小时趋势都会按同一规则隐藏。

## 配置其他 OpenAI 兼容接口

在启动服务前设置环境变量：

```powershell
$env:USAGE_API_BASE_URL = "https://api.example.com"
$env:USAGE_API_KEY = "your-server-side-key"
$env:USAGE_API_PATH = "/v1/organization/usage/completions"
$env:MONTHLY_BUDGET_USD = "1000"
node server.mjs
```

删除 `USAGE_API_ADAPTER` 或保持为空。API Key 仅由服务端读取，不会进入浏览器包、URL 或错误消息。兼容接口需要支持 OpenAI Usage API 的 `data[].results[]` bucket 结构以及 `next_page` 分页字段。

“今天”和“昨天”会以 `bucket_width=1h` 请求 OpenAI 兼容接口；过去 7/30/90 天继续使用 `bucket_width=1d`。日期边界由服务端 `USAGE_TIMEZONE`（默认 `Asia/Shanghai`）计算，不依赖浏览器所在时区。

## 管理多个 API 连接

进入看板的“API Keys”页面，点击“添加连接”，填写连接名称、接口类型、服务地址和 API Key。OpenAI 兼容连接还需要确认 Usage 路径。服务端会先验证凭据，成功后保存到被 Git 忽略的 `.usage-connections.json`。

所有连接都可以修改显示名称；重命名不会修改 API Key、服务地址或接口类型。环境变量连接的名称覆盖与停用状态保存在不含密钥的 `.usage-environment.json`。停用默认连接不会擦除 `.env.local`，删除该覆盖文件即可恢复环境连接。

默认汇总所有连接；顶部“API 连接”筛选可切换到单个连接。一个连接失败时，其余连接仍会展示，并标记为“部分连接”。`.env.local` 中的连接继续作为只读“默认连接”使用，不能从页面删除。

完整 API Key 只存在于服务端进程和本地连接文件。浏览器、URL、日志、CSV、`dist` 和交付 ZIP 只包含连接 ID、名称与末四位掩码。请使用操作系统账户权限保护本地配置文件。

## 命令

```powershell
npm.cmd test
npm.cmd run build
npm.cmd start
```

- `test`：运行连接存储、脱敏、跨连接聚合与规范化测试。
- `build`：将静态应用复制到 `dist/`。
- `start`：启动同源静态服务和 `/api` 代理。

生产模式可设置 `$env:NODE_ENV = "production"`，服务将优先读取 `dist/`。

## API

- `GET /api/health`：服务状态、数据模式与连接数量。
- `POST /api/auth/login`：验证看板访问密码并设置 HttpOnly 会话 Cookie。
- `POST /api/auth/logout`：清除看板会话。
- `GET /api/connections`：返回脱敏连接列表。
- `POST /api/connections/validate`：验证连接但不保存。
- `POST /api/connections`：验证并保存连接。
- `PATCH /api/connections/:id`：修改页面创建的连接名称。
- `DELETE /api/connections/:id`：删除页面创建的连接。
- `GET /api/usage?range=today|yesterday|7|30|90&model=gpt-5&connection=连接ID`：返回规范化看板数据；省略 `connection` 时汇总全部连接。
- `GET /api/usage?start=YYYY-MM-DD&end=YYYY-MM-DD`：保留显式日期兼容方式，始终按日聚合。
- `force=1`：绕过 60 秒新鲜缓存，失败时保留最长 15 分钟的 stale 数据。

命名日期范围写入 URL 的 `range` 参数，默认 30 天时省略；服务端仍兼容读取旧版 `days=7|30|90`。响应 `meta` 包含 `range`、`granularity`、`hourlyAvailable` 和 `timezone`。模型明细包含模型、总 Token、输入、输出、请求、成本和占比七列。

显式日期范围限制为 1-180 天。上游请求超时为 12 秒，最多读取 20 页。

## 实现说明

批准规格原计划使用 React + Vite + Recharts。依赖安装已获授权，但当前环境无法访问 npm registry 且没有本地缓存，因此交付采用零依赖 ES 模块、Node 内置 HTTP 服务和原生 SVG。这一回退不改变视觉设计、API 契约、交互或安全边界，并保证当前环境可以直接运行和验证。
