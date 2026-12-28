//! Money is stored as integers in ten-thousandths of a currency unit, in columns
//! named `*_e4`, so that sums and balances are exact. Rust and the frontend keep
//! using `f64`; [`Money`] converts at the database boundary.

use rusqlite::types::{Assign, FromSql, FromSqlResult, ToSql, ValueRef};

/// Stored units per currency unit.
pub const SCALE: f64 = 10_000.0;

/// Largest stored magnitude; leaves headroom for `i64` sums.
const MAX_UNITS: f64 = 1e18;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Money(pub f64);

impl Money {
    /// The value in stored units, rounded half away from zero.
    pub fn units(self) -> rusqlite::Result<i64> {
        let units = (self.0 * SCALE).round();
        if !units.is_finite() || units.abs() > MAX_UNITS {
            return Err(rusqlite::Error::ToSqlConversionFailure(
                format!("amount out of range: {}", self.0).into(),
            ));
        }
        Ok(units as i64)
    }
}

impl ToSql for Money {
    fn to_sql(&self, assign: Assign<'_>) -> rusqlite::Result<()> {
        self.units()?.to_sql(assign)
    }
}

impl FromSql for Money {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        i64::column_result(value).map(|units| Money(units as f64 / SCALE))
    }
}

/// Reads a `NOT NULL` money column.
pub(crate) fn get(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<f64> {
    row.get::<_, Money>(index).map(|money| money.0)
}

/// Reads a nullable money column.
pub(crate) fn get_optional(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<Option<f64>> {
    Ok(row.get::<_, Option<Money>>(index)?.map(|money| money.0))
}
