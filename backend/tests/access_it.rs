//! Public policies and the separate, least-privilege report surface.
mod common;
use busuanzi_rs::http;
use common::*;
use serde_json::{json, Value};

#[tokio::test]
async fn aliases_bots_and_scoped_reports() {
    // This test binary has a single test; set process config before Store::connect.
    std::env::set_var("SITE_ALIASES", "www.a.test=a.test,m.a.test=a.test");
    std::env::set_var("NORMALIZE_PATHS", "true");
    std::env::set_var("FILTER_BOTS", "true");
    std::env::set_var("TRAFFIC_SPIKE_THRESHOLD", "2");
    let st = store().await;
    reset(&st).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/api", listener.local_addr().unwrap());
    let app = http::app(st.clone());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .unwrap();
    let hit = |path: &str| client.post(&base).header("x-bsz-referer", path);
    let bot = hit("https://a.test/")
        .header("User-Agent", "Googlebot/2.1")
        .send()
        .await
        .unwrap();
    assert_eq!(bot.status(), 200);
    assert_eq!(bot.json::<Value>().await.unwrap()["data"]["site_pv"], 0);
    for (url, pv) in [
        ("https://www.a.test/hello//index.html?q=1", 1),
        ("https://m.a.test/hello/", 2),
        ("https://b.test/private", 1),
    ] {
        let body = hit(url)
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(body["data"]["page_pv"], pv);
    }
    let read = client
        .get(&base)
        .header("x-bsz-referer", "https://a.test/hello")
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(read["data"]["page_pv"], 2);
    let admin = "test-token";
    let grants = format!("{base}/admin/grants");
    let report = format!("{base}/report");
    let stats = client
        .get(format!("{base}/admin/traffic"))
        .bearer_auth(admin)
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(stats["data"]["filtered_bots"], 1);
    assert!(stats["data"]["anomalous"].as_bool().unwrap());
    assert_eq!(client.post(&grants).send().await.unwrap().status(), 401);
    let issue = |kind: &str, days: i32| {
        client
            .post(&grants)
            .bearer_auth(admin)
            .json(&json!({"kind":kind,"site_key":"a.test","days":days}))
    };
    assert_eq!(issue("share", 366).send().await.unwrap().status(), 400);
    assert_eq!(issue("admin", 1).send().await.unwrap().status(), 400);
    for kind in ["read", "share"] {
        let resp = issue(kind, 7).send().await.unwrap();
        assert_eq!(resp.status(), 200);
        assert_eq!(resp.headers()["cache-control"], "no-store");
        let body = resp.json::<Value>().await.unwrap();
        let token = body["data"]["token"].as_str().unwrap();
        let id = body["data"]["id"].as_i64().unwrap();
        let list = client
            .get(format!("{grants}?site_key=a.test"))
            .bearer_auth(admin)
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(!list.contains(token));
        let get = |url: String| client.get(url).bearer_auth(token);
        let data = get(format!("{report}?days=7"))
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(data["data"]["site_key"], "a.test");
        assert_eq!(data["data"]["pv"], 2);
        assert_eq!(data["data"]["daily"].as_array().unwrap().len(), 7);
        assert!(!data.to_string().contains("/hello"));
        assert_eq!(
            get(format!("{report}?site_key=b.test"))
                .send()
                .await
                .unwrap()
                .status(),
            400
        );
        assert_eq!(
            get(format!("{base}/admin/export"))
                .send()
                .await
                .unwrap()
                .status(),
            401
        );
        let pages = get(format!("{report}/pages")).send().await.unwrap();
        if kind == "share" {
            assert_eq!(pages.status(), 403);
        } else {
            let text = pages.text().await.unwrap();
            assert!(text.contains("/hello") && !text.contains("private"));
        }
        if kind == "read" {
            sqlx::query("UPDATE report_grants SET expires_at=now() WHERE id=$1")
                .bind(id)
                .execute(&st.pg)
                .await
                .unwrap();
        } else {
            assert_eq!(
                client
                    .delete(format!("{grants}?id={id}"))
                    .bearer_auth(admin)
                    .send()
                    .await
                    .unwrap()
                    .status(),
                200
            );
        }
        assert_eq!(get(report.clone()).send().await.unwrap().status(), 401);
    }
    server.abort();
}
