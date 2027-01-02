use std::fs::{self, File, OpenOptions};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::Local;
use rusqlite::Connection;
use tauri::AppHandle;

use crate::db_init::{read_settings, with_db_lock, write_settings};
use crate::models::{AppSettings, DatabaseBackup, RecentDb};

const DEFAULT_BACKUP_RETENTION: u32 = 10;

fn database_parent(db_path: &Path) -> &Path {
    db_path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

fn backup_directory(db_path: &Path) -> PathBuf {
    database_parent(db_path).join(format!("{}_backups", database_stem(db_path)))
}

fn database_stem(db_path: &Path) -> String {
    db_path.file_stem().map_or_else(
        || "database".to_string(),
        |stem| stem.to_string_lossy().into_owned(),
    )
}

fn database_filename(db_path: &Path) -> String {
    db_path.file_name().map_or_else(
        || "database.db".to_string(),
        |name| name.to_string_lossy().into_owned(),
    )
}

fn backup_prefix(db_path: &Path) -> String {
    format!("{}.backup-", database_filename(db_path))
}

fn backup_retention_limit(settings: &AppSettings) -> u32 {
    settings
        .backup_retention
        .unwrap_or(DEFAULT_BACKUP_RETENTION)
}

fn migrate_legacy_backups(db_path: &Path, directory: &Path) -> Result<(), String> {
    let parent = database_parent(db_path);
    if !parent.exists() {
        return Ok(());
    }
    let legacy_prefix = format!("{}.backup-", database_stem(db_path));
    for entry in fs::read_dir(parent).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if name.starts_with(&legacy_prefix)
            && path.extension().is_some_and(|extension| extension == "db")
            && entry
                .file_type()
                .map_err(|error| error.to_string())?
                .is_file()
        {
            let Some(timestamp) = name
                .strip_prefix(&legacy_prefix)
                .and_then(|name| name.strip_suffix(".db"))
            else {
                continue;
            };
            let migrated_name = format!("{}.backup-{timestamp}.db", database_filename(db_path));
            let mut destination = directory.join(migrated_name);
            let mut duplicate_index = 1;
            while destination.exists() {
                destination = directory.join(format!(
                    "{}.backup-{timestamp}-migrated-{duplicate_index}.db",
                    database_filename(db_path)
                ));
                duplicate_index += 1;
            }
            fs::rename(path, destination).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn backup_paths(db_path: &Path) -> Result<Vec<PathBuf>, String> {
    let directory = backup_directory(db_path);
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    migrate_legacy_backups(db_path, &directory)?;

    let prefix = backup_prefix(db_path);
    let mut paths = Vec::new();
    for entry in fs::read_dir(&directory).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if name.starts_with(&prefix)
            && path.extension().is_some_and(|extension| extension == "db")
            && entry
                .file_type()
                .map_err(|error| error.to_string())?
                .is_file()
        {
            paths.push(path);
        }
    }
    paths.sort_by(|left, right| right.file_name().cmp(&left.file_name()));
    Ok(paths)
}

fn files_are_identical(left: &Path, right: &Path) -> Result<bool, String> {
    let mut left_file = File::open(left).map_err(|error| error.to_string())?;
    let mut right_file = File::open(right).map_err(|error| error.to_string())?;
    let mut left_buffer = vec![0_u8; 64 * 1024].into_boxed_slice();
    let mut right_buffer = vec![0_u8; 64 * 1024].into_boxed_slice();

    loop {
        let left_count = left_file
            .read(&mut left_buffer)
            .map_err(|error| error.to_string())?;
        let right_count = right_file
            .read(&mut right_buffer)
            .map_err(|error| error.to_string())?;
        if left_count != right_count || left_buffer[..left_count] != right_buffer[..right_count] {
            return Ok(false);
        }
        if left_count == 0 {
            return Ok(true);
        }
    }
}

fn prune_backups(db_path: &Path, retention: u32) -> Result<(), String> {
    if retention == 0 {
        return Ok(());
    }
    for old_backup in backup_paths(db_path)?.into_iter().skip(retention as usize) {
        fs::remove_file(old_backup).map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Creates a consistent timestamped snapshot and applies the configured retention limit.
pub fn create_backup_for_path(db_path: &Path) -> Result<Option<PathBuf>, String> {
    create_backup_for_path_with_retention(db_path, DEFAULT_BACKUP_RETENTION)
}

fn create_backup_for_path_with_retention(
    db_path: &Path,
    retention: u32,
) -> Result<Option<PathBuf>, String> {
    if !db_path.is_file() {
        return Ok(None);
    }

    with_db_lock(db_path, || {
        let directory = backup_directory(db_path);
        fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
        let previous_backups = backup_paths(db_path)?;
        let timestamp = Local::now().format("%Y%m%d-%H%M%S-%9f");
        let snapshot_path =
            directory.join(format!(".{}{timestamp}.snapshot", backup_prefix(db_path)));
        let backup_path = directory.join(format!("{}{timestamp}.db", backup_prefix(db_path)));
        let connection = Connection::open(db_path).map_err(|error| error.to_string())?;
        connection
            .busy_timeout(Duration::from_secs(5))
            .map_err(|error| error.to_string())?;
        if let Err(error) = connection.execute("VACUUM INTO ?1", [snapshot_path.to_string_lossy()])
        {
            if snapshot_path.exists() {
                if let Err(cleanup_error) = fs::remove_file(&snapshot_path) {
                    return Err(format!(
                        "Could not create database backup: {error}; temporary snapshot cleanup failed: {cleanup_error}"
                    ));
                }
            }
            return Err(format!("Could not create database backup: {error}"));
        }

        if let Some(latest_backup) = previous_backups.first() {
            match files_are_identical(&snapshot_path, latest_backup) {
                Ok(true) => {
                    fs::remove_file(&snapshot_path).map_err(|error| error.to_string())?;
                    prune_backups(db_path, retention)?;
                    return Ok(None);
                }
                Ok(false) => {}
                Err(error) => {
                    return match fs::remove_file(&snapshot_path) {
                        Ok(()) => Err(error),
                        Err(cleanup_error) => Err(format!(
                            "{error}; temporary snapshot cleanup failed: {cleanup_error}"
                        )),
                    };
                }
            }
        }

        if let Err(error) = fs::rename(&snapshot_path, &backup_path) {
            return match fs::remove_file(&snapshot_path) {
                Ok(()) => Err(error.to_string()),
                Err(cleanup_error) => Err(format!(
                    "Could not finalize database backup: {error}; temporary snapshot cleanup failed: {cleanup_error}"
                )),
            };
        }
        prune_backups(db_path, retention)?;
        Ok(Some(backup_path))
    })
}

/// Creates a backup of the selected database when the app is exiting.
pub fn create_backup_for_active_session(app_handle: &AppHandle) -> Result<(), String> {
    let settings = read_settings(app_handle)?;
    let retention = backup_retention_limit(&settings);
    if let Some(path) = settings.db_path {
        create_backup_for_path_with_retention(Path::new(&path), retention)?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_backup_retention(app_handle: AppHandle) -> Result<u32, String> {
    let settings = read_settings(&app_handle)?;
    Ok(backup_retention_limit(&settings))
}

#[tauri::command]
pub fn set_backup_retention(app_handle: AppHandle, retention: u32) -> Result<(), String> {
    let mut settings = read_settings(&app_handle)?;
    settings.backup_retention = Some(retention);
    write_settings(&app_handle, &settings)
}

/// Lists timestamped automatic backups for the selected database.
#[tauri::command]
pub fn get_session_backups(database_path: String) -> Result<Vec<DatabaseBackup>, String> {
    let db_path = PathBuf::from(database_path);
    backup_paths(&db_path)?
        .into_iter()
        .map(|path| {
            let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| "Backup filename is not valid UTF-8.".to_string())?;
            let timestamp = name
                .strip_prefix(&backup_prefix(&db_path))
                .and_then(|name| name.strip_suffix(".db"))
                .ok_or_else(|| "Backup filename is invalid.".to_string())?
                .to_string();
            Ok(DatabaseBackup {
                path: path.to_string_lossy().into_owned(),
                timestamp,
                file_size: metadata.len(),
            })
        })
        .collect()
}

fn validate_backup_path(db_path: &Path, backup_path: &Path) -> Result<(), String> {
    if backup_path.parent() != Some(backup_directory(db_path).as_path()) {
        return Err("The selected backup does not belong to this database.".to_string());
    }
    let name = backup_path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "Backup filename is not valid.".to_string())?;
    if !name.starts_with(&backup_prefix(db_path))
        || backup_path
            .extension()
            .is_none_or(|extension| extension != "db")
        || !fs::symlink_metadata(backup_path)
            .map_err(|error| error.to_string())?
            .file_type()
            .is_file()
    {
        return Err("The selected file is not a valid backup for this database.".to_string());
    }

    let connection = Connection::open(backup_path).map_err(|error| error.to_string())?;
    connection
        .query_row("SELECT 1", [], |_| Ok(()))
        .map_err(|error| format!("The selected backup is not a valid SQLite database: {error}"))?;
    Ok(())
}

fn create_restored_copy(db_path: &Path, backup_path: &Path) -> Result<PathBuf, String> {
    validate_backup_path(db_path, backup_path)?;
    let timestamp = Local::now().format("%Y%m%d-%H%M%S-%9f");
    let restored_path = db_path.with_file_name(format!(
        "{}.restored-{timestamp}.db",
        database_stem(db_path)
    ));

    let mut destination = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&restored_path)
        .map_err(|error| error.to_string())?;
    let copy_result = (|| -> Result<(), io::Error> {
        io::copy(&mut File::open(backup_path)?, &mut destination)?;
        destination.sync_all()
    })();
    if let Err(error) = copy_result {
        drop(destination);
        let _ = fs::remove_file(&restored_path);
        return Err(error.to_string());
    }
    Ok(restored_path)
}

/// Opens a selected backup as a new database file without changing the original.
#[tauri::command]
pub fn restore_session_backup(
    app_handle: AppHandle,
    database_path: String,
    backup_path: String,
) -> Result<RecentDb, String> {
    let restored_path = create_restored_copy(Path::new(&database_path), Path::new(&backup_path))?;
    crate::session::open_session(app_handle, restored_path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_database(path: &Path) {
        let connection = Connection::open(path).unwrap();
        connection
            .execute_batch("CREATE TABLE sample (value TEXT); INSERT INTO sample VALUES ('saved');")
            .unwrap();
    }

    fn add_change(path: &Path, value: &str) {
        Connection::open(path)
            .unwrap()
            .execute("INSERT INTO sample (value) VALUES (?1)", [value])
            .unwrap();
    }

    #[test]
    fn backup_contains_a_consistent_database_snapshot() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("finance.db");
        create_database(&database);

        let backup = create_backup_for_path(&database).unwrap().unwrap();
        assert_eq!(
            backup.parent().unwrap().file_name().unwrap(),
            "finance_backups"
        );
        let filename = backup.file_name().unwrap().to_string_lossy();
        assert!(filename.starts_with("finance.db.backup-20"));
        assert!(filename.ends_with(".db"));
        let connection = Connection::open(backup).unwrap();
        let value: String = connection
            .query_row("SELECT value FROM sample", [], |row| row.get(0))
            .unwrap();
        assert_eq!(value, "saved");
    }

    #[test]
    fn unchanged_database_does_not_create_another_backup() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("finance.db");
        create_database(&database);

        let first = create_backup_for_path(&database).unwrap().unwrap();
        let duplicate = create_backup_for_path(&database).unwrap();

        assert!(duplicate.is_none());
        assert_eq!(backup_paths(&database).unwrap(), vec![first]);
    }

    #[test]
    fn backup_list_is_limited_to_the_selected_database() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("finance.db");
        let other_database = directory.path().join("other.db");
        create_database(&database);
        create_database(&other_database);

        let backup = create_backup_for_path(&database).unwrap().unwrap();
        create_backup_for_path(&other_database).unwrap();

        let backups = backup_paths(&database).unwrap();
        assert_eq!(backups, vec![backup]);
    }

    #[test]
    fn retention_removes_only_the_oldest_backups_for_that_database() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("finance.db");
        create_database(&database);

        for index in 0..12 {
            let backup = database.with_file_name(format!("finance.backup-{index:02}.db"));
            fs::write(backup, b"snapshot").unwrap();
        }
        let other_database_backup = directory.path().join("other.backup-00.db");
        fs::write(&other_database_backup, b"snapshot").unwrap();

        let backup = create_backup_for_path(&database).unwrap().unwrap();
        let backups = backup_paths(&database).unwrap();
        assert_eq!(backups.len(), DEFAULT_BACKUP_RETENTION as usize);
        assert_eq!(backups[0], backup);
        assert!(other_database_backup.exists());
        assert!(!directory.path().join("finance.backup-00.db").exists());
    }

    #[test]
    fn zero_retention_keeps_all_backups() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("finance.db");
        create_database(&database);

        for _ in 0..12 {
            add_change(&database, "another value");
            create_backup_for_path_with_retention(&database, 0)
                .unwrap()
                .unwrap();
        }

        assert_eq!(backup_paths(&database).unwrap().len(), 12);
    }

    #[test]
    fn custom_retention_is_applied_per_database() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("finance.db");
        create_database(&database);

        for index in 0..4 {
            add_change(&database, &format!("change-{index}"));
            create_backup_for_path_with_retention(&database, 2)
                .unwrap()
                .unwrap();
        }

        assert_eq!(backup_paths(&database).unwrap().len(), 2);
    }

    #[test]
    fn older_settings_use_the_default_retention() {
        let settings: AppSettings = serde_json::from_str(r#"{"db_path":null}"#).unwrap();
        assert_eq!(backup_retention_limit(&settings), DEFAULT_BACKUP_RETENTION);

        let settings = AppSettings {
            backup_retention: Some(0),
            ..AppSettings::default()
        };
        assert_eq!(backup_retention_limit(&settings), 0);
    }

    #[test]
    fn restored_copy_preserves_both_backup_and_original_database() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("finance.db");
        create_database(&database);
        let backup = create_backup_for_path(&database).unwrap().unwrap();

        let restored = create_restored_copy(&database, &backup).unwrap();
        assert_ne!(restored, database);
        assert!(database.exists());
        assert!(backup.exists());

        let connection = Connection::open(restored).unwrap();
        let value: String = connection
            .query_row("SELECT value FROM sample", [], |row| row.get(0))
            .unwrap();
        assert_eq!(value, "saved");
    }

    #[test]
    fn restore_rejects_a_database_backup_from_another_database() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("finance.db");
        let other_database = directory.path().join("other.db");
        create_database(&database);
        create_database(&other_database);
        let backup = create_backup_for_path(&other_database).unwrap().unwrap();

        assert!(create_restored_copy(&database, &backup).is_err());
    }
}
