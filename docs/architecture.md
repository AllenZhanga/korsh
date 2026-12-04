# Korsh 微内核与插件协议设计规范

> 版本：`v0.1.0`（Phase 1 基线规范）  
> 目标：构建**内核简单、扩展性强、高颜值、轻量级**的跨平台现代 SSH 桌面工作台，并将所有非核心能力（SFTP、端口转发、状态监控、主题、命令扩展等）收敛到统一的插件与能力边界模型之下。

---

## 1. 架构愿景与四层边界模型

Korsh 从第一天起严格贯彻**无头微内核（Headless Microkernel）**与**UI 壳解耦**设计，整体划分为清晰的一体四层：

```mermaid
flowchart TB
    subgraph L4["第四层：官方与社区插件 (plugins/* & 第三方扩展)"]
        P_SFTP["@korsh/plugin-sftp + korsh.sftp"]
        P_TUN["@korsh/plugin-tunnels + korsh.tunnels"]
        P_THEME["主题 JSON 插件 (Obsidian / Paper / Nordic)"]
    end

    subgraph L3["第三层：桌面前端与插件 SDK (apps/desktop & packages/sdk)"]
        UI_SHELL["React 19 + Tailwind v4 工作台壳 (分屏 / 标签 / 命令面板)"]
        XTERM["xterm.js + WebGL / Canvas 回退"]
        SDK["@korsh/sdk (SlotRegistry / CommandRegistry / Theme Engine)"]
    end

    subgraph L2["第二层：Tauri v2 薄壳 (crates/korsh-tauri)"]
        IPC["IPC Commands (控制面 JSON)"]
        CHAN["Channel<InvokeResponseBody::Raw> (高速二进制终端流)"]
        BUS_BRIDGE["EventBus -> Tauri Event (korsh://bus)"]
    end

    subgraph L1["第一层：纯 Rust 无头微内核 (crates/korsh-core)"]
        SESSION["session (russh + tokio / ProxyJump / Loopback)"]
        VAULT["vault (~/.ssh/config + SecretStore / keyring)"]
        BUS["bus (EventBus + CommandDispatcher)"]
        PLUGIN["plugin (PluginRegistry + Capability 沙箱边界)"]
    end

    P_SFTP --> SDK
    P_TUN --> SDK
    P_THEME --> SDK
    UI_SHELL --> SDK
    UI_SHELL --> XTERM
    XTERM <-->|"Uint8Array 二进制帧"| CHAN
    UI_SHELL <-->|"invoke / listen"| IPC
    UI_SHELL <---|"korsh://bus"| BUS_BRIDGE
    IPC --> BUS
    CHAN --> SESSION
    BUS_BRIDGE --> BUS
    PLUGIN --> BUS
    PLUGIN --> SESSION
    PLUGIN --> VAULT
```

### 核心约束：`korsh-core` 零 Tauri 依赖原则

- `crates/korsh-core/Cargo.toml` **禁止直接或间接引入 `tauri`、`wry`、`tao` 或任何 WebView 依赖**。
- 所有生命周期管理、SSH 协议栈、配置解析、凭据存储、插件注册与事件总线均以纯 `tokio` + `serde` 原语实现。
- 这一边界保证：
  1. **无头自动化测试**：全部内核逻辑可在无 GUI、无 D-Bus 的 CI 环境下毫秒级执行。
  2. **多端宿主复用**：同一份 `korsh-core` 可直接驱动桌面端（`korsh-tauri`）、伴生命令行工具（`korsh` CLI）或未来的远程 Daemon。

---

## 2. 微内核四大子系统 (`korsh-core`)

### 2.1 `session` — SSH 会话与多路复用引擎

基于 `russh` + `tokio` 构建异步会话调度器 `SessionManager`，支持多会话并发、多路复用、动态 PTY 调整、多跳跳板机（`ProxyJump`）及可插拔传输层（真实 SSH 与内置 `Loopback` 本地回环演示会话）。

#### 会话状态机

```mermaid
stateDiagram-v2
    [*] --> Connecting: connect_ssh() / connect_loopback()
    Connecting --> Connected: 握手 + 鉴权 + PTY/Shell 就绪
    Connecting --> Error: 网络超时 / HostKey 拒绝 / 鉴权失败
    Connected --> Disconnected: 远端 EOF / exit / disconnect()
    Connected --> Error: 通道异常中断
    Error --> [*]
    Disconnected --> [*]
```

#### 多跳连接（`ProxyJump`）建立流程

当目标主机配置了 `proxy_jump`（例如 `ops@bastion.corp:2222`）时，`korsh-core` 不依赖外部 `ssh` 二进制，而是完全在 Rust 进程内完成流嵌套：

1. 首先与跳板机建立 `russh::client::Handle` 并完成认证。
2. 调用 `jump_handle.channel_open_direct_tcpip(target_host, target_port, "127.0.0.1", 0)` 在跳板机打开到目标内网地址的直通 TCP 隧道。
3. 将隧道转为实现 `AsyncRead + AsyncWrite + Unpin + Send` 的字节流（`channel.into_stream()`）。
4. 调用 `russh::client::connect_stream(config, stream, handler)` 在加密隧道内部直接完成第二跳的 SSH 握手与会话复用。

#### PTY 双向解耦与写端控制消息

每个已连接会话持有独立的控制通道 `mpsc::Sender<SessionControl>` 与输出通道 `mpsc::Receiver<Bytes>`：
- **写通道任务**：消费 `SessionControl::Input(Bytes)`、`SessionControl::Resize { cols, rows }`、`SessionControl::Disconnect`，通过 `ChannelWriteHalf::data_bytes` 零拷贝写入。
- **读通道任务**：监听 `ChannelMsg::Data` 与 `ChannelMsg::ExtendedData`，以 `bytes::Bytes` 转发至输出通道，并在通道关闭/EOF 时向总线发布 `CoreEvent::SessionStateChanged`。

#### Host Key 校验策略（`HostKeyPolicy`）

- `KnownHosts`：按 OpenSSH `known_hosts` 语义校验服务器公钥指纹（`russh::keys::PublicKeyOrCertificate`），并触发 `CoreEvent::HostKeyObserved`。
- `AcceptAll`：仅作为开发调试或明确授权的显式策略（默认不建议用于不受信任公网生产环境）。

---

### 2.2 `vault` — 主机清单解析与密钥保险库

#### `~/.ssh/config` 解析规则 (`vault::ssh_config`)

`SshConfig` 解析器原生兼容 OpenSSH 配置语义：
- **多模式与通配符匹配**：支持 `Host app-*.prod !app-canary.prod`、通配符 `*` / `?` 与否定模式 `!pattern`。
- **首匹配优先（First-match-wins）**：严格遵守 OpenSSH 规则——对某个主机名遍历匹配的所有 `Host` 块时，每个指令以**最先出现的值**为准。
- **语法兼容**：支持空白分隔与 `Key=Value` 写法、带引号的值、`#` 行内与整行注释、`~/` 路径展开以及安全限深的 `Include` 文件包含。
- **实体主机聚合 (`list_concrete_hosts`)**：自动过滤纯通配块（如 `Host *`）本身作为独立主机展示，同时将其通用配置（如 `User`、`IdentityFile`、`ProxyJump`）合并到具体的实体主机条目（`HostEntry`）中。

#### 凭据抽象 (`SecretStore`)

- 定义跨平台异步/线程安全接口 `SecretStore`（`get_secret` / `set_secret` / `delete_secret`）。
- **生产实现 (`OsKeyringStore`)**：基于 `keyring` v4 对接 macOS Keychain、Windows Credential Manager 与 Linux Secret Service（纯 Rust `zbus` 传输，无需系统级 `libsecret-1` C 动态库即可静态构建）。
- **测试与沙箱实现 (`MemorySecretStore`)**：基于 `RwLock<HashMap<String, String>>`，保障无头测试与隔离环境零副作用。

---

### 2.3 `bus` — 统一事件总线与命令分发

微内核内部及跨层通信完全依赖两大总线原语：

1. **强类型事件总线 (`EventBus`)**
   - 底层使用 `tokio::sync::broadcast::Sender<CoreEvent>`（默认缓冲 256 条）。
   - 核心事件标签（`#[serde(tag = "type", rename_all = "snake_case")]`）：
     - `session_state_changed`：`{ session_id, state, detail }`
     - `host_key_observed`：`{ host, port, key_type, fingerprint, accepted }`
     - `plugin_state_changed`：`{ plugin_id, state }`
     - `notification`：`{ level, title, message }`

2. **结构化命令分发器 (`CommandDispatcher`)**
   - 维护命令表 `command_id -> (CommandMetadata, AsyncCommandHandler)`。
   - 统一接收 `(command_id: &str, params: serde_json::Value) -> Result<serde_json::Value>`。
   - 内置插件与未来外部插件通过声明式命令注册自己的能力（如 `sftp.list_directory`、`tunnels.list`、`tunnels.create`），由前端或 CLI 经同一入口调用。

---

### 2.4 `plugin` — 插件清单、权限模型与运行时演进

#### 插件清单规范 (`korsh-plugin.json`)

```json
{
  "id": "korsh.sftp",
  "name": "SFTP File Browser",
  "version": "0.1.0",
  "description": "Remote SFTP file browser bound to active SSH sessions",
  "api_version": "0.1",
  "permissions": ["ssh.session:read", "ssh.channel:open", "command:register", "ui.slot:sidebar"],
  "builtin": true
}
```

#### Capability 权限边界 (`Permission`)

所有插件在激活时仅获得受控的 `PluginContext`，调用敏感 API 前执行强制能力检查（未声明即返回 `KorshError::PermissionDenied`）：

| 权限标识 | 对应枚举 | 授权范围 |
| --- | --- | --- |
| `ssh.session:read` | `SshSessionRead` | 读取当前会话列表与状态 |
| `ssh.session:open` | `SshSessionOpen` | 发起新的 SSH 或回环连接 |
| `ssh.channel:open` | `SshChannelOpen` | 在已有会话中打开子系统或端口转发通道（如 SFTP） |
| `vault.hosts:read` | `VaultHostsRead` | 读取解析后的 `~/.ssh/config` 主机清单 |
| `vault.secrets:read` | `VaultSecretsRead` | 按需读取特定作用域密钥（默认严格限制） |
| `command:register` | `CommandRegister` | 向 `CommandDispatcher` 注册后台命令 |
| `ui.slot:*` | `UiSlot` | 向前端六大扩展槽注入视图或操作组件 |
| `net.listen` | `NetListen` | 绑定本地回环监听端口（用于本地/动态端口转发） |

#### 生命周期状态机与运行时演进

```mermaid
stateDiagram-v2
    [*] --> Registered: registry.register()
    Registered --> Active: activate() -> on_activate(ctx)
    Registered --> Failed: 清单校验或权限拒绝失败
    Active --> Disabled: deactivate() -> on_deactivate()
    Disabled --> Active: activate()
```

- **Phase 1（当前基线）**：内置插件通过纯 Rust `KorshPlugin` trait 编译期挂载至 `PluginRegistry`，零进程间通信开销；前端通过 `@korsh/sdk` 静态/模块联邦注册 UI。
- **Phase 2**：支持独立进程扩展（基于 `stdio` / Unix Socket 的 JSON-RPC 2.0 协议，继续沿用 `PluginContext` Capability 鉴权与 `CommandDispatcher` 代理）。
- **Phase 3**：引入 WASM Component Model（`wasmtime` + WIT 接口定义），让社区插件可在跨平台、内存隔离、细粒度权限管控的沙箱中运行，前端则通过受限 WebWorker / Sandboxed ShadowRoot 托管 UI。

---

## 3. 高速二进制终端流协议 (`korsh-tauri` <-> `apps/desktop`)

传统基于 `app.emit("pty-output", json)` 的终端实现会经历 `Bytes -> Base64/UTF-8 校验 -> JSON 序列化 -> WebView JSON 解析` 的多重拷贝开销。Korsh 将**高速数据面**与**低频控制面**彻底分离：

```mermaid
sequenceDiagram
    participant XT as "xterm.js (WebGL)"
    participant FE as "korshBridge (JS)"
    participant IPC as "korsh-tauri (Channel)"
    participant CORE as "korsh-core (SessionManager)"

    FE->>IPC: invoke("session_connect", { config, onOutput: Channel })
    IPC->>CORE: sessions.connect_ssh(config)
    CORE-->>IPC: (SessionSummary, mpsc::Receiver<Bytes>)
    IPC-->>FE: SessionSummary

    loop 终端实时输出流 (零 JSON 序列化)
        CORE-->>IPC: Bytes chunk
        Note over IPC: Coalescing 批量合并 (<= 32KB)
        IPC->>FE: Channel.send(InvokeResponseBody::Raw(Vec<u8>))
        FE->>XT: terminal.write(Uint8Array)
    end

    loop 用户键盘输入与窗口缩放
        XT->>FE: onData(utf8) / ResizeObserver(cols, rows)
        FE->>IPC: invoke("session_write" / "session_resize")
        IPC->>CORE: SessionControl::Input / Resize
    end
```

### 数据面优化策略
1. **原生二进制通道**：使用 Tauri v2 `tauri::ipc::Channel<InvokeResponseBody>` 发送 `InvokeResponseBody::Raw(Vec<u8>)`，前端 `onmessage` 直接接收原始字节并转为 `Uint8Array` 喂给 `xterm.write()`。
2. **微批合并（Coalescing）背压**：当服务器执行 `cat` 或海量日志刷屏时，转发协程在 `output_rx.recv().await` 后立即通过 `try_recv()` 尽可能排空当前已就绪的缓冲区（单帧上限 32 KiB），将成百上千次小 IPC 调用折叠为单帧传输，避免阻塞 WebView 主线程。
3. **WebGL 优先 + Canvas 自动降级**：优先挂载 `@xterm/addon-webgl` 获得 GPU 字形图集缓存渲染；捕获到上下文丢失（`onContextLoss`）或无头/软件环境异常时自动回退至原生渲染器，保证稳定性。

### 控制面 IPC 命令清单

| IPC 命令 | 请求参数 | 返回类型 | 说明 |
| --- | --- | --- | --- |
| `session_connect` | `config: SessionConfig`, `on_output: Channel` | `SessionSummary` | 建立真实 SSH（或直连/ProxyJump）终端会话 |
| `session_connect_demo` | `label?: string`, `cols: number`, `rows: number`, `on_output: Channel` | `SessionSummary` | 启动内置 Rust 回环终端用于联调与演示 |
| `session_write` | `session_id: string`, `data: number[]` | `void` | 向会话写入原始终端输入字节 |
| `session_resize` | `session_id: string`, `cols: number`, `rows: number` | `void` | 同步终端 PTY 窗口行列数 |
| `session_disconnect` | `session_id: string` | `void` | 优雅断开会话并释放通道 |
| `session_list` | — | `SessionSummary[]` | 查询全部活跃/已结束会话摘要 |
| `vault_list_hosts` | — | `HostEntry[]` | 解析并返回 `~/.ssh/config` 主机列表 |
| `plugin_list` | — | `PluginInfo[]` | 查询微内核中全部插件清单与运行状态 |
| `command_dispatch` | `command: string`, `params: JSON` | `JSON` | 通过统一命令分发器执行内核或插件命令 |

内核事件统一经由 Tauri Event `korsh://bus` 广播给前端。

---

## 4. 前端扩展槽与主题即插件协议 (`@korsh/sdk`)

### 4.1 六大标准 UI 扩展槽 (`SlotId`)

`@korsh/sdk` 提供响应式 `SlotRegistry` 与 `CommandRegistry`，官方插件与核心面板使用完全相同的 API 注册界面：

| 槽位 ID | 渲染位置 | 典型用途 |
| --- | --- | --- |
| `sidebar.panel` | 左侧活动栏图标 + 可折叠侧边面板 | 主机清单、SFTP 文件浏览器、端口转发管理器 |
| `topbar.actions` | 顶部标签栏右侧操作区 | 快捷操作按钮、环境状态指示器 |
| `tab.view` | 主工作区自定义标签页视图 | 监控面板、系统信息卡片、日志审计视图 |
| `terminal.toolbar` | 单个终端窗格右上角工具条 | 录屏控制、编码切换、快捷片段注入 |
| `statusbar.left` | 底部状态栏左侧 | 活跃会话状态、活跃隧道计数 |
| `statusbar.right` | 底部状态栏右侧 | 主题快速切换、命令面板入口（`Cmd/Ctrl + K`） |

### 4.2 主题即插件协议 (`KorshTheme`)

一套纯 JSON 配置同时驱动桌面外壳的 CSS Variables（`--korsh-*`）与 `xterm.js` 的 `ITheme` 16 色 ANSI 调色板，并可声明原生窗口材质提示（macOS Vibrancy / Windows Mica）：

```json
{
  "id": "korsh-obsidian",
  "name": "Obsidian",
  "appearance": "dark",
  "vibrancy": {
    "macos": "underWindowBackground",
    "windows": "mica",
    "opacity": 0.94
  },
  "colors": {
    "bgBase": "#0d0f12",
    "bgSurface": "#13161b",
    "bgElevated": "#1a1e25",
    "bgHover": "#222730",
    "border": "#262b35",
    "borderStrong": "#353c4a",
    "textPrimary": "#e6e9ef",
    "textSecondary": "#9aa3b2",
    "textMuted": "#667080",
    "accent": "#38bdf8",
    "accentForeground": "#08121a",
    "success": "#34d399",
    "warning": "#fbbf24",
    "danger": "#f87171"
  },
  "terminal": {
    "background": "#0d0f12",
    "foreground": "#e6e9ef",
    "cursor": "#38bdf8",
    "cursorAccent": "#0d0f12",
    "selectionBackground": "rgba(56, 189, 248, 0.24)",
    "black": "#1a1e25",
    "red": "#f87171",
    "green": "#34d399",
    "yellow": "#fbbf24",
    "blue": "#60a5fa",
    "magenta": "#c084fc",
    "cyan": "#38bdf8",
    "white": "#cbd5e1",
    "brightBlack": "#475569",
    "brightRed": "#fca5a5",
    "brightGreen": "#6ee7b7",
    "brightYellow": "#fde047",
    "brightBlue": "#93c5fd",
    "brightMagenta": "#d8b4fe",
    "brightCyan": "#7dd3fc",
    "brightWhite": "#f8fafc"
  }
}
```

前端调用 `applyThemeToDocument(theme)` 即可在零刷新、零重挂载终端实例的情况下实时同步全窗口配色与终端画布。

---

## 5. 演进路线图与安全边界

### 分阶段演进
- **Phase 1（当前实现）**：纯 Rust 无头微内核 (`korsh-core`) + Tauri v2 二进制通道薄壳 (`korsh-tauri`) + React 19 分屏终端工作台 (`apps/desktop`) + `@korsh/sdk` + 内置 `@korsh/plugin-sftp` / `@korsh/plugin-tunnels` 原型闭环。
- **Phase 2（协议完善与凭据深化）**：接入 `russh-sftp` 完成真实远程文件系统读写上传下载；实现本地/远程/SOCKS5 动态端口转发真实 TCP 监听器；支持 `known_hosts` 交互式指纹确认弹窗与 Agent Forwarding。
- **Phase 3（社区生态与安全隔离）**：开放独立进程 JSON-RPC 与 `wasmtime` WIT 插件运行时；推出伴生 `korsh` CLI；支持外部主题包与扩展包市场清单校验及签名验证。

### 安全边界准则
1. **最小权限原则**：插件默认没有任何内核能力，必须在 `PluginManifest` 中显式声明 `Permission`，运行时由 `PluginContext` 逐次校验。
2. **凭据零明文落盘**：密码与私钥口令仅通过 `SecretStore` 交由系统原生钥匙串托管；前端状态树（Zustand）与总线事件（`CoreEvent`）严禁回传或广播明文秘钥。
3. **IPC 最小暴露面**：Tauri Capabilities 仅授予主窗口必需的最小权限集合，所有远程操作均经 `korsh-core` 统一鉴权与参数验证。
