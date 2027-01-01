# Hybrid GPU Governance & Smart Scheduling (P0–P3)

OpenSCOW's **Hybrid GPU Governance & Broker** layers shadow-aware GPU visibility, 4-dimensional smart card recommendation, lightweight GPU leases with zero-residue release verification, and an authenticated MCP adapter **on top of Slurm + OpenLDAP + MIS disk quota + shared-cache governance (`labcache`)**.

It does **not** replace Slurm. Instead, it closes Slurm's blind spots in shared lab servers where classmates run GPU workloads directly inside non-Slurm Docker containers (e.g. `/Others-Training`) or bare host processes, while protecting host RAM, root filesystem `/`, shared data storage (`/mnt/storage`), and critical lab infrastructure.

---

## Architecture Overview

```text
  External AI Agents (显卡调度机器人 / Claude Code / Codex / Orca)
                          │  MCP stdio (scow-mcp / labctl mcp serve)
                          ▼
             labctl gpu / scow-admin CLI  ──┐
             OpenSCOW Portal (/gpu)       ──┼──► Authenticated HTTP API (/mis/api/gpu/*, /api/gpu/*)
             OpenSCOW MIS (/admin/gpu...) ──┘      (SCOW_USER LDAP session + RBAC + Audit Log)
                                                        │ gRPC (GpuGovernanceService)
                                                        ▼
                                                @scow/mis-server
                                  ┌─────────────────────┼─────────────────────┐
                                  ▼                     ▼                     ▼
                        P0 Telemetry & Doctor     P0 4D Recommender    P2 Lease & Queue Store
                        (SSH read-only probe)    (VRAM/RAM/Disk/Quota   (MikroORM gpu_lease +
                        • NVML/nvidia-smi         + sharedStorage env)   gpu_lease_audit_log +
                        • /proc/<pid>/cgroup                             Zero-Residue Gate)
                        • Docker + Slurm map
                        • lspci rev ff & Xid
                        • Protected baseline
```

### Core Safety Redlines
1. **Never auto-kill non-Slurm processes or containers.** Default behavior is strictly visibility, soft collision-avoidance, sustained idle-holding alerts, zero-residue release verification, and audit logging.
2. **Protected Infrastructure Whitelist.** Built-in default patterns (`scow-*`, `slapd`, `slurm*`, `sub2api*`, `mihomo*`, `/Others-Training`) are never flagged as idle violators, never recommended for sharing, and never allowed to be leased.
3. **Admin Force-Override is Manual, Audited, and Non-Destructive.** Overriding a blocked lease release requires `PLATFORM_ADMIN` or `TENANT_ADMIN` role plus an explicit written `--reason`, records an immutable entry in both `gpu_lease_audit_log` and OpenSCOW Operation Logs, and only updates lease metadata without killing any process.
4. **Root `/` Protection & Shared Cache Alignment.** The 4D recommender rejects nodes whose `/` free space falls below critical margins and injects `HF_HOME`, `HUGGINGFACE_HUB_CACHE`, `MODELSCOPE_CACHE`, `TORCH_HOME`, `UV_CACHE_DIR`, `UV_LINK_MODE=hardlink`, `PIP_CACHE_DIR`, `CONDA_PKGS_DIRS`, and `/data/scratch/$USER/*` temp directories aligned with `deploy/lab-storage/lab-env.sh`.

---

## Configuration (`mis.yaml`, `portal.yaml`, `clusters/<id>.yaml`)

Add `gpuGovernance` to `config/mis.yaml` (and `config/portal.yaml` to surface `/gpu` in Portal navigation) or override per cluster in `config/clusters/<clusterId>.yaml`:

```yaml
gpuGovernance:
  enabled: true
  clusterId: hpc01
  nodes:
    - name: gpu-node-01
      host: 10.0.0.10:22
      sshUser: root
      partition: gpu
      costWeight: 1.0
  idleDetection:
    vramThresholdMiB: 4096          # 4 GiB VRAM
    utilizationThresholdPercent: 3  # < 3% GPU util
    sustainedMinutes: 30            # 30-60 min configurable window
  safetyMargins:
    minFreeRootGb: 20               # Protect /
    minFreeDataDiskGb: 50           # Protect /mnt/storage
    minFreeHostRamGb: 16            # Host RAM margin
    rootMountPoint: /
    dataMountPoint: /mnt/storage
    defaultOmpThreadsPerGpu: 4
    maxOmpThreads: 16
  protectedPatterns:
    - "scow-*"
    - "slapd"
    - "slurm*"
    - "sub2api*"
    - "mihomo*"
    - "/Others-Training"
  lease:
    defaultDurationMinutes: 240
    maxDurationMinutes: 1440
    maxActiveLeasesPerUser: 2
    requireZeroResidueOnRelease: true
  telemetryCacheTtlSeconds: 15
```

> **Portal-to-MIS wiring:** Ensure Portal is deployed with `MIS_DEPLOYED=true` and `MIS_SERVER_URL=mis-server:5000` (already standard in OpenSCOW deployments) so Portal `/gpu` and `/api/gpu/*` talk to `mis-server`'s `GpuGovernanceService` over gRPC.

---

## P0–P2 `labctl gpu` CLI Usage

All subcommands support `--json` (pure JSON stdout) and mutating commands support `--dry-run` (redacted request preview):

```bash
# 1. Shadow-aware real-time GPU status (Slurm / Docker / Host / Fault + RAM + Disk + Xid)
labctl gpu status --json
labctl gpu status --cluster hpc01 --node gpu-node-01 --refresh --json

# 2. 4-Dimensional smart card recommendation (Slurm or Container mode)
labctl gpu recommend --vram 24G --gpus 1 --for slurm --json
labctl gpu recommend --vram 16G --gpus 2 --for container --arch 4090 --json

# 3. One-command health & governance audit (Xid/rev-ff, idle holding, protected services)
labctl gpu doctor --json

# 4. Lightweight GPU leases & zero-residue release verification
labctl gpu lease list --json
labctl gpu lease queue --json
labctl gpu lease request --node gpu-node-01 --gpus 0 --mode container --duration 240 \
  --purpose "LoRA interactive debug" --yield --dry-run --json
labctl gpu lease release lease-a1b2c3d4 --json
labctl gpu lease cancel lease-a1b2c3d4 --reason "No longer needed" --json
labctl gpu lease audit --lease-id lease-a1b2c3d4 --json
```

---

## P3 Thin MCP Adapter (`scow-mcp` / `labctl mcp serve`)

External AI agents (such as `显卡调度机器人`, Claude Code, Codex, or Orca bots) can connect over MCP stdio without ad-hoc SSH probing, automatically inheriting OpenSCOW LDAP authentication, RBAC, protected-service whitelists, and audit logging:

```json
{
  "mcpServers": {
    "openscow-gpu": {
      "command": "scow-mcp",
      "env": {
        "SCOW_URL": "https://hpc.example.edu",
        "SCOW_TOKEN": "<SCOW_USER_SESSION_TOKEN>"
      }
    }
  }
}
```

Alternatively run `labctl mcp serve` using your saved `~/.config/scow-admin/config.json` session (`labctl auth login`).

### Exposed MCP Tools
| Tool | Underlying Authenticated API | Purpose |
|---|---|---|
| `gpu_status` | `GET /mis/api/gpu/status` | Shadow-aware telemetry across Slurm/Docker/Host/Fault |
| `gpu_recommend` | `POST /mis/api/gpu/recommend` | 4D smart card scoring + shared-cache env + launch snippet |
| `gpu_doctor` | `GET /mis/api/gpu/doctor` | Xid/rev-ff, idle-holding, protected baseline & margin audit |
| `gpu_lease_list` | `GET /mis/api/gpu/leases` | List active, queued, and historical leases |
| `gpu_lease_request` | `POST /mis/api/gpu/leases/request` | Request lease (supports `dryRun`) |
| `gpu_lease_release` | `POST /mis/api/gpu/leases/release` | Zero-residue PID verification release gate |
| `gpu_lease_cancel` | `POST /mis/api/gpu/leases/cancel` | Cancel queued lease |
| `gpu_lease_audit` | `GET /mis/api/gpu/leases/audit` | Query lease audit trail |
| `storage_quota_status` | `GET /mis/api/admin/storageQuota/list` or `/quota-admin/api/quotas` | Disk & user quota headroom |

---

## Safe Deployment & Rollout Guide (`school-server-base`)

1. **Database Migration:** `mis-server` automatically runs MikroORM migration `Migration20270101000000` on startup to create `gpu_lease` and `gpu_lease_audit_log` (strictly additive; no existing tables altered).
2. **Read-Only Telemetry First (Shadow Observation Mode):**
   - Enable `gpuGovernance.enabled: true` in `config/mis.yaml` and `config/portal.yaml` with `protectedPatterns` covering `scow-*`, `slapd`, `slurm*`, `sub2api*`, `mihomo*`, and `/Others-Training`.
   - Verify `labctl gpu status --json` and `labctl gpu doctor --json` confirm all protected containers/services report `healthy` and `/Others-Training` is marked `isProtected: true`.
3. **Enable Smart Recommendation & Portal/MIS UI:**
   - Verify `/gpu` in Portal and `/admin/gpuGovernance` in MIS render cleanly with real-time ownership badges and shared-cache env snippets.
4. **Onboard `显卡调度机器人` via MCP:**
   - Point `显卡调度机器人` to `scow-mcp` (or `labctl gpu ... --json`) with a dedicated OpenSCOW service/user token instead of direct root SSH probing.
5. **Rollback:** Set `gpuGovernance.enabled: false` and restart `mis-web` / `portal-web` / `mis-server`. Existing Slurm scheduling and containers remain completely unaffected at every step.
