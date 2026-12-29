//! Encodes a playable recording while preserving the final destination until success.
//!
//! The frontend supplies a bounded stream of stereo f32 samples and either PNG
//! frames or Annex B H.264 access units. FFmpeg writes a visible partial file;
//! the selected destination is published only after a successful exit and
//! remains protected against concurrent edits.

use crate::app::bundled_tools::encoder_path;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager, State,
};
use tempfile::{Builder, NamedTempFile};
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
// Leaves room for the session id and a 4K PNG fallback frame; platform-encoded
// H.264 access units are much smaller.
const MAX_CHUNK: usize = 64 * 1024 * 1024;
/// Trailing byte window surfaced from FFmpeg stderr when encoding or remuxing fails.
const MAX_LOG_TAIL_BYTES: usize = 8192;

/// Active recording sessions, shared by the IPC commands.
#[derive(Default)]
pub struct RecordingHost {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
}

/// The frame stream the frontend sends for this session.
#[derive(Clone, Copy, PartialEq, Eq)]
enum VideoInput {
    Png,
    H264,
}

/// Video rate-control profile requested by the recording surface.
#[derive(Clone, Copy, PartialEq, Eq)]
enum VideoRateControl {
    Standard,
    Vbr2,
}

impl VideoRateControl {
    /// Parse the rate-control identifier sent by the frontend.
    fn parse(value: &str) -> Option<Self> {
        match value {
            "standard" => Some(Self::Standard),
            "vbr2" => Some(Self::Vbr2),
            _ => None,
        }
    }
}

/// Output container and codec profile requested by the recording surface.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RecordingFormat {
    Mp4,
    Mkv,
    Mov,
    Webm,
    Gif,
    Apng,
    Webp,
    Mp3,
    Flac,
    Wav,
    Ogg,
}

impl RecordingFormat {
    /// Parse the identifier the frontend sends.
    fn parse(value: &str) -> Option<Self> {
        Some(match value.to_ascii_lowercase().as_str() {
            "mp4" => Self::Mp4,
            "mkv" => Self::Mkv,
            "mov" => Self::Mov,
            "webm" => Self::Webm,
            "gif" => Self::Gif,
            "apng" => Self::Apng,
            "webp" => Self::Webp,
            "mp3" => Self::Mp3,
            "flac" => Self::Flac,
            "wav" => Self::Wav,
            "ogg" => Self::Ogg,
            _ => return None,
        })
    }

    /// Extension used by the destination, the partial file, and the publish fallback.
    fn extension(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Mkv => "mkv",
            Self::Mov => "mov",
            Self::Webm => "webm",
            Self::Gif => "gif",
            Self::Apng => "apng",
            Self::Webp => "webp",
            Self::Mp3 => "mp3",
            Self::Flac => "flac",
            Self::Wav => "wav",
            Self::Ogg => "ogg",
        }
    }

    /// Audio-only outputs stream the soundtrack and never accept video frames.
    fn audio_only(self) -> bool {
        matches!(self, Self::Mp3 | Self::Flac | Self::Wav | Self::Ogg)
    }

    /// Containers that carry a soundtrack and therefore need the speed filter.
    fn has_audio(self) -> bool {
        !matches!(self, Self::Gif | Self::Apng | Self::Webp)
    }

    /// Containers that can copy an already encoded H.264 stream.
    fn copies_h264(self) -> bool {
        matches!(self, Self::Mp4 | Self::Mkv | Self::Mov)
    }

    /// Containers written as fragmented streams during capture and remuxed to a
    /// standard faststart layout before final publication.
    fn needs_faststart_remux(self) -> bool {
        matches!(self, Self::Mp4 | Self::Mov)
    }
}

/// Summary of the Annex B NAL units present in one H.264 IPC chunk.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct H264ChunkInfo {
    has_sps: bool,
    has_pps: bool,
    has_vcl: bool,
}

/// Frame counters and Annex B parameter-set state guarded together so validation
/// and pipe writes stay serialized.
#[derive(Debug, Default)]
struct FrameState {
    /// Video frames written (PNG images or H.264 chunks containing VCL slices).
    frames: u32,
    /// Standalone non-VCL H.264 parameter-set chunks written beside the frames.
    config_chunks: u32,
    /// Whether an SPS NAL unit (type 7) has been observed on this stream.
    seen_sps: bool,
    /// Whether a PPS NAL unit (type 8) has been observed on this stream.
    seen_pps: bool,
}

/// Return the start-code length (3 or 4 bytes) at `offset`, if one begins there.
fn annex_b_start_code_len(bytes: &[u8], offset: usize) -> Option<usize> {
    let rest = bytes.get(offset..)?;
    if rest.starts_with(&[0, 0, 0, 1]) {
        Some(4)
    } else if rest.starts_with(&[0, 0, 1]) {
        Some(3)
    } else {
        None
    }
}

/// Find the byte offset of the next Annex B start code at or after `from`.
fn find_next_start_code(bytes: &[u8], from: usize) -> Option<usize> {
    let mut i = from;
    while i + 3 <= bytes.len() {
        if bytes[i] == 0 && bytes[i + 1] == 0 {
            if bytes[i + 2] == 1 {
                return Some(i);
            }
            if i + 3 < bytes.len() && bytes[i + 2] == 0 && bytes[i + 3] == 1 {
                return Some(i);
            }
        }
        i += 1;
    }
    None
}

/// Parse and validate one Annex B H.264 chunk, rejecting malformed start codes,
/// invalid NAL headers, and truncated parameter sets or slices.
fn inspect_h264_annex_b(bytes: &[u8]) -> Option<H264ChunkInfo> {
    let mut pos = annex_b_start_code_len(bytes, 0)?;
    let mut info = H264ChunkInfo {
        has_sps: false,
        has_pps: false,
        has_vcl: false,
    };
    let mut nal_count = 0usize;

    loop {
        let next = find_next_start_code(bytes, pos);
        let nal_end = next.unwrap_or(bytes.len());
        let nal = bytes.get(pos..nal_end)?;
        let header = *nal.first()?;
        // H.264 forbids bit 7 from being set; Annex B elementary streams use NAL
        // types 1..=20 (0 is unspecified and 24..=31 are RTP packetization types).
        if header & 0x80 != 0 {
            return None;
        }
        let nal_type = header & 0x1f;
        if !(1..=20).contains(&nal_type) {
            return None;
        }
        let min_len = match nal_type {
            // SPS carries header + profile_idc + constraint flags + level_idc.
            7 => 4,
            // PPS and VCL slices carry at least header + one payload byte.
            8 | 1..=5 => 2,
            _ => 1,
        };
        if nal.len() < min_len {
            return None;
        }
        match nal_type {
            7 => info.has_sps = true,
            8 => info.has_pps = true,
            1..=5 => info.has_vcl = true,
            _ => {}
        }
        nal_count += 1;
        match next {
            Some(start) => {
                pos = start + annex_b_start_code_len(bytes, start)?;
            }
            None => break,
        }
    }

    (nal_count > 0).then_some(info)
}

/// Validate one H.264 Annex B chunk against the current stream state without
/// mutating it yet, returning the updated state to commit once the pipe write succeeds.
fn next_h264_frame_state(state: &FrameState, frame_count: u32, bytes: &[u8]) -> Result<FrameState> {
    let info = inspect_h264_annex_b(bytes).ok_or("recording_invalid_frame")?;
    let seen_sps = state.seen_sps || info.has_sps;
    let seen_pps = state.seen_pps || info.has_pps;
    if info.has_vcl {
        // The first coded video frame must already have both SPS and PPS so
        // FFmpeg can construct valid `avcC` extradata before writing fragments.
        if !(seen_sps && seen_pps) {
            return Err("recording_invalid_frame".into());
        }
        if state.frames >= frame_count {
            return Err("recording_too_many_frames".into());
        }
        Ok(FrameState {
            frames: state.frames + 1,
            config_chunks: state.config_chunks,
            seen_sps,
            seen_pps,
        })
    } else {
        // Standalone non-VCL chunks are only accepted when they deliver SPS/PPS
        // configuration, bounded to prevent unbounded non-frame traffic.
        if !(info.has_sps || info.has_pps) {
            return Err("recording_invalid_frame".into());
        }
        if state.config_chunks >= frame_count.max(1) {
            return Err("recording_too_many_frames".into());
        }
        Ok(FrameState {
            frames: state.frames,
            config_chunks: state.config_chunks + 1,
            seen_sps,
            seen_pps,
        })
    }
}

/// One recording: staging files, encoder process, and frame counters.
struct Session {
    target: PathBuf,
    baseline: Option<[u8; 32]>,
    encoder: PathBuf,
    audio: Mutex<Option<NamedTempFile>>,
    output: Mutex<Option<NamedTempFile>>,
    log: NamedTempFile,
    child: Mutex<Option<Child>>,
    input: Mutex<Option<ChildStdin>>,
    cancelled: AtomicBool,
    video_input: VideoInput,
    format: RecordingFormat,
    fps: u32,
    frame_count: u32,
    speed: f64,
    expected_audio_bytes: u64,
    video_bitrate: u32,
    rate_control: VideoRateControl,
    frame_state: Mutex<FrameState>,
    audio_bytes: Mutex<u64>,
    publish: Mutex<()>,
}

impl Drop for Session {
    fn drop(&mut self) {
        if let Ok(child) = self.child.get_mut() {
            if let Some(child) = child.as_mut() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// Validate the numeric recording request shared by the command and its tests.
fn recording_options_valid(
    fps: u32,
    video_bitrate: u32,
    frame_count: u32,
    speed: f64,
    audio_sample_count: u64,
    has_audio: bool,
) -> bool {
    (1..=240).contains(&fps)
        && (1..=100).contains(&video_bitrate)
        && frame_count > 0
        && speed.is_finite()
        && (0.5..=4.0).contains(&speed)
        && (!has_audio || audio_sample_count > 0)
}

/// Validate and canonicalize the destination selected by the native save dialog.
///
/// The output must be an absolute path directly inside an existing directory,
/// use the selected container's extension, and carry a safe file name. The
/// returned path uses the canonical parent, so staging and publication stay in
/// the directory the user chose.
fn recording_target(path: &str, format: RecordingFormat) -> Result<PathBuf> {
    let raw = PathBuf::from(path);
    if !raw.is_absolute()
        || raw
            .components()
            .any(|component| matches!(component, std::path::Component::ParentDir))
    {
        return Err("recording_invalid_destination".into());
    }
    let name = raw
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("recording_invalid_destination")?;
    let normalized = crate::storage::path_safety::single_segment(name)
        .ok_or_else(|| "recording_invalid_destination".to_string())?;
    if normalized != name
        || raw
            .extension()
            .and_then(|value| value.to_str())
            .map(|value| value.eq_ignore_ascii_case(format.extension()))
            != Some(true)
    {
        return Err("recording_invalid_options".into());
    }
    let parent = raw
        .parent()
        .filter(|value| value.is_dir())
        .ok_or("recording_invalid_destination")?;
    let parent =
        fs::canonicalize(parent).map_err(|_| "recording_invalid_destination".to_string())?;
    let target = parent.join(normalized);
    if let Ok(metadata) = fs::symlink_metadata(&target) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err("recording_invalid_destination".into());
        }
    }
    Ok(target)
}

/// Identify the selected destination so an external edit during export is not overwritten.
fn destination_hash(path: &std::path::Path) -> Result<Option<[u8; 32]>> {
    let mut file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(err(error)),
    };
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let count = file.read(&mut buffer).map_err(err)?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
    }
    Ok(Some(hash.finalize().into()))
}

/// Fetch a live session by id; an unknown id is a missing-session error.
fn session(host: &RecordingHost, id: &str) -> Result<Arc<Session>> {
    host.sessions
        .lock()
        .map_err(err)?
        .get(id)
        .cloned()
        .ok_or_else(|| "recording_session_missing".into())
}

/// Fail when the session was cancelled before this step ran.
fn check_active(session: &Session) -> Result<()> {
    if session.cancelled.load(Ordering::SeqCst) {
        Err("recording_cancelled".into())
    } else {
        Ok(())
    }
}

/// Locate only the FFmpeg binary shipped with the application.
///
/// A build made without the release-resolved download has no encoder; the surface reports
/// that as an unavailable feature instead of failing at an unrelated step.
fn bundled_encoder(app: &AppHandle) -> Result<PathBuf> {
    let encoder = encoder_path(app).ok_or("recording_encoder_missing")?;
    crate::storage::ensure_executable(&encoder)
        .map_err(|_| "recording_encoder_missing".to_string())?;
    Ok(encoder)
}

/// Terminate a session's active child process before closing its stdin pipe.
///
/// The child is taken and waited on outside the mutex before touching `input`
/// so a blocked `recording_frame` write unblocks via broken pipe without
/// deadlocking against `recording_start`'s `child -> input` lock order.
fn stop_session(entry: &Session) {
    entry.cancelled.store(true, Ordering::SeqCst);
    let child = entry
        .child
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take();
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
    }
    entry
        .input
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take();
}

/// Stop every active recording session when the application exits so no
/// orphaned FFmpeg process survives shutdown.
pub fn stop_all(app: &AppHandle) {
    let Some(host) = app.try_state::<RecordingHost>() else {
        return;
    };
    let entries: Vec<Arc<Session>> = host
        .sessions
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .drain()
        .map(|(_, entry)| entry)
        .collect();
    for entry in entries {
        stop_session(&entry);
    }
}

/// Session handle plus the readable partial file.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStarted {
    id: String,
    partial_path: PathBuf,
}

/// Create staging files on the same volume as the final destination.
#[tauri::command]
pub async fn recording_begin(
    app: AppHandle,
    host: State<'_, RecordingHost>,
    token: State<'_, crate::app::ipc_guard::HostToken>,
    request: tauri::ipc::Request<'_>,
    path: String,
    video_input: String,
    format: String,
    fps: u32,
    frame_count: u32,
    speed: f64,
    audio_sample_count: u64,
    video_bitrate: u32,
    video_rate_control: String,
) -> Result<RecordingStarted> {
    crate::app::ipc_guard::HostToken::require(token.inner(), request.headers())?;
    let video_input = match video_input.as_str() {
        "png" => VideoInput::Png,
        "h264" => VideoInput::H264,
        _ => return Err("recording_invalid_options".into()),
    };
    let format = RecordingFormat::parse(&format).ok_or("recording_invalid_options")?;
    let rate_control =
        VideoRateControl::parse(&video_rate_control).ok_or("recording_invalid_options")?;
    let has_audio = format.has_audio();
    if !recording_options_valid(
        fps,
        video_bitrate,
        frame_count,
        speed,
        audio_sample_count,
        has_audio,
    ) {
        return Err("recording_invalid_options".into());
    }
    let expected_audio_bytes = if has_audio {
        audio_sample_count
            .checked_mul(8)
            .ok_or("recording_invalid_options")?
    } else {
        0
    };
    let (id, entry, partial_path) = tauri::async_runtime::spawn_blocking(move || {
        let target = recording_target(&path, format)?;
        let baseline = destination_hash(&target)?;
        let encoder = bundled_encoder(&app)?;
        let parent = target
            .parent()
            .filter(|p| p.is_dir())
            .ok_or("recording_invalid_destination")?;
        let audio = if has_audio {
            Some(
                Builder::new()
                    .prefix(".redux-audio-")
                    .tempfile_in(parent)
                    .map_err(err)?,
            )
        } else {
            None
        };
        let output = Builder::new()
            .prefix("redux-preview-")
            .suffix(&format!(".{}", format.extension()))
            .tempfile_in(parent)
            .map_err(err)?;
        let log = Builder::new()
            .prefix(".redux-encoder-")
            .tempfile_in(parent)
            .map_err(err)?;
        let id = Uuid::new_v4().to_string();
        let partial_path = output.path().to_path_buf();
        let entry = Session {
            target,
            baseline,
            encoder,
            audio: Mutex::new(audio),
            output: Mutex::new(Some(output)),
            log,
            child: Mutex::new(None),
            input: Mutex::new(None),
            cancelled: AtomicBool::new(false),
            video_input,
            format,
            fps,
            frame_count,
            speed,
            expected_audio_bytes,
            video_bitrate,
            rate_control,
            frame_state: Mutex::new(FrameState::default()),
            audio_bytes: Mutex::new(0),
            publish: Mutex::new(()),
        };
        Ok::<_, String>((id, Arc::new(entry), partial_path))
    })
    .await
    .map_err(err)??;
    host.sessions.lock().map_err(err)?.insert(id.clone(), entry);
    Ok(RecordingStarted { id, partial_path })
}

/// Decode an IPC packet: 36-byte ASCII UUID followed by the payload.
fn packet(body: &InvokeBody) -> Result<(String, Vec<u8>)> {
    let bytes = match body {
        InvokeBody::Raw(bytes) => bytes,
        _ => return Err("recording_binary_required".into()),
    };
    if bytes.len() <= 36 || bytes.len() > MAX_CHUNK + 36 {
        return Err("recording_invalid_chunk".into());
    }
    let id = std::str::from_utf8(&bytes[..36]).map_err(err)?;
    Uuid::parse_str(id).map_err(err)?;
    Ok((id.to_owned(), bytes[36..].to_vec()))
}

/// Append one interleaved float PCM chunk before starting the encoder.
#[tauri::command]
pub async fn recording_audio(host: State<'_, RecordingHost>, request: Request<'_>) -> Result<()> {
    let (id, bytes) = packet(request.body())?;
    let entry = session(&host, &id)?;
    tauri::async_runtime::spawn_blocking(move || {
        check_active(&entry)?;
        if !entry.format.has_audio() {
            return Err("recording_invalid_audio".into());
        }
        if bytes.len() % 8 != 0 {
            return Err("recording_invalid_audio".into());
        }
        let mut audio = entry.audio.lock().map_err(err)?;
        if entry.child.lock().map_err(err)?.is_some() {
            return Err("recording_audio_closed".into());
        }
        let file = audio.as_mut().ok_or("recording_audio_closed")?;
        let mut total = entry.audio_bytes.lock().map_err(err)?;
        if *total + bytes.len() as u64 > entry.expected_audio_bytes {
            return Err("recording_invalid_audio".into());
        }
        file.write_all(&bytes).map_err(err)?;
        *total += bytes.len() as u64;
        Ok(())
    })
    .await
    .map_err(err)?
}

/// Build the atempo chain that compresses the source soundtrack by `speed`.
///
/// Each atempo stage accepts 0.5–2.0, so speeds above 2 are split into equal
/// doublings followed by the remainder (4x becomes `atempo=2,atempo=2`).
fn atempo_filter(speed: f64) -> Option<String> {
    if !speed.is_finite() || speed == 1.0 {
        return None;
    }
    let mut remaining = speed;
    let mut stages = Vec::new();
    while remaining > 2.0 {
        stages.push(2.0);
        remaining /= 2.0;
    }
    stages.push(remaining);
    Some(
        stages
            .into_iter()
            .map(|stage| format!("atempo={stage}"))
            .collect::<Vec<_>>()
            .join(","),
    )
}

/// Build the audio filter chain for `format` and `speed`.
///
/// Video containers with sound append `apad` so `-shortest` always stops on the
/// video stream rather than clipping trailing frames when `atempo` rounds short.
/// Audio-only formats omit `apad` because they have no `-shortest` stop bound.
fn audio_filter(format: RecordingFormat, speed: f64) -> Option<String> {
    if !format.has_audio() {
        return None;
    }
    let atempo = atempo_filter(speed);
    if format.audio_only() {
        atempo
    } else {
        Some(match atempo {
            Some(chain) => format!("{chain},apad"),
            None => "apad".to_owned(),
        })
    }
}

/// Pick a power-of-two multiple of `fps` at or above 10 kHz so MP4 and MOV
/// frame durations are exact integers without triggering QuickTime high-timebase
/// warnings.
fn video_track_timescale(fps: u32) -> u32 {
    let mut timescale = fps.max(1);
    while timescale < 10_000 {
        timescale = timescale.saturating_mul(2);
    }
    timescale
}

/// Read the trailing bytes of an FFmpeg stderr log without loading the full
/// file into memory or splitting a multibyte UTF-8 sequence at the cut point.
fn read_log_tail(path: &Path) -> String {
    let Ok(mut file) = fs::File::open(path) else {
        return String::new();
    };
    let Ok(metadata) = file.metadata() else {
        return String::new();
    };
    let len = metadata.len();
    let start = len.saturating_sub(MAX_LOG_TAIL_BYTES as u64);
    let truncated = start > 0;
    if truncated && file.seek(SeekFrom::Start(start)).is_err() {
        return String::new();
    }
    let mut bytes = Vec::with_capacity(len.saturating_sub(start) as usize);
    if file
        .take(MAX_LOG_TAIL_BYTES as u64)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return String::new();
    }
    let slice = if truncated {
        let first_start = bytes
            .iter()
            .position(|&byte| (byte & 0b1100_0000) != 0b1000_0000)
            .unwrap_or(bytes.len());
        &bytes[first_start..]
    } else {
        &bytes
    };
    String::from_utf8_lossy(slice).into_owned()
}

/// Reject an empty encoder or remux artifact before publishing over the target.
fn ensure_non_empty_file(path: &Path) -> Result<()> {
    if fs::metadata(path).map_err(err)?.len() == 0 {
        return Err("recording_encoder_failed:empty_output".into());
    }
    Ok(())
}

/// Add a bounded VBR profile with a 2x peak target and a 4x VBV buffer.
fn append_bounded_vbr(command: &mut Command, bitrate: u32) {
    let target = format!("{bitrate}M");
    let maxrate = format!("{}M", bitrate.saturating_mul(2));
    let bufsize = format!("{}M", bitrate.saturating_mul(4));
    command.args([
        "-b:v",
        target.as_str(),
        "-maxrate",
        maxrate.as_str(),
        "-bufsize",
        bufsize.as_str(),
    ]);
}

/// Append the selected video rate-control profile to an encoder command.
fn append_video_rate_control(command: &mut Command, bitrate: u32, rate_control: VideoRateControl) {
    match rate_control {
        VideoRateControl::Standard => {
            let target = format!("{bitrate}M");
            command.args(["-b:v", target.as_str()]);
        }
        VideoRateControl::Vbr2 => append_bounded_vbr(command, bitrate),
    }
}

/// Build the fixed encoder command shared by the host and its format regression tests.
fn encoder_command(
    encoder: &Path,
    audio: Option<&Path>,
    output: &Path,
    video_input: VideoInput,
    format: RecordingFormat,
    fps: u32,
    bitrate: u32,
    rate_control: VideoRateControl,
    speed: f64,
) -> Command {
    let mut command = Command::new(encoder);
    command.args(["-hide_banner", "-loglevel", "error", "-y"]);
    if !format.audio_only() {
        match video_input {
            // The platform encoder already produced Annex B H.264. Synthesize
            // exact monotonic packet timestamps on the input stream so FFmpeg's
            // scheduler, `-shortest`, and live fragment flushing work without
            // decoding and re-encoding every frame.
            VideoInput::H264 => {
                let fps_text = fps.to_string();
                let setts = format!("setts=dts=N/{fps}/TB:pts=N/{fps}/TB:duration=1/{fps}/TB");
                command.args([
                    "-analyzeduration",
                    "0",
                    "-fpsprobesize",
                    "0",
                    "-f",
                    "h264",
                    "-framerate",
                    &fps_text,
                    "-bsf:v",
                    &setts,
                    "-i",
                    "pipe:0",
                ]);
            }
            VideoInput::Png => {
                command.args([
                    // Keep image2pipe from buffering a probe window before the
                    // first frame is written.
                    "-probesize",
                    "32",
                    "-analyzeduration",
                    "0",
                    "-fpsprobesize",
                    "0",
                    "-f",
                    "image2pipe",
                    "-framerate",
                    &fps.to_string(),
                    "-vcodec",
                    "png",
                    "-i",
                    "pipe:0",
                ]);
            }
        }
    }
    if format.has_audio() {
        let audio = audio.expect("audio staging path required when format has audio");
        command
            .args(["-f", "f32le", "-ar", "48000", "-ac", "2", "-i"])
            .arg(audio);
    }
    if format.audio_only() {
        command.args(["-map", "0:a:0"]);
    } else {
        if format.has_audio() {
            command.args(["-map", "0:v:0", "-map", "1:a:0"]);
        } else {
            command.args(["-map", "0:v:0"]);
        }
        if format.copies_h264() {
            match video_input {
                VideoInput::H264 => {
                    command.args(["-c:v", "copy"]);
                }
                VideoInput::Png => {
                    command.args([
                        "-c:v",
                        "libx264",
                        "-preset",
                        "veryfast",
                        "-tune",
                        "zerolatency",
                        "-g",
                        &fps.to_string(),
                        "-keyint_min",
                        &fps.to_string(),
                        "-sc_threshold",
                        "0",
                        "-pix_fmt",
                        "yuv420p",
                    ]);
                    append_video_rate_control(&mut command, bitrate, rate_control);
                }
            }
        } else {
            match format {
                RecordingFormat::Webm => {
                    command.args([
                        "-c:v",
                        "libvpx-vp9",
                        "-g",
                        &fps.to_string(),
                        "-row-mt",
                        "1",
                        "-deadline",
                        "good",
                        "-cpu-used",
                        "4",
                        "-pix_fmt",
                        "yuv420p",
                    ]);
                    append_video_rate_control(&mut command, bitrate, rate_control);
                }
                RecordingFormat::Gif => {
                    command.args([
                        "-vf",
                        "split[s0][s1];[s0]palettegen=stats_mode=single[p];[s1][p]paletteuse=new=1",
                    ]);
                }
                RecordingFormat::Apng => {
                    command.args(["-c:v", "apng", "-plays", "0"]);
                }
                RecordingFormat::Webp => {
                    command.args(["-c:v", "libwebp_anim", "-quality", "80", "-loop", "0"]);
                }
                _ => unreachable!(),
            }
        }
    }
    if format.has_audio() {
        if let Some(filter) = audio_filter(format, speed) {
            command.args(["-filter:a", &filter]);
        }
        if !format.audio_only() {
            // Pair `apad` with `-shortest` so the output stops cleanly at the
            // exact end of the video stream even when `atempo` rounds slightly
            // shorter or AAC priming pads slightly longer.
            command.args(["-shortest"]);
        }
    }
    match format {
        RecordingFormat::Mp4 | RecordingFormat::Mkv | RecordingFormat::Mov => {
            command.args(["-c:a", "aac", "-b:a", "128k"]);
        }
        RecordingFormat::Webm => {
            command.args(["-c:a", "libopus", "-b:a", "160k"]);
        }
        RecordingFormat::Gif | RecordingFormat::Apng | RecordingFormat::Webp => {
            command.args(["-an"]);
        }
        RecordingFormat::Mp3 => {
            command.args(["-c:a", "libmp3lame", "-b:a", "192k"]);
        }
        RecordingFormat::Flac => {
            command.args(["-c:a", "flac"]);
        }
        RecordingFormat::Wav => {
            command.args(["-c:a", "pcm_s16le"]);
        }
        RecordingFormat::Ogg => {
            command.args(["-c:a", "libvorbis", "-q:a", "5"]);
        }
    }
    match format {
        RecordingFormat::Mp4 | RecordingFormat::Mov => {
            let timescale = video_track_timescale(fps).to_string();
            command.args([
                "-video_track_timescale",
                &timescale,
                "-movflags",
                "+empty_moov+delay_moov+default_base_moof+frag_keyframe",
                "-flush_packets",
                "1",
                "-f",
                format.extension(),
            ]);
        }
        RecordingFormat::Mkv => {
            command.args(["-flush_packets", "1", "-f", "matroska"]);
        }
        RecordingFormat::Webm => {
            command.args(["-flush_packets", "1", "-f", "webm"]);
        }
        RecordingFormat::Gif => {
            command.args(["-loop", "0", "-f", "gif"]);
        }
        RecordingFormat::Apng => {
            command.args(["-f", "apng"]);
        }
        RecordingFormat::Webp => {
            command.args(["-f", "webp"]);
        }
        RecordingFormat::Mp3 => {
            command.args(["-f", "mp3"]);
        }
        RecordingFormat::Flac => {
            command.args(["-f", "flac"]);
        }
        RecordingFormat::Wav => {
            command.args(["-f", "wav"]);
        }
        RecordingFormat::Ogg => {
            command.args(["-f", "ogg"]);
        }
    }
    command.arg(output);
    command
}

/// Build the lossless stream-copy command that converts a finished fragmented
/// MP4 or MOV preview file into a standard faststart container for publication.
fn remux_command(
    encoder: &Path,
    input: &Path,
    output: &Path,
    format: RecordingFormat,
    fps: u32,
) -> Command {
    let mut command = Command::new(encoder);
    let timescale = video_track_timescale(fps).to_string();
    command
        .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
        .arg(input)
        .args([
            "-map",
            "0:v:0",
            "-map",
            "0:a:0",
            "-c",
            "copy",
            "-video_track_timescale",
            &timescale,
            "-movflags",
            "+faststart",
            "-f",
            format.extension(),
        ])
        .arg(output);
    command
}

/// Launch the fixed encoder command. It never invokes a shell.
#[tauri::command]
pub async fn recording_start(host: State<'_, RecordingHost>, id: String) -> Result<()> {
    let entry = session(&host, &id)?;
    tauri::async_runtime::spawn_blocking(move || {
        check_active(&entry)?;
        let mut audio = entry.audio.lock().map_err(err)?;
        let audio_path = if entry.format.has_audio() {
            let file = audio.as_mut().ok_or("recording_audio_closed")?;
            if *entry.audio_bytes.lock().map_err(err)? != entry.expected_audio_bytes {
                return Err("recording_incomplete_audio".into());
            }
            file.flush().map_err(err)?;
            Some(file.path())
        } else {
            None
        };
        let output = entry.output.lock().map_err(err)?;
        let output_path = output.as_ref().ok_or("recording_output_closed")?.path();
        let mut child = entry.child.lock().map_err(err)?;
        check_active(&entry)?;
        if child.is_some() {
            return Err("recording_already_started".into());
        }
        let mut command = encoder_command(
            &entry.encoder,
            audio_path,
            output_path,
            entry.video_input,
            entry.format,
            entry.fps,
            entry.video_bitrate,
            entry.rate_control,
            entry.speed,
        );
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::from(entry.log.reopen().map_err(err)?));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut process = command
            .spawn()
            .map_err(|error| format!("recording_encoder_start:{error}"))?;
        *entry.input.lock().map_err(err)? = process.stdin.take();
        *child = Some(process);
        // Keep the staging temp files alive until encoding finishes.
        Ok(())
    })
    .await
    .map_err(err)?
}

/// Write one PNG frame or one H.264 Annex B access unit in frame order.
#[tauri::command]
pub async fn recording_frame(host: State<'_, RecordingHost>, request: Request<'_>) -> Result<()> {
    let (id, bytes) = packet(request.body())?;
    let entry = session(&host, &id)?;
    tauri::async_runtime::spawn_blocking(move || {
        check_active(&entry)?;
        if entry.format.audio_only() {
            return Err("recording_invalid_frame".into());
        }
        let mut state = entry.frame_state.lock().map_err(err)?;
        let next_state = match entry.video_input {
            VideoInput::Png => {
                if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                    return Err("recording_invalid_frame".into());
                }
                if state.frames >= entry.frame_count {
                    return Err("recording_too_many_frames".into());
                }
                FrameState {
                    frames: state.frames + 1,
                    ..*state
                }
            }
            VideoInput::H264 => next_h264_frame_state(&state, entry.frame_count, &bytes)?,
        };
        let mut input = entry.input.lock().map_err(err)?;
        let pipe = input.as_mut().ok_or("recording_not_started")?;
        if let Err(write_error) = pipe.write_all(&bytes) {
            drop(input);
            if entry.cancelled.load(Ordering::SeqCst) {
                return Err("recording_cancelled".into());
            }
            if let Ok(mut guard) = entry.child.lock() {
                if let Some(child) = guard.as_mut() {
                    if let Ok(Some(status)) = child.try_wait() {
                        if !status.success() {
                            return Err(format!(
                                "recording_encoder_failed:{}",
                                read_log_tail(entry.log.path())
                            ));
                        }
                    }
                }
            }
            let tail = read_log_tail(entry.log.path());
            if !tail.trim().is_empty() {
                return Err(format!("recording_encoder_failed:{tail}"));
            }
            return Err(err(write_error));
        }
        *state = next_state;
        Ok(())
    })
    .await
    .map_err(err)?
}

/// Stop a session; terminating and reaping the active encoder or remux process
/// unblocks pending frame writes and releases staging handles before returning.
#[tauri::command]
pub async fn recording_cancel(host: State<'_, RecordingHost>, id: String) -> Result<()> {
    let entry = host.sessions.lock().map_err(err)?.remove(&id);
    if let Some(entry) = entry {
        tauri::async_runtime::spawn_blocking(move || {
            // Flag cancellation and reap the active child before synchronizing
            // on publication so an in-flight encode or remux aborts immediately.
            stop_session(&entry);
            let _publish = entry
                .publish
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        })
        .await
        .map_err(err)?;
    }
    Ok(())
}

/// Publish without requiring a viewer of the partial file to close its handle.
fn publish_output(output: NamedTempFile, target: &Path, baseline: Option<[u8; 32]>) -> Result<()> {
    let result = if baseline.is_some() {
        output.persist(target)
    } else {
        output.persist_noclobber(target)
    };
    match result {
        Ok(_) => Ok(()),
        Err(failure) => {
            if failure.error.kind() == std::io::ErrorKind::AlreadyExists {
                return Err("recording_destination_changed".into());
            }
            // When Windows refuses the rename because a reader holds the partial
            // file open, copy to a second same-volume staging file and publish that.
            #[cfg(windows)]
            if matches!(failure.error.raw_os_error(), Some(5 | 32 | 33)) {
                let parent = target.parent().ok_or("recording_invalid_destination")?;
                let extension = target
                    .extension()
                    .and_then(|value| value.to_str())
                    .map(|value| format!(".{value}"))
                    .unwrap_or_default();
                let copy = Builder::new()
                    .prefix(".redux-final-")
                    .suffix(&extension)
                    .tempfile_in(parent)
                    .map_err(err)?;
                fs::copy(failure.file.path(), copy.path()).map_err(err)?;
                if destination_hash(target)? != baseline {
                    return Err("recording_destination_changed".into());
                }
                return if baseline.is_some() {
                    copy.persist(target).map(|_| ()).map_err(err)
                } else {
                    copy.persist_noclobber(target).map(|_| ()).map_err(|error| {
                        if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                            "recording_destination_changed".to_owned()
                        } else {
                            err(error)
                        }
                    })
                };
            }
            Err(err(failure))
        }
    }
}

/// Poll the active FFmpeg child process until it exits or the session cancels.
fn wait_for_child(entry: &Session, log_path: &Path) -> Result<()> {
    loop {
        check_active(entry)?;
        let status = {
            let mut guard = entry.child.lock().map_err(err)?;
            check_active(entry)?;
            let status = guard
                .as_mut()
                .ok_or("recording_not_started")?
                .try_wait()
                .map_err(err)?;
            if status.is_some() {
                *guard = None;
            }
            status
        };
        if let Some(status) = status {
            if !status.success() {
                return Err(format!(
                    "recording_encoder_failed:{}",
                    read_log_tail(log_path)
                ));
            }
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// Convert a finished fragmented MP4 or MOV preview file into a standard
/// faststart staging file on the target volume while remaining cancellable.
fn remux_to_faststart(entry: &Session, partial_path: &Path) -> Result<NamedTempFile> {
    let parent = entry
        .target
        .parent()
        .filter(|path| path.is_dir())
        .ok_or("recording_invalid_destination")?;
    let final_output = Builder::new()
        .prefix(".redux-final-")
        .suffix(&format!(".{}", entry.format.extension()))
        .tempfile_in(parent)
        .map_err(err)?;
    let remux_log = Builder::new()
        .prefix(".redux-remux-")
        .tempfile_in(parent)
        .map_err(err)?;
    let mut command = remux_command(
        &entry.encoder,
        partial_path,
        final_output.path(),
        entry.format,
        entry.fps,
    );
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(remux_log.reopen().map_err(err)?));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    {
        let mut child = entry.child.lock().map_err(err)?;
        check_active(entry)?;
        let process = command
            .spawn()
            .map_err(|error| format!("recording_encoder_start:{error}"))?;
        *child = Some(process);
    }
    wait_for_child(entry, remux_log.path())?;
    ensure_non_empty_file(final_output.path())?;
    Ok(final_output)
}

/// Removes a session from the host map when `recording_finish` exits along any
/// normal, error, panic, or cancellation path.
struct SessionGuard<'a> {
    host: &'a RecordingHost,
    id: String,
}

impl Drop for SessionGuard<'_> {
    fn drop(&mut self) {
        let removed = self
            .host
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(&self.id);
        drop(removed);
    }
}

/// Finish the stream and publish the output only after all frames encode successfully.
#[tauri::command]
pub async fn recording_finish(host: State<'_, RecordingHost>, id: String) -> Result<()> {
    let entry = session(&host, &id)?;
    let _guard = SessionGuard {
        host: host.inner(),
        id,
    };
    tauri::async_runtime::spawn_blocking(move || {
        check_active(&entry)?;
        let written = entry.frame_state.lock().map_err(err)?.frames;
        if !entry.format.audio_only() && written != entry.frame_count {
            return Err("recording_incomplete_frames".into());
        }
        if entry.format.has_audio()
            && *entry.audio_bytes.lock().map_err(err)? != entry.expected_audio_bytes
        {
            return Err("recording_incomplete_audio".into());
        }
        entry.input.lock().map_err(err)?.take();
        wait_for_child(&entry, entry.log.path())?;
        let partial_path = entry
            .output
            .lock()
            .map_err(err)?
            .as_ref()
            .ok_or("recording_output_closed")?
            .path()
            .to_path_buf();
        ensure_non_empty_file(&partial_path)?;

        let remuxed = if entry.format.needs_faststart_remux() {
            Some(remux_to_faststart(&entry, &partial_path)?)
        } else {
            None
        };

        let _publish = entry.publish.lock().map_err(err)?;
        check_active(&entry)?;
        let partial = entry
            .output
            .lock()
            .map_err(err)?
            .take()
            .ok_or("recording_output_closed")?;
        if destination_hash(&entry.target)? != entry.baseline {
            return Err("recording_destination_changed".into());
        }
        let final_file = match remuxed {
            Some(file) => file,
            None => partial,
        };
        publish_output(final_file, &entry.target, entry.baseline)?;
        Ok(())
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod destination_tests {
    use super::{recording_target, RecordingFormat};
    use std::{
        fs,
        path::{Path, PathBuf},
    };

    /// Temporary output directory that cleans itself up after a test.
    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("rpe-redux-recording-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn recording_target_accepts_a_matching_file_in_an_existing_directory() {
        let directory = TestDirectory::new();
        let selected = directory.path().join("capture.mp4");

        let target = recording_target(selected.to_str().unwrap(), RecordingFormat::Mp4).unwrap();

        assert_eq!(
            target,
            fs::canonicalize(directory.path())
                .unwrap()
                .join("capture.mp4")
        );
    }

    #[test]
    fn recording_target_rejects_a_wrong_extension_or_missing_directory() {
        let directory = TestDirectory::new();
        let wrong = directory.path().join("capture.mkv");
        assert_eq!(
            recording_target(wrong.to_str().unwrap(), RecordingFormat::Mp4).unwrap_err(),
            "recording_invalid_options"
        );
        let missing = directory.path().join("missing").join("capture.mp4");
        assert_eq!(
            recording_target(missing.to_str().unwrap(), RecordingFormat::Mp4).unwrap_err(),
            "recording_invalid_destination"
        );
    }

    #[test]
    fn recording_target_rejects_parent_and_device_names() {
        let directory = TestDirectory::new();
        let traversal = directory.path().join("..").join("capture.mp4");
        assert_eq!(
            recording_target(traversal.to_str().unwrap(), RecordingFormat::Mp4).unwrap_err(),
            "recording_invalid_destination"
        );
        let device = directory.path().join("CON.mp4");
        assert_eq!(
            recording_target(device.to_str().unwrap(), RecordingFormat::Mp4).unwrap_err(),
            "recording_invalid_destination"
        );
    }
}

#[cfg(test)]
mod streaming_tests {
    use super::*;
    use crate::app::bundled_tools::FFMPEG_FILE;
    use std::{thread, time::Instant};

    /// The staged encoder, or `None` when this build was made without the tool.
    ///
    /// A build that skips the release-resolved download has no encoder to exercise, so the
    /// encoder-backed tests report a skip instead of failing on a missing file.
    fn staged_encoder() -> Option<PathBuf> {
        let encoder = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources/ffmpeg")
            .join(FFMPEG_FILE);
        encoder.is_file().then_some(encoder)
    }

    /// A player can keep the partial file open without preventing final publication.
    #[cfg(windows)]
    #[test]
    fn publishes_when_a_viewer_holds_the_partial_file_open() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        for existing in [false, true] {
            let target = dir
                .path()
                .join(if existing { "replace.mp4" } else { "new.mp4" });
            if existing {
                fs::write(&target, b"original").unwrap();
            }
            let baseline = destination_hash(&target).unwrap();
            let mut partial = Builder::new()
                .suffix(".mp4")
                .tempfile_in(dir.path())
                .unwrap();
            partial.write_all(b"encoded video").unwrap();
            partial.flush().unwrap();
            let viewer = fs::OpenOptions::new()
                .read(true)
                .share_mode(1 | 2)
                .open(partial.path())
                .unwrap();
            publish_output(partial, &target, baseline).unwrap();
            assert_eq!(fs::read(&target).unwrap(), b"encoded video");
            drop(viewer);
        }
    }

    /// Suppress console windows when running test helper FFmpeg processes on Windows.
    #[cfg_attr(not(windows), allow(unused_variables))]
    fn hide_console(command: &mut Command) {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
    }

    /// Drain a child's piped stderr concurrently so verbose output cannot fill
    /// the OS pipe buffer and deadlock while the test writes frames to stdin.
    fn spawn_stderr_reader(child: &mut Child) -> thread::JoinHandle<Vec<u8>> {
        let mut stderr = child.stderr.take().expect("piped stderr");
        thread::spawn(move || {
            let mut buffer = Vec::new();
            let _ = stderr.read_to_end(&mut buffer);
            buffer
        })
    }

    /// Iterate direct child boxes inside an ISO-BMFF slice as `(fourcc, payload)`.
    fn iso_bmff_boxes(mut slice: &[u8]) -> Vec<([u8; 4], &[u8])> {
        let mut boxes = Vec::new();
        while slice.len() >= 8 {
            let size32 = u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]) as usize;
            let fourcc = [slice[4], slice[5], slice[6], slice[7]];
            let (header_len, total_len) = if size32 == 1 {
                if slice.len() < 16 {
                    break;
                }
                let size64 = u64::from_be_bytes([
                    slice[8], slice[9], slice[10], slice[11], slice[12], slice[13], slice[14],
                    slice[15],
                ]) as usize;
                (16, size64)
            } else if size32 == 0 {
                (8, slice.len())
            } else {
                (8, size32)
            };
            if total_len < header_len || total_len > slice.len() {
                break;
            }
            boxes.push((fourcc, &slice[header_len..total_len]));
            slice = &slice[total_len..];
        }
        boxes
    }

    /// Assert that an MP4 or MOV file uses a standard non-fragmented faststart layout:
    /// no top-level `moof`, `moov` placed before `mdat`, no `mvex` inside `moov`,
    /// and a nonzero duration in `mvhd`.
    fn assert_standard_faststart_container(bytes: &[u8]) {
        let top = iso_bmff_boxes(bytes);
        assert!(
            !top.iter().any(|(fourcc, _)| fourcc == b"moof"),
            "final container must not contain fragmented moof boxes"
        );
        let moov_index = top
            .iter()
            .position(|(fourcc, _)| fourcc == b"moov")
            .expect("final container must contain a top-level moov box");
        let mdat_index = top
            .iter()
            .position(|(fourcc, _)| fourcc == b"mdat")
            .expect("final container must contain a top-level mdat box");
        assert!(
            moov_index < mdat_index,
            "faststart container must place moov ({moov_index}) before mdat ({mdat_index})"
        );
        let moov_children = iso_bmff_boxes(top[moov_index].1);
        assert!(
            !moov_children.iter().any(|(fourcc, _)| fourcc == b"mvex"),
            "final container must not declare fragmented mvex metadata"
        );
        let mvhd = moov_children
            .iter()
            .find(|(fourcc, _)| fourcc == b"mvhd")
            .expect("moov must contain an mvhd box")
            .1;
        let duration = match mvhd.first().copied() {
            Some(0) => u32::from_be_bytes([mvhd[16], mvhd[17], mvhd[18], mvhd[19]]) as u64,
            Some(1) => u64::from_be_bytes([
                mvhd[24], mvhd[25], mvhd[26], mvhd[27], mvhd[28], mvhd[29], mvhd[30], mvhd[31],
            ]),
            other => panic!("unexpected mvhd version: {other:?}"),
        };
        assert!(
            duration > 0,
            "final container mvhd must report a nonzero duration"
        );
    }

    /// Decode both streams of an output file and verify exact video frame count
    /// plus non-empty audio PCM output.
    fn assert_decoded_video_and_audio(
        encoder: &Path,
        media: &Path,
        width: usize,
        height: usize,
        expected_frames: usize,
    ) {
        let mut video_decode = Command::new(encoder);
        video_decode.args(["-v", "error", "-i"]).arg(media).args([
            "-map", "0:v:0", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1",
        ]);
        hide_console(&mut video_decode);
        let video = video_decode.output().unwrap();
        assert!(
            video.status.success(),
            "video decode failed for {}: {}",
            media.display(),
            String::from_utf8_lossy(&video.stderr)
        );
        let frame_bytes = width * height;
        assert_eq!(
            video.stdout.len(),
            frame_bytes * expected_frames,
            "unexpected decoded video frame count for {}",
            media.display()
        );

        let mut audio_decode = Command::new(encoder);
        audio_decode
            .args(["-v", "error", "-i"])
            .arg(media)
            .args(["-map", "0:a:0", "-vn", "-f", "f32le", "pipe:1"]);
        hide_console(&mut audio_decode);
        let audio = audio_decode.output().unwrap();
        assert!(
            audio.status.success() && !audio.stdout.is_empty(),
            "audio decode failed or produced zero bytes for {}: {}",
            media.display(),
            String::from_utf8_lossy(&audio.stderr)
        );
    }

    /// Generate a short Annex B H.264 clip with one keyframe per second.
    fn generate_h264_stream(
        encoder: &Path,
        output: &Path,
        width: u32,
        height: u32,
        fps: u32,
        seconds: u32,
    ) -> Vec<u8> {
        let mut generator = Command::new(encoder);
        generator
            .args([
                "-v",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("testsrc=size={width}x{height}:rate={fps}"),
                "-t",
                &seconds.to_string(),
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-bf",
                "0",
                "-g",
                &fps.to_string(),
                "-keyint_min",
                &fps.to_string(),
                "-sc_threshold",
                "0",
                "-pix_fmt",
                "yuv420p",
                "-f",
                "h264",
            ])
            .arg(output);
        hide_console(&mut generator);
        let generated = generator.output().unwrap();
        assert!(
            generated.status.success(),
            "{}",
            String::from_utf8_lossy(&generated.stderr)
        );
        fs::read(output).unwrap()
    }

    /// Exercise the actual PNG encoder command before closing its input: the
    /// published fragments must decode at nonsequential timestamps while encoding continues.
    #[test]
    fn fragments_are_readable_and_seekable_before_encoder_finishes() {
        let Some(encoder) = staged_encoder() else {
            eprintln!("skipping: the bundled FFmpeg is not staged");
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("audio.raw");
        let output = dir.path().join("partial.mp4");
        // Write six seconds so FFmpeg 9.1's multithreaded PNG decode pipeline
        // flushes at least four 1-second fragments while stdin remains open.
        fs::write(&audio, vec![0u8; 48_000 * 8 * 6]).unwrap();
        let mut frames = Vec::new();
        for color in ["red", "green", "blue", "yellow", "magenta", "cyan"] {
            let mut generator = Command::new(&encoder);
            generator.args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                &format!("color={color}:s=64x64"),
                "-frames:v",
                "1",
                "-f",
                "image2pipe",
                "-vcodec",
                "png",
                "pipe:1",
            ]);
            hide_console(&mut generator);
            let frame = generator.output().unwrap();
            assert!(frame.status.success());
            frames.push(frame.stdout);
        }
        let mut command = encoder_command(
            &encoder,
            Some(audio.as_path()),
            &output,
            VideoInput::Png,
            RecordingFormat::Mp4,
            30,
            2,
            VideoRateControl::Standard,
            1.0,
        );
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        hide_console(&mut command);
        let mut child = command.spawn().unwrap();
        let stderr_reader = spawn_stderr_reader(&mut child);
        let mut input = child.stdin.take().unwrap();
        for frame in &frames {
            for _ in 0..30 {
                input.write_all(frame).unwrap();
            }
        }
        input.flush().unwrap();
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let bytes = fs::read(&output).unwrap_or_default();
            if bytes.windows(4).filter(|window| *window == b"moof").count() >= 4 {
                break;
            }
            if child.try_wait().unwrap().is_some() {
                drop(input);
                let stderr = stderr_reader.join().unwrap();
                panic!(
                    "encoder exited before input closed: {}",
                    String::from_utf8_lossy(&stderr)
                );
            }
            if Instant::now() >= deadline {
                drop(input);
                let _ = child.kill();
                let _ = child.wait();
                let stderr = stderr_reader.join().unwrap();
                panic!(
                    "fragments did not flush before input closed: {}",
                    String::from_utf8_lossy(&stderr)
                );
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(child.try_wait().unwrap().is_none());
        for (seek, channel) in [("2.2", 2), ("0.2", 0), ("1.5", 1)] {
            let mut decoder = Command::new(&encoder);
            decoder
                .args(["-v", "error", "-ss", seek, "-i"])
                .arg(&output)
                .args([
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ]);
            hide_console(&mut decoder);
            let result = decoder.output().unwrap();
            assert!(
                result.status.success()
                    && result.stdout.len() >= 3
                    && result.stdout[channel] > 70
                    && result.stdout[channel] > result.stdout[(channel + 1) % 3].saturating_add(30)
                    && result.stdout[channel] > result.stdout[(channel + 2) % 3].saturating_add(30),
                "seek {seek} failed: {}",
                String::from_utf8_lossy(&result.stderr)
            );
        }
        let mut audio_reader = Command::new(&encoder);
        audio_reader
            .args(["-v", "error", "-ss", "1.5", "-i"])
            .arg(&output)
            .args(["-vn", "-t", "0.1", "-f", "f32le", "pipe:1"]);
        hide_console(&mut audio_reader);
        let audio_sample = audio_reader.output().unwrap();
        assert!(
            audio_sample.status.success() && !audio_sample.stdout.is_empty(),
            "audio seek failed: {}",
            String::from_utf8_lossy(&audio_sample.stderr)
        );
        drop(input);
        let status = child.wait().unwrap();
        let stderr = stderr_reader.join().unwrap();
        assert!(status.success(), "{}", String::from_utf8_lossy(&stderr));
    }

    /// Exercise the H.264 stream-copy path before closing stdin: input-side
    /// timestamps must allow live fragment flushing and mid-encode video/audio seeks.
    #[test]
    fn h264_fragments_are_readable_and_seekable_before_encoder_finishes() {
        let Some(encoder) = staged_encoder() else {
            eprintln!("skipping: the bundled FFmpeg is not staged");
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let video = dir.path().join("video.h264");
        let audio = dir.path().join("audio.raw");
        let output = dir.path().join("partial-h264.mp4");
        fs::write(&audio, vec![0u8; 48_000 * 8 * 6]).unwrap();
        let chunks = generate_h264_stream(&encoder, &video, 64, 64, 30, 6);

        let mut command = encoder_command(
            &encoder,
            Some(audio.as_path()),
            &output,
            VideoInput::H264,
            RecordingFormat::Mp4,
            30,
            2,
            VideoRateControl::Standard,
            1.0,
        );
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        hide_console(&mut command);
        let mut child = command.spawn().unwrap();
        let stderr_reader = spawn_stderr_reader(&mut child);
        let mut input = child.stdin.take().unwrap();
        input.write_all(&chunks).unwrap();
        input.flush().unwrap();

        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let bytes = fs::read(&output).unwrap_or_default();
            if bytes.windows(4).filter(|window| *window == b"moof").count() >= 4 {
                break;
            }
            if child.try_wait().unwrap().is_some() {
                drop(input);
                let stderr = stderr_reader.join().unwrap();
                panic!(
                    "H.264 encoder exited before input closed: {}",
                    String::from_utf8_lossy(&stderr)
                );
            }
            if Instant::now() >= deadline {
                drop(input);
                let _ = child.kill();
                let _ = child.wait();
                let stderr = stderr_reader.join().unwrap();
                panic!(
                    "H.264 fragments did not flush before input closed: {}",
                    String::from_utf8_lossy(&stderr)
                );
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(child.try_wait().unwrap().is_none());

        for seek in ["2.2", "0.2", "1.5"] {
            let mut decoder = Command::new(&encoder);
            decoder
                .args(["-v", "error", "-ss", seek, "-i"])
                .arg(&output)
                .args([
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ]);
            hide_console(&mut decoder);
            let result = decoder.output().unwrap();
            assert!(
                result.status.success() && result.stdout.len() == 64 * 64 * 3,
                "H.264 video seek {seek} failed: {}",
                String::from_utf8_lossy(&result.stderr)
            );
        }
        let mut audio_reader = Command::new(&encoder);
        audio_reader
            .args(["-v", "error", "-ss", "1.5", "-i"])
            .arg(&output)
            .args(["-vn", "-t", "0.1", "-f", "f32le", "pipe:1"]);
        hide_console(&mut audio_reader);
        let audio_sample = audio_reader.output().unwrap();
        assert!(
            audio_sample.status.success() && !audio_sample.stdout.is_empty(),
            "H.264 audio seek failed: {}",
            String::from_utf8_lossy(&audio_sample.stderr)
        );
        drop(input);
        let status = child.wait().unwrap();
        let stderr = stderr_reader.join().unwrap();
        assert!(status.success(), "{}", String::from_utf8_lossy(&stderr));
    }

    /// Stage-1 streaming capture plus Stage-2 faststart remux produces standard
    /// playable MP4/MOV containers and intact MKV outputs with both video and audio.
    #[test]
    fn encoded_h264_stream_is_muxed_without_reencoding() {
        let Some(encoder) = staged_encoder() else {
            eprintln!("skipping: the bundled FFmpeg is not staged");
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let video = dir.path().join("video.h264");
        let audio_2s = dir.path().join("audio-2s.raw");
        let audio_4s = dir.path().join("audio-4s.raw");
        fs::write(&audio_2s, vec![0u8; 48_000 * 8 * 2]).unwrap();
        fs::write(&audio_4s, vec![0u8; 48_000 * 8 * 4]).unwrap();
        let chunks = generate_h264_stream(&encoder, &video, 64, 64, 30, 2);

        for (label, format, audio, speed) in [
            ("h264-mp4", RecordingFormat::Mp4, &audio_2s, 1.0),
            ("h264-mov", RecordingFormat::Mov, &audio_2s, 1.0),
            ("h264-mkv", RecordingFormat::Mkv, &audio_2s, 1.0),
            ("h264-mp4-speed2", RecordingFormat::Mp4, &audio_4s, 2.0),
        ] {
            let partial = dir
                .path()
                .join(format!("{label}-partial.{}", format.extension()));
            let mut command = encoder_command(
                &encoder,
                Some(audio.as_path()),
                &partial,
                VideoInput::H264,
                format,
                30,
                2,
                VideoRateControl::Standard,
                speed,
            );
            command
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::piped());
            hide_console(&mut command);
            let mut child = command.spawn().unwrap();
            let stderr_reader = spawn_stderr_reader(&mut child);
            child.stdin.take().unwrap().write_all(&chunks).unwrap();
            let status = child.wait().unwrap();
            let stderr = stderr_reader.join().unwrap();
            assert!(
                status.success(),
                "{label} stage 1 failed: {}",
                String::from_utf8_lossy(&stderr)
            );

            let final_path = if format.needs_faststart_remux() {
                let remuxed = dir
                    .path()
                    .join(format!("{label}-final.{}", format.extension()));
                let mut remux = remux_command(&encoder, &partial, &remuxed, format, 30);
                remux
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::piped());
                hide_console(&mut remux);
                let remux_out = remux.output().unwrap();
                assert!(
                    remux_out.status.success(),
                    "{label} stage 2 remux failed: {}",
                    String::from_utf8_lossy(&remux_out.stderr)
                );
                assert_standard_faststart_container(&fs::read(&remuxed).unwrap());
                remuxed
            } else {
                partial
            };
            assert_decoded_video_and_audio(&encoder, &final_path, 64, 64, 60);
        }
    }

    /// PNG fallback capture plus Stage-2 faststart remux produces a standard MP4
    /// with intact video frame count and audio track.
    #[test]
    fn png_mp4_capture_remuxes_to_standard_faststart_container() {
        let Some(encoder) = staged_encoder() else {
            eprintln!("skipping: the bundled FFmpeg is not staged");
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("audio.raw");
        let partial = dir.path().join("png-partial.mp4");
        let remuxed = dir.path().join("png-final.mp4");
        fs::write(&audio, vec![0u8; 48_000 * 8 * 2]).unwrap();

        let mut generator = Command::new(&encoder);
        generator.args([
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=blue:s=64x64",
            "-frames:v",
            "1",
            "-f",
            "image2pipe",
            "-vcodec",
            "png",
            "pipe:1",
        ]);
        hide_console(&mut generator);
        let frame = generator.output().unwrap();
        assert!(frame.status.success());

        let mut command = encoder_command(
            &encoder,
            Some(audio.as_path()),
            &partial,
            VideoInput::Png,
            RecordingFormat::Mp4,
            30,
            2,
            VideoRateControl::Standard,
            1.0,
        );
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        hide_console(&mut command);
        let mut child = command.spawn().unwrap();
        let stderr_reader = spawn_stderr_reader(&mut child);
        {
            let mut stdin = child.stdin.take().unwrap();
            for _ in 0..60 {
                stdin.write_all(&frame.stdout).unwrap();
            }
        }
        let stage1_status = child.wait().unwrap();
        let stage1_stderr = stderr_reader.join().unwrap();
        assert!(
            stage1_status.success(),
            "{}",
            String::from_utf8_lossy(&stage1_stderr)
        );

        let mut remux = remux_command(&encoder, &partial, &remuxed, RecordingFormat::Mp4, 30);
        remux
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        hide_console(&mut remux);
        let stage2 = remux.output().unwrap();
        assert!(
            stage2.status.success(),
            "{}",
            String::from_utf8_lossy(&stage2.stderr)
        );
        assert_standard_faststart_container(&fs::read(&remuxed).unwrap());
        assert_decoded_video_and_audio(&encoder, &remuxed, 64, 64, 60);
    }
}

#[cfg(test)]
mod format_tests {
    use super::*;

    /// Collect the fixed argument list so assertions do not depend on the shell.
    fn args(command: &Command) -> Vec<String> {
        command
            .get_args()
            .map(|argument| argument.to_string_lossy().into_owned())
            .collect()
    }

    /// True when `pair` appears as consecutive arguments.
    fn has_pair(args: &[String], first: &str, second: &str) -> bool {
        args.windows(2)
            .any(|pair| pair[0] == first && pair[1] == second)
    }

    #[test]
    fn mkv_moves_h264_and_aac_without_reencoding() {
        let command = encoder_command(
            Path::new("ffmpeg"),
            Some(Path::new("audio.raw")),
            Path::new("output.mkv"),
            VideoInput::H264,
            RecordingFormat::Mkv,
            60,
            12,
            VideoRateControl::Standard,
            1.0,
        );
        let args = args(&command);
        assert!(has_pair(&args, "-f", "h264"));
        assert!(has_pair(&args, "-framerate", "60"));
        assert!(has_pair(
            &args,
            "-bsf:v",
            "setts=dts=N/60/TB:pts=N/60/TB:duration=1/60/TB"
        ));
        assert!(has_pair(&args, "-c:v", "copy"));
        assert!(has_pair(&args, "-filter:a", "apad"));
        assert!(has_pair(&args, "-c:a", "aac"));
        assert!(has_pair(&args, "-b:a", "128k"));
        assert!(has_pair(&args, "-f", "matroska"));
        assert!(has_pair(&args, "-map", "0:v:0"));
        assert!(args.contains(&"-shortest".to_owned()));
        assert!(args.contains(&"output.mkv".to_owned()));
    }

    #[test]
    fn mp4_and_mov_stage1_use_delay_moov_and_integer_timescale() {
        for format in [RecordingFormat::Mp4, RecordingFormat::Mov] {
            let command = encoder_command(
                Path::new("ffmpeg"),
                Some(Path::new("audio.raw")),
                Path::new("partial.out"),
                VideoInput::H264,
                format,
                60,
                12,
                VideoRateControl::Standard,
                1.0,
            );
            let args = args(&command);
            assert!(has_pair(&args, "-c:a", "aac"));
            assert!(has_pair(&args, "-b:a", "128k"));
            assert!(has_pair(&args, "-video_track_timescale", "15360"));
            assert!(has_pair(
                &args,
                "-movflags",
                "+empty_moov+delay_moov+default_base_moof+frag_keyframe"
            ));
            let remux = remux_command(
                Path::new("ffmpeg"),
                Path::new("partial.out"),
                Path::new("final.out"),
                format,
                60,
            );
            let remux_args = args_of(&remux);
            assert!(has_pair(&remux_args, "-map", "0:v:0"));
            assert!(has_pair(&remux_args, "-map", "0:a:0"));
            assert!(has_pair(&remux_args, "-c", "copy"));
            assert!(has_pair(&remux_args, "-video_track_timescale", "15360"));
            assert!(has_pair(&remux_args, "-movflags", "+faststart"));
            assert!(has_pair(&remux_args, "-f", format.extension()));
        }
    }

    /// Alias so nested loops can inspect secondary `Command` values concisely.
    fn args_of(command: &Command) -> Vec<String> {
        args(command)
    }

    #[test]
    fn png_h264_fallback_uses_bounded_vbr() {
        let command = encoder_command(
            Path::new("ffmpeg"),
            Some(Path::new("audio.raw")),
            Path::new("output.mp4"),
            VideoInput::Png,
            RecordingFormat::Mp4,
            60,
            12,
            VideoRateControl::Vbr2,
            1.0,
        );
        let args = args(&command);
        assert!(has_pair(&args, "-c:v", "libx264"));
        assert!(has_pair(&args, "-b:v", "12M"));
        assert!(has_pair(&args, "-maxrate", "24M"));
        assert!(has_pair(&args, "-bufsize", "48M"));
    }

    #[test]
    fn png_h264_fallback_uses_standard_bitrate() {
        let command = encoder_command(
            Path::new("ffmpeg"),
            Some(Path::new("audio.raw")),
            Path::new("output.mp4"),
            VideoInput::Png,
            RecordingFormat::Mp4,
            60,
            12,
            VideoRateControl::Standard,
            1.0,
        );
        let args = args(&command);
        assert!(has_pair(&args, "-b:v", "12M"));
        assert!(!args.contains(&"-maxrate".to_owned()));
        assert!(!args.contains(&"-bufsize".to_owned()));
    }

    #[test]
    fn webm_reencodes_h264_to_vp9_and_opus() {
        let command = encoder_command(
            Path::new("ffmpeg"),
            Some(Path::new("audio.raw")),
            Path::new("output.webm"),
            VideoInput::H264,
            RecordingFormat::Webm,
            30,
            8,
            VideoRateControl::Vbr2,
            1.0,
        );
        let args = args(&command);
        assert!(has_pair(&args, "-c:v", "libvpx-vp9"));
        assert!(has_pair(&args, "-b:v", "8M"));
        assert!(has_pair(&args, "-maxrate", "16M"));
        assert!(has_pair(&args, "-bufsize", "32M"));
        assert!(has_pair(&args, "-c:a", "libopus"));
        assert!(has_pair(&args, "-f", "webm"));
        assert!(has_pair(&args, "-i", "pipe:0"));
        assert!(!args.contains(&"copy".to_owned()));
    }

    #[test]
    fn gif_uses_the_palette_filter_and_drops_audio() {
        let command = encoder_command(
            Path::new("ffmpeg"),
            None,
            Path::new("output.gif"),
            VideoInput::Png,
            RecordingFormat::Gif,
            30,
            8,
            VideoRateControl::Standard,
            1.0,
        );
        let args = args(&command);
        assert!(has_pair(
            &args,
            "-vf",
            "split[s0][s1];[s0]palettegen=stats_mode=single[p];[s1][p]paletteuse=new=1"
        ));
        assert!(has_pair(&args, "-map", "0:v:0"));
        assert!(!args.contains(&"1:a:0".to_owned()));
        assert!(!args.contains(&"f32le".to_owned()));
        assert!(args.contains(&"-an".to_owned()));
        assert!(has_pair(&args, "-f", "gif"));
        assert!(!args.contains(&"aac".to_owned()));
        assert!(!args.contains(&"-shortest".to_owned()));
    }

    #[test]
    fn speed_splits_atempo_into_supported_stages() {
        for (speed, filter) in [
            (1.0, "apad"),
            (2.0, "atempo=2,apad"),
            (4.0, "atempo=2,atempo=2,apad"),
            (0.5, "atempo=0.5,apad"),
            (1.25, "atempo=1.25,apad"),
        ] {
            let command = encoder_command(
                Path::new("ffmpeg"),
                Some(Path::new("audio.raw")),
                Path::new("output.mp4"),
                VideoInput::Png,
                RecordingFormat::Mp4,
                30,
                8,
                VideoRateControl::Standard,
                speed,
            );
            let args = args(&command);
            assert!(
                has_pair(&args, "-filter:a", filter),
                "{speed}x produced {args:?}"
            );
        }
        assert_eq!(atempo_filter(1.0), None);
    }

    #[test]
    fn animation_formats_skip_the_speed_filter() {
        for format in [
            RecordingFormat::Gif,
            RecordingFormat::Apng,
            RecordingFormat::Webp,
        ] {
            let command = encoder_command(
                Path::new("ffmpeg"),
                None,
                Path::new("output"),
                VideoInput::Png,
                format,
                30,
                8,
                VideoRateControl::Standard,
                4.0,
            );
            let args = args(&command);
            assert!(has_pair(&args, "-map", "0:v:0"), "{format:?}");
            assert!(!args.contains(&"1:a:0".to_owned()), "{format:?}");
            assert!(!args.contains(&"f32le".to_owned()), "{format:?}");
            assert!(!args.contains(&"-filter:a".to_owned()), "{format:?}");
            assert!(args.contains(&"-an".to_owned()), "{format:?}");
        }
    }

    #[test]
    fn audio_only_outputs_apply_atempo_without_apad() {
        let command = encoder_command(
            Path::new("ffmpeg"),
            Some(Path::new("audio.raw")),
            Path::new("output.mp3"),
            VideoInput::Png,
            RecordingFormat::Mp3,
            30,
            8,
            VideoRateControl::Standard,
            2.0,
        );
        let args = args(&command);
        assert!(has_pair(&args, "-filter:a", "atempo=2"));
        assert!(has_pair(&args, "-c:a", "libmp3lame"));
        assert!(!args.contains(&"-shortest".to_owned()));

        let unit_speed = encoder_command(
            Path::new("ffmpeg"),
            Some(Path::new("audio.raw")),
            Path::new("output.mp3"),
            VideoInput::Png,
            RecordingFormat::Mp3,
            30,
            8,
            VideoRateControl::Standard,
            1.0,
        );
        assert!(!args_of(&unit_speed).contains(&"-filter:a".to_owned()));
    }

    #[test]
    fn video_track_timescale_is_exact_multiple_within_safe_bounds() {
        for fps in 1..=240 {
            let ts = video_track_timescale(fps);
            assert_eq!(ts % fps, 0, "timescale {ts} not divisible by {fps}");
            assert!(
                (10_000..=20_000).contains(&ts),
                "timescale {ts} for {fps}fps outside [10_000, 20_000]"
            );
        }
    }

    #[test]
    fn h264_annex_b_validation_rejects_malformed_and_tracks_vcl_frames() {
        // Bare start code, invalid forbidden_zero_bit, RTP NAL type, and AVCC length prefix.
        assert_eq!(inspect_h264_annex_b(&[0, 0, 0, 1]), None);
        assert_eq!(inspect_h264_annex_b(&[0, 0, 0, 1, 0x85, 0x00]), None);
        assert_eq!(inspect_h264_annex_b(&[0, 0, 0, 1, 0x1c, 0x00]), None);
        assert_eq!(inspect_h264_annex_b(&[0, 0, 0, 5, 0x65, 0x88]), None);
        // Truncated SPS (< 4 bytes).
        assert_eq!(inspect_h264_annex_b(&[0, 0, 0, 1, 0x67, 0x64, 0x00]), None);

        let sps = [0, 0, 0, 1, 0x67, 0x64, 0x00, 0x2a];
        let pps = [0, 0, 0, 1, 0x68, 0xee];
        let idr = [0, 0, 0, 1, 0x65, 0x88, 0x84];
        let p_frame = [0, 0, 1, 0x41, 0x9a, 0x02];

        // First VCL frame without SPS/PPS must be rejected (catches AVCC pseudo start codes too).
        let empty = FrameState::default();
        assert_eq!(
            next_h264_frame_state(&empty, 2, &idr).unwrap_err(),
            "recording_invalid_frame"
        );
        let avcc_pseudo = [0, 0, 1, 0x40, 0x65, 0x88, 0x84];
        assert_eq!(
            next_h264_frame_state(&empty, 2, &avcc_pseudo).unwrap_err(),
            "recording_invalid_frame"
        );

        // Standalone SPS+PPS config chunk does not count as a VCL frame.
        let mut config_chunk = Vec::new();
        config_chunk.extend_from_slice(&sps);
        config_chunk.extend_from_slice(&pps);
        let after_cfg = next_h264_frame_state(&empty, 2, &config_chunk).unwrap();
        assert_eq!(after_cfg.frames, 0);
        assert_eq!(after_cfg.config_chunks, 1);
        assert!(after_cfg.seen_sps && after_cfg.seen_pps);

        // Subsequent IDR and P-frame bring VCL count to 2; repeated config chunk
        // before another keyframe is still allowed without masking a dropped frame.
        let after_idr = next_h264_frame_state(&after_cfg, 2, &idr).unwrap();
        assert_eq!(after_idr.frames, 1);
        let after_cfg2 = next_h264_frame_state(&after_idr, 2, &config_chunk).unwrap();
        assert_eq!(after_cfg2.frames, 1);
        let after_p = next_h264_frame_state(&after_cfg2, 2, &p_frame).unwrap();
        assert_eq!(after_p.frames, 2);
        assert_eq!(
            next_h264_frame_state(&after_p, 2, &p_frame).unwrap_err(),
            "recording_too_many_frames"
        );

        // Combined SPS+PPS+IDR in the first chunk (normalized frontend contract).
        let mut combined_first = Vec::new();
        combined_first.extend_from_slice(&sps);
        combined_first.extend_from_slice(&pps);
        combined_first.extend_from_slice(&idr);
        let after_combined = next_h264_frame_state(&empty, 1, &combined_first).unwrap();
        assert_eq!(after_combined.frames, 1);
        assert_eq!(after_combined.config_chunks, 0);
    }

    #[test]
    fn read_log_tail_preserves_late_fatal_diagnostics() {
        let dir = tempfile::tempdir().unwrap();
        let log_path = dir.path().join("ffmpeg.log");
        let mut content = vec![b'w'; MAX_LOG_TAIL_BYTES + 2048];
        content.extend_from_slice(b"Could not write header: Invalid argument");
        fs::write(&log_path, &content).unwrap();

        let tail = read_log_tail(&log_path);
        assert_eq!(tail.len(), MAX_LOG_TAIL_BYTES);
        assert!(tail.ends_with("Could not write header: Invalid argument"));

        // Truncation cutting inside a multibyte UTF-8 sequence must skip the
        // split leading continuation bytes rather than emitting replacement chars.
        let utf8_path = dir.path().join("ffmpeg-utf8.log");
        let unit = "错";
        assert_eq!(unit.len(), 3);
        let mut utf8_content = vec![b'a'; 1];
        while utf8_content.len() <= MAX_LOG_TAIL_BYTES + 16 {
            utf8_content.extend_from_slice(unit.as_bytes());
        }
        utf8_content.extend_from_slice(b"tail");
        fs::write(&utf8_path, &utf8_content).unwrap();

        let utf8_tail = read_log_tail(&utf8_path);
        assert!(utf8_tail.len() <= MAX_LOG_TAIL_BYTES);
        assert!(!utf8_tail.contains('\u{FFFD}'));
        assert!(utf8_tail.ends_with("tail"));
    }

    #[test]
    fn rejects_invalid_speed_and_audio_sample_count() {
        assert!(recording_options_valid(60, 12, 60, 1.0, 1, true));
        assert!(recording_options_valid(60, 12, 60, 0.5, 1, true));
        assert!(recording_options_valid(60, 12, 60, 4.0, 1, true));
        for speed in [0.49, 4.01, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(
                !recording_options_valid(60, 12, 60, speed, 1, true),
                "speed {speed} was accepted"
            );
        }
        assert!(!recording_options_valid(60, 12, 60, 1.0, 0, true));
        assert!(recording_options_valid(60, 12, 60, 1.0, 0, false));
    }

    #[test]
    fn audio_only_mp3_maps_no_video_stream() {
        let command = encoder_command(
            Path::new("ffmpeg"),
            Some(Path::new("audio.raw")),
            Path::new("output.mp3"),
            VideoInput::Png,
            RecordingFormat::Mp3,
            30,
            8,
            VideoRateControl::Standard,
            1.0,
        );
        let args = args(&command);
        assert!(has_pair(&args, "-map", "0:a:0"));
        assert!(!args.contains(&"0:v:0".to_owned()));
        assert!(!args.contains(&"pipe:0".to_owned()));
        assert!(has_pair(&args, "-c:a", "libmp3lame"));
        assert!(has_pair(&args, "-f", "mp3"));
    }

    #[test]
    fn format_identifiers_are_case_insensitive_and_match_extensions() {
        assert_eq!(
            RecordingFormat::parse("MP4").map(RecordingFormat::extension),
            Some("mp4")
        );
        assert_eq!(
            RecordingFormat::parse("WebM").map(RecordingFormat::extension),
            Some("webm")
        );
        assert_eq!(RecordingFormat::parse("av1"), None);
    }
}
