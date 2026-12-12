use crate::core::scheduled::compute_occurrences;
use crate::models::ScheduledTransaction;
use chrono::{Datelike, Duration, NaiveDate};

pub mod db_tests;

fn create_base_schedule() -> ScheduledTransaction {
    ScheduledTransaction {
        id: 1,
        account_id: 1,
        payee: "Test Payee".to_string(),
        amount: 100.0,
        category: Some("Test Category".to_string()),
        notes: None,
        currency: Some("USD".to_string()),
        recurrence_type: "every_n".to_string(),
        interval_value: Some(1),
        interval_unit: Some("month".to_string()),
        days_of_week: None,
        ordinal: None,
        weekday: None,
        start_date: "2023-01-01".to_string(),
        end_date: None,
        max_occurrences: None,
        occurrences_count: 0,
        last_applied_date: None,
        enabled: true,
        transaction_type: "regular".to_string(),
        ticker: None,
        shares: None,
        price_per_share: None,
        fee: None,
        is_buy: None,
    }
}

#[test]
fn test_every_n_months() {
    let mut schedule = create_base_schedule();
    schedule.recurrence_type = "every_n".to_string();
    schedule.interval_value = Some(1);
    schedule.interval_unit = Some("month".to_string());
    schedule.start_date = "2023-01-01".to_string();

    let from = NaiveDate::from_ymd_opt(2023, 1, 1).unwrap();
    let to = NaiveDate::from_ymd_opt(2023, 4, 1).unwrap();

    let dates = compute_occurrences(&schedule, from, to);
    assert_eq!(dates.len(), 4);
    assert_eq!(dates[0], NaiveDate::from_ymd_opt(2023, 1, 1).unwrap());
    assert_eq!(dates[1], NaiveDate::from_ymd_opt(2023, 2, 1).unwrap());
    assert_eq!(dates[2], NaiveDate::from_ymd_opt(2023, 3, 1).unwrap());
    assert_eq!(dates[3], NaiveDate::from_ymd_opt(2023, 4, 1).unwrap());
}

#[test]
fn test_every_n_days() {
    let mut schedule = create_base_schedule();
    schedule.recurrence_type = "every_n".to_string();
    schedule.interval_value = Some(10);
    schedule.interval_unit = Some("day".to_string());
    schedule.start_date = "2023-01-01".to_string();

    let from = NaiveDate::from_ymd_opt(2023, 1, 1).unwrap();
    let to = NaiveDate::from_ymd_opt(2023, 1, 31).unwrap();

    let dates = compute_occurrences(&schedule, from, to);
    // 2023-01-01, 2023-01-11, 2023-01-21, 2023-01-31
    assert_eq!(dates.len(), 4);
    assert_eq!(dates[0], NaiveDate::from_ymd_opt(2023, 1, 1).unwrap());
    assert_eq!(dates[1], NaiveDate::from_ymd_opt(2023, 1, 11).unwrap());
    assert_eq!(dates[2], NaiveDate::from_ymd_opt(2023, 1, 21).unwrap());
    assert_eq!(dates[3], NaiveDate::from_ymd_opt(2023, 1, 31).unwrap());
}

#[test]
fn test_day_of_week() {
    let mut schedule = create_base_schedule();
    schedule.recurrence_type = "day_of_week".to_string();
    // Monday (1) and Wednesday (3)
    schedule.days_of_week = Some(vec![1, 3]);
    schedule.start_date = "2023-01-01".to_string(); // Sunday

    let from = NaiveDate::from_ymd_opt(2023, 1, 1).unwrap();
    let to = NaiveDate::from_ymd_opt(2023, 1, 7).unwrap(); // 1 week

    let dates = compute_occurrences(&schedule, from, to);
    // Jan 1: Sun (no)
    // Jan 2: Mon (yes)
    // Jan 3: Tue (no)
    // Jan 4: Wed (yes)
    // Jan 5: Thu (no)
    // Jan 6: Fri (no)
    // Jan 7: Sat (no)

    assert_eq!(dates.len(), 2);
    assert_eq!(dates[0], NaiveDate::from_ymd_opt(2023, 1, 2).unwrap());
    assert_eq!(dates[1], NaiveDate::from_ymd_opt(2023, 1, 4).unwrap());
}

#[test]
fn test_ordinal_weekday() {
    let mut schedule = create_base_schedule();
    schedule.recurrence_type = "ordinal_weekday".to_string();
    schedule.ordinal = Some(2); // 2nd
    schedule.weekday = Some(5); // Friday
    schedule.start_date = "2023-01-01".to_string();

    let from = NaiveDate::from_ymd_opt(2023, 1, 1).unwrap();
    let to = NaiveDate::from_ymd_opt(2023, 3, 31).unwrap();

    let dates = compute_occurrences(&schedule, from, to);
    // Jan 2023: 1st Fri is Jan 6, 2nd Fri is Jan 13
    // Feb 2023: 1st Fri is Feb 3, 2nd Fri is Feb 10
    // Mar 2023: 1st Fri is Mar 3, 2nd Fri is Mar 10

    assert_eq!(dates.len(), 3);
    assert_eq!(dates[0], NaiveDate::from_ymd_opt(2023, 1, 13).unwrap());
    assert_eq!(dates[1], NaiveDate::from_ymd_opt(2023, 2, 10).unwrap());
    assert_eq!(dates[2], NaiveDate::from_ymd_opt(2023, 3, 10).unwrap());
}

#[test]
fn test_max_occurrences_limit() {
    let mut schedule = create_base_schedule();
    schedule.recurrence_type = "every_n".to_string();
    schedule.interval_value = Some(1);
    schedule.interval_unit = Some("day".to_string());
    schedule.start_date = "2023-01-01".to_string();
    schedule.max_occurrences = Some(3);

    let from = NaiveDate::from_ymd_opt(2023, 1, 1).unwrap();
    let to = NaiveDate::from_ymd_opt(2023, 1, 31).unwrap();

    let dates = compute_occurrences(&schedule, from, to);
    assert_eq!(dates.len(), 3);
    assert_eq!(dates[0], NaiveDate::from_ymd_opt(2023, 1, 1).unwrap());
    assert_eq!(dates[1], NaiveDate::from_ymd_opt(2023, 1, 2).unwrap());
    assert_eq!(dates[2], NaiveDate::from_ymd_opt(2023, 1, 3).unwrap());
}

#[test]
fn fixed_intervals_match_day_by_day_reference_for_late_ranges() {
    let start = NaiveDate::from_ymd_opt(1980, 2, 29).unwrap();
    let mut schedule = create_base_schedule();
    schedule.start_date = start.to_string();
    for (unit, step) in [("day", 10), ("week", 70)] {
        schedule.interval_unit = Some(unit.to_string());
        schedule.interval_value = Some(10);
        for max in [None, Some(0), Some(100), Some(2_000)] {
            schedule.max_occurrences = max;
            let from = NaiveDate::from_ymd_opt(2024, 1, 1).unwrap();
            let to = NaiveDate::from_ymd_opt(2024, 4, 1).unwrap();
            let expected: Vec<_> = (0..=(to - start).num_days())
                .filter(|day| day % step == 0)
                .filter(|day| max.is_none_or(|limit| day / step < i64::from(limit)))
                .map(|day| start + Duration::days(day))
                .filter(|date| *date >= from)
                .collect();
            assert_eq!(compute_occurrences(&schedule, from, to), expected);
        }
    }
}

#[test]
fn weekday_limits_count_occurrences_before_the_requested_range() {
    let start = NaiveDate::from_ymd_opt(1980, 2, 29).unwrap();
    let from = NaiveDate::from_ymd_opt(2024, 1, 1).unwrap();
    let to = NaiveDate::from_ymd_opt(2024, 2, 1).unwrap();
    let mut schedule = create_base_schedule();
    schedule.recurrence_type = "day_of_week".to_string();
    schedule.start_date = start.to_string();
    schedule.days_of_week = Some(vec![1, 3, 3, 9]);

    let all_matches: Vec<_> = (0..=(to - start).num_days())
        .map(|day| start + Duration::days(day))
        .filter(|date| [1, 3].contains(&date.weekday().num_days_from_sunday()))
        .collect();
    let before = all_matches.iter().filter(|date| **date < from).count();
    for limit in [0, before, before + 2, all_matches.len() + 1] {
        schedule.max_occurrences = Some(limit as i32);
        let expected: Vec<_> = all_matches
            .iter()
            .take(limit)
            .copied()
            .filter(|date| *date >= from)
            .collect();
        assert_eq!(compute_occurrences(&schedule, from, to), expected);
    }
}

#[test]
fn test_unknown_recurrence_type_returns_empty() {
    let mut schedule = create_base_schedule();
    schedule.recurrence_type = "unsupported".to_string();
    let from = NaiveDate::from_ymd_opt(2023, 1, 1).unwrap();
    let to = NaiveDate::from_ymd_opt(2023, 1, 31).unwrap();
    assert_eq!(compute_occurrences(&schedule, from, to), Vec::new());
}
