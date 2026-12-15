# 自托管运维（可选）

[English](README.en.md) · [日本語](README.ja.md)

**默认不运行。** 仅用于宿主机上单实例、标准 `deploy/docker-compose.yml` 的正常运行模式；不用于 SQLite 切换、多个副本或自定义覆盖文件。需要 Linux、Python 3.11+（标准库）、本机 Docker Compose v2（支持 `--wait`）和 Buildx。Docker 权限等同宿主机管理权；只给可信运维账户，不开放 TCP，不把 socket、配置或备份挂进 web/API。以下是操作说明，不是安装钩子。

## 首次配置

在仓库根目录，用运行该 Compose 项目的同一账户、项目名和环境（包括 `COMPOSE_PROJECT_NAME`）；示例路径需该账户可写。先确认 `deploy/.env` 已设置强 `ADMIN_TOKEN`，后端挂载管理接口，Caddy 转发 `/ready`。`origin` 必须直指**同一套**实例，默认回环地址；其他地址用受信 HTTPS。不要指向 CDN 缓存或登录跳转。

```sh
install -d -m 700 /etc/bsz-ops /var/lib/bsz-ops
# 仅首次；不要覆盖已有配置
install -m 600 deploy/ops/config.example.json /etc/bsz-ops/config.json
ops() { python3 -B /opt/bsz/deploy/ops/ops.py /etc/bsz-ops/config.json "$@"; }
```

用编辑器填写 `admin_token`、`stats_tz`（同 `STATS_TZ`），设置 `enabled: true`。配置和 `state` 必须在仓库和构建上下文之外，归执行者独占。禁止把凭据放入命令行、URL 参数日志、调试追踪或 Git。先跑 `ops health`、`ops backup`；成功后按 [cron.example](cron.example) 调整路径，在该用户 crontab 手动取消注释。每日备份、每 5 分钟探测、每周只读查版本；**不要定时升级**。同一 state 非阻塞互斥，忙或失败退出非零；另监控 cron 退出码和主机失联，避免漏跑。脚本不自动删除历史，按容量设置外部保留策略。

## 备份与验证

1. `ops backup` 先 GET `/api/admin/export`（触发 flush），保留完整 v3 `live.json`，含站点、页面、日统计、`uv_base` 和存在时的**生命周期** `uv_hll`（实时 Valkey DUMP，缺失时可能回退 PG）。随后 `pg_dump -Fc` 导出整个应用库 `postgres.dump`，含 `operation_logs`、迁移、元数据；不是集群角色、配置或完整 Valkey/AOF 备份，不含临时键。**恢复 JSON 会撤销全部报表授权**（包括刚从 PG 恢复的 `report_grants`，分享链接和只读令牌需重新签发），并丢弃每日 HLL 去重草图。已导出的每日 UV 数值仍保留，但不能依靠原草图对当天回访去重。导出本身可能新增审计记录。
2. 两次读取**不是跨库原子快照**，JSON 内也有多次读。在线备份可能有时间差，恢复时 JSON 覆盖计数，PG 提供日志等。要求一致时在入口暂停所有写入（含管理、同步和其他实例），等在途请求、脏队列清空，避开跨日、切换和迁移，保持本机管理通道可用，完成后再放行。
3. `state/backups/<ID>/` 通过校验才原子发布。`ops verify /var/lib/bsz-ops/backups/<ID>`（替换占位符）复核 `manifest.json` 固定文件集与 SHA-256、JSON 结构/关联和 HLL Base64、`pg_restore --list` 中日志表数据、整包解码。需本地已有 `postgres:19-alpine`；不会拉取。校验不是签名，也不等于能恢复。备份含 IP、日志等敏感数据；加密磁盘、限制访问，另存可信清单摘要。导出在内存中处理；按容量调整 `max_export_bytes`，真实导入的后端及代理请求上限还须留 multipart 余量。
4. 可选 S3：预装标准 AWS CLI，用该账户的 profile/角色，最小读写权限。填 `s3: "s3://bucket/private/bsz"`，兼容服务可填无凭据的 `s3_endpoint: "https://s3.example.org"`。逐文件上传并下载比对，最后上传清单；失败保留本地、告警、阻止升级。只用完整前缀，取回后再 `verify`；启用私有桶、加密、版本控制和生命周期。未配置不调用 AWS。

## 隔离恢复演练

仅用可信备份，在隔离测试机准备好上述 PG、`valkey/valkey:9-alpine`、`python:3.13-alpine` 和备份源版本的后端镜像。`drill_backend` 填 `ghcr.io/adingapkgg/bsz:vX.Y.Z@sha256:<64位十六进制>`，预先按 digest 拉取。确保 tmpfs、内存和空间足够。运行 `ops drill /var/lib/bsz-ops/backups/<ID>`。不使用生产 Compose、端口、卷或 `origin`；在随机 Docker internal 网络内建临时 PG、Valkey、后端，`pg_restore` 到空库，再由临时客户端以独立令牌 POST `/api/admin/import`（multipart `file`，破坏性替换），重新导出比对计数、日数据、HLL 存在性，检查 Valkey 实键和日志行数。退出时仅移除本次容器和网络，主机异常中断后人工核对 `bsz-drill-*`。**不要对生产直接导入**。灾备时按同一顺序在全新独占库和 Valkey 上恢复，核对 UV/PV、日志、时区及探针再切流；保留旧栈。

## 告警和升级

- `ops monitor` 检查 `/ready`、带 Bearer 的 `/api/admin/status`（PG、Valkey、来源降级、切换缓冲、最老脏数据超过 `max_dirty_secs`）、`/dash` 的 308 和 `/dash/` 管理资源标记。探测 HTTP 错误、超时、异常响应和超过 `max_backup_hours` 无成功备份（0 关闭）连续两次通知；不是全站流量错误率。备份失败和升级中断立即通知。流量异常 `status.traffic.anomalous`（响应中的 `data.traffic.anomalous`）也在首次探测到时立即通知，不等第二次：每个后端进程独立统计最近 60 秒接受的访问，达到 `TRAFFIC_SPIKE_THRESHOLD`（默认 0，关闭）即触发，最后一次达到阈值后保留 10 分钟。填 HTTPS `webhook`（POST JSON `{"text":"…"}`）或 `telegram_token` + `telegram_chat`，可同时启用。每通道持久化去重，持续故障成功送达一次、恢复一次；发送失败返回非零。只发固定事件名，不发响应、请求或日志。
- `ops check` 查询 GitHub 最新正式 Release，用 Buildx 查 GHCR `adingapkgg/bsz` 和 `bsz-web` 的同标签 manifest digest，与运行版本比较，不拉取、不部署。发布流程对 `vX.Y.Z` 同时推 `vX.Y.Z`、`X.Y.Z`、`latest`，仅 Linux amd64/arm64。只接受前两种稳定标签，同一对必须写法一致。`latest`、预发布、本地构建、混搭、缺 digest、旧版无探针（包括原 v0.3.0）不能直接自动升级。首次需人工验证并在 `deploy/.env` 固定 `BSZ_BACKEND_IMAGE`、`BSZ_WEB_IMAGE`；检查发布来源和迁移说明。
- 暂停写入、确认演练和回退方案后，短时设置 `allow_upgrade: true`，手动 `ops upgrade vX.Y.Z --confirm-writes-paused`，随后关闭。仅向上升级：探测、强制新备份（含已配置的远端回读）、拉取两个 digest、记录旧/新覆盖、仅更新 `busuanzi web`，核对运行镜像及 `health` 后才持久化 `state/pins.json`。以后从 `deploy/` 管理必须带 `docker compose -f docker-compose.yml -f /var/lib/bsz-ops/pins.json up -d --no-build`，否则可能回到 `.env` 或 `latest`。验证后再开放流量。
- `pending.json` 表示结果未确认，阻止再次升级。**不自动降级数据库**：启动可能已执行不可逆 SQLx 迁移。保持停写，查容器、迁移和备份 ID；只有确认旧版兼容时才在 `deploy/` 执行 `docker compose -f docker-compose.yml -f /var/lib/bsz-ops/<ID>/previous.json up -d --no-deps --no-build --pull never --wait busuanzi web`。不兼容时人工前向修复或用升级前备份恢复到独立新栈。验证镜像、`ops health` 和数据后，将确认的 `previous.json` 或 `target.json` 原子复制为 `pins.json`，归档 `pending.json` 后再恢复任务。不要删卷。

离线单测：`cd deploy/ops && python3 -B -m unittest -v`。模拟外部接口，不代替演练。
