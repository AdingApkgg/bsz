# Busuanzi (不蒜子)

[![Release](https://img.shields.io/github/v/release/AdingApkgg/bsz?style=flat-square)](https://github.com/AdingApkgg/bsz/releases)
[![License](https://img.shields.io/github/license/AdingApkgg/bsz?style=flat-square)](LICENSE)

[简体中文](README.md) · [English](README.en.md) · **日本語**

本家 busuanzi 互換のシンプルなセルフホスト型訪問者カウンターです。Rust + Axum バックエンドは Valkey でリアルタイム集計と HyperLogLog による UV 重複排除を行い、PostgreSQL に永続化と日別推移を保存します。フロントエンドは紹介ページと管理ダッシュボードに分かれており、Docker Compose + Caddy でまとめてデプロイできます。

![スクリーンショット](screenshot.avif)

## 構成

```
.
├── backend/                    Rust バックエンド — 統計 API + オプション Admin API + SQLite 移行 CLI
├── deploy/                     Docker Compose + Caddy 一体型デプロイ
└── frontend/                   bun workspaces
    └── packages/
        ├── landing/            紹介ページ（React Router 8 プリレンダリング静的サイト）
        └── admin/              管理ダッシュボード SPA（任意デプロイ、/dash または別ドメイン）
```

backend / landing / admin は**完全に分離**されています：
- **backend**：PostgreSQL + Valkey を使う JSON API。複数インスタンス構成にも対応
- **landing**：静的紹介ページ + 導入ガイド + ワンライン埋め込みスクリプト（`bsz.js`、SPA 自動検出・サイレントモード・旧 data 属性対応）+ コンソールへの導線。admin なしでも動作
- **admin**：管理ダッシュボード（概要、期間分析と比較、サイト・ページ編集、許可オリジン設定、スナップショットのインポートプレビュー/エクスポート、Sitemap 同期、共有レポート、操作ログ、依存関係の健全性）。`ADMIN_TOKEN` 設定時のみマウント

## Docker Compose デプロイ（推奨）

`deploy/` には PostgreSQL 19 + Valkey 9（AOF everysec）+ Rust バックエンド + Caddy（紹介ページ・`/dash/` 管理画面・`/api` リバースプロキシ）が一式含まれます：

```bash
cd deploy
cp env.example .env            # POSTGRES_PASSWORD・ADMIN_TOKEN・公開ドメインを設定
docker compose up -d --build   # デフォルトは 127.0.0.1:8873 で待ち受け（Cloudflare Tunnel 等向け）
```

Caddy で直接 HTTPS を終端する場合は `.env` に `CADDY_SITE=bsz.example.com` を設定し、80/443 ポートを公開してください。

### 旧 SQLite (`data.db`) からの移行

以下は**オフラインでの置換**です。移行先の書き込みを停止してください。サイト・ページ・訪問者ハッシュを取り込み、符号付きの `uv_base = 旧 UV − PFCOUNT` で切り替え時の UV を維持します。以後の UV は HLL の推定値です。旧操作ログは既定では移行しません（別途取り込み可能、下記参照）。日別推移は新環境での受付時点から始まります。

```bash
# まずドライラン（書き込みなし）
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db --dry-run

# 本番インポート
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db
```

管理画面の「設定 → データ管理」から JSON スナップショットまたは旧 `data.db` をアップロードすることもできます。

#### 切り替え中もアクセスを受け付ける場合（オフライン移行との選択制）

1. `deploy/` の設定を済ませ、**通常構成を先に起動しないでください**。新規 Compose プロジェクト、空の PostgreSQL、専用の空の Valkey プレフィックス（AOF、noeviction）、バックエンド 1 台を使います。リポジトリ外に空の非公開ディレクトリを作成し、コンテナの UID 10001 がディレクトリに入ってスナップショットを読めるようにします。

```bash
cd deploy
export CUTOVER_DIR=/srv/bsz-cutover
docker compose -p bsz -f docker-compose.yml -f compose.cutover.yml up -d --build
```

2. `cutover buffering` のログ、`/ping`、CORS プリフライトを確認します。公開ドメインとパスは変えず、信頼するプロキシの IP 転送と Cookie を確認し、新 Caddy に入口を切り替えます。二重書き込みは避けてください。旧リクエストの完了を待ち、旧版の最終保存と終了を確認します（SIGINT のみ対応する版では既定の SIGTERM は使わない）。自動再起動していないことを確認し、**最終保存済みの DB** を複製します。

```bash
sqlite3 -readonly /path/to/data.db ".backup '$CUTOVER_DIR/pending.db'"
sqlite3 -readonly "$CUTOVER_DIR/pending.db" 'PRAGMA integrity_check;'
```

3. 結果が `ok` で、移行元と件数が正しく、UID 10001 で読めることを確認してから同じディレクトリでアトミックにリネームします。`final.db` への直接書き込み・差し替えは禁止です。

```bash
mv -T "$CUTOVER_DIR/pending.db" "$CUTOVER_DIR/final.db"
docker compose -p bsz -f docker-compose.yml -f compose.cutover.yml logs -f busuanzi
```

4. `cutover live; queued visits replayed`、PG の `meta` テーブルの `sqlite_cutover` が `live`、`cutover_events` が空であることを確認し、旧 PV と増分を照合します。失敗時はボリューム・プレフィックス・タイムゾーン・スナップショットを保持し、原因を解消して同じ設定でバックエンドを再起動します。オフライン取り込み、ボリューム削除、旧 DB への即時切り戻しは避けてください。live 後の再起動では再取り込みしません。以降も `-p bsz` を指定してください。

バッファ中の POST は 202（受付済み、数値なし）、PUT は 204、集計 GET と管理 API は 503 です。復旧対象はコミット済みのイベントです。未到達・レート制限・クライアントの重複送信は対象外です。[バックエンドの説明](backend/README.ja.md)も参照してください。

#### 旧操作ログだけを取り込む（任意）

カウンターの移行後、新版の起動と DB 更新が完了してから、信頼できる最終スナップショットで実行します。元の UTC 時刻・操作・詳細・IP を保持します。**このアーカイブは `LOG_RETENTION_DAYS` の削除対象外**です。IP の長期保存が許可されていることを確認してください。移行元は 1 つのみで、同一データの再実行は重複せず、内容が異なる場合は拒否されます。

```bash
docker compose -p bsz run --rm --no-deps -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite-logs /tmp/data.db --dry-run
docker compose -p bsz run --rm --no-deps -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite-logs /tmp/data.db
```

## ローカル開発

```bash
# 1. PostgreSQL と Valkey を起動（例：Docker）
docker run -d --name bsz-pg -e POSTGRES_USER=bsz -e POSTGRES_PASSWORD=bsz -e POSTGRES_DB=bsz -p 5432:5432 postgres:19-alpine
docker run -d --name bsz-valkey -p 6379:6379 valkey/valkey:9-alpine valkey-server --appendonly yes --appendfsync everysec

# 2. バックエンドを起動
cd backend && \
  DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz \
  VALKEY_URL=valkey://127.0.0.1:6379 \
  ADMIN_TOKEN=test-token cargo run

# 3. landing を起動
cd frontend && bun install
bun run dev:landing        # http://localhost:12702

# 4. admin を起動
bun run dev:admin          # http://localhost:12705
```

## Admin の制御フロー

デフォルトでは `/api/admin/*` は**マウントされません**。有効にするには：

1. 空でない `ADMIN_TOKEN` を環境変数（または `deploy/.env`）に設定する
2. バックエンドを起動 / 再起動する
3. `/dash/`（または独立ドメインの admin）でバックエンド URL と同じトークンを入力する

トークンが空の場合、`/api/admin/*` は 401 ではなく 404 を返します。管理 API はすべてヘッダー認証を使い、SSE 同期では使い捨てチケット（`POST /api/admin/sync/ticket`）を発行するため URL にトークンは含まれません。

## 分離デプロイ（任意）

Caddy 一体型だけでなく、各モジュールを別々にデプロイすることもできます：

| モジュール | ビルドコマンド | 主なホスティング先 |
|---|---|---|
| landing | `cd frontend && bun run build:landing` | Cloudflare Pages / GitHub Pages |
| admin | `cd frontend && VITE_API_BASE_URL=https://bsz.example.com bun run build:admin` | Cloudflare Pages / GitHub Pages（サブパスは `BASE_PATH=/dash`） |
| backend | `ghcr.io/adingapkgg/bsz` または Release バイナリ | Docker Compose / VPS + Caddy |

運用スクリプト（バックアップ検証、隔離復元ドリル、アラート、バージョン確認とアップグレード）は [deploy/ops/README.ja.md](deploy/ops/README.ja.md) を参照してください。

詳細：
- [バックエンドのドキュメント](backend/README.ja.md) — 環境変数、PostgreSQL/Valkey 構成、API 仕様、Caddy、systemd
- [Landing のドキュメント](frontend/packages/landing/README.md) — 静的ビルドと SEO
- [Admin のドキュメント](frontend/packages/admin/README.md) — 管理画面のデプロイと接続設定

## License

MIT
