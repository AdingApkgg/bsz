//! Real process restart in the middle of a SQLite cutover. Requires Valkey AOF.
mod common;

use std::{
    path::Path,
    process::{Child, Command},
    time::Duration,
};

use busuanzi_rs::store::{cutover, hash::visitor_hash, keys::Keys};
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use tokio::time::sleep;

static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct Server(Child);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

async fn start(client: &Client, bind: &str, snapshot: &Path) -> Server {
    let mut child = Server(
        Command::new(env!("CARGO_BIN_EXE_busuanzi-rs"))
            .env("BIND", bind)
            .arg("cutover-sqlite")
            .arg(snapshot)
            .spawn()
            .unwrap(),
    );
    for _ in 0..200 {
        assert!(
            child.0.try_wait().unwrap().is_none(),
            "cutover exited before /ping"
        );
        if client
            .get(format!("http://{bind}/ping"))
            .send()
            .await
            .is_ok()
        {
            return child;
        }
        sleep(Duration::from_millis(50)).await;
    }
    panic!("no cutover listener");
}

#[tokio::test]
async fn replay_survives_crash_after_counter_writes_and_never_reimports_live_data() {
    let _lock = SERIAL.lock().await;
    let st = common::store().await;
    common::reset(&st).await;
    let dir = std::env::temp_dir().join(format!("bsz-{:032x}", rand::random::<u128>()));
    std::fs::create_dir(&dir).unwrap();
    let snapshot = dir.join("final.db");
    let pending = dir.join("pending.db");
    let bind = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .to_string();
    let url = format!("http://{bind}/api");
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap();
    let server = start(&client, &bind, &snapshot).await;
    let visit = |req: reqwest::RequestBuilder| {
        req.header("x-bsz-referer", "https://old.test/x?drop=1")
            .header("cookie", "busuanziId=returning")
    };
    assert_eq!(
        client.post(&url).send().await.unwrap().status(),
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        visit(client.get(&url)).send().await.unwrap().status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        client
            .get(format!("http://{bind}/api/admin/stats"))
            .header("x-admin-token", "test-token")
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    let r = visit(client.post(&url))
        .header("Origin", "https://old.test")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::ACCEPTED);
    assert_eq!(
        r.headers()["access-control-allow-origin"],
        "https://old.test"
    );
    assert_eq!(r.json::<Value>().await.unwrap()["buffered"], true);
    let yesterday = busuanzi_rs::store::day::shift_days(&st.today(), -1).unwrap();
    assert_eq!(
        sqlx::query("UPDATE cutover_events SET day=$1::text::date")
            .bind(&yesterday)
            .execute(&st.pg)
            .await
            .unwrap()
            .rows_affected(),
        1
    );
    assert_eq!(
        visit(client.put(&url)).send().await.unwrap().status(),
        StatusCode::NO_CONTENT
    );
    let fresh = client
        .post(&url)
        .header("x-bsz-referer", "https://new.test/p")
        .send()
        .await
        .unwrap();
    assert_eq!(fresh.status(), StatusCode::ACCEPTED);
    assert!(fresh.headers().contains_key("set-cookie"));
    assert_eq!(common::site_row(&st, "old.test").await, None);

    {
        let db = rusqlite::Connection::open(&pending).unwrap();
        db.execute_batch(
            "CREATE TABLE sites(key TEXT,pv INTEGER,uv INTEGER);
          CREATE TABLE pages(key TEXT,pv INTEGER);
          CREATE TABLE visitors(site_key TEXT,hash INTEGER);
          INSERT INTO sites VALUES ('old.test',100,88);
          INSERT INTO pages VALUES ('old.test:/x',40);",
        )
        .unwrap();
        db.execute(
            "INSERT INTO visitors VALUES ('old.test',?1)",
            [visitor_hash("returning") as i64],
        )
        .unwrap();
    }
    // Stall the final queue deletion after the effects, before the live marker commits.
    let mut lock = st.pg.begin().await.unwrap();
    sqlx::query("SELECT * FROM cutover_events FOR UPDATE")
        .execute(&mut *lock)
        .await
        .unwrap();
    std::fs::rename(&pending, &snapshot).unwrap();
    let pv = st.keys.site_pv("old.test");
    for _ in 0..300 {
        if common::valkey_int(&st, &pv).await == 102 {
            break;
        }
        sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(common::valkey_int(&st, &pv).await, 102);
    drop(server);
    lock.rollback().await.unwrap();
    let queued =
        || sqlx::query_scalar::<_, i64>("SELECT count(*) FROM cutover_events").fetch_one(&st.pg);
    assert_eq!(queued().await.unwrap(), 3);
    let server = start(&client, &bind, &snapshot).await;
    for _ in 0..300 {
        if queued().await.unwrap() == 0 {
            break;
        }
        sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(queued().await.unwrap(), 0);
    assert_eq!(common::site_row(&st, "old.test").await, Some((102, 88)));
    assert_eq!(common::site_row(&st, "new.test").await, Some((1, 1)));
    let days: Vec<(i64,i64,i64)> = sqlx::query_as("SELECT s.pv,s.uv,p.pv FROM site_daily s JOIN page_daily p USING(site_key,day) WHERE site_key='old.test' ORDER BY day")
        .fetch_all(&st.pg).await.unwrap();
    assert_eq!(days, [(1, 1, 1), (1, 1, 1)]);
    let live = visit(client.post(&url)).send().await.unwrap();
    assert_eq!(live.status(), StatusCode::OK);
    let expected = json!({"site_pv":103,"site_uv":88,"page_pv":43});
    assert_eq!(live.json::<Value>().await.unwrap()["data"], expected);
    drop(server);
    let server = start(&client, &bind, &snapshot).await;
    let read = visit(client.get(&url)).send().await.unwrap();
    assert_eq!(read.json::<Value>().await.unwrap()["data"], expected);
    drop(server);
    std::fs::remove_file(snapshot).unwrap();
    std::fs::remove_dir(dir).unwrap();
}

#[tokio::test]
async fn cutover_cannot_resume_with_another_prefix_or_without_the_gate() {
    let _lock = SERIAL.lock().await;
    let mut st = common::store().await;
    common::reset(&st).await;
    let path = std::env::temp_dir().join(format!("bsz-{:032x}.db", rand::random::<u128>()));
    let path = path.to_str().unwrap();
    assert!(cutover::prepare(&st, Some(path)).await.unwrap());
    assert!(cutover::prepare(&st, None).await.is_err());
    std::sync::Arc::get_mut(&mut st).unwrap().keys = Keys::new("wrong_prefix");
    assert!(cutover::prepare(&st, Some(path)).await.is_err());
}

#[tokio::test]
async fn broken_source_cannot_drop_rows_and_open_live_writes() {
    let _lock = SERIAL.lock().await;
    let st = common::store().await;
    common::reset(&st).await;
    let path = std::env::temp_dir().join(format!("bsz-{:032x}.db", rand::random::<u128>()));
    let path = path.to_str().unwrap();
    assert!(cutover::prepare(&st, Some(path)).await.unwrap());
    assert!(cutover::enqueue(&st, "old.test", "old.test:/x", "visitor")
        .await
        .unwrap());
    rusqlite::Connection::open(path)
        .unwrap()
        .execute_batch(
            "CREATE TABLE sites(key TEXT,pv INTEGER,uv INTEGER);
         CREATE TABLE pages(key TEXT,pv INTEGER);
         CREATE TABLE visitors(site_key TEXT,hash INTEGER);
         INSERT INTO sites VALUES ('old.test',100,88);
         INSERT INTO pages VALUES ('missing.test:/x',40);",
        )
        .unwrap();
    let replay = cutover::run(&st, path.to_owned()).await;
    std::fs::remove_file(path).unwrap();
    assert!(replay.is_err());
    assert!(*st.buffering.read().await);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM cutover_events")
            .fetch_one(&st.pg)
            .await
            .unwrap(),
        1
    );
    assert_eq!(common::site_row(&st, "old.test").await, None);
}
