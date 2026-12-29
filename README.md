# Gemini 异色瞳猫娘桌宠（Tauri 2.0 + Antigravity 深度联动）

基于你的蓝紫异色瞳星空洛丽塔猫娘二创设定打造的 Windows 轻量桌面宠物：

- **Live2D 实时分件骨骼 + 经典 5 态双引擎切换**：
  - **Live2D 实时骨骼模式（默认）**：基于自研 `rig.json` + Canvas 2D 分层合成引擎，支持**全屏鼠标眼球追踪（紫/金异色瞳绝不穿出眼眶）、自然眨眼与笑眼过渡、伪 3D 视差转头、猫耳/呆毛/卷发/大猫尾独立阻尼弹簧物理、连续摸头蹭蹭、气泡说话口型联动**；支持按 [docs/live2d_parts_spec.md](docs/live2d_parts_spec.md) 随时用 `python scripts/import_rig_parts.py <部件目录>` 无缝热替换更精细的手绘/AI 分件包（原生兼容 v1 轻量版与 v2 全身版）。
  - **经典 5 态立绘模式**：随时可在设置或托盘菜单一键切换回完整的 5 套高还原整图立绘（`idle` / `happy` / `angry` / `sleepy` / `dragged`）。
- **无边框透明置顶 + 像素级鼠标穿透**：透明背景完全不挡底层软件操作，悬停到角色本体或面板时自动捕获鼠标；内置反重力悬浮、呼吸律动、拖拽摇摆、摸头冒爱心与连戳炸毛特效。
- **Antigravity 双向深度联动（零额外 API 费用）**：
  - **Lifecycle Hooks 实时感知**：自动同步 Antigravity 会话启动、深度思考、工具报错（触发“门都没有！窗都给他焊死！”）、任务完成汇报。
  - **MCP 主动控宠**：向 Antigravity 暴露 `pet_say`、`pet_notify`、`pet_get_status` 工具，让 Antigravity 能主动借猫娘开口冒泡，并读取你的桌面便签。
- **兼容反重力订阅与零成本本地对话**：
  - 支持人工手动触发调用本机官方 `agy -p`（直接复用个人 Antigravity 订阅配额，严禁后台轮询）。
  - 同时内置本地 **Ollama**、自定义 OpenAI 兼容接口、Gemini API 与纯本地零耗电语录模式，可随时切换。
- **Docker 一键交叉编译**：无需在 Windows 本机安装 Rust 或 Visual Studio Build Tools，一条命令产出原生 `.exe` 和 NSIS 安装包。

---

## 一、Docker 一键编译 Windows 桌宠（推荐）

确保 Docker Desktop 已启动，在项目根目录执行：

```powershell
.\build-windows.ps1
```

或直接使用 Docker Compose：

```powershell
docker compose run --rm --build build-win
```

编译完成后，产物会自动输出到 `dist-windows/`：
- `dist-windows/gemini-desk-pet.exe`（绿色免安装版，约 5.4 MB，双击即用）
- `dist-windows/WebView2Loader.dll`（WebView2 运行时加载器，需与 `.exe` 保持同目录）

> 已内置 **HTTPS 中科大 Debian 源 + 淘宝 npmmirror + 字节 rsproxy.cn** 全套国内加速镜像与持久化 Docker Volume 缓存，修改代码后增量重编只需 1 分钟左右。

---

## 二、快速浏览器预览（调试动效与联动）

无需编译 Rust，直接启动 Vite 即可在浏览器里预览全部 5 种表情、反重力浮空粒子与模拟 Antigravity Hook 联动：

```powershell
pnpm install
pnpm dev
```

打开 `http://localhost:1420` 即可体验。

---

## 三、一键接入 Antigravity（Hooks + MCP 插件）

在 PowerShell 中运行安装脚本，将联动插件安装到 `~/.gemini/config/plugins/gemini-desk-pet/`：

```powershell
.\antigravity-integration\install-antigravity-link.ps1
```

重启或新开一个 Antigravity 对话即可生效：
- 写代码/跑命令期间，桌宠会通过本地 `http://127.0.0.1:17890` 自动同步思考、报错、完工表情。
- 你可以直接在 Antigravity 对话里说：“用桌宠提醒我休息”或“看看我桌宠便签记了什么”，即可触发 MCP 工具联动。

如需卸载联动插件：

```powershell
.\antigravity-integration\uninstall-antigravity-link.ps1
```

---

## 四、关于复用 Antigravity 订阅额度聊天

在桌宠设置页选择 **「Antigravity 订阅模式（agy CLI）」**：
1. 安装官方 Antigravity CLI（`agy`）并运行 `agy` 完成个人 Google 账号登录。
2. 之后仅在你**手动**在陪伴舱发送消息时，桌宠才会单次调用 `agy -p --output-format text`，复用你的个人订阅配额，绝不做后台自动轮询。
3. 如暂未安装 `agy`，可一键切换为 **本地 Ollama**（免费离线）或 **纯本地语录模式**，仍完整保留 Antigravity Hooks/MCP 联动体验。
