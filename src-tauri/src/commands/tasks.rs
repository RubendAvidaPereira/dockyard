use tauri::State;

use crate::state::AppState;

#[tauri::command]
pub async fn tasks_cancel(state: State<'_, AppState>, task_id: String) -> Result<bool, String> {
    Ok(state.tasks.cancel(&task_id).await)
}
