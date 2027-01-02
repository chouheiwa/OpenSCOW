---
name: openscow-admin-cli
description: 通过 OpenSCOW 业务管理 CLI（scow-cli admin / scow-admin / labctl）安全地管理 HPC/AI 平台用户、账户（课题组）、磁盘配额、运行作业、集群状态与审计日志。适用于需要查询或操作 OpenSCOW 业务资源的 AI Agent（Claude Code、Codex、Antigravity、Orca Bots）与平台管理员。
---

# OpenSCOW 业务管理 CLI 操作指南 (`scow-admin` / `labctl`)

本技能用于指导 AI Agent 通过 OpenSCOW 官方 HTTP API（完整保持 OpenLDAP、Slurm 与 MIS MySQL 一致性）安全、结构化地执行日常业务运维，禁止绕过 API 直接手工改库或改 Slurm 账户。

> **命令别名等价说明**：以下三种入口完全等价，按当前机器安装的入口任选其一即可：
> - `scow-cli admin <subcommand> ...`
> - `scow-admin <subcommand> ...`
> - `labctl <subcommand> ...`

---

## 一、强制安全护栏（执行任何写操作前必读）

### 1. 严禁泄露或回显凭据
- **绝对禁止**在对话回复、日志、临时文件或命令解释中打印、复述或记录用户密码、`SCOW_PASSWORD`、`SCOW_TOKEN`、`SCOW_USER` Cookie 或 `~/.config/scow-admin/config.json` 原文。
- 登录凭据优先通过环境变量（`SCOW_URL`、`SCOW_USERNAME`、`SCOW_PASSWORD`、`SCOW_TOKEN`）注入；如用户已在本地登录，先用 `scow-admin auth status --json` 校验会话，不要索要密码。
- 使用 `--dry-run` 时，CLI 会自动将所有 `password` / `newPassword` / `token` / `Cookie` 脱敏为 `<REDACTED>`。

### 2. 高风险/破坏性操作必须先 `--dry-run` 并取得人工明确确认
以下操作在真正执行前，**必须**：
1. 先执行带 `--dry-run --json` 的命令预览请求计划（零网络写入）；
2. 向用户清晰列出操作对象与影响范围，等待用户明确确认后，再去掉 `--dry-run` 执行：

| 高风险操作 | 对应命令 | 潜在影响 |
|---|---|---|
| 封锁课题组账户或账户内用户 | `account block <accountName> [userId]` | 立即阻止提交新作业，影响全组或个人计算 |
| 将用户移出课题组账户 | `account remove-user <accountName> <userId>` | 撤销 Slurm 账户关联（若有运行中作业会返回 409） |
| 终止他人运行中的作业 | `job cancel <cluster> <jobId> --user <userId>` | 强制 kill 正在运行的训练/计算任务，未保存进度将丢失 |
| 重置用户密码 | `user passwd <userId> --password <pw>` | 立即覆盖 LDAP 密码，中断用户登录 |
| 取消磁盘配额上限（`0/0` 无限制） | `quota set <userId> 0 0` | 允许单用户写满共享存储，影响全实验室 |
| 移出账户白名单 | `account whitelist <accountName> --remove` | 欠费账户可能被自动封锁 |

### 3. Agent 调用通用规范
- **所有命令务必附加 `--json`**：保证 stdout 仅输出合法 JSON（无 banner/多余日志），错误时以非零退出码退出并在 stderr 输出结构化 JSON `{ "ok": false, "error": { "code", "message", ... } }`。
- **先查后改**：写操作前先调用对应的 `list` / `status` 命令核对 `userId`、`accountName`、`cluster`、`jobId` 等精确标识。
- **退出码约定**：`0` = 成功；`2` = 参数/本地校验错误或未配置认证；`1` = 服务端业务错误、认证失效、网络错误或健康检查异常。

---

## 二、认证与环境配置

配置文件默认路径：`~/.config/scow-admin/config.json`（目录权限 `0700`，文件权限 `0600`）。

| 全局参数 | 环境变量 | 说明 |
|---|---|---|
| `--url <baseUrl>` | `SCOW_URL` | OpenSCOW 根地址，如 `https://hpc.example.edu` |
| `--token <token>` | `SCOW_TOKEN` | `SCOW_USER` 会话 Token（覆盖本地配置） |
| `--quota-path <path>` | `SCOW_QUOTA_PATH` | 配额服务路径或完整 URL（默认 `/quota-admin`） |
| `--admin-config <path>` | `SCOW_CONFIG_PATH` | 自定义配置文件路径 |
| `--json` | — | 纯 JSON 输出 |
| `--dry-run` | — | 仅输出脱敏后的请求计划，不发起写入请求 |

> 登录时也可通过 `SCOW_USERNAME` / `SCOW_PASSWORD` 提供账号密码，避免出现在命令行历史中。

---

## 三、命令速查表

### 1. 认证 (`auth`)
```bash
# 使用环境变量登录（推荐，不在命令行暴露密码）
SCOW_URL=https://hpc.example.edu SCOW_USERNAME=admin SCOW_PASSWORD='***' \
  scow-admin auth login --json

# 预览登录请求（密码自动脱敏，不写配置、不发请求）
scow-admin auth login --url https://hpc.example.edu -u admin -p '***' --dry-run --json

# 检查当前登录态与角色权限
scow-admin auth status --json

# 退出登录并清理本地凭据
scow-admin auth logout --json
```

### 2. 用户管理 (`user`)
```bash
# 查询用户列表（支持分页与关键词过滤）
scow-admin user list --json
scow-admin user list --search zhangsan --page 1 --page-size 20 --json

# 创建用户并直接加入指定课题组账户（先 --dry-run 检查）
scow-admin user create zhangsan \
  --name "张三" \
  --email zhangsan@lab.edu.cn \
  --password '***' \
  --account lab_ai \
  --dry-run --json

# 重置用户密码（高风险：须先 --dry-run 并获人工确认）
scow-admin user passwd zhangsan --password '***' --dry-run --json
```

### 3. 账户 / 课题组管理 (`account`)
```bash
# 查看所有课题组账户及封锁/白名单/余额状态
scow-admin account list --json

# 创建新课题组账户（--owner-name 可省略，非 dry-run 时会自动查询解析）
scow-admin account create lab_vision --owner prof_li --owner-name "李老师" --comment "视觉组" --dry-run --json

# 向账户添加成员（--name 可省略，非 dry-run 时自动解析）
scow-admin account add-user lab_vision zhangsan --name "张三" --dry-run --json

# 将成员移出账户（高风险：须人工确认）
scow-admin account remove-user lab_vision zhangsan --dry-run --json

# 封锁 / 解封整个账户（可选 --tenant，默认自动解析或使用 default）
scow-admin account block lab_vision --dry-run --json
scow-admin account unblock lab_vision --dry-run --json

# 封锁 / 解封账户内单个用户
scow-admin account block lab_vision zhangsan --dry-run --json
scow-admin account unblock lab_vision zhangsan --dry-run --json

# 账户白名单管理（查看 / 加入 / 移除）
scow-admin account whitelist --list --json
scow-admin account whitelist lab_vision --comment "重点项目保障" --expires 2027-12-31T23:59:59.000Z --dry-run --json
scow-admin account whitelist lab_vision --remove --dry-run --json
```

### 4. 磁盘配额管理 (`quota`)
默认请求 `<baseUrl>/quota-admin/api/quotas*`（可通过 `--quota-path` 或 `SCOW_QUOTA_PATH` 覆盖）。
客户端内置严格校验：`userId` 需匹配 `^[a-z][a-z0-9_-]{1,31}$`；`softGb`/`hardGb` 须为 `0..4096` 整数，且满足 `0/0`（无限制）或 `hardGb >= softGb > 0`。

```bash
# 查看存储盘总容量与各用户磁盘/inode 配额使用情况
scow-admin quota list --json

# 设置单用户磁盘配额（软限 100GB、硬限 150GB，inode 默认 300000/500000）
scow-admin quota set zhangsan 100 150 --dry-run --json
scow-admin quota set zhangsan 100 150 --inode-soft 500000 --inode-hard 800000 --json

# 设置无限制配额（高风险：须人工确认！）
scow-admin quota set zhangsan 0 0 --dry-run --json

# 为尚未初始化配额的新用户批量同步默认配额
scow-admin quota sync-defaults --dry-run --json
```

### 5. 作业管理 (`job`)
```bash
# 查看全部集群或指定集群的运行中作业
scow-admin job list --json
scow-admin job list --cluster hpc01 --user zhangsan --json

# 终止指定作业（高风险：取消他人作业前须人工确认）
scow-admin job cancel hpc01 123456 --user zhangsan --dry-run --json
```

### 6. 集群、审计日志与健康检查 (`cluster` / `audit` / `health`)
```bash
# 查看所有集群配置及激活状态
scow-admin cluster list --json

# 查看平台操作审计日志（支持 --type platform|tenant|account|user）
scow-admin audit list --page 1 --page-size 20 --json
scow-admin audit list --type account --account lab_vision --operator admin --json

# 检查 OpenSCOW 首页、MIS 与 quota-admin 健康状态
scow-admin health --json
```

### 7. 混合 GPU 治理、智能选卡、健康体检与轻量租约 (`gpu` / `mcp`)
> **安全红线**：默认仅提供影子感知可见性、软避让、闲置占卡告警与释放零残留校验，**绝不自动 kill 任何非 Slurm 容器或宿主机进程**。管理员 `--force-override` 释放仅修改租约元数据，必须提供 `--reason` 并写入审计日志。

```bash
# 查看影子感知实时 GPU 态势（区分 Slurm 作业 / Docker 容器 / 宿主机进程 / 硬件故障 + 内存与磁盘余量）
labctl gpu status --json

# 四维智能选卡（自动避让故障卡、受保护容器卡与影子占卡，注入共享缓存环境变量与线程上限）
labctl gpu recommend --vram 24G --gpus 1 --for slurm --json
labctl gpu recommend --vram 16G --gpus 2 --for container --arch 4090 --json

# 一键体检（Xid/rev ff 硬件故障、持续 0% 利用率闲置占卡、受保护基础设施服务基线与磁盘/内存余量）
labctl gpu doctor --json

# 轻量 GPU 租约管理（申请 / 排队 / 零残留释放校验 / 取消 / 审计）
labctl gpu lease list --json
labctl gpu lease queue --json
labctl gpu lease request --node gpu-node-01 --gpus 0 --mode container --duration 240 --purpose "LoRA debug" --yield --dry-run --json
labctl gpu lease release lease-a1b2c3d4 --json
labctl gpu lease cancel lease-a1b2c3d4 --dry-run --json
labctl gpu lease audit --lease-id lease-a1b2c3d4 --json

# 启动标准 MCP stdio 适配器供外部 AI Agent（如显卡调度机器人）接入
labctl mcp serve
# 或直接调用独立二进制入口：scow-mcp
```

---

## 四、推荐标准操作流（SOP）

### 新成员入组（开户 + 加组 + 初始化配额）
1. `scow-admin auth status --json` 确认管理员会话有效；
2. `scow-admin user list --search <userId> --json` 确认用户尚不存在，且核对目标 `accountName`；
3. `scow-admin user create <userId> --name <name> --email <email> --password <pw> --account <accountName> --dry-run --json` 预览后去掉 `--dry-run` 执行；
4. `scow-admin quota sync-defaults --json`（或按需 `quota set <userId> <softGb> <hardGb> --json`）确保磁盘配额生效；
5. `scow-admin audit list --page 1 --page-size 5 --json` 核验审计留痕。

### 故障排查 / 巡检
1. `scow-admin health --json` 检查基础连通性与服务状态；
2. `scow-admin cluster list --json` 检查集群是否被停用；
3. `scow-admin job list --json` 查看当前运行作业负载；
4. `scow-admin quota list --json` 排查磁盘是否接近满载或单用户触发限额。
