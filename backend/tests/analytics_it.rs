//! Analytics uses only the disposable services named by TEST_* and in-process HTTP.
mod common;

use std::sync::Arc;

use axum::{
    body::{to_bytes, Body},
    http::{Request, StatusCode},
    response::Response,
};
use busuanzi_rs::{
    config::CONFIG,
    http,
    store::{analytics, counters, day, flush, pg, Store},
};
use serde_json::{json, Value};
use tower::Service;

static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
const SITE: &str = "a.test";

async fn get(st: &Arc<Store>, query: &str) -> Response {
    http::app(st.clone())
        .call(
            Request::get(format!("/api/admin/analytics?{query}"))
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn data(st: &Arc<Store>, query: &str) -> Value {
    let res = get(st, query).await;
    let status = res.status();
    let body = to_bytes(res.into_body(), 1 << 20).await.unwrap();
    assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
    let v: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(v["success"], true);
    v["data"].clone()
}

#[tokio::test]
async fn daily_flush_recovers_the_set_after_cache_loss_even_with_new_hits() {
    let _guard = SERIAL.lock().await;
    let st = common::store().await;
    common::reset(&st).await;
    analytics::init(&st).await.unwrap();
    let today = st.today();
    let query = format!("site_key={SITE}&from={today}&to={today}");
    for who in ["alice", "bob", "alice"] {
        counters::record(&st, SITE, "a.test:/article", who)
            .await
            .unwrap();
    }
    let current = data(&st, &query).await;
    assert_eq!(current["daily"], json!([{"day":today,"pv":3,"uv":2}]));
    assert_eq!(current["period_uv"], 2);
    assert_eq!(current["coverage_from"], today);
    assert_eq!(current["comparison_available"], false);
    assert_eq!(current["pages"][0]["newly_active"], false);
    assert_eq!(current["previous"], json!([]));
    analytics::init(&st).await.unwrap();
    st.clear_valkey().await.unwrap();
    assert_eq!(data(&st, &query).await["period_uv"], 2);
    for who in ["charlie", "alice"] {
        counters::record(&st, SITE, "a.test:/article", who)
            .await
            .unwrap();
    }
    let after = data(&st, &query).await;
    assert_eq!(after["period_uv"], 3);
    assert_eq!(after["daily"][0]["uv"], 3);
    st.clear_valkey().await.unwrap();
    flush::reconcile(&st, std::slice::from_ref(&today))
        .await
        .unwrap();
    let count: i64 = redis::cmd("PFCOUNT")
        .arg(st.keys.site_day_uv(SITE, &today))
        .query_async(&mut st.valkey.clone())
        .await
        .unwrap();
    assert_eq!(count, 3);
    assert_eq!(data(&st, &query).await["period_uv"], 3);
}

#[tokio::test]
async fn merged_windows_pages_and_csv_share_one_scope() {
    let _guard = SERIAL.lock().await;
    let st = common::store().await;
    common::reset(&st).await;
    let days = ["2024-02-27", "2024-02-28", "2024-02-29", "2024-03-01"];
    pg::meta_set(&st.pg, "analytics_hll_from", days[0])
        .await
        .unwrap();
    let mut con = st.valkey.clone();
    for (day, people) in
        days.into_iter()
            .zip([vec!["a"], vec!["a", "b"], vec!["a", "b"], vec!["b", "c"]])
    {
        let n = people.len() as i64;
        redis::pipe()
            .cmd("SET")
            .arg(st.keys.site_day_pv(SITE, day))
            .arg(n)
            .cmd("PFADD")
            .arg(st.keys.site_day_uv(SITE, day))
            .arg(people)
            .query_async::<()>(&mut con)
            .await
            .unwrap();
        pg::upsert_site_daily(&st.pg, &[(SITE.to_string(), day.parse().unwrap(), n, n)])
            .await
            .unwrap();
        analytics::snapshot_days(&st, &[SITE.to_string()], &[day.to_string()])
            .await
            .unwrap();
    }
    pg::upsert_site_daily(&st.pg, &[("b.test".into(), days[2].parse().unwrap(), 7, 5)])
        .await
        .unwrap();
    pg::upsert_page_daily(
        &st.pg,
        &[
            (
                SITE.into(),
                "a.test:/old".into(),
                days[0].parse().unwrap(),
                1,
            ),
            (SITE.into(), "a.test:/p".into(), days[1].parse().unwrap(), 1),
            (SITE.into(), "a.test:/p".into(), days[2].parse().unwrap(), 2),
            (SITE.into(), "a.test:/p".into(), days[3].parse().unwrap(), 1),
            (
                SITE.into(),
                "a.test:/x,\"y\"".into(),
                days[3].parse().unwrap(),
                1,
            ),
            (
                "b.test".into(),
                "b.test:/p".into(),
                days[2].parse().unwrap(),
                7,
            ),
        ],
    )
    .await
    .unwrap();
    // Both windows must survive the eviction of all live day keys.
    st.clear_valkey().await.unwrap();
    let range = "from=2024-02-29&to=2024-03-01";
    let query = format!("{range}&site_key={SITE}");
    let r = data(&st, &query).await;
    assert_eq!(r["stats_tz"], CONFIG.tz_offset.to_string());
    assert_eq!(r["previous_from"], days[0]);
    assert_eq!(r["previous_to"], days[1]);
    assert_eq!(r["comparison_available"], true);
    assert_eq!(r["period_uv"], 3);
    assert_eq!(r["previous_uv"], 2);
    assert_eq!(r["page_pv"], 4);
    assert_eq!(r["previous_page_pv"], 2);
    assert_eq!(
        r["pages"],
        json!([
            {"page_key":"a.test:/p","path":"/p","pv":3,"previous_pv":1,"delta":2,"newly_active":false},
            {"page_key":"a.test:/x,\"y\"","path":"/x,\"y\"","pv":1,"previous_pv":0,"delta":1,"newly_active":true},
            {"page_key":"a.test:/old","path":"/old","pv":0,"previous_pv":1,"delta":-1,"newly_active":false}
        ])
    );
    let all = data(&st, range).await;
    assert_eq!(all["page_pv"], 11);
    assert_eq!(all["daily"][0], json!({"day":days[2],"pv":9,"uv":7}));
    assert!(all["period_uv"].is_null() && all["previous_uv"].is_null());
    let res = get(&st, &format!("{query}&format=csv")).await;
    assert_eq!(res.headers()["content-type"], "text/csv; charset=utf-8");
    let csv =
        String::from_utf8(to_bytes(res.into_body(), 1 << 20).await.unwrap().to_vec()).unwrap();
    assert!(csv.contains("\"/x,\"\"y\"\"\""));
    assert!(csv.contains(",1,2,false,0.75\r\n"));
    assert!(!csv.contains("b.test"));
    let temp: Vec<String> = redis::cmd("KEYS")
        .arg(st.keys.all_pattern())
        .query_async(&mut con)
        .await
        .unwrap();
    assert!(temp.is_empty());
    // The daily count committed, but its HLL write didn't. Restoring only the
    // old set after a cache loss must *not* upgrade it to a complete snapshot.
    sqlx::query("UPDATE site_daily SET pv=pv+1 WHERE site_key='a.test' AND day='2024-03-01'")
        .execute(&st.pg)
        .await
        .unwrap();
    redis::cmd("SET")
        .arg(st.keys.site_day_pv(SITE, days[3]))
        .arg(3)
        .query_async::<()>(&mut con)
        .await
        .unwrap();
    analytics::snapshot_days(&st, &[SITE.into()], &[days[3].into()])
        .await
        .unwrap();
    assert!(data(&st, &query).await["period_uv"].is_null());
    sqlx::query("UPDATE site_daily SET uv_hll=NULL,uv_hll_pv=pv WHERE site_key='a.test' AND day='2024-03-01'")
        .execute(&st.pg)
        .await
        .unwrap();
    let missing = data(&st, &query).await;
    assert!(missing["period_uv"].is_null());
    assert_eq!(missing["previous_uv"], 2);
    assert_eq!(missing["comparison_available"], true);
}

#[tokio::test]
async fn incomplete_history_is_not_a_zero_baseline() {
    let _guard = SERIAL.lock().await;
    let st = common::store().await;
    common::reset(&st).await;
    let today = st.today();
    let yesterday = day::shift_days(&today, -1).unwrap();
    pg::upsert_site_daily(
        &st.pg,
        &[
            (SITE.into(), today.parse().unwrap(), 3, 2),
            (SITE.into(), yesterday.parse().unwrap(), 0, 0),
        ],
    )
    .await
    .unwrap();
    analytics::init(&st).await.unwrap();
    let query = format!("site_key={SITE}&from={today}&to={today}");
    let legacy = data(&st, &query).await;
    assert!(legacy["previous_uv"].is_null() && legacy["period_uv"].is_null());
    assert_eq!(legacy["coverage_from"], today);
    assert_eq!(legacy["previous"], json!([]));
    assert_eq!(legacy["comparison_available"], false);
    pg::meta_set(&st.pg, "analytics_hll_from", &yesterday)
        .await
        .unwrap();
    let idle = data(&st, &query).await;
    assert_eq!(idle["previous_uv"], 0);
    assert!(idle["period_uv"].is_null());
    let absent = data(&st, "site_key=a.test&from=2000-01-01&to=2000-01-03").await;
    assert_eq!(absent["daily"], json!([]));
    assert_eq!(absent["comparison_available"], false);
    assert!(absent["period_uv"].is_null());
    for q in [
        "",
        "from=2024-01-01&to=2024-12-31",
        "from=2024-01-01&to=2023-12-31",
        "from=2024-1-01&to=2024-02-02",
        "from=2099-01-01&to=2099-01-01",
        "from=2024-02-30&to=2024-03-01",
        "from=2024-01-01&to=2024-01-01&format=xml",
        "from=2024-01-01&to=2024-01-01&site_key=*",
    ] {
        assert_eq!(get(&st, q).await.status(), StatusCode::BAD_REQUEST, "{q}");
    }
    assert_eq!(
        get(&st, "from=2024-01-02&to=2024-12-31").await.status(),
        StatusCode::OK
    );
}
