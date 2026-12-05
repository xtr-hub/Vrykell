// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
mod agent;
mod commands;
mod db;
mod files;
mod platform;
mod redact;
mod remote;
mod secret;
mod ssh_proxy;
mod terminal;
mod theme;
mod diagnostics;

use db::HistoryState;
use std::sync::Mutex;
use tauri::Manager;

pub fn run_ssh_proxy_helper() -> Option<i32> { ssh_proxy::helper_exit_code() }
pub fn run_app_mcp_helper() -> Option<i32> { agent::app_mcp::run_helper() }

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    platform::window_frame::configure_display_backend();
    #[cfg(target_os = "macos")]
    configure_keyboard_input();
    // On failure, fall back to an in-memory database (history unavailable) instead of crashing at startup.
    let history_db = match db::HistoryDb::open() {
        Ok(db) => db,
        Err(e) => {
            eprintln!("[vrykell] 打开历史数据库失败，已降级为内存模式：{e}");
            db::HistoryDb::open_in_memory()
        }
    };
    // Active sessions are no longer archived: active means "tabs left open last time", restored by the frontend at startup;
    // a session becomes history only when the user explicitly closes its tab (archive_session).
    let history_state = HistoryState(Mutex::new(history_db));

    let builder = tauri::Builder::default();
    #[cfg(not(feature = "portable"))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    let app = builder
        // Single instance first: a second launch is detected here and handed to the running window.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            platform::context_menu::handle_secondary_launch(app, args);
        }))
        // A webview page load keeps this process alive: terminate the previous page's
        // PTY sessions before the new page can spawn its own.
        .plugin(terminal::pty::lifecycle_plugin())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_drag::init())
        .manage(terminal::pty::PtyState::default())
        .manage(terminal::completion::CompletionState::default())
        .manage(history_state)
        .manage(agent::ai::AiConfig::load())
        .manage(theme::ThemeState::load())
        .manage(agent::ai::LlmStreamState::default())
        .manage(terminal::pty::KillState::default())
        .manage(platform::context_menu::ForwardedLaunchDirectories::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed)
                && window.app_handle().webview_windows().keys().any(|label| label != window.label())
            {
                terminal::pty::close_window_sessions(window.app_handle(), window.label());
            }
            if window.label() == "main" {
                if let tauri::WindowEvent::Focused(focused) = event {
                    let _ = diagnostics::record("window-native-focus", serde_json::json!({ "focused": focused }));
                }
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                for (label, tool) in window.app_handle().webview_windows() {
                    if label.starts_with("tool-") {
                        let _ = tool.destroy();
                    }
                }
            }
            if window.label().starts_with("app-") && matches!(event, tauri::WindowEvent::Destroyed) {
                let workspaces = window.app_handle().webview_windows();
                if !workspaces.keys().any(|label| label != window.label() && label.starts_with("app-")) {
                    if let Some(main) = workspaces.get("main").filter(|main| main.is_visible().ok() == Some(false)) {
                        let _ = main.destroy();
                    }
                }
            }
        })
        .manage(agent::mcp::McpState::default())
        .manage(agent::permissions::ToolPolicy::default())
        .manage(files::grants::PathGrants::load())
        .manage(agent::acp::AcpRuntime::default())
        // Paths the operating system delivers (a drop onto the window) are the one gesture the page
        // cannot fake, so they are recorded here for the read commands to accept.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                window
                    .state::<files::grants::PathGrants>()
                    .grant(paths.iter().map(std::path::PathBuf::from));
            }
        })
        // The asset protocol scope is narrowed: saved wallpaper files are granted dynamically at startup.
        .setup(|app| {
            if let Err(error) = terminal::debug::initialize(app.handle()) {
                eprintln!("[terminal-debug] log initialization failed: {error}");
            }
            // Staged items from undoable deletions left over from the previous session: send them to the system trash (background, non-blocking at startup).
            std::thread::spawn(files::fs::sweep_undo_dir);
            // A resident shell-completion helper exits after it stays idle; this bounded sweep
            // releases the process without waiting for the next completion request.
            let completion = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                    if let Some(state) = completion.try_state::<terminal::completion::CompletionState>() {
                        state.prune().await;
                    }
                }
            });
            if let Some(cfg) = app.try_state::<theme::ThemeState>() {
                let path = cfg.0.lock().ok().map(|c| c.background_image.clone());
                if let Some(Some(p)) = path {
                    if !p.trim().is_empty() {
                        let _ = app.asset_protocol_scope().allow_file(p.trim());
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(agent::permissions::guard_ipc(tauri::generate_handler![
            commands::git::git_snapshot,
            commands::git::git_diff,
            commands::git::git_change_file,
            commands::git::git_operate,
            commands::git::git_commit_context,
            commands::git::git_branches,
            commands::git::git_worktrees,
            commands::git::git_references,
            commands::git::git_edit_reference,
            commands::editor::editor_read_file,
            commands::editor::editor_save_file,
            commands::git::git_switch_branch,
            commands::command_history::command_history_record,
            commands::command_history::command_history_list,
            commands::command_history::command_history_mutate,
            commands::command_history::command_history_preferences,
            commands::command_history::command_history_save_preferences,
            commands::command_history::command_history_context,
            platform::context_menu::context_menu_status,
            platform::context_menu::context_menu_manage,
            platform::context_menu::shell_launch_directory,
            platform::context_menu::shell_take_forwarded_directories,
            platform::window_frame::apply_window_frame,
            platform::window_frame::drag_workspace_window,
            platform::window_frame::restore_workspace_dock,
            agent::ai::set_ai_key,
            agent::ai::clear_ai_key,
            agent::ai::set_ai_base_url,
            agent::ai::set_ai_model,
            agent::ai::get_ai_config,
            agent::ai::ai_stream,
            agent::ai::set_ai_provider,
            agent::ai::set_ai_models,
            agent::ai::set_active_model,
            agent::ai::set_provider_key,
            agent::ai::clear_provider_key,
            agent::ai::provider_key_hint,
            agent::ai::provider_key_reveal,
            agent::ai::provider_fetch_models,
            agent::ai::set_tavily_key,
            agent::ai::clear_tavily_key,
            agent::ai::tavily_search,
            agent::ai::llm_stream,
            agent::ai::llm_abort,
            theme::get_theme_config,
            theme::set_theme_config,
            theme::get_theme_path,
            theme::theme_export,
            theme::theme_import,
            theme::read_image_data_url,
            agent::web::web_search,
            agent::web::web_fetch,
            agent::web::web_crawl,
            agent::web::fetch_skill_registry,
            agent::skills::list_skills,
            agent::skills::get_skill,
            agent::skills::set_skill_state,
            agent::skills::read_skill_file,
            agent::skills::find_skill_reference,
            agent::skills::remove_skill,
            agent::skills::install_skill_md,
            agent::skills::import_skills_from_path,
            agent::memory::query_memories,
            agent::memory::save_memory,
            agent::memory::memory_stats,
            agent::mcp::mcp_get_servers,
            agent::mcp::mcp_save_server,
            agent::mcp::mcp_remove_server,
            agent::mcp::mcp_toggle_server,
            agent::mcp::mcp_connect,
            agent::mcp::mcp_disconnect,
            agent::mcp::mcp_list_all_tools,
            agent::mcp::mcp_call_tool,
            agent::permissions::authorize_tool_call,
            agent::permissions::authorize_ui_command,
            agent::permissions::approve_tool_call,
            agent::permissions::tool_policy_get,
            agent::permissions::tool_policy_set_level,
            agent::permissions::tool_policy_clear_session_grants,
            terminal::pty::pty_spawn,
            terminal::pty::pty_move_to_window,
            terminal::completion::shell_complete,
            terminal::completion::warm_shell_completion,
            terminal::pty::pty_close_all,
            diagnostics::diagnostics_set_auto_save,
            diagnostics::diagnostics_auto_save,
            diagnostics::diagnostics_records,
            diagnostics::diagnostics_log_path,
            diagnostics::diagnostics_export,
            diagnostics::diagnostics_log_directory,
            terminal::shells::list_shells,
            remote::ssh_config::ssh_config_candidates,
            remote::ssh::ssh_connections_list,
            remote::ssh::ssh_connection_save,
            remote::ssh::ssh_connection_delete,
            remote::ssh::ssh_connection_touch,
            ssh_proxy::ssh_proxy_configuration,
            ssh_proxy::ssh_proxy_save,
            ssh_proxy::ssh_proxy_delete,
            ssh_proxy::ssh_proxy_set_default,
            remote::ssh::ssh_test,
            remote::ssh::ssh_system_status,
            remote::forwarding::ssh_forward_start,
            remote::forwarding::ssh_forward_stop,
            remote::forwarding::ssh_forwards_status,
            remote::network::ssh_network_probe,
            remote::ssh::ssh_authenticate_session,
            remote::interactive_auth::ssh_authentication_respond,
            remote::interactive_auth::ssh_authentication_cancel,
            remote::ssh::ssh_forget_session_auth,
            remote::ssh::ssh_host_key_info,
            remote::ssh::ssh_trust_host_key,
            remote::ssh::ssh_list,
            remote::ssh::ssh_stat,
            remote::ssh::ssh_search,
            remote::ssh::ssh_search_cancel,
            remote::ssh::ssh_download,
            remote::ssh::ssh_rename,
            remote::ssh::ssh_create_file,
            remote::ssh::ssh_create_dir,
            remote::ssh::ssh_move,
            remote::ssh::ssh_copy,
            remote::ssh::ssh_stage_delete,
            remote::ssh::ssh_restore_staged,
            remote::ssh::ssh_purge_staged,
            remote::ssh::ssh_upload,
            terminal::pty::pty_write,
            terminal::pty::pty_input_epoch,
            terminal::pty::pty_resize,
            terminal::pty::pty_close,
            terminal::pty::pty_kill_foreground,
            files::fs::fs_list,
            files::fs::fs_disks,
            files::fs::fs_home,
            files::fs::which_cmd,
            files::fs::fs_stat,
            files::fs::fs_rename,
            files::fs::fs_create_file,
            files::fs::fs_create_dir,
            files::fs::fs_copy,
            files::fs::fs_move,
            files::fs::fs_stage_delete,
            files::fs::fs_restore_staged,
            files::fs::fs_purge_staged,
            files::fs::read_file_text,
            files::fs::write_file_text,
            files::fs::edit_file_text,
            files::fs::fs_search,
            files::fs::save_attachment,
            files::fs::read_attachment,
            files::fs::import_attachment,
            files::grants::pick_path,
            agent::acp::acp_handshake,
            agent::acp::acp_workspace_root,
            agent::acp::acp_harnesses,
            agent::acp::acp_harness_save,
            agent::acp::acp_open,
            agent::acp::acp_prompt,
            agent::acp::acp_cancel,
            agent::acp::acp_set_mode,
            agent::acp::acp_set_model,
            agent::acp::acp_set_config_option,
            agent::acp::acp_close,
            agent::acp::acp_answer_permission,
            agent::acp::acp_answer_elicitation,
            agent::acp::acp_app_tool_result,
            files::file_open::file_open,
            files::file_open::file_open_with,
            commands::search::search_files,
            commands::search::search_files_cancel,
            commands::editor::editor_open_elevated,
            commands::search::search_history,
            commands::search::record_history,
            commands::search::clear_history,
            commands::search::search_blocks,
            commands::search::search_sessions,
            commands::session::create_session,
            commands::acp_transcript::acp_transcript_save,
            commands::acp_transcript::acp_transcript_list,
            commands::acp_transcript::acp_transcript_get,
            commands::acp_transcript::acp_transcript_delete,
            commands::conversation::list_conversations,
            commands::conversation::get_conversation,
            commands::history_page::history_page,
            commands::history_page::save_workspace_history,
            commands::conversation::save_conversation,
            commands::conversation::append_conversation_message,
            commands::conversation::fork_conversation,
            commands::git::checkpoints::begin_turn_checkpoint,
            commands::git::checkpoints::finish_turn_checkpoint,
            commands::git::checkpoints::restore_turn_checkpoint,
            commands::conversation::list_conversation_messages,
            commands::conversation::delete_conversation,
            commands::conversation::delete_conversation_message,
            commands::session::archive_session,
            commands::session::restore_session,
            commands::session::update_session_title,
            commands::session::update_session_cwd,
            commands::session::update_session_payload,
            commands::session::move_terminal_panes,
            commands::session::delete_terminal_panes,
            commands::session::get_session,
            commands::session::delete_session,
            commands::session::record_block,
            commands::session::delete_command_block,
            commands::session::append_chat_message,
            commands::session::list_chat_messages,
            commands::session::delete_chat_message,
            commands::session::list_sessions,
            commands::session::get_session_blocks,
            commands::group::groups_list,
            commands::group::groups_apply_plan,
            commands::group::group_create,
            commands::group::group_rename,
            commands::group::group_set_collapsed,
            commands::group::group_delete,
            commands::group::group_delete_with_sessions,
            commands::group::groups_reorder,
            commands::group::session_set_group,
            commands::group::sessions_reorder,
            commands::group::group_restore,
            commands::group::group_archive,
            commands::workspace::add_workspace,
            commands::workspace::remove_workspace,
            commands::workspace::list_workspaces,
            remote::transfer::transfers_clear,
            remote::transfer::transfers_list,
            remote::transfer::transfers_control,
            remote::transfer::transfers_delete,
            commands::download::downloads_list,
            commands::download::downloads_clear,
            commands::download::downloads_delete,
            commands::download::downloads_discard,
            commands::clipboard::clipboard_write_files,
        ]))
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // Active sessions are no longer archived on exit: tabs left open are kept for restoration on the next start.
    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            // Do not rely on the operating system closing handles: terminate every
            // PTY child explicitly before the process exits.
            terminal::pty::close_all_sessions(app_handle);
            if let Some(state) = app_handle.try_state::<terminal::completion::CompletionState>() {
                state.close_sync();
            }
            remote::forwarding::stop_all();
            if let Err(error) = diagnostics::flush_logs() { eprintln!("[diagnostics] {error}"); }
        }
    });
}

#[cfg(target_os = "macos")]
fn configure_keyboard_input() {
    use objc2_foundation::{NSString, NSUserDefaults};
    // These preferences belong to this application, so terminal keys repeat normally.
    let defaults = NSUserDefaults::standardUserDefaults();
    for key in [
        "ApplePressAndHoldEnabled",
        "WebAutomaticSpellingCorrectionEnabled",
        "WebAutomaticTextReplacementEnabled",
    ] {
        defaults.setBool_forKey(false, &NSString::from_str(key));
    }
}
