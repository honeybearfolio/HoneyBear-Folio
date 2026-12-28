use rusqlite::Connection;
use std::path::PathBuf;
use tempfile::tempdir;

pub fn setup_db() -> (tempfile::TempDir, PathBuf) {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("test.db");
    crate::db_init::init_db_at_path(&db_path).unwrap();
    (dir, db_path)
}

/// A database from before versioned migrations: real-valued money and no `kind`.
pub fn setup_legacy_db() -> (tempfile::TempDir, PathBuf) {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("legacy.db");
    let conn = Connection::open(&db_path).unwrap();
    conn.execute_batch(
        "CREATE TABLE accounts (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            balance REAL NOT NULL,
            kind TEXT DEFAULT 'cash',
            currency TEXT,
            archived INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE transactions (
            id INTEGER PRIMARY KEY,
            account_id INTEGER NOT NULL,
            date TEXT NOT NULL,
            payee TEXT NOT NULL,
            notes TEXT,
            category TEXT,
            amount REAL NOT NULL,
            ticker TEXT,
            shares REAL,
            price_per_share REAL,
            fee REAL,
            currency TEXT,
            linked_tx_id INTEGER
        );",
    )
    .unwrap();
    (dir, db_path)
}
