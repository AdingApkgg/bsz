//! Calendar days in the configured fixed offset (`STATS_TZ`).

use chrono::{DateTime, Days, FixedOffset, NaiveDate, Utc};

pub fn day_of(t: DateTime<Utc>, offset: FixedOffset) -> String {
    t.with_timezone(&offset).format("%Y-%m-%d").to_string()
}

pub fn today(offset: FixedOffset) -> String {
    day_of(Utc::now(), offset)
}

/// `YYYY-MM-DD` shifted by whole days; None for unparsable input.
pub fn shift_days(day: &str, delta: i64) -> Option<String> {
    let date = NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    let shifted = if delta >= 0 {
        date.checked_add_days(Days::new(delta as u64))?
    } else {
        date.checked_sub_days(Days::new(-delta as u64))?
    };
    Some(shifted.format("%Y-%m-%d").to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shifts_across_month_and_year() {
        assert_eq!(shift_days("2026-01-01", -1).as_deref(), Some("2025-12-31"));
        assert_eq!(shift_days("2026-03-01", -1).as_deref(), Some("2026-02-28"));
        assert_eq!(shift_days("2026-12-31", 1).as_deref(), Some("2027-01-01"));
        assert_eq!(shift_days("nope", 1), None);
    }

    #[test]
    fn day_boundary_follows_offset() {
        // 2026-01-01T20:00:00Z is already Jan 2 in +08:00.
        let t = DateTime::parse_from_rfc3339("2026-01-01T20:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let plus8 = FixedOffset::east_opt(8 * 3600).unwrap();
        assert_eq!(day_of(t, plus8), "2026-01-02");
        assert_eq!(day_of(t, FixedOffset::east_opt(0).unwrap()), "2026-01-01");
    }
}
