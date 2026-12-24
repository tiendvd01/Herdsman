//! What the user sets for one project, kept as one JSON value among the settings.
use crate::branch_name;
use crate::commands::St;
use crate::error::{AppError, AppResult};
use crate::store;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ProjectSettings {
    /// New sessions start in a new worktree instead of the project folder.
    pub new_worktree: bool,
    /// What Haiku follows when it names a branch. None for the default instructions.
    pub branch_instructions: Option<String>,
    /// Preselects deleting the worktree when its last session is closed.
    pub delete_on_close: bool,
    /// Deletes a worktree when the pull request of its branch is merged.
    pub delete_merged: bool,
    /// Deletes a worktree that no session used for so many days.
    pub delete_after_days: Option<u32>,
}

pub fn get(db: &Connection, project_id: &str) -> AppResult<ProjectSettings> {
    Ok(match store::setting_get(db, &store::project_settings_key(project_id))? {
        Some(json) => serde_json::from_str(&json)?,
        None => ProjectSettings::default(),
    })
}

fn set(db: &Connection, project_id: &str, mut settings: ProjectSettings) -> AppResult<ProjectSettings> {
    store::project_get(db, project_id)?;
    if settings.delete_after_days.is_some_and(|days| !(1..=3650).contains(&days)) {
        return Err(AppError::new("invalid_settings", "Choose between 1 and 3650 days."));
    }
    settings.branch_instructions = settings.branch_instructions
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty() && text != branch_name::DEFAULT_INSTRUCTIONS);
    store::setting_set(db, &store::project_settings_key(project_id), &serde_json::to_string(&settings)?)?;
    Ok(settings)
}

#[derive(Serialize)]
pub struct Answer {
    #[serde(flatten)]
    settings: ProjectSettings,
    default_branch_instructions: &'static str,
}

fn answer(settings: ProjectSettings) -> Answer {
    Answer { settings, default_branch_instructions: branch_name::DEFAULT_INSTRUCTIONS }
}

#[tauri::command(async)]
pub fn project_settings_get(st: St<'_>, project_id: String) -> AppResult<Answer> {
    get(&st.db.lock(), &project_id).map(answer)
}

#[tauri::command(async)]
pub fn project_settings_set(st: St<'_>, project_id: String, settings: ProjectSettings) -> AppResult<Answer> {
    set(&st.db.lock(), &project_id, settings).map(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_project_has_its_own_settings_until_it_is_deleted() {
        let mut db = store::open_memory().unwrap();
        let [one, two] = ["/one", "/two"].map(|path| store::project_add(&db, path, path).unwrap().id);
        assert_eq!(get(&db, &one).unwrap(), ProjectSettings::default());
        let with = |text: &str| ProjectSettings { new_worktree: true, branch_instructions: Some(text.into()), ..Default::default() };
        assert_eq!(set(&db, &one, with(" Use team/ \n")).unwrap(), with("Use team/"));
        assert_eq!(get(&db, &one).unwrap(), with("Use team/"));
        assert_eq!(get(&db, &two).unwrap(), ProjectSettings::default());
        // A project follows later versions of the default instructions, so a copy of them is not kept.
        for text in ["  ", branch_name::DEFAULT_INSTRUCTIONS] {
            assert_eq!(set(&db, &one, with(text)).unwrap().branch_instructions, None);
        }
        assert!(set(&db, "missing", with("x")).is_err());
        let after = |days| ProjectSettings { delete_after_days: Some(days), ..with("x") };
        for days in [0, 3651] {
            assert_eq!(set(&db, &one, after(days)).unwrap_err().code, "invalid_settings");
        }
        set(&db, &one, after(7)).unwrap();
        assert_eq!(get(&db, &one).unwrap().delete_after_days, Some(7));
        // As the version before saved them.
        store::setting_set(&db, &store::project_settings_key(&one), r#"{"new_worktree":true}"#).unwrap();
        assert_eq!(get(&db, &one).unwrap(), ProjectSettings { new_worktree: true, ..Default::default() });

        store::project_delete(&db, &one).unwrap();
        assert!(get(&db, &one).unwrap().new_worktree, "a closed project keeps them");
        store::project_purge(&mut db, &one).unwrap();
        assert_eq!(get(&db, &one).unwrap(), ProjectSettings::default());
    }
}
