//! Per-process traffic signals. Only fixed-size time buckets, no identities.
use crate::config::CONFIG;
use axum::{
    http::{header, HeaderMap},
    Json,
};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

#[derive(Default)]
struct Traffic {
    counts: VecDeque<(u64, u64)>,
    filtered: u64,
    last_spike: Option<Instant>,
    recent: u64,
}

static START: LazyLock<Instant> = LazyLock::new(Instant::now);
static TRAFFIC: LazyLock<Mutex<Traffic>> = LazyLock::new(Mutex::default);

pub fn is_bot(headers: &HeaderMap) -> bool {
    let Some(ua) = headers
        .get(header::USER_AGENT)
        .and_then(|s| s.to_str().ok())
    else {
        return false;
    };
    let ua = ua.to_ascii_lowercase();
    [
        "bot/",
        "googlebot",
        "bingbot",
        "crawler",
        "spider",
        "slurp",
        "headlesschrome",
        "facebookexternalhit",
    ]
    .iter()
    .any(|s| ua.contains(s))
}

impl Traffic {
    fn tick(&mut self) -> u64 {
        let now = START.elapsed().as_secs();
        while self.counts.front().is_some_and(|(t, _)| now - t >= 60) {
            self.recent -= self.counts.pop_front().unwrap().1;
        }
        now
    }
}

pub fn accepted() {
    let mut t = TRAFFIC.lock().unwrap();
    let now = t.tick();
    if let Some((_, count)) = t.counts.back_mut().filter(|(time, _)| *time == now) {
        *count += 1;
    } else {
        t.counts.push_back((now, 1));
    }
    t.recent += 1;
    if CONFIG.traffic_spike_threshold > 0 && t.recent >= CONFIG.traffic_spike_threshold {
        t.last_spike = Some(Instant::now());
    }
}

pub fn filtered() {
    TRAFFIC.lock().unwrap().filtered += 1;
}

pub fn snapshot() -> Value {
    let mut t = TRAFFIC.lock().unwrap();
    t.tick();
    json!({"filtered_bots":t.filtered,"hits_60s":t.recent,"threshold":CONFIG.traffic_spike_threshold,
        "anomalous":t.last_spike.is_some_and(|s|s.elapsed()<Duration::from_secs(600))})
}

pub async fn stats() -> Json<Value> {
    Json(json!({"success":true,"data":snapshot()}))
}
