# Korsh

**Korsh** 是一款基于 **Rust 无头微内核 + Tauri v2 + React / xterm.js** 打造的轻量级、高颜值、插件化现代 SSH 桌面工作台。

- **产品与仓库名**：`Korsh` / `korsh`
- **桌面 Bundle ID**：`dev.korsh.app`
- **Rust 微内核**：`korsh-core`（零 Tauri 依赖，可独立用于测试与未来伴生 CLI）
- **插件开发包**：`@korsh/sdk`、`@korsh/plugin-*`

详细设计请阅读：[微内核与插件协议设计规范](docs/architecture.md)。

---

## 仓库目录结构

```text
korsh/
├── docs/
│   └── architecture.md        # 微内核、流协议、扩展槽与主题协议设计文档
├── crates/
│   ├── korsh-core/            # 纯 Rust 无头微内核（不依赖 Tauri）
│   │   ├── src/session/       # russh + tokio：SSH 连接、ProxyJump、Loopback 演示终端
│   │   ├── src/vault/         # ~/.ssh/config 解析 + 系统钥匙串 SecretStore (keyring)
│   │   ├── src/bus/           # 统一事件总线 (EventBus) & 命令分发器 (CommandDispatcher)
│   │   └── src/plugin/        # 插件注册表、Capability 权限边界与内置 SFTP/Tunnels 插件
│   └── korsh-tauri/           # Tauri v2 薄壳：控制面 IPC + Channel 二进制终端流直推
├── packages/
│   └── sdk/                   # @korsh/sdk：UI 扩展槽 (SlotRegistry)、命令注册表与主题协议
├── plugins/
│   ├── sftp/                  # @korsh/plugin-sftp：SFTP 侧边栏插件
│   └── tunnels/               # @korsh/plugin-tunnels：端口转发管理插件
└── apps/
    └── desktop/               # React 19 + TypeScript + Tailwind v4 + xterm.js WebGL 工作台
```

---

## 快速开始

### 环境要求

- **Rust**：`>= 1.82`
- **Node.js**：`>= 22` & **pnpm**：`>= 10`
- **Linux 桌面开发依赖**（Tauri v2）：`webkit2gtk-4.1`、`gtk+-3.0`、`libsoup-3.0`、`librsvg-2.0`、`openssl`

### 常用命令

```bash
# 1. 安装前端工作区依赖
pnpm install

# 2. 启动前端纯浏览器开发预览（内置交互式回环终端与主机示例）
pnpm dev

# 3. 启动完整的 Tauri v2 + korsh-core 桌面应用
pnpm tauri:dev

# 4. 类型检查、单测与构建验证
pnpm typecheck
pnpm test
pnpm build
cargo check --workspace
cargo test --workspace
```

---

## 核心特性（Phase 1 骨架）

1. **高速二进制终端通道**：`korsh-tauri` 使用 Tauri v2 `Channel<InvokeResponseBody::Raw>` 将字节流批处理直推至 `xterm.js`（默认开启 `@xterm/addon-webgl`，在软件渲染环境自动安全回退）。
2. **开箱即用的内置回环 Shell**：无需外部 SSH 服务器，即可通过内置 Rust `Loopback` 传输验证端到端 `korsh-core -> Tauri Channel -> xterm.js` 链路。
3. **自由分屏与命令面板**：支持水平/垂直无限递归分屏、拖拽关闭自动折叠，以及全局 `Cmd/Ctrl + K` 命令面板。
4. **插件扩展槽与主题即插件**：`hosts`、`sftp`、`tunnels` 与主题（Obsidian / Paper / Nordic）全部以统一协议接入工作台。
