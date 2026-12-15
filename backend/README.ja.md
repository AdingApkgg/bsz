# Busuanzi Backend

[简体中文](README.md) · [English](README.en.md) · **日本語**

**Valkey**（リアルタイム集計・HyperLogLog による UV 重複排除）と **PostgreSQL**（永続化・日別推移・操作ログ）を組み合わせた Rust + Axum バックエンドです：

- 公開統計 API（`POST /api`, `GET /api`, `PUT /api`, `GET /ping`, `GET /`）
- オプションの Admin API（`/api/admin/*`）。`ADMIN_TOKEN` が空でない場合のみマウント
- 内蔵 CLI：`migrate-sqlite`（旧 `data.db` 移行）と `healthcheck`（コンテナヘルスチェック）

## クイックスタート

```bash
# 依存サービス（PostgreSQL + Valkey）を起動
docker run -d --name bsz-pg -e POSTGRES_USER=bsz -e POSTGRES_PASSWORD=bsz -e POSTGRES_DB=bsz -p 5432:5432 postgres:19-alpine
docker run -d --name bsz-valkey -p 6379:6379 valkey/valkey:9-alpine valkey-server --appendonly yes --appendfsync everysec

# 統計 API のみ有効
DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz \
VALKEY_URL=valkey://127.0.0.1:6379 \
  cargo run

# Admin API を有効化
DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz \
VALKEY_URL=valkey://127.0.0.1:6379 \
ADMIN_TOKEN=$(openssl rand -hex 16) \
  cargo run
```

起動時に `migrations/` の SQL マイグレーションを自動適用し、PostgreSQL から当日分の Valkey カウンターを整合します。

## 環境変数

| 変数 | 説明 | デフォルト |
|------|------|--------|
| `BIND` | リッスンアドレス全体（例：`127.0.0.1:12700`）。指定時は `PORT` より優先 | `0.0.0.0:<PORT>` |
| `PORT` | 待ち受けポート | `12700` |
| `DATABASE_URL` | PostgreSQL 接続文字列 | **必須** |
| `VALKEY_URL` | Valkey 接続文字列 | `valkey://127.0.0.1:6379` |
| `VALKEY_PREFIX` | Valkey キープレフィックス | `bsz` |
| `ADMIN_TOKEN` | 空でない場合 `/api/admin/*` をマウント（定数時間比較） | _（空 → マウントしない）_ |
| `FLUSH_INTERVAL_MS` | 変更分を PostgreSQL へ書き出す間隔（ミリ秒） | `2000` |
| `RECONCILE_INTERVAL_SECS` | Valkey ↔ PostgreSQL 定期整合の間隔（秒） | `3600` |
| `STATS_TZ` | 日別集計の区切りタイムゾーン（例：`+08:00` / `Z`） | `+08:00` |
| `RATE_LIMIT` | 公開 `/api` の IP あたり 10 秒間の最大リクエスト数（`0` で無効） | `120` |
| `MAX_BODY_SIZE` | アップロードサイズ上限（例：`100MB`） | `100MB` |
| `LOG_RETENTION_DAYS` | 新版の操作ログ保持日数（`0` で無期限） | `90` |
| `SITE_ALIASES` | 任意、カンマ区切りのサイト別名（例：`www.example.org=example.org`）。読み書きとも正規のサイトキーへ統合 | _空_ |
| `NORMALIZE_PATHS` | 任意、パスの正規化（`/index.html` → `/`、末尾スラッシュ） | `false` |
| `FILTER_BOTS` | 任意、User-Agent によるボット除外 | `false` |
| `TRAFFIC_SPIKE_THRESHOLD` | 1 プロセスが 60 秒間に受け付けた書き込み数がこの値に達すると異常フラグ（`0` で無効） | `0` |

設定例は [`example/env.example`](example/env.example) を参照してください。

## ADMIN_TOKEN の挙動

| `ADMIN_TOKEN` の値 | 挙動 |
|---|---|
| 未設定 / 空文字列 | `/api/admin/*` ルートはマウントされず 404 を返す |
| 空でない任意の文字列 | `/api/admin/*` をマウント。`Authorization: Bearer <token>` または `X-Admin-Token` が必要 |

クエリパラメータによるトークン認証は廃止され、SSE 同期は使い捨てチケットで認証します。

## 公開 API

```bash
# 1 回カウントしてデータを返す
curl -X POST http://localhost:12700/api \
  -H "x-bsz-referer: https://example.com/page" \
  -c cookies.txt -b cookies.txt

# 取得のみ、カウントなし
curl http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# 送信のみ、レスポンスなし（204）
curl -X PUT http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# ヘルスチェック
curl http://localhost:12700/ping
# プロセス生存 / 依存準備完了（公開、認証なし）
curl http://localhost:12700/health
curl http://localhost:12700/ready
```

レスポンス形式：

```json
{ "success": true, "message": "ok", "data": { "site_pv": 1234, "site_uv": 567, "page_pv": 89 } }
```

サイトに `allowed_origin` を設定している場合、一致しない `Origin` を持つ書き込みリクエストは `403` になります。

## Admin API

すべての管理エンドポイントは `/api/admin/` 配下にあり、`Authorization: Bearer <ADMIN_TOKEN>`（または `X-Admin-Token`）が必要です：

| メソッド | パス | 説明 |
|---|---|---|
| GET | `/api/admin/stats` | 総覧統計 |
| GET | `/api/admin/stats/daily?days=30` | 全サイト日別 PV / UV 推移（最大 365 日・欠損日ゼロ埋め） |
| GET | `/api/admin/sites/{site_key}/daily?days=30` | サイト別日別 PV / UV 推移 |
| GET | `/api/admin/stats/sites/daily?days=7&limit=10` | 複数サイトの日別 PV（アクティブサイトのランキング） |
| GET | `/api/admin/keys?search=&sort=&order=&cursor=&count=N` | サイト一覧（`search` はサイト key の部分一致、`sort` は `pv` / `uv` / `page_count` / `key`、`order` は `asc` / `desc`。`page_count` と `allowed_origin` を含む） |
| POST | `/api/admin/keys/create` | サイト作成（`site_key` + 任意の `allowed_origin`） |
| POST | `/api/admin/keys/update` | サイト PV / UV を編集 |
| POST | `/api/admin/keys/origin` | サイトの `allowed_origin` を設定・解除 |
| POST | `/api/admin/keys/rename` | サイト名を変更 |
| POST | `/api/admin/keys/merge` | サイトを統合（Valkey HLL + ページ + 日別集計） |
| DELETE | `/api/admin/keys?site_key=...` | サイト削除（`page_key` 指定時はページのみ削除） |
| POST | `/api/admin/keys/batch-delete` | サイトを一括削除 |
| GET | `/api/admin/pages?site_key=...&search=&sort=&order=&cursor=&count=N` | ページ一覧（`search` はパス一致、`sort` は `pv` / `path`） |
| GET | `/api/admin/pages/daily?page_key=...&days=30` | ページ別日別 PV 推移（ゼロ埋め） |
| POST | `/api/admin/pages/update` | ページ PV を編集 |
| POST | `/api/admin/pages/batch-delete` | ページを一括削除 |
| GET | `/api/admin/logs?page=N&size=M&action=&search=` | 操作ログ（RFC 3339 UTC。`action` で操作絞り込み、`search` は詳細 / IP / 操作に一致） |
| GET | `/api/admin/logs/actions` | 出現した操作種別の一覧 |
| GET | `/api/admin/info` | 動作パラメータ（バージョン・稼働時間・タイムゾーン・レート制限など。秘密情報は含まない） |
| GET | `/api/admin/export` | JSON スナップショットをダウンロード（`busuanzi-YYYYMMDD-HHMMSS.json`） |
| GET | `/api/admin/export/csv?site_key=` | CSV をダウンロード（引数なし: 全サイト、`site_key` あり: そのサイトのページ） |
| POST | `/api/admin/import` | JSON スナップショットまたは旧 SQLite `data.db` をアップロードして置換 |
| POST | `/api/admin/import/preview` | 書き込みせずに JSON / SQLite インポート結果をプレビュー（件数、競合、HLL リセット） |
| GET | `/api/admin/status` | 依存関係の健全性と実行状態（PostgreSQL、Valkey、オリジンキャッシュ劣化、切替バッファ、最古の未反映データ、トラフィック信号） |
| GET | `/api/admin/traffic` | プロセスごとの 60 秒トラフィック、除外ボット数、直近の異常 |
| GET | `/api/admin/analytics?from=&to=[&site_key=][&format=csv]` | 期間レポート：PV/UV、前期比、人気/上昇/下降/新規ページ、シェア、日別 HLL カバレッジ |
| GET/POST/DELETE | `/api/admin/grants` | 閲覧/共有レポートトークン管理。トークンで `/api/report`・`/api/report/pages` を呼び出し（Bearer のみ、パスは返さない） |
| POST | `/api/admin/sync/upload` | sitemap XML をアップロード（`sync_id` を返却） |
| POST | `/api/admin/sync/ticket` | 60 秒有効の使い捨て SSE チケットを発行 |
| GET | `/api/admin/sync?ticket=...&sitemap_url=...` | SSE：旧 busuanzi から履歴統計を同期 |

総当たり対策：認証に 5 回連続失敗した IP を 5 分間ロックします（`backend/src/http/admin_auth.rs`）。

## ストレージと永続化

- **Valkey（ホットパス）**：1 回の `POST /api` をアトミックパイプラインで処理（`INCR` + 固定鍵 `SipHasher13(0, 0)` による `PFADD` + 当日カウンター）。表示 UV = `uv_base + PFCOUNT(hll)`。`appendonly yes --appendfsync everysec` を推奨。
- **PostgreSQL（永続化・検索）**：`FLUSH_INTERVAL_MS`（既定 2 秒）ごとおよび SIGINT/SIGTERM 時に変更分をまとめて UPSERT。1 時間ごとの整合と日次ロールオーバーで HLL の `DUMP` を `sites.uv_hll` へ保存し、期限切れの日別キーと古いログを整理します。
- **復旧**：Valkey が空で再起動しても、起動時および定期整合で PostgreSQL からベースラインと `uv_hll` を自動復元します。
- **クライアント**: Rust 側は `redis` クレート（RESP、`valkey://` をネイティブ認識）。Redis 7.2+ にも接続できるが、デフォルトイメージ・Compose・ドキュメントは Valkey 前提。

## 旧 SQLite (`data.db`) からの移行

```bash
# まずドライランで確認
busuanzi-rs migrate-sqlite /path/to/data.db --dry-run

# サイト・ページ・訪問者ハッシュを移行（Valkey HLL と uv_base へ投入し UV を連続維持）
busuanzi-rs migrate-sqlite /path/to/data.db

# カウントのみ移行（訪問者ハッシュをスキップ）
busuanzi-rs migrate-sqlite /path/to/data.db --skip-visitors
```

上記はオフラインでの置換です。移行先への書き込みを停止してください。訪問者ハッシュを取り込む場合は、移行時の表示 UV を維持するため、`uv_base = 旧 UV − PFCOUNT` が負になることがあります。以後の UV は HLL の推定値です。カウンターの移行には旧操作ログを含みません。

### 旧操作ログだけを取り込む（任意）

カウンターの移行後、新版の起動と DB 更新が完了してから、信頼できる最終スナップショットで実行します。元の UTC 時刻・操作・詳細・IP を保持します。**このアーカイブは `LOG_RETENTION_DAYS` の削除対象外**です。IP の長期保存が許可されていることを確認してください。移行元は 1 つのみで、同一データの再実行は重複せず、内容が異なる場合は拒否されます。

```bash
busuanzi-rs migrate-sqlite-logs /path/to/data.db --dry-run
busuanzi-rs migrate-sqlite-logs /path/to/data.db
```

### 切り替え中のアクセス受付

オフライン取り込みの**代わりに** `busuanzi-rs cutover-sqlite /cutover/final.db` を起動します。単一インスタンス、新規 PostgreSQL、専用の空の Valkey プレフィックス（AOF、noeviction、`WAITAOF` 対応）が必要です。初回起動時にファイルが存在してはなりません。[移行手順](../README.ja.md)と [Compose の追加設定](../deploy/compose.cutover.yml)を参照してください。

- **バッファ中**：`/ping` は疎通のみを示します。検証済みの書き込みは PostgreSQL のコミット後に応答します。POST は 202 と `{"success":false,"buffered":true,"message":"count queued"}`、PUT は 204 です。受付済みのリクエストは再送しないでください。集計 GET と有効な管理 API は 503 です。キューには連番、集計日、サイト・ページのキー、訪問者ハッシュのみ保存し、ヘッダーは保存しません。
- **再生**：旧版の最終保存後に読み取り専用スナップショットをアトミックに配置します。取り込み中は受付を続け、最終再生中は新規書き込みが一時的に待機します。元の集計日で連番順に反映し、日別 PV の照合と AOF 同期後に同じ PG トランザクションでキューを空にし、`live` に切り替えます。
- **中断時**：`meta` の `sqlite_cutover` が `buffering` の場合は、スナップショット、DB、プレフィックス、`STATS_TZ` を維持します。原因を解消し同じコマンドで再起動すると、スナップショットと全キューから再構築します。`live` 後は再取り込みしません。オフライン取り込みでの再試行は禁止です。

## デプロイ

ルート直下の [`../deploy`](../deploy) にある Docker Compose + Caddy 構成を推奨します。ベアメタル構成の場合：

- **systemd**：[`example/bsz.service`](example/bsz.service) と [`example/env.example`](example/env.example) を参照
- **Caddy**：[`example/Caddyfile`](example/Caddyfile) を参照（HTTP/3、SSE 用 `flush_interval -1`、`100MB` 上限、セキュリティヘッダー設定済み）

## テスト

```bash
# ユニットテスト（外部サービス不要）
cargo test --lib

# 全テスト（Valkey の AOF が必要。テスト DB を TRUNCATE します）
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/bsz_test \
TEST_VALKEY_URL=valkey://127.0.0.1:6379 \
  cargo test --locked
```
