<div align="center">

<img src="apps/desktop/public/logo.svg" width="96" height="96" alt="Korsh Logo" />

# Korsh

**轻量、极速、可扩展的现代 Rust SSH 桌面工作台**

[![Rust](https://img.shields.io/badge/Rust-1.82%2B-orange?style=flat-square&logo=rust)](https://www.rust-lang.org/)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri)](https://v2.tauri.app/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react)](https://react.dev/)
[![Encryption](https://img.shields.io/badge/Vault-AES--256--GCM-34D399?style=flat-square)](#)
[![License](https://img.shields.io/badge/License-MIT%20%2F%20Apache--2.0-38BDF8?style=flat-square)](#license)

告别 Electron 动辄数百 MB 的内存开销与卡顿。<br />
**Korsh** 将 **纯 Rust 无头微内核 (`korsh-core`)** 与 **Tauri v2 原生二进制数据通道** 结合，打造启动即用、丝滑分屏、安全加密的现代 SSH 桌面端。

</div>

---

## 核心亮点

- **原生速度与零卡顿终端体验**
  - 底层基于 `russh` + `tokio` 纯异步 Rust 协议栈，不依赖系统 `ssh` 子进程即可原生支持直连与多跳跳板机。
  - **数据面零 JSON 序列化**：终端输出通过 Tauri v2 `Channel<InvokeResponseBody::Raw>` 做 32 KiB 微批合并直推，键盘输入通过 `InvokeBody::Raw` 原始二进制直传。
  - **自适应高性能渲染**：根据图形环境智能选择 `xterm.js` DOM 或 WebGL 渲染器（Linux/WebKitGTK 下默认 DOM 零回读渲染，状态栏支持随时切换）。

- **开箱即用的 SSH 连接管理器**
  - 主工作台与侧边栏协同管理主机：支持 **分组文件夹、标签、颜色标识、置顶收藏、模糊搜索、最近连接记录**。
  - 自动解析 `~/.ssh/config`（含通配符与 `Include`），支持一键直连或导入到 Korsh 管理；自动扫描 `~/.ssh/` 本地私钥文件。
  - **Quick Connect** 支持临时连接，也支持勾选「Save to Host Manager」边连边存。

- **零配置本地加密保险库**
  - 打开即用，无需繁琐初始化向导。所有保存的主机配置、SSH 密码与私钥口令均通过 **AES-256-GCM (AEAD)** 自动加密存储于 `~/.config/korsh/vault.korsh`（独立随机 256-bit 密钥文件 `0600` 权限保护，磁盘零明文）。
  - 内核已同时内置 **Argon2id + 主密码** 加密与路径迁移能力，为后续跨设备云同步预留好安全底座。

- **生产级 SSH 协议细节**
  - **交互式 Host Key 指纹校验（TOFU）**：首次连接展示 SHA-256 指纹并支持一键信任写入 `~/.ssh/known_hosts`；检测到服务器公钥变更时立即触发高危告警。
  - **完整认证链路**：支持自动发现、`Private Key`（含口令）、`Password`（自动兼容 PAM `keyboard-interactive` 回退）以及 `SSH Agent`（`SSH_AUTH_SOCK`）。
  - **ProxyJump & 保活重连**：进程内直通加密隧道跳转、30 秒心跳保活（Keepalive），断线后窗格顶部一键重连。

- **自由分屏与插件化工作台**
  - 支持水平/垂直无限递归分屏，分屏操作自动复用当前焦点主机发起新 SSH 会话；关闭分屏自动折叠布局树。
  - 全局 **`Ctrl / Cmd + K`** 命令面板，支持快速检索主机直连、切换主题（Obsidian / Paper / Nordic Slate）与工作区操作。
  - 统一的 `@korsh/sdk` 扩展槽与能力权限边界，内置 `@korsh/plugin-sftp` 与 `@korsh/plugin-tunnels` UI 接入框架。

---

## 架构概览

Korsh 严格贯彻 **无头微内核（Headless Microkernel）** 与 **UI 壳解耦** 原则：`korsh-core` 零 Tauri 依赖，可独立测试并复用于未来伴生 CLI 或 Daemon。

```text
korsh/
├── docs/
│   └── architecture.md        # 微内核、流协议、扩展槽与主题协议设计规范
├── crates/
│   ├── korsh-core/            # 纯 Rust 无头微内核（零 Tauri 依赖）
│   │   ├── src/session/       # russh + tokio：SSH 会话、ProxyJump、Agent、Keepalive
│   │   ├── src/vault/         # AES-256-GCM 加密保险库、~/.ssh/config 解析、私钥扫描
│   │   ├── src/bus/           # 统一事件总线 (EventBus) & 命令分发器 (CommandDispatcher)
│   │   └── src/plugin/        # 插件注册表、Capability 权限边界与内置插件
│   └── korsh-tauri/           # Tauri v2 薄壳：控制面 IPC + Raw 二进制终端流通道
├── packages/
│   └── sdk/                   # @korsh/sdk：UI 扩展槽、命令注册表与主题引擎
├── plugins/
│   ├── sftp/                  # @korsh/plugin-sftp：SFTP 侧边栏插件
│   └── tunnels/               # @korsh/plugin-tunnels：端口转发管理插件
└── apps/
    └── desktop/               # React 19 + TypeScript + Tailwind v4 + xterm.js 工作台
```

详细协议与边界设计请参阅：[微内核与插件协议设计规范](docs/architecture.md)。

---

## 快速开始

### 环境要求

- **Rust**：`>= 1.82`
- **Node.js**：`>= 22` & **pnpm**：`>= 10`
- **Linux 桌面开发依赖**（Tauri v2）：`webkit2gtk-4.1`、`gtk+-3.0`、`libsoup-3.0`、`librsvg-2.0`、`openssl`

### 开发与运行

```bash
# 1. 安装工作区前端依赖
pnpm install

# 2. 启动完整的 Tauri v2 + korsh-core 桌面应用
pnpm tauri:dev

# 3. 仅启动前端浏览器预览（无需 Rust 工具链）
pnpm dev
```

### Release 打包

```bash
# 标准全平台打包（生成独立可执行文件与安装包）
pnpm tauri:build

# Linux (Arch / Rolling Distro) 生成便携 AppImage
NO_STRIP=true pnpm exec tauri build --bundles appimage
```

### 测试与校验

```bash
pnpm typecheck             # 全工作区 TypeScript 类型检查
pnpm test                  # 前端 Vitest 单元测试
cargo check --workspace    # Rust 工作区编译检查
cargo test --workspace     # Rust 微内核与加密保险库测试
```

---

## 路线图

- [x] 纯 Rust 无头微内核 (`korsh-core`) 与 Tauri v2 原始二进制终端通道
- [x] SSH 主机管理（分组、标签、置顶、`~/.ssh/config` 解析与导入、私钥发现）
- [x] 独立 AES-256-GCM 加密保险库（`vault.korsh`）
- [x] 交互式 Host Key 验证（TOFU）、`ProxyJump`、`keyboard-interactive`、SSH Agent 与 Keepalive
- [x] 递归分屏工作台、命令面板与主题系统（Obsidian / Paper / Nordic Slate）
- [x] 基于 `russh-sftp` 的真实远程文件浏览、上传下载与文本快编
- [ ] 基于 SSH 通道的真实 Local / Remote / Dynamic SOCKS5 端口转发
- [ ] 可选主密码 + 多端云同步保险库界面
- [ ] 外部进程 / WASM 插件沙箱运行时

---

## License

本项目采用 [MIT OR Apache-2.0](Cargo.toml) 双许可协议开源。
