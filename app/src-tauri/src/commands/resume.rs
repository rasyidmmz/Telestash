use std::collections::HashMap;
use std::time::SystemTime;
use tauri::Manager;

#[derive(Debug, Clone, serde::Serialize)]
pub struct ResumePosition {
    pub folder_id: Option<i64>,
    pub message_id: i32,
    pub seconds: f64,
}

pub(crate) struct ResumeCheckpoint {
    position: ResumePosition,
    url: String,
    modified: SystemTime,
    file_name: Option<String>,
}

type StreamIdentity = (Option<i64>, i32);
pub(crate) type ResumeCheckpoints = HashMap<StreamIdentity, Vec<ResumeCheckpoint>>;

/// Read the most recent saved playback position for each Telegram message.
#[tauri::command]
pub fn cmd_list_resume_positions(app_handle: tauri::AppHandle) -> Result<Vec<ResumePosition>, String> {
    Ok(collect_resume_positions(&app_handle))
}

/// Shared implementation: parses `mpv-watch-later/` into resume positions.
/// Used by the resume command and by the watch analytics aggregation.
pub fn collect_resume_positions(app_handle: &tauri::AppHandle) -> Vec<ResumePosition> {
    collect_resume_checkpoints(app_handle)
        .into_values()
        .filter_map(|mut history| history.pop().map(|checkpoint| checkpoint.position))
        .collect()
}

pub(crate) fn collect_resume_checkpoints(app_handle: &tauri::AppHandle) -> ResumeCheckpoints {
    let mut checkpoints = ResumeCheckpoints::new();
    let Ok(app_dir) = app_handle.path().app_data_dir() else {
        return checkpoints;
    };
    let Ok(entries) = std::fs::read_dir(app_dir.join("mpv-watch-later")) else {
        return checkpoints;
    };
    for entry in entries.flatten() {
        let Ok(metadata) = entry.metadata() else { continue };
        if !metadata.is_file() {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(entry.path()) else { continue };
        let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        if let Some(mut checkpoint) = parse_checkpoint(&content, modified) {
            checkpoint.file_name = entry.file_name().into_string().ok().filter(|name|
                name.len() == 32 && name.bytes().all(|byte| byte.is_ascii_hexdigit()));
            insert_checkpoint(&mut checkpoints, checkpoint);
        }
    }
    checkpoints
}

fn parse_checkpoint(content: &str, modified: SystemTime) -> Option<ResumeCheckpoint> {
    let (url, (folder_id, message_id)) = content.lines().find_map(|line| {
        let url = line.strip_prefix("# ")?;
        let url = url.strip_prefix("filename: ").unwrap_or(url);
        Some((url, stream_identity(url)?))
    })?;
    let seconds = content.lines()
        .find_map(|line| line.strip_prefix("start="))?
        .trim().parse::<f64>().ok()?;
    if !seconds.is_finite() || seconds < 0.0 {
        return None;
    }
    Some(ResumeCheckpoint {
        position: ResumePosition { folder_id, message_id, seconds },
        url: url.to_owned(),
        modified,
        file_name: None,
    })
}

fn insert_checkpoint(checkpoints: &mut ResumeCheckpoints, checkpoint: ResumeCheckpoint) {
    let key = (checkpoint.position.folder_id, checkpoint.position.message_id);
    let history = checkpoints.entry(key).or_default();
    history.push(checkpoint);
    history.sort_by(|a, b| (a.modified, a.url.as_str()).cmp(&(b.modified, b.url.as_str())));
}

fn stream_identity(url: &str) -> Option<StreamIdentity> {
    let (authority, path) = url.strip_prefix("http://")?.split_once("/stream/")?;
    let (host, port) = authority.rsplit_once(':')?;
    if !matches!(host, "localhost" | "127.0.0.1" | "[::1]") || port.parse::<u16>().ok()? == 0
        || url.contains(['\\', '#']) || url.chars().any(char::is_whitespace)
    {
        return None;
    }
    let mut parts = path.split('?').next()?.split('/');
    let folder_id = match parts.next()? {
        "home" | "me" | "null" => None,
        folder => Some(folder.parse::<i64>().ok()?),
    };
    let message_id = parts.next()?.parse::<i32>().ok()?;
    let name = parts.next().unwrap_or_default().to_ascii_lowercase();
    if message_id <= 0 || parts.next().is_some()
        || matches!(name.as_str(), "." | ".." | "%2e" | "%2e." | ".%2e" | "%2e%2e")
    {
        return None;
    }
    Some((folder_id, message_id))
}

/// MPV keys its saved state on the exact URL, including the decorative name.
/// The same local stream still serves the message after an in-place rename.
pub(crate) fn resume_stream_url<'a>(url: &'a str, checkpoints: &'a ResumeCheckpoints) -> &'a str {
    let Some(saved) = saved_checkpoints(url, checkpoints).last() else {
        return url;
    };
    let origin = url.split_once("/stream/").map(|(origin, _)| origin);
    let saved_origin = saved.url.split_once("/stream/").map(|(origin, _)| origin);
    // MPV can truncate long filename comments. In that case use the position
    // explicitly and keep the current full URL.
    if origin == saved_origin && !saved.url.contains('?') && saved.url.len() < 1023 {
        &saved.url
    } else {
        url
    }
}

fn saved_checkpoints<'a>(url: &str, checkpoints: &'a ResumeCheckpoints) -> &'a [ResumeCheckpoint] {
    stream_identity(url).and_then(|id| checkpoints.get(&id)).map(Vec::as_slice).unwrap_or(&[])
}

pub(crate) fn resume_launch_options<'a>(
    url: &str,
    checkpoints: &'a ResumeCheckpoints,
    legacy_position: Option<f64>,
) -> (Option<f64>, Vec<&'a str>) {
    let history = saved_checkpoints(url, checkpoints);
    let Some(saved) = history.last() else {
        return (legacy_position.filter(|seconds| seconds.is_finite() && *seconds > 0.0), Vec::new());
    };
    let native_resume = saved.url == resume_stream_url(url, checkpoints);
    let obsolete_count = if native_resume { history.len() - 1 } else { history.len() };
    let obsolete_files = history[..obsolete_count].iter().filter_map(|item| item.file_name.as_deref()).collect();
    ((!native_resume).then_some(saved.position.seconds), obsolete_files)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn reads_actual_mpv_comments_and_legacy_comments() {
        let actual = parse_checkpoint(
            "# http://localhost:14201/stream/75/42/Video.mkv\nstart=31.5\n",
            SystemTime::UNIX_EPOCH,
        ).unwrap();
        assert_eq!((actual.position.folder_id, actual.position.message_id), (Some(75), 42));
        assert_eq!(actual.position.seconds, 31.5);
        let legacy = parse_checkpoint(
            "# filename: http://localhost:14201/stream/home/42?token=old\nstart=12\n",
            SystemTime::UNIX_EPOCH,
        ).unwrap();
        assert_eq!((legacy.position.folder_id, legacy.position.message_id), (None, 42));
        assert_eq!(legacy.position.seconds, 12.0);
    }

    #[test]
    fn keeps_the_latest_checkpoint_after_a_rewind_or_rename() {
        let mut checkpoints = ResumeCheckpoints::new();
        let before = "http://localhost:14201/stream/75/42/Old.mkv";
        let after = "http://localhost:14201/stream/75/42/New.mkv";
        let later = SystemTime::UNIX_EPOCH + Duration::from_secs(1);
        insert_checkpoint(&mut checkpoints, parse_checkpoint(
            &format!("# {before}\nstart=30\n"), later,
        ).unwrap());
        insert_checkpoint(&mut checkpoints, parse_checkpoint(
            &format!("# {after}\nstart=120\n"), SystemTime::UNIX_EPOCH,
        ).unwrap());
        assert_eq!(checkpoints[&(Some(75), 42)].last().unwrap().position.seconds, 30.0);
        assert_eq!(resume_stream_url(after, &checkpoints), before);
        let other_folder = "http://localhost:14201/stream/76/42/New.mkv";
        assert_eq!(resume_stream_url(other_folder, &checkpoints), other_folder);
        let other_port = "http://localhost:14300/stream/75/42/New.mkv";
        assert_eq!(resume_stream_url(other_port, &checkpoints), other_port);
    }

    #[test]
    fn seeks_explicitly_without_reusing_a_legacy_token_or_port() {
        let mut checkpoints = ResumeCheckpoints::new();
        let mut legacy = parse_checkpoint(
            "# filename: http://localhost:14142/stream/home/42?token=old\nstart=60\n",
            SystemTime::UNIX_EPOCH,
        ).unwrap();
        legacy.file_name = Some("0123456789abcdef0123456789abcdef".to_owned());
        insert_checkpoint(&mut checkpoints, legacy);
        let current = "http://localhost:14201/stream/home/42/Video.mkv";
        assert_eq!(resume_stream_url(current, &checkpoints), current);
        assert_eq!(resume_launch_options(current, &checkpoints, Some(25.0)),
            (Some(60.0), vec!["0123456789abcdef0123456789abcdef"]));
        let other_file = "http://localhost:14201/stream/home/43/Video.mkv";
        assert_eq!(resume_launch_options(other_file, &checkpoints, Some(25.0)), (Some(25.0), Vec::new()));
    }

    #[test]
    fn rejects_malformed_stream_paths_and_positions() {
        for content in [
            "# http://localhost:14201/stream/typo/42\nstart=40",
            "# http://localhost:14201/stream/home/42/%2e%2e\nstart=40",
            "# http://example.org:14201/stream/home/42\nstart=40",
            "# http://localhost:14201/stream/home/42\nstart=NaN",
            "# http://localhost:14201/stream/home/42\nstart=-2",
        ] {
            assert!(parse_checkpoint(content, SystemTime::UNIX_EPOCH).is_none());
        }
    }
}
