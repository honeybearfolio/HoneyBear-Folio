# HoneyBear Folio

<p align="center">
  <img src="img/icon.png" alt="HoneyBear Folio 图标" width="128" />
</p>

<p align="center">
  一款本地优先的桌面个人理财应用。<br />
  账户、投资与净资产都保存在本机的 SQLite 文件中。
</p>

<p align="center">
  <a href="https://github.com/HoneyBearFolio/HoneyBear-Folio/releases">下载</a>
  &nbsp;·&nbsp;
  <a href="https://honeybearfolio.github.io">官网</a>
  &nbsp;·&nbsp;
  <a href="LICENSE">AGPL-3.0</a>
</p>

<p align="center">
  <img src="img/dashboard.png" alt="仪表盘：净资产、收支对比与分类支出。图中数据为示例数据。" width="920" />
</p>

<p align="center"><sub>图中数据为示例数据。</sub></p>

## 功能特性

**仪表盘。** 可选择时间范围的净资产、收支对比、分类支出、资产配置、现金流，以及预算健康度、目标进度和未来 30 天到期的计划交易。可按需隐藏单个账户以获得更聚焦的视图。

**投资。** 持仓、成本价与盈亏。报价与日价格来自 Yahoo Finance，为资产配置图与绩效热力图提供数据。

**交易。** 现金账户、账户间转账与券商交易。买入或卖出会同时记录股票端与对应的现金端。可在账户内搜索、编辑、复制和删除交易。

**计划交易与规则。** 周期性项目需要手动确认才会生效。规则可按文本或正则匹配付款方，并填充分类、账户、备注、标签及其他任意字段。规则在输入交易时以及导入数据时会自动运行。

**资产与负债。** 可为房产、汽车或其他任何资产建立价值历史，也为房贷、贷款等债务建立余额历史。二者都计入净资产。

**FIRE 计算器。** 根据余额、支出与储蓄起点，用单一路径与蒙特卡洛区间推演目标。

**导入与导出。** 支持 CSV、Excel、JSON 导入。映射列、预览行，并允许导入程序自动创建它尚未认识的账户。导出为 JSON、CSV、Excel，或生成注明账户范围与快照日期、并在收支报告中包含前期对比的 PDF 报告。

**日常使用。**

- 支持多个数据库：创建文件、打开已有文件，并通过侧边栏切换。
- 账户与交易可使用不同币种。汇率来自 Yahoo Finance，也可手动替换任意汇率。
- 隐私模式会遮蔽金额，但保留币种符号。
- 界面提供英语与西班牙语。
- 主题可选浅色、深色、高对比、墨水或跟随系统，并可调整字号。
- 可选助手连接 OpenAI 兼容 API，包括 [Ollama](https://ollama.com)（默认 `http://localhost:11434/v1`）、LM Studio、vLLM、Unsloth 与 OpenAI。它可查询账户、交易、持仓、资产与负债。

<p align="center">
  <img src="img/investments.png" alt="投资仪表盘：资产配置、绩效热力图与持仓。图中数据为示例数据。" width="920" />
</p>

<p align="center">
  <img src="img/transactions.png" alt="带分类交易的支票账户。图中数据为示例数据。" width="920" />
</p>

## 下载

安装包见 [releases](https://github.com/HoneyBearFolio/HoneyBear-Folio/releases) 页面，支持 Windows、macOS 与 Linux（`.deb`、`.rpm`、AppImage 与 Flatpak）。运行中的应用可自动检查该页面以发现新版本。

## 开发

前置条件：

- [Bun](https://bun.sh) 1.3.6 或更新版本
- 稳定的 [Rust](https://rustup.rs) 工具链
- 各操作系统下 Tauri 所需的系统库

Ubuntu 或 Debian：

```bash
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf build-essential curl wget file libssl-dev
```

Fedora：

```bash
sudo dnf install webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel openssl-devel curl wget file patchelf gcc pkg-config
```

运行应用：

```bash
cd app
bun install
bun run tauri dev
```

为当前平台构建安装包：

```bash
cd app
bun run tauri build
```

其他脚本（从 `app/` 目录运行）：

| 命令 | 用途 |
| --- | --- |
| `bun run dev` | 单独启动 Vite 开发服务器 |
| `bun test` | 运行 Vitest 测试套件 |
| `bun run coverage` | 运行测试并要求行覆盖率不低于 80% |
| `bun run lint` | ESLint，不允许任何警告 |
| `bun run typecheck` | TypeScript 检查（`tsc --noEmit`） |
| `bun run version:sync` | 把 `package.json` 中的版本号同步到 Tauri 配置与 `Cargo.toml` |

更多布局、错误处理约定与拉取请求检查清单，参见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 项目结构

- `app/` — React、Vite 与 Tauri 外壳
- `app/src/features/` — 仪表盘、账户、投资、资产、负债、FIRE、规则、计划交易、助手与设置等界面
- `app/src/api/tauri-client.ts` — 通往 Rust 的类型化调用
- `app/src-tauri/src/core/` — 命令、SQLite、市场数据、导入导出与 PDF 报告

## 数据存储

默认数据库为应用数据目录下的 `honeybear.db`：

- Linux：`~/.local/share/com.honeybearfolio.honeybearfolio/honeybear.db`（或 `$XDG_DATA_HOME` 下）
- macOS：`~/Library/Application Support/com.honeybearfolio.honeybearfolio/honeybear.db`
- Windows：`%APPDATA%\com.honeybearfolio.honeybearfolio\honeybear.db`

会话界面可创建或打开其他位置的数据库，侧边栏会显示当前打开的文件。导入前请先备份该文件，以便需要时回滚。

## 发布

推送 `v1.2.3` 这样的标签即可构建安装包。发布工作流会把该版本号写入 `app/package.json`、`app/src-tauri/tauri.conf.json` 与 `app/src-tauri/Cargo.toml`。

## 贡献

欢迎贡献。较大的功能请先开 issue 讨论范围，再动代码。

你也可以 [买杯咖啡](https://www.buymeacoffee.com/BernatBC) 支持本项目。

## 许可证

[GNU Affero General Public License v3.0](LICENSE) 或更高版本。
