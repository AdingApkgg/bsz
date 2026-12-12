//! The HTTP surface, driven through a real server socket.

mod common;

use std::sync::Arc;
use std::time::Duration;

use busuanzi_rs::{http, store::pg, store::Store};
use common::*;
use reqwest::{
    header::{HeaderMap, HeaderValue, AUTHORIZATION, ORIGIN},
    multipart::{Form, Part},
    StatusCode,
};
use serde_json::{json, Value};

static SERIAL: std::sync::LazyLock<tokio::sync::Mutex<()>> =
    std::sync::LazyLock::new(|| tokio::sync::Mutex::new(()));

const TOKEN: &str = "test-token";

struct Server {
    base: String,
    client: reqwest::Client,
    st: Arc<Store>,
    // Held for the lifetime of the server: one test at a time, they share the database.
    _serial: tokio::sync::MutexGuard<'static, ()>,
}

async fn start() -> Server {
    start_with(None).await
}

async fn start_with(sync_upstream: Option<String>) -> Server {
    let serial = SERIAL.lock().await;
    let st = match sync_upstream {
        Some(url) => {
            setup();
            let mut s = Store::connect()
                .await
                .expect("connect to the test services");
            s.sync_upstream = url;
            Arc::new(s)
        }
        None => store().await,
    };
    reset(&st).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = http::app(st.clone());
    tokio::spawn(async move {
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
        )
        .await
        .unwrap();
    });
    Server {
        base: format!("http://{addr}"),
        client: reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .build()
            .unwrap(),
        st,
        _serial: serial,
    }
}

fn referer(url: &str) -> HeaderMap {
    let mut h = HeaderMap::new();
    h.insert("x-bsz-referer", HeaderValue::from_str(url).unwrap());
    h
}

async fn data(resp: reqwest::Response) -> Value {
    resp.json::<Value>().await.unwrap()["data"].clone()
}

#[tokio::test]
async fn public_endpoints_count_and_read() {
    let s = start().await;

    let resp = s
        .client
        .post(format!("{}/api", s.base))
        .headers(referer("https://example.com/post/1"))
        .header(ORIGIN, "https://example.com")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let cookie = resp
        .headers()
        .get("set-cookie")
        .and_then(|v| v.to_str().ok())
        .expect("new visitors get a cookie")
        .to_string();
    assert!(cookie.starts_with("busuanziId=") && cookie.contains("Secure"));
    let id = cookie.split(';').next().unwrap()["busuanziId=".len()..].to_string();
    let body = data(resp).await;
    assert_eq!(body, json!({"site_pv": 1, "site_uv": 1, "page_pv": 1}));

    // The same visitor again: another page view, no new unique visitor.
    let resp = s
        .client
        .post(format!("{}/api", s.base))
        .headers(referer("https://example.com/post/1"))
        .header("cookie", format!("busuanziId={id}"))
        .send()
        .await
        .unwrap();
    let body = data(resp).await;
    assert_eq!(body["site_pv"], 2);
    assert_eq!(body["site_uv"], 1);

    let resp = s
        .client
        .get(format!("{}/api", s.base))
        .headers(referer("https://example.com/post/1"))
        .send()
        .await
        .unwrap();
    assert_eq!(data(resp).await["page_pv"], 2);

    let resp = s
        .client
        .put(format!("{}/api", s.base))
        .headers(referer("https://example.com/about"))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let resp = s
        .client
        .get(format!("{}/api", s.base))
        .headers(referer("https://example.com/about"))
        .send()
        .await
        .unwrap();
    assert_eq!(data(resp).await["page_pv"], 1);

    let resp = s
        .client
        .post(format!("{}/api", s.base))
        .headers(referer("not a url"))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["success"], json!(false));
    assert_eq!(
        body["data"]["project"],
        json!("https://github.com/AdingApkgg/bsz")
    );

    let resp = s
        .client()
        .get(format!("{}/ping", s.base))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.text().await.unwrap(), "pong");
    let body: Value = s
        .client()
        .get(format!("{}/", s.base))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(body["name"], json!("busuanzi-rs"));
    assert_eq!(body["admin_enabled"], json!(true));
}

impl Server {
    fn client(&self) -> reqwest::Client {
        self.client.clone()
    }

    fn admin(&self, path: &str) -> reqwest::RequestBuilder {
        self.client
            .request(
                reqwest::Method::GET,
                format!("{base}/api/admin/{path}", base = self.base),
            )
            .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
    }
}

#[tokio::test]
async fn admin_requires_a_token() {
    let s = start().await;

    let resp = s
        .client
        .get(format!("{}/api/admin/keys", s.base))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    let resp = s
        .client
        .get(format!("{}/api/admin/keys", s.base))
        .header("x-admin-token", TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // A token in the query string is no longer accepted.
    let resp = s
        .client
        .get(format!("{}/api/admin/keys?token={TOKEN}", s.base))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn lockout_after_repeated_failures() {
    let s = start().await;
    let ip = "10.8.8.1";

    for _ in 0..5 {
        let resp = s
            .client
            .get(format!("{}/api/admin/keys", s.base))
            .header("cf-connecting-ip", ip)
            .header(AUTHORIZATION, "Bearer wrong")
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }
    let resp = s
        .client
        .get(format!("{}/api/admin/keys", s.base))
        .header("cf-connecting-ip", ip)
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);
    let body: Value = resp.json().await.unwrap();
    assert!(body["message"]
        .as_str()
        .unwrap()
        .contains("登录失败次数过多"));
}

#[tokio::test]
async fn admin_edits_lists_and_logs() {
    let s = start().await;

    for n in 0..3 {
        s.client
            .post(format!("{}/api", s.base))
            .headers(referer(&format!("https://example.com/p/{n}")))
            .send()
            .await
            .unwrap();
    }

    let resp = s.admin("keys").send().await.unwrap();
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["success"], json!(true));
    assert_eq!(body["total"], 1);
    assert_eq!(body["data"][0]["site_key"], "example.com");
    assert_eq!(body["data"][0]["page_count"], 3);
    assert_eq!(body["data"][0]["site_pv"], 3);

    let resp = s
        .client
        .post(format!("{}/api/admin/keys/update", s.base))
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .json(&json!({"site_key": "example.com", "key_type": "site_pv", "value": 100}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.json::<Value>().await.unwrap()["message"], "updated");

    let resp = s
        .client
        .post(format!("{}/api/admin/keys/origin", s.base))
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .json(&json!({"site_key": "example.com", "origin": "https://good.test"}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.json::<Value>().await.unwrap()["message"], "updated");

    let resp = s.admin("pages?site_key=example.com").send().await.unwrap();
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["total"], 3);
    assert_eq!(body["data"][0]["page_key"], "example.com:/p/0");

    let resp = s.admin("stats").send().await.unwrap();
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["data"]["total_site_pv"], 100);

    let resp = s.admin("stats/daily?days=3").send().await.unwrap();
    let body: Value = resp.json().await.unwrap();
    let rows = body["data"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    // Editing the lifetime counter does not rewrite today's recorded visits.
    assert_eq!(rows[2]["pv"], 3);

    let resp = s.admin("logs").send().await.unwrap();
    let body: Value = resp.json().await.unwrap();
    assert!(body["total"].as_u64().unwrap() >= 2);
    assert!(
        body["data"][0]["timestamp"]
            .as_str()
            .unwrap()
            .ends_with('Z'),
        "timestamps are RFC 3339 UTC"
    );

    // Unknown site keys are rejected instead of being created.
    let resp = s
        .client
        .post(format!("{}/api/admin/keys/rename", s.base))
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .json(&json!({"old_key": "nope.test", "new_key": "x.test"}))
        .send()
        .await
        .unwrap();
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["success"], json!(false));
    assert_eq!(body["message"], "源站点不存在");
}

#[tokio::test]
async fn origin_restriction_is_enforced_on_writes() {
    let s = start().await;
    let site = "locked.test";
    pg::set_origin(&s.st.pg, site, Some("https://good.test"))
        .await
        .unwrap();

    let resp = s
        .client
        .post(format!("{}/api", s.base))
        .headers(referer("https://locked.test/a"))
        .header(ORIGIN, "https://evil.test")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    let resp = s
        .client
        .put(format!("{}/api", s.base))
        .headers(referer("https://locked.test/a"))
        .header(ORIGIN, "https://evil.test")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    let resp = s
        .client
        .post(format!("{}/api", s.base))
        .headers(referer("https://locked.test/a"))
        .header(ORIGIN, "https://good.test")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Reads stay open.
    let resp = s
        .client
        .get(format!("{}/api", s.base))
        .headers(referer("https://locked.test/a"))
        .header(ORIGIN, "https://evil.test")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn export_and_import_roundtrip() {
    let s = start().await;

    s.client
        .post(format!("{}/api", s.base))
        .headers(referer("https://example.com/"))
        .send()
        .await
        .unwrap();

    let resp = s.admin("export").send().await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let disposition = resp
        .headers()
        .get("content-disposition")
        .and_then(|v| v.to_str().ok())
        .unwrap()
        .to_string();
    assert!(
        disposition.starts_with("attachment; filename=\"busuanzi-")
            && disposition.ends_with(".json\"")
    );
    let bytes = resp.bytes().await.unwrap();
    let snap: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(snap["format"], "busuanzi-rs");
    assert_eq!(snap["sites"][0]["site_key"], "example.com");
    assert_eq!(snap["sites"][0]["pv"], 1);

    // Re-importing the same snapshot is idempotent.
    let form = Form::new().part("file", Part::bytes(bytes.to_vec()).file_name("snap.json"));
    let resp = s
        .client
        .post(format!("{}/api/admin/import", s.base))
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .multipart(form)
        .send()
        .await
        .unwrap();
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["success"], json!(true));
    assert!(body["message"].as_str().unwrap().starts_with("导入成功"));
    assert_eq!(body["data"]["sites"], 1);

    let resp = s
        .client
        .get(format!("{}/api", s.base))
        .headers(referer("https://example.com/"))
        .send()
        .await
        .unwrap();
    assert_eq!(data(resp).await["site_pv"], 1);

    let resp = s
        .client
        .post(format!("{}/api/admin/import", s.base))
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .multipart(Form::new().part("file", Part::text("hello").file_name("x.db")))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn sitemap_sync_needs_a_ticket() {
    // Local mock upstream so the test never hits the live internet.
    let mock_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mock_addr = mock_listener.local_addr().unwrap();
    let mock_app = axum::Router::new().route(
        "/busuanzi",
        axum::routing::get(|headers: axum::http::HeaderMap| async move {
            let referer = headers
                .get("referer")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            if referer.contains("/ok") {
                (
                    axum::http::StatusCode::OK,
                    r#"try{cb({"site_pv":42,"site_uv":12,"page_pv":7});}catch(e){}"#,
                )
            } else {
                (axum::http::StatusCode::SERVICE_UNAVAILABLE, "busy")
            }
        }),
    );
    tokio::spawn(async move {
        axum::serve(mock_listener, mock_app).await.unwrap();
    });

    let s = start_with(Some(format!("http://{mock_addr}/busuanzi"))).await;

    // 10 URLs (> 3 * concurrency=2) also exercises backpressure without deadlocking the producer.
    let mut urls_xml =
        String::from(r#"<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">"#);
    for i in 0..9 {
        urls_xml.push_str(&format!("<url><loc>https://synced.test/ok-{i}</loc></url>"));
    }
    urls_xml.push_str("<url><loc>https://synced.test/fail</loc></url></urlset>");
    let form = Form::new().part("file", Part::text(urls_xml).file_name("sitemap.xml"));
    let resp = s
        .client
        .post(format!("{}/api/admin/sync/upload", s.base))
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .multipart(form)
        .send()
        .await
        .unwrap();
    let body: Value = resp.json().await.unwrap();
    let sync_id = body["sync_id"].as_str().unwrap().to_string();
    assert_eq!(body["url_count"], 10);

    let resp = s
        .client
        .post(format!("{}/api/admin/sync/ticket", s.base))
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .send()
        .await
        .unwrap();
    let ticket = resp.json::<Value>().await.unwrap()["ticket"]
        .as_str()
        .unwrap()
        .to_string();

    // Without the ticket the stream is refused.
    let resp = s
        .client
        .get(format!("{}/api/admin/sync?sync_id={sync_id}", s.base))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    let resp = s
        .client
        .get(format!(
            "{}/api/admin/sync?sync_id={sync_id}&ticket={ticket}&concurrency=2",
            s.base
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap()
        .to_string();
    assert!(content_type.starts_with("text/event-stream"));
    let body = resp.text().await.unwrap();
    assert!(body.contains("event: progress"), "{body}");
    assert!(body.contains("event: complete"), "{body}");
    assert!(body.contains("同步完成: 9/10 成功, 1 失败"), "{body}");

    // Synced counts are persisted and immediately readable.
    let resp = s
        .client
        .get(format!("{}/api", s.base))
        .headers(referer("https://synced.test/ok-0"))
        .send()
        .await
        .unwrap();
    assert_eq!(
        data(resp).await,
        json!({"site_pv": 42, "site_uv": 12, "page_pv": 7})
    );

    // Tickets are single use, and the upload was consumed.
    let resp = s
        .client
        .post(format!("{}/api/admin/sync/ticket", s.base))
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .send()
        .await
        .unwrap();
    let ticket = resp.json::<Value>().await.unwrap()["ticket"]
        .as_str()
        .unwrap()
        .to_string();
    let resp = s
        .client
        .get(format!(
            "{}/api/admin/sync?sync_id={sync_id}&ticket={ticket}",
            s.base
        ))
        .send()
        .await
        .unwrap();
    assert!(resp.text().await.unwrap().contains("Sync ID 已过期或无效"));
}

#[tokio::test]
async fn rate_limit_kicks_in_per_ip() {
    let s = start().await;
    let ip = "10.7.7.1";

    let mut limited = None;
    for n in 0..60 {
        let resp = s
            .client
            .post(format!("{}/api", s.base))
            .headers(referer(&format!("https://rl.test/{n}")))
            .header("cf-connecting-ip", ip)
            .send()
            .await
            .unwrap();
        if resp.status() == StatusCode::TOO_MANY_REQUESTS {
            limited = Some((n, resp.headers().get("retry-after").is_some()));
            break;
        }
    }
    let (n, has_retry_after) = limited.expect("the limit is reached");
    assert_eq!(n, 50, "RATE_LIMIT=50 requests per window");
    assert!(has_retry_after);

    // Another IP is unaffected.
    let resp = s
        .client
        .post(format!("{}/api", s.base))
        .headers(referer("https://rl.test/other"))
        .header("cf-connecting-ip", "10.7.7.2")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn keys_search_sort_create_and_csv() {
    let s = start().await;
    let auth = format!("Bearer {TOKEN}");

    // Create a site with allowed_origin.
    let resp = s
        .client
        .post(format!("{}/api/admin/keys/create", s.base))
        .header(AUTHORIZATION, &auth)
        .json(&json!({
            "site_key": "alpha.example",
            "allowed_origin": "https://alpha.example"
        }))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(resp["success"], true);
    assert_eq!(resp["created"], true);

    // Duplicate site_key is rejected.
    let dup = s
        .client
        .post(format!("{}/api/admin/keys/create", s.base))
        .header(AUTHORIZATION, &auth)
        .json(&json!({ "site_key": "alpha.example" }))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(dup["success"], false);

    // Invalid site_key is rejected.
    let bad = s
        .client
        .post(format!("{}/api/admin/keys/create", s.base))
        .header(AUTHORIZATION, &auth)
        .json(&json!({ "site_key": "bad key!" }))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(bad["success"], false);

    // Seed two more sites with different PV/UV/page counts.
    for path in ["/a", "/b", "/c"] {
        s.client
            .post(format!("{}/api", s.base))
            .headers(referer(&format!("https://beta.example{path}")))
            .send()
            .await
            .unwrap();
    }
    for _ in 0..5 {
        s.client
            .post(format!("{}/api", s.base))
            .headers(referer("https://gamma.example/only"))
            .send()
            .await
            .unwrap();
    }

    // Search filter.
    let found = s
        .client
        .get(format!("{}/api/admin/keys?search=beta", s.base))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(found["total"], 1);
    assert_eq!(found["data"][0]["site_key"], "beta.example");

    // Sort by key asc, pages desc, pv desc, uv asc.
    let by_key = s
        .client
        .get(format!("{}/api/admin/keys?sort=key&order=asc", s.base))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let keys: Vec<&str> = by_key["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["site_key"].as_str().unwrap())
        .collect();
    assert_eq!(keys, vec!["alpha.example", "beta.example", "gamma.example"]);

    let by_pages = s
        .client
        .get(format!("{}/api/admin/keys?sort=pages&order=desc", s.base))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(by_pages["data"][0]["site_key"], "beta.example");

    // Pagination next_cursor.
    let p1 = s
        .client
        .get(format!(
            "{}/api/admin/keys?sort=key&order=asc&cursor=0&count=2",
            s.base
        ))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(p1["next_cursor"], 2);
    let p2 = s
        .client
        .get(format!(
            "{}/api/admin/keys?sort=key&order=asc&cursor=2&count=2",
            s.base
        ))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(p2["next_cursor"], 0);

    // CSV export: all sites.
    let csv_all = s
        .client
        .get(format!("{}/api/admin/export/csv", s.base))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap();
    assert_eq!(csv_all.status(), StatusCode::OK);
    assert!(csv_all
        .headers()
        .get("content-type")
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with("text/csv"));
    let body_all = csv_all.text().await.unwrap();
    assert!(
        body_all.starts_with("site_key,site_pv,site_uv,page_count,allowed_origin,created_at\r\n")
    );
    assert!(body_all.contains("alpha.example,0,0,0,https://alpha.example,"));

    // CSV export: single site's pages.
    let csv_site = s
        .client
        .get(format!(
            "{}/api/admin/export/csv?site_key=beta.example",
            s.base
        ))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap();
    assert_eq!(csv_site.status(), StatusCode::OK);
    let body_site = csv_site.text().await.unwrap();
    assert!(body_site.starts_with("page_key,path,pv\r\n"));
    assert!(body_site.contains("beta.example:/a,/a,1\r\n"));
}

#[tokio::test]
async fn pages_search_sort_and_daily() {
    let s = start().await;
    let auth = format!("Bearer {TOKEN}");

    for _ in 0..3 {
        s.client
            .post(format!("{}/api", s.base))
            .headers(referer("https://pages.test/zebra"))
            .send()
            .await
            .unwrap();
    }
    s.client
        .post(format!("{}/api", s.base))
        .headers(referer("https://pages.test/apple"))
        .send()
        .await
        .unwrap();

    // Search pages.
    let searched = s
        .client
        .get(format!(
            "{}/api/admin/pages?site_key=pages.test&search=zeb",
            s.base
        ))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(searched["total"], 1);
    assert_eq!(searched["data"][0]["path"], "/zebra");

    // Sort by path asc.
    let sorted = s
        .client
        .get(format!(
            "{}/api/admin/pages?site_key=pages.test&sort=path&order=asc",
            s.base
        ))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(sorted["data"][0]["path"], "/apple");
    assert_eq!(sorted["data"][1]["path"], "/zebra");

    // Per-page daily series (7 points, today has PV=3).
    let page_daily = s
        .client
        .get(format!(
            "{}/api/admin/pages/daily?page_key=pages.test:/zebra&days=7",
            s.base
        ))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let pts = page_daily["data"].as_array().unwrap();
    assert_eq!(pts.len(), 7);
    assert_eq!(pts.last().unwrap()["pv"], 3);

    // Batch site daily series.
    let sites_daily = s
        .client
        .get(format!("{}/api/admin/stats/sites/daily?days=7", s.base))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let series = sites_daily["data"].as_array().unwrap();
    assert_eq!(series.len(), 1);
    assert_eq!(series[0]["site_key"], "pages.test");
    let pvs = series[0]["pv"].as_array().unwrap();
    assert_eq!(pvs.len(), 7);
    assert_eq!(pvs.last().unwrap(), 4);
}

#[tokio::test]
async fn logs_filter_actions_and_info() {
    let s = start().await;
    let auth = format!("Bearer {TOKEN}");

    // Trigger two different logged actions.
    s.client
        .post(format!("{}/api/admin/keys/create", s.base))
        .header(AUTHORIZATION, &auth)
        .json(&json!({ "site_key": "log.test" }))
        .send()
        .await
        .unwrap();
    s.client
        .get(format!("{}/api/admin/export/csv", s.base))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap();

    // Distinct actions.
    let actions = s
        .client
        .get(format!("{}/api/admin/logs/actions", s.base))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let list: Vec<&str> = actions["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert!(list.contains(&"create_site"));
    assert!(list.contains(&"export"));

    // Filter by action & search.
    let filtered = s
        .client
        .get(format!(
            "{}/api/admin/logs?action=create_site&search=log.test",
            s.base
        ))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(filtered["total"], 1);
    assert_eq!(filtered["data"][0]["action"], "create_site");

    // /info returns non-secret runtime info and never leaks secrets.
    let info_resp = s
        .client
        .get(format!("{}/api/admin/info", s.base))
        .header(AUTHORIZATION, &auth)
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    assert!(!info_resp.contains(TOKEN));
    assert!(!info_resp.contains("database_url"));
    assert!(!info_resp.contains("valkey_url"));
    assert!(!info_resp.contains("admin_token"));
    let info: Value = serde_json::from_str(&info_resp).unwrap();
    assert_eq!(info["success"], true);
    assert_eq!(info["data"]["name"], "busuanzi-rs");
    assert!(info["data"]["uptime_secs"].is_u64());
    assert!(info["data"]["stats_tz"].is_string());
}
