# 实验室 GPU 集群共享存储与缓存复用治理指南

本目录提供一套面向多用户高校/实验室 GPU 集群（配合 OpenSCOW Portal）的**宿主机存储治理脚本**，解决以下两大经典痛点：

1. **个人配额误计费（ext4 `usrquota` 归属问题）**：学生 A 下载大模型或安装包到共享目录后，文件属主仍是学生 A，导致共享缓存持续占用学生 A 的个人磁盘配额。
2. **多用户锁文件冲突与跨文件系统硬链接失败**：不同用户的默认 `umask` 会导致 `.locks` 或子目录触发 `PermissionError`；如果 `conda` / `uv` 缓存与用户环境不在同一文件系统，硬链接去重会退化为完整拷贝，造成 60%–80% 的空间浪费。

---

## 一、目录规划总览

| 目录路径 | 权限与属主 | 用途 | 是否计入个人配额 | 清理策略 |
| --- | --- | --- | --- | --- |
| `/mnt/storage/datasets/hf_cache` | `2775 labcache:labusers` + 默认 ACL | HuggingFace 共享缓存（`HF_HOME`） | **否**（定时回收属主至 `labcache`） | 按需人工/LRU 治理 |
| `/mnt/storage/datasets/modelscope_cache` | `2775 labcache:labusers` + 默认 ACL | ModelScope 共享缓存（`MODELSCOPE_CACHE`） | **否** | 按需治理 |
| `/mnt/storage/datasets/uv_cache` | `2775 labcache:labusers` + 默认 ACL | uv 共享包缓存（`UV_CACHE_DIR` + `UV_LINK_MODE=hardlink`） | **否** | 按需治理 |
| `/mnt/storage/datasets/pip_cache` | `2775 labcache:labusers` + 默认 ACL | pip 共享缓存（`PIP_CACHE_DIR`） | **否** | 按需治理 |
| `/mnt/storage/datasets/conda_pkgs` | `2775 labcache:labusers` + 默认 ACL | Conda 共享包缓存（`CONDA_PKGS_DIRS`） | **否** | 按需治理 |
| `/mnt/storage/datasets/torch_cache` | `2775 labcache:labusers` + 默认 ACL | PyTorch Hub 共享缓存（`TORCH_HOME`） | **否** | 按需治理 |
| `/mnt/storage/datasets/models` | `2755 root:labusers`（只读） | 公共预下载基础模型权重池 | **否** | 管理员维护 |
| `/mnt/storage/datasets/public_data` | `2755 root:labusers`（只读） | 公共基准数据集池 | **否** | 管理员维护 |
| `/mnt/storage/datasets/containers` | `2755 root:labusers`（只读） | 预构建 Apptainer `.sif` 容器镜像池 | **否** | 管理员维护 |
| `/mnt/storage/home/$USER/.conda/envs` | 用户个人目录 | 与 `conda_pkgs` 同文件系统，支持硬链接去重 | 仅新增独有文件计费 | 用户自管 |
| `/data/scratch/$USER/*` | `1777` 根目录 / `0700` 个人目录 | `TMPDIR` / Triton / TorchInductor / WandB / Apptainer 临时缓存 | **否**（独立本地盘） | **7 天自动清理**（`systemd-tmpfiles`） |

---

## 二、文件清单

- `setup-shared-cache.sh`：幂等部署脚本，创建免配额系统账户 `labcache`、目录权限与 POSIX 默认 ACL、安装环境变量模板和每小时回收定时器。
- `lab-env.sh`：安装至 `/etc/profile.d/lab-env.sh`，**严格限定 `UID >= 2000`** 生效，确保 `root` 和宿主机本地运维账户不受任何影响。
- `lab-cache-reclaim.sh`：安装至 `/usr/local/sbin/lab-cache-reclaim.sh`，仅针对白名单内的 6 个共享可写缓存目录执行属主回收（`labcache:<group>`）和组 `rwX` 权限修复，**严禁跟随符号链接（`find -P` + `! -type l` + `chown -h` + `-xdev`）**，永不触碰只读公共池或用户家目录。
- `lab-cache-reclaim.service` / `lab-cache-reclaim.timer`：systemd 定时任务，每小时自动执行一次回收（带随机抖动 300s）。

---

## 三、宿主机部署步骤

### 1. 前置检查

确认宿主机已安装 `acl`（提供 `setfacl` / `getfacl`）和 `quota`（如需在 Portal 展示个人磁盘配额）：

```bash
# Ubuntu / Debian
sudo apt-get update && sudo apt-get install -y acl quota

# Rocky / Alma / CentOS
sudo dnf install -y acl quota
```

确保所有集群普通用户（`UID >= 2000`）已加入共享用户组（默认 `labusers`，也可通过 `--group users` 指定现有公共组）。

### 2. 先执行 `--dry-run` 预览

```bash
cd deploy/lab-storage
sudo bash ./setup-shared-cache.sh --group labusers --dry-run
```

### 3. 正式部署（幂等，可重复执行）

```bash
sudo bash ./setup-shared-cache.sh \
  --user labcache \
  --group labusers \
  --storage-mount /mnt/storage \
  --scratch-root /data/scratch \
  --retention-days 7
```

若集群包含多个计算节点且共享同一份 `/mnt/storage`（如 NFS）：
- 在**存储宿主节点或主登录节点**执行完整 `setup-shared-cache.sh`（启用 `lab-cache-reclaim.timer`）。
- 在**其他计算节点**安装 `lab-env.sh`（可加 `--skip-systemd` 避免多节点重复跑 reclaim 定时器，或保证仅单节点运行 timer）。

---

## 四、在 OpenSCOW Portal 中启用「共享存储与缓存指引」页面

在 OpenSCOW 的 `/etc/scow/portal.yaml`（或特定集群配置文件 `/etc/scow/clusters/<cluster_id>.yaml`）中增加 `sharedStorage` 配置块。未配置时默认关闭，100% 向后兼容。

```yaml
sharedStorage:
  enabled: true
  mountPoints:
    - path: /mnt/storage
      name: 共享数据盘
      description: 用户家目录、共享缓存与公共模型池所在文件系统
    - path: /
      name: 系统盘
      description: 登录节点本地根分区
  sharedCaches:
    - name: HuggingFace 缓存
      path: /mnt/storage/datasets/hf_cache
      envVar: HF_HOME
      description: HuggingFace 模型权重与数据集共享缓存，每小时归属 labcache
      quotaFree: true
    - name: ModelScope 缓存
      path: /mnt/storage/datasets/modelscope_cache
      envVar: MODELSCOPE_CACHE
      description: 魔搭社区模型与数据集共享缓存
      quotaFree: true
    - name: uv 包缓存
      path: /mnt/storage/datasets/uv_cache
      envVar: UV_CACHE_DIR
      description: Python uv 共享包缓存，同文件系统硬链接复用
      quotaFree: true
      linkMode: hardlink
      extraEnvVars:
        UV_LINK_MODE: hardlink
    - name: Conda 包缓存
      path: /mnt/storage/datasets/conda_pkgs
      envVar: CONDA_PKGS_DIRS
      description: 配合 /mnt/storage/home/$USER/.conda/envs 实现硬链接去重
      quotaFree: true
      linkMode: hardlink
    - name: pip 缓存
      path: /mnt/storage/datasets/pip_cache
      envVar: PIP_CACHE_DIR
      description: pip wheel 共享下载缓存
      quotaFree: true
    - name: PyTorch 缓存
      path: /mnt/storage/datasets/torch_cache
      envVar: TORCH_HOME
      description: torchvision / timm / torch.hub 预训练权重缓存
      quotaFree: true
  publicPools:
    - name: 公共基础模型库
      path: /mnt/storage/datasets/models
      description: 实验室预下载的只读开源模型权重
      usageHint: 直接通过本地绝对路径加载，切勿复制到个人家目录
      category: model
    - name: 公共数据集池
      path: /mnt/storage/datasets/public_data
      description: 实验室共享只读基准数据集
      usageHint: 训练脚本直接只读挂载此目录
      category: dataset
    - name: Apptainer 容器镜像池
      path: /mnt/storage/datasets/containers
      description: 预构建 CUDA / PyTorch / vLLM .sif 镜像
      usageHint: apptainer exec --nv /mnt/storage/datasets/containers/<image>.sif python train.py
      category: container
  scratch:
    path: /data/scratch
    retentionDays: 7
    description: 本地高速临时目录，存放 TMPDIR / Triton / TorchInductor / Apptainer 缓存，超过 7 天自动清理
```

> 提示：若某个集群拥有独立存储路径，可在 `clusters/<cluster_id>.yaml` 中配置同名 `sharedStorage` 块覆盖全局配置，或设置 `sharedStorage: { enabled: false }` 为该集群单独关闭。

---

## 五、部署后验证清单

### 1. 验证 UID 隔离（不影响本地运维账户）

```bash
# root (UID 0) 登录应不设置 HF_HOME
sudo -i bash -lc 'echo "root HF_HOME=${HF_HOME:-<unset>}"'

# 普通集群用户 (UID >= 2000) 登录应自动生效
sudo -iu alice bash -lc 'env | grep -E "^(HF_HOME|MODELSCOPE_CACHE|UV_CACHE_DIR|UV_LINK_MODE|CONDA_PKGS_DIRS|CONDA_ENVS_DIRS|TMPDIR|TRITON_CACHE_DIR|APPTAINER_CACHEDIR)="'
```

### 2. 验证 setgid 与 POSIX 默认 ACL

```bash
stat -c '%a %U:%G %n' /mnt/storage/datasets/hf_cache
# 期望: 2775 labcache:labusers /mnt/storage/datasets/hf_cache

getfacl /mnt/storage/datasets/hf_cache
# 期望包含:
#   group:labusers:rwx
#   default:group:labusers:rwx
```

### 3. 验证属主回收与个人配额豁免

```bash
# 预览待回收条目
sudo /usr/local/sbin/lab-cache-reclaim.sh --dry-run

# 手动触发一次回收并检查 systemd timer 状态
sudo systemctl start lab-cache-reclaim.service
sudo journalctl -u lab-cache-reclaim.service -n 20 --no-pager
systemctl list-timers lab-cache-reclaim.timer
```

### 4. 验证同文件系统硬链接去重

```bash
# 确认 uv_cache 与用户家目录位于同一文件系统（Device ID 一致）
stat -c '%d %n' /mnt/storage/datasets/uv_cache /mnt/storage/home/alice
```

### 5. 验证 OpenSCOW Portal 页面

1. 重启 `portal-server` 与 `portal-web` 使 `portal.yaml` 生效。
2. 登录 OpenSCOW Portal，侧边栏出现 **「共享存储与缓存指引」**。
3. 确认页面快速返回（仅执行 `quota`、`df -P -B1`、`ls -1A`，绝不执行慢速递归 `du`）：
   - 个人磁盘配额进度条（超过 80% 显示警告横幅，超过软限显示错误横幅）
   - 集群挂载点磁盘余量卡片
   - 共享缓存目录与只读公共池卡片，一键复制路径与 Shell/Slurm 环境变量片段
   - Apptainer `.sif` 复用命令与 Scratch 自动清理提醒
