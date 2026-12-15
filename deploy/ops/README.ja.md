# セルフホスト運用（任意）

[中文](README.md) · [English](README.en.md)

**初期状態では無効。** Linux、Python 3.11 以上（標準ライブラリ）、ローカルの Docker Compose v2（`--wait` 対応）と Buildx が必要です。標準の `deploy/docker-compose.yml` の単一インスタンス専用です。切り替え中、複数レプリカ、独自オーバーライドでは使わないでください。Docker 権限は root 相当です。信頼できるホスト上の運用ユーザーだけに許可し、TCP 公開や web/API へのソケット、設定、バックアップのマウントは禁止です。

## 設定

リポジトリのルートで、既存 Compose と同じユーザー、プロジェクト、環境（`COMPOSE_PROJECT_NAME` を含む）を使用し、パスと所有者を調整します。`deploy/.env` に強い `ADMIN_TOKEN` を設定し、管理 API と Caddy の `/ready` 転送を有効にします。`origin` は**同じ環境**へ直接接続できるループバックまたは信頼できる HTTPS にします。キャッシュやログイン転送は避けます。

```sh
install -d -m 700 /etc/bsz-ops /var/lib/bsz-ops
# 初回のみ。既存設定を上書きしないこと
install -m 600 deploy/ops/config.example.json /etc/bsz-ops/config.json
ops() { python3 -B /opt/bsz/deploy/ops/ops.py /etc/bsz-ops/config.json "$@"; }
```

エディターで `admin_token`、`stats_tz`（`STATS_TZ` と同じ）を記入し `enabled` を `true` にします。設定と `state` はリポジトリ・ビルド対象外で所有者だけに許可します。秘密情報を引数、トレース、URL ログ、Git に残さないでください。`ops health` と `ops backup` の成功後、[cron.example](cron.example) のパスを調整してユーザーの crontab で有効化します。毎日バックアップ、5 分ごとに監視、毎週読み取り専用のバージョン確認。更新は定期実行しません。同一 state では排他制御し、競合・失敗時は非ゼロ終了します。cron の終了コードとホスト停止は外部でも監視してください。自動削除はないため容量と保存期間を別途管理します。

## バックアップ・検証・復元演習

1. `ops backup` は GET `/api/admin/export` で flush し、サイト、ページ、日別集計、符号付き `uv_base`、存在する場合は累積 `uv_hll`（Valkey の最新 DUMP、PG にフォールバックする場合あり）を含む v3 `live.json` を保存します。続いて `pg_dump -Fc` で `operation_logs`、メタデータ、マイグレーションを含むアプリ DB 全体を `postgres.dump` に保存します。エクスポート自体も監査ログに残る場合があります。クラスターロール、設定、Valkey/AOF 全体、一時キーは含みません。**JSON を復元すると、PG から復元したばかりの `report_grants` を含むすべてのレポート権限が失効します**。共有リンクと読み取り専用トークンは再発行してください。日別の HLL スケッチは失われますが、出力済みの日別 UV 数値は残ります。当日の再訪を元のスケッチで重複排除することはできません。
2. **両ストア共通の原子的なスナップショットではありません**。JSON 内も複数回読み取るため、稼働中はずれが生じます。復元ではカウンターは JSON、ログは PG が基準です。一貫性が必要なら管理・同期を含む全書き込みを入口で止め、処理中の要求と未反映キューが空になるまで待ち、日付変更・移行を避けてください。ローカル管理経路は維持します。
3. 検証後 `state/backups/<ID>` に原子的に公開します。以下のプレースホルダーは置き換えてください。`ops verify /var/lib/bsz-ops/backups/<ID>` は `manifest.json` の対象と SHA-256、JSON の構造・関連・Base64、`pg_restore --list` のログテーブルデータ、全体のデコードを確認します。ローカルに `postgres:19-alpine` が必要です。自動取得しません。署名や復元成功の証明ではありません。IP やログを含むため暗号化・アクセス制限を行い、信頼できるハッシュも別途保管します。メモリーと `max_export_bytes`、実際のインポート時のプロキシ・API 上限には multipart 分の余裕を持たせます。
4. S3 は任意。標準 AWS CLI と最小権限のプロファイルまたはロールを使い、`s3` に `s3://bucket/private/bsz`、必要なら `s3_endpoint` に認証情報なしの `https://s3.example.org` を設定します。各ファイルをアップロード後に再取得して照合し、最後にマニフェストを送ります。失敗時はローカルを保持し通知、更新を中止します。非公開・暗号化・バージョニング・ライフサイクルを設定し、完全な一式を取得して再検証します。未設定時は AWS を呼びません。
5. 隔離テスト機に上記 PG、`valkey/valkey:9-alpine`、`python:3.13-alpine` と元のバックエンドを digest 指定で用意し、`drill_backend` に `ghcr.io/adingapkgg/bsz:vX.Y.Z@sha256:<16進64桁>` を設定します。十分な RAM と tmpfs を確保し、信頼できるバックアップで `ops drill /var/lib/bsz-ops/backups/<ID>` を実行します。ランダムな Docker 内部ネットワーク内で空の PG に復元し、独立した Valkey・バックエンドを起動。使い捨てのクライアントとトークンで `/api/admin/import` に multipart `file` を POST（置換）し、再出力したカウンター・日別データ・HLL の有無、実キー、ログ件数を照合します。本番 Compose、ボリューム、公開ポート、設定済み `origin` は使いません。終了時に今回のコンテナとネットワークだけを破棄します。異常中断時は `bsz-drill-*` を確認してください。**本番へ直接インポートしないこと**。災害復旧も新規の専用 DB と Valkey に同じ順序で復元し、PV/UV、ログ、タイムゾーン、健全性を確認してから切り替えます。旧環境は保持します。

## 通知と更新

- `ops monitor` は `/ready`、Bearer 認証の `/api/admin/status`（PG、Valkey、オリジン制限の劣化、切替中、最古の未反映時間が `max_dirty_secs` 超過）、`/dash` の 308 と `/dash/` の管理画面アセットを確認します。プローブの HTTP エラー、タイムアウト、異常応答、バックアップ期限超過（`max_backup_hours`、0 で無効）は連続 2 回で通知します。サイト全体のエラー率ではありません。バックアップ失敗・更新中断は即時通知。`status.traffic.anomalous`（応答の `data.traffic.anomalous`）も 2 回目を待たず初回検知時に即時通知します。各バックエンドプロセスが直近 60 秒に受け付けたアクセス数を独立して集計し、`TRAFFIC_SPIKE_THRESHOLD`（既定 0、無効）に達すると発火し、最後に条件を満たしてから 10 分間保持します。HTTPS `webhook`（JSON POST `{"text":"…"}`）または `telegram_token` と `telegram_chat`、両方も可。チャネル別に状態を保存し、障害・復旧を各 1 回通知します。送信失敗は非ゼロ終了。固定名だけを送り、応答やログは送りません。
- `ops check` は GitHub 最新正式版と GHCR `adingapkgg/bsz`・`bsz-web` の同じタグの manifest digest を Buildx で調べ、稼働版と比較します。取得・展開はしません。Linux amd64/arm64 向けに `vX.Y.Z`、`X.Y.Z`、`latest` が公開されます。先の 2 形式の安定版のみ、両方同じ表記が必要です。`latest`、プレリリース、混在、ローカルビルド、digest なし、プローブ非対応の旧版（元の v0.3.0 を含む）からの自動更新は不可。初回は手動で検証し `deploy/.env` の `BSZ_BACKEND_IMAGE` と `BSZ_WEB_IMAGE` を固定します。配布元と移行内容を確認してください。
- 書き込みを停止して復元演習を終えた後、一時的に `allow_upgrade` を `true` にし、手動で `ops upgrade vX.Y.Z --confirm-writes-paused` を実行後、無効に戻します。上位版のみ。事前確認、新規バックアップ（設定済みなら遠隔照合も）、両 digest の取得、新旧の設定保存、`busuanzi web` だけの更新、稼働イメージと健全性の検証後に `state/pins.json` を確定します。以降 `deploy/` で必ず `docker compose -f docker-compose.yml -f /var/lib/bsz-ops/pins.json up -d --no-build` のように固定設定を指定します。省略すると `.env` や `latest` に戻る恐れがあります。検証後に書き込みを再開します。
- `pending.json` が残る場合は再実行を禁止します。起動時の SQLx 移行は不可逆な場合があり、**DB は自動で戻しません**。書き込みを止めたままコンテナ、移行とバックアップ ID を確認します。後方互換性がある場合のみ `deploy/` で `docker compose -f docker-compose.yml -f /var/lib/bsz-ops/<ID>/previous.json up -d --no-deps --no-build --pull never --wait busuanzi web`。非互換なら手動で修正するか更新前のバックアップを新環境に復元します。イメージ、`ops health` とデータを確認し、採用する `previous.json` または `target.json` を `pins.json` に原子的にコピーし、`pending.json` を退避してから処理を再開します。ボリュームは削除しません。

オフライン単体テスト：`cd deploy/ops && python3 -B -m unittest -v`。復元演習の代わりにはなりません。
