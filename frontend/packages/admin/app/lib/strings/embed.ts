// Local to the onboarding card. Status names match the public, read-only probe.
const zh = {
  title: "验证首次访问",
  target: "1 · 确认目标页面",
  privacy: "填最终访问地址。只使用来源和路径，忽略查询参数与片段。请勿填写含私密信息的路径。",
  invalid: "请输入不含用户名和密码的 HTTP(S) 页面地址。",
  host: "目标主机名必须与站点键一致（站点键不含端口）。",
  origin: "来源不匹配。请检查协议、主机和端口，写入可能返回 403。",
  matches: "符合已配置的来源限制",
  unrestricted: "未设置来源限制",
  badBase: "请使用不含凭据、查询参数或片段的 HTTP(S) 后端地址。",
  install: "2 · 选一种方式接入",
  installHint: "确认自托管地址同时提供 bsz.js 和 api。把脚本放进页面一次，移除旧的计数脚本或手写上报。",
  modes: {
    script: "单行",
    display: "显示数字",
    silent: "仅计数",
    auto: "SPA 自动",
    manual: "SPA 手动",
    js: "JavaScript",
    curl: "curl · GET",
  },
  hints: {
    script:
      "加载时 POST 一次。自动填入 bsz_site_pv、bsz_site_uv、bsz_page_pv 或旧版 busuanzi_value_*；无占位符也计数。",
    display: "依次显示全站 PV、全站 UV、本页 PV。可删去不需要的占位符。",
    silent: "仅 PUT，不修改页面。204 也可能表示已排队。",
    auto: "首屏和 pushState、replaceState、popstate 引起的路径变化各计一次。不调用手动接口。",
    manual:
      "不自动计数。脚本加载后，在首屏和每次路由提交后调用 window.bsz.track()，连续相同路径去重。不要再开自动模式。",
    js: "替代脚本的直接 API 写入。每次执行都计数，失败或排队时不要重发。",
    curl: "只读查询，不是接入代码，不能验证写入权限。",
  },
  verify: "3 · 读取基线，再访问目标页",
  readOnly: "仅 GET，不打开目标页、不增加访问量。读取成功不代表写入获准。",
  start: "读取基线并等待",
  stop: "停止检查",
  reading: "正在读取本页 PV 基线，请稍后再访问。",
  waiting: "现在请在浏览器中打开或刷新上面的目标页面一次。每 5 秒只读检查，最多 12 次。",
  observed: "已观察到本页 PV 增长。其他访问也会导致增长，无法确认是哪位访客。",
  timeout: "未观察到增长。请检查最终路径、脚本加载、CSP 和目标页的网络响应。",
  forbidden: "403：读取被拒绝，请检查代理和访问策略。",
  limited: "429：已限流，检查已停止，请稍后再查。",
  buffered: "202 buffered：请求已排队，还不能确认增长。请勿重新上报。",
  unavailable: "503：暂时无法读取，后端可能正在切换。请稍后再查。",
  failed: "读取失败，请检查 API 地址、网络、CORS 和响应格式。",
  caveat:
    "在目标页查看写入响应：403 检查允许的来源，429 表示限流，202 buffered 表示已排队而非已入账。不要重发。",
};

const en: typeof zh = {
  title: "Verify a first visit",
  target: "1 · Confirm the target page",
  privacy:
    "Use the final URL. Only origin and path are used; query and fragment are ignored. Avoid sensitive paths.",
  invalid: "Enter an HTTP(S) page URL without credentials.",
  host: "The hostname must match the site key, which excludes the port.",
  origin: "Origin mismatch. Check scheme, host and port. Writes may return 403.",
  matches: "Matches the configured origin",
  unrestricted: "No origin restriction configured",
  badBase: "Use an HTTP(S) backend URL without credentials, query or fragment.",
  install: "2 · Choose one integration",
  installHint:
    "Serve bsz.js and api side by side on your own host. Include the script once and remove previous counters or write calls.",
  modes: {
    script: "One line",
    display: "Show counts",
    silent: "Count only",
    auto: "SPA auto",
    manual: "SPA manual",
    js: "JavaScript",
    curl: "curl · GET",
  },
  hints: {
    script:
      "One POST on load. Fills bsz_site_pv, bsz_site_uv, bsz_page_pv and legacy busuanzi_value_* IDs. No placeholders required.",
    display: "Site PV, site UV and page PV, in order. Remove unwanted placeholders.",
    silent: "PUT only, no DOM updates. 204 can also mean queued.",
    auto: "Counts the initial page and each path change via pushState, replaceState or popstate. No manual calls.",
    manual:
      "No automatic counts. After the script loads, call window.bsz.track() on first render and each route commit. Consecutive identical paths count once. Do not enable auto mode.",
    js: "Direct API alternative. Each execution counts. Never resend on failure or queuing.",
    curl: "Read only, not an installation snippet. Cannot verify write permission.",
  },
  verify: "3 · Read a baseline, then visit the page",
  readOnly:
    "GET only. Checks never open the target or add visits. A successful read does not verify write permission.",
  start: "Read baseline and wait",
  stop: "Stop checking",
  reading: "Reading page PV. Wait before visiting.",
  waiting:
    "Now open or reload the target page once in your browser. Checking every 5 seconds, up to 12 times.",
  observed: "Page PV increased. Other visits may also cause this; individual visitors cannot be identified.",
  timeout:
    "No increase seen. Check the final path, script loading, CSP and network responses on the target page.",
  forbidden: "403: read denied. Check proxy and access policies.",
  limited: "429: rate limited. Checks stopped. Try later.",
  buffered: "202 buffered: queued, not confirmed. Do not resend.",
  unavailable: "503: reads temporarily unavailable, possibly during cutover. Check later.",
  failed: "Read failed. Check the API URL, network, CORS and response format.",
  caveat:
    "Inspect writes on the target page: 403 means check allowed origin, 429 means rate limited, 202 buffered means queued, not yet confirmed. Do not resend.",
};

const ja: typeof zh = {
  title: "初回アクセスを確認",
  target: "1 · 対象ページを確認",
  privacy:
    "最終 URL を入力。オリジンとパスのみを使い、クエリとフラグメントは除きます。機密情報を含むパスは避けてください。",
  invalid: "認証情報を含まない HTTP(S) のページ URL を入力してください。",
  host: "ホスト名はサイトキー（ポートなし）と一致する必要があります。",
  origin:
    "オリジンが一致しません。スキーム・ホスト・ポートを確認してください。書き込み時に 403 になる可能性があります。",
  matches: "許可オリジンに一致",
  unrestricted: "オリジン制限なし",
  badBase: "認証情報、クエリ、フラグメントを含まない HTTP(S) のバックエンド URL を使用してください。",
  install: "2 · 導入方法を一つ選択",
  installHint:
    "自分のサーバーで bsz.js と api を同じ階層に配置。スクリプトは一度だけ追加し、以前のカウンターや送信処理は削除してください。",
  modes: {
    script: "1 行",
    display: "数値を表示",
    silent: "計測のみ",
    auto: "SPA 自動",
    manual: "SPA 手動",
    js: "JavaScript",
    curl: "curl · GET",
  },
  hints: {
    script:
      "読み込み時に 1 回 POST。bsz_site_pv、bsz_site_uv、bsz_page_pv と従来の busuanzi_value_* に自動表示。要素がなくても計測します。",
    display: "サイト PV、サイト UV、ページ PV の順。不要な要素は削除できます。",
    silent: "PUT のみ。DOM は変更しません。204 はキュー待ちの場合もあります。",
    auto: "初回と pushState、replaceState、popstate によるパス変更を 1 回ずつ計測。手動呼び出しは不要です。",
    manual:
      "自動計測なし。読み込み後、初回とルート確定ごとに window.bsz.track() を呼びます。連続する同一パスは 1 回のみ。自動モードと併用しないでください。",
    js: "スクリプトの代わりに API を直接呼びます。実行ごとに計測。失敗時やキュー待ちでも再送しないでください。",
    curl: "読み取り専用。導入コードではなく、書き込み権限の確認もできません。",
  },
  verify: "3 · 基準値を取得してからアクセス",
  readOnly:
    "GET のみ。対象ページを開かず、アクセス数も増やしません。読み取り成功は書き込み許可を保証しません。",
  start: "基準値を取得して待機",
  stop: "確認を停止",
  reading: "ページ PV を取得中。まだアクセスせずにお待ちください。",
  waiting: "対象ページをブラウザで一度開くか再読み込みしてください。5 秒ごとに最大 12 回確認します。",
  observed: "ページ PV の増加を確認しました。他のアクセスでも増えるため訪問者は特定できません。",
  timeout:
    "増加を確認できません。最終パス、スクリプトの読み込み、CSP、対象ページの通信結果を確認してください。",
  forbidden: "403：読み取り拒否。プロキシとアクセス制限を確認してください。",
  limited: "429：レート制限のため停止しました。後で確認してください。",
  buffered: "202 buffered：キュー待ちで未確定です。再送しないでください。",
  unavailable: "503：切り替え中などで読み取れません。後で確認してください。",
  failed: "読み取り失敗。API の URL、ネットワーク、CORS、応答形式を確認してください。",
  caveat:
    "対象ページの書き込み応答を確認：403 は許可オリジンを確認、429 はレート制限、202 buffered はキュー待ちで未確定です。再送は不要です。",
};

export const embedStrings = { zh, en, ja };
