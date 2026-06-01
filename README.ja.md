# Busuanzi (不蒜子)

[![Release](https://img.shields.io/github/v/release/AdingApkgg/bsz?style=flat-square)](https://github.com/AdingApkgg/bsz/releases)
[![License](https://img.shields.io/github/license/AdingApkgg/bsz?style=flat-square)](LICENSE)

[简体中文](README.md) · [English](README.en.md) · **日本語**

シンプルな Web サイト訪問者カウンター。バックエンドは外部依存ゼロの単一バイナリ、フロントエンドは紹介ページと管理ダッシュボードの2つの独立したアプリに分かれており、それぞれ個別にデプロイできます。

![スクリーンショット](screenshot.avif)

## 構成

```
.
├── backend/                    Rust バックエンド — 統計 API + オプションの Admin API
└── frontend/                   bun workspaces
    └── packages/
        ├── shared/             共通 UI コンポーネント + theme + tailwind preset
        ├── landing/            apex ドメイン（紹介ページ、完全に静的）
        └── admin/              dash ドメイン（管理ダッシュボード SPA、オプション）
```

backend / landing / admin の3つは**完全に分離**されています：
- **backend**：JSON API、単独でデプロイ可能
- **landing**：紹介ページ + バックエンドのドキュメントリンク +「コンソールへ」入口（dash ドメインを指す）。admin をデプロイしなくても利用可能
- **admin**：管理ダッシュボード。バックエンドに `ADMIN_TOKEN` が設定されている場合のみ意味を持つ

## 5分で動かす

```bash
# Terminal 1 — backend
cd backend && ADMIN_TOKEN=test-token cargo run

# Terminal 2 — landing
cd frontend && bun install
bun run dev:landing        # http://localhost:12702

# Terminal 3 — admin
bun run dev:admin          # http://localhost:12705
```

## Admin の制御フロー

バックエンドはデフォルトでは `/api/admin/*` を**マウントしません**。管理ダッシュボードを有効にするには：

1. `backend/.env`（または環境変数）で空でない `ADMIN_TOKEN` を設定する
2. バックエンドを再起動する — ログに `Admin API mounted at /api/admin/*` が表示される
3. admin フロントエンドのウェルカムページで、バックエンド URL と同じ token を入力する

token が空の場合、`/api/admin/*` ルート全体が存在しません（401 ではなく 404）。

## ドメインの推奨：apex + dash

典型的な2ドメイン構成：

| ドメイン | 内容 | デプロイ先 |
|---|---|---|
| `bsz.example.com` (apex) | landing | GitHub Pages / Cloudflare Pages |
| `dash.bsz.example.com` (dash) | admin | GitHub Pages / Cloudflare Pages |
| `api.bsz.example.com` または `bsz.example.com/api` | backend | VPS + nginx |

ビルドコマンド：

```bash
# landing → apex
bun run build:landing
# 成果物は frontend/packages/landing/dist/

# admin → dash
VITE_API_BASE_URL=https://bsz.example.com \
  bun run build:admin
# 成果物は frontend/packages/admin/dist/
```

landing のみのデプロイ（admin なし）でも全く問題ありません — admin はオプションです。

詳細：
- [バックエンドのドキュメント](backend/README.md) — 設定、systemd、API 契約、nginx
- [Landing のドキュメント](frontend/packages/landing/README.md) — apex デプロイ
- [Admin のドキュメント](frontend/packages/admin/README.md) — dash デプロイ、接続管理

## License

MIT
