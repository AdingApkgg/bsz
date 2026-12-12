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
- **landing**：静的紹介ページ + 導入ガイド + コンソールへの導線。admin なしでも動作
- **admin**：管理ダッシュボード（概要、日別推移、サイト・ページ編集、許可オリジン設定、JSON スナップショット入出力、Sitemap 同期、操作ログ）。`ADMIN_TOKEN` 設定時のみマウント

## Docker Compose デプロイ（推奨）

`deploy/` には PostgreSQL 19 + Valkey 9（AOF everysec）+ Rust バックエンド + Caddy（紹介ページ・`/dash/` 管理画面・`/api` リバースプロキシ）が一式含まれます：

```bash
cd deploy
cp env.example .env            # POSTGRES_PASSWORD・ADMIN_TOKEN・公開ドメインを設定
docker compose up -d --build   # デフォルトは 127.0.0.1:8873 で待ち受け（Cloudflare Tunnel 等向け）
```

Caddy で直接 HTTPS を終端する場合は `.env` に `CADDY_SITE=bsz.example.com` を設定し、80/443 ポートを公開してください。

### 旧 SQLite (`data.db`) からの移行

v0.3 には移行用 CLI が組み込まれており、サイト・ページおよび過去の訪問者ハッシュ（Valkey HLL と `uv_base` に反映し、既存訪問者の重複カウントを防ぎつつ UV を連続維持）を一括インポートできます：

```bash
# まずドライラン（書き込みなし）
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db --dry-run

# 本番インポート
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db
```

管理画面の「設定 → データ管理」から JSON スナップショットまたは旧 `data.db` をアップロードすることもできます。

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

詳細：
- [バックエンドのドキュメント](backend/README.ja.md) — 環境変数、PostgreSQL/Valkey 構成、API 仕様、Caddy、systemd
- [Landing のドキュメント](frontend/packages/landing/README.md) — 静的ビルドと SEO
- [Admin のドキュメント](frontend/packages/admin/README.md) — 管理画面のデプロイと接続設定

## License

MIT
