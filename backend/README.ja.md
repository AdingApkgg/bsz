# Busuanzi Backend

[简体中文](README.md) · [English](README.en.md) · **日本語**

Rust バックエンド。以下を提供します：

- 公開統計 API（`POST /api`, `GET /api`, `PUT /api`, `GET /ping`）
- オプションの Admin API（`/api/admin/*`）。`ADMIN_TOKEN` が空でない場合のみマウント

## クイックスタート

```bash
# ビルドして実行
cargo run

# 統計 API のみ有効（デフォルト）
PORT=12700 ./target/release/busuanzi-rs

# admin API を有効化
ADMIN_TOKEN=$(openssl rand -hex 16) cargo run
```

## 環境変数

| 変数 | 説明 | デフォルト |
|------|------|--------|
| `PORT` | 待ち受けポート | `12700` |
| `ADMIN_TOKEN` | 空でない場合 `/api/admin/*` をマウントし、Bearer 認証として使用 | _（空 → admin はマウントされない）_ |
| `SAVE_INTERVAL` | 永続化の間隔（秒） | `30` |
| `MAX_BODY_SIZE` | アップロードサイズの上限 | `100MB` |

環境変数は `.env` に入れることもできます：

```bash
cp example/.env .env
```

## ADMIN_TOKEN の挙動

| `ADMIN_TOKEN` の値 | 挙動 |
|---|---|
| 未設定 / 空文字列 | `/api/admin/*` ルートはマウントされず、リクエストは 404 |
| 空でない任意の文字列 | `/api/admin/*` をマウント。呼び出しには `Authorization: Bearer <token>` が必要 |

「token 未設定時にアクセスを許可する」開発モードはもうありません — admin が必要なら token を設定し、不要なら設定しないでください。

## 公開 API

```bash
# 1回カウントしてデータを返す
curl -X POST http://localhost:12700/api \
  -H "x-bsz-referer: https://example.com/page" \
  -c cookies.txt -b cookies.txt

# 取得のみ、カウントなし
curl http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# 送信のみ、返却なし
curl -X PUT http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# ヘルスチェック
curl http://localhost:12700/ping
```

レスポンス形式：

```json
{ "success": true, "data": { "site_pv": 1234, "site_uv": 567, "page_pv": 89 } }
```

## Admin API

すべての admin エンドポイントは `/api/admin/` プレフィックス配下にあり、`Authorization: Bearer <ADMIN_TOKEN>` が必要です。

| メソッド | パス | 説明 |
|---|---|---|
| GET | `/api/admin/stats` | 総覧統計 |
| GET | `/api/admin/keys?count=N` | サイト一覧 |
| POST | `/api/admin/keys/update` | PV/UV を編集 |
| POST | `/api/admin/keys/rename` | サイト名を変更 |
| POST | `/api/admin/keys/merge` | サイトを統合 |
| DELETE | `/api/admin/keys?site_key=...` | サイトを削除 |
| POST | `/api/admin/keys/batch-delete` | サイトを一括削除 |
| GET | `/api/admin/pages?site_key=...&count=N` | ページ一覧 |
| POST | `/api/admin/pages/update` | ページ PV を編集 |
| POST | `/api/admin/pages/batch-delete` | ページを一括削除 |
| GET | `/api/admin/logs?page=N&size=M` | 操作ログ |
| GET | `/api/admin/export?token=...` | `data.db` をダウンロード（SSE フレンドリーな query 認証） |
| POST | `/api/admin/import` | `data.db` をアップロードして置換 |
| GET | `/api/admin/sync?sitemap_url=...&token=...` | SSE：sitemap から旧 busuanzi データを同期 |
| POST | `/api/admin/sync/upload` | sitemap XML をアップロード（`/sync?sync_id=...` と組み合わせ） |

総当たり対策：連続5回失敗した IP を5分間ロックします（ミドルウェア層、`backend/src/middleware/admin_auth.rs`）。

## CORS

バックエンドはリクエスト元のミラーリング + 資格情報を有効にしており、フロントエンドからのクロスオリジン呼び出しを許可します。許可されるヘッダー：`Content-Type`、`Authorization`、`X-Admin-Token`、`x-bsz-referer`。

## デプロイ

### systemd

```bash
sudo mkdir -p /opt/bsz
sudo cp target/release/busuanzi-rs /opt/bsz/
sudo cp example/.env /opt/bsz/.env       # 編集して ADMIN_TOKEN を記入
sudo cp example/bsz.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now bsz
```

### Nginx

2つの例があります。デプロイ構成に応じて1つを選んでください（どちらも HTTP/3 + HTTP/2 + HSTS + SSL 対応で、`/api/admin/sync` SSE エンドポイント向けに buffer を無効化しています）：

| ファイル | 構成 |
|---|---|
| [`example/nginx.conf`](example/nginx.conf) | **API リバースプロキシのみ** — フロントエンドは GitHub/Cloudflare Pages に別途デプロイ。nginx はバックエンドへの転送のみで、クロスオリジンは axum CORS が処理 |
| [`example/nginx-all-in-one.conf`](example/nginx-all-in-one.conf) | **単一ドメイン一体型** — 同一ドメインで `/` が landing、`/api` がバックエンド、`/dash` が admin を返す。すべて1台の VPS 上 |

## データ永続化

SQLite データベース `data.db`（起動時に作業ディレクトリから読み込み）：

- `SAVE_INTERVAL` 秒ごとに自動保存
- SIGINT/SIGTERM 時にも保存
- バックアップ：`data.db` をコピーするだけ

## 旧 busuanzi からの移行

admin を有効化した後、フロントエンドの「インポート → Sitemap 同期」で sitemap URL を貼り付けると、busuanzi.ibruce.info から履歴データを自動取得します（上書きせず増分マージ）。
