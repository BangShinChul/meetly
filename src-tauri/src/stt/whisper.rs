use std::path::Path;
use std::sync::Arc;
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

use crate::audio::pipeline::{AudioWindow, SttProcessor};

/// Whisper.cpp STT adapter for real-time window processing
pub struct WhisperStt {
    ctx: Arc<WhisperContext>,
    language: String,
    initial_prompt: String,
}

impl WhisperStt {
    /// Create a new WhisperStt from a model file path.
    /// `language` should be "en", "ko", or "auto".
    /// `initial_prompt` biases transcription toward specific terminology
    /// (proper nouns, jargon). Pass an empty string to disable.
    pub fn new(
        model_path: &Path,
        language: &str,
        initial_prompt: &str,
    ) -> Result<Self, String> {
        let params = WhisperContextParameters::default();
        let ctx = WhisperContext::new_with_params(
            model_path.to_str().ok_or("Invalid model path")?,
            params,
        )
        .map_err(|e| format!("Failed to load whisper model: {e}"))?;

        Ok(Self {
            ctx: Arc::new(ctx),
            language: language.to_string(),
            initial_prompt: initial_prompt.to_string(),
        })
    }
}

/// Compute RMS (root-mean-square) of a PCM window in the [-1, 1] range.
/// Used as a cheap VAD: windows below -40 dBFS RMS are considered silence
/// and are NOT sent to whisper, because whisper hallucinates common phrases
/// (especially in Korean: "감사합니다", "두 번째 영상은 여기까지입니다")
/// when fed silence or low-signal noise.
pub(crate) fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum_sq: f32 = samples.iter().map(|s| s * s).sum();
    (sum_sq / samples.len() as f32).sqrt()
}

/// Voice-activity gate. Returns true if the audio window plausibly contains speech.
/// Threshold picked empirically: -40 dBFS RMS ≈ 0.01 linear.
/// A normal speaking voice at a laptop mic produces RMS 0.03–0.2.
/// Room noise / breathing / HVAC produces RMS < 0.005.
pub(crate) fn has_speech(samples: &[f32]) -> bool {
    rms(samples) >= 0.01
}

/// Conservative signal normalization for whisper. The previous 15x gain cap
/// was too aggressive: a quiet room with RMS ≈ 0.003 would get amplified to
/// RMS ≈ 0.045 — loud enough for whisper to "hear" phantom speech.
///
/// New policy:
/// - Target peak: 0.3 (leaves generous headroom)
/// - Max gain: **3x** (~10 dB) — boosts genuinely quiet speakers without
///   dredging up noise floor
/// - Noise gate: 0.015 linear (audio below this is silence — pass through
///   unmodified so whisper can correctly classify it as no_speech)
pub(crate) fn normalize_for_whisper(samples: &[f32]) -> Vec<f32> {
    let peak = samples.iter().map(|s| s.abs()).fold(0.0f32, f32::max);
    if peak < 0.015 {
        return samples.to_vec();
    }
    let target = 0.3f32;
    let gain = (target / peak).min(3.0);
    if gain <= 1.0 {
        return samples.to_vec();
    }
    samples.iter().map(|s| (s * gain).clamp(-1.0, 1.0)).collect()
}

impl SttProcessor for WhisperStt {
    fn process_window(&self, window: &AudioWindow) -> Result<String, String> {
        // VAD gate: skip silent windows entirely. This is the single most
        // effective defense against whisper hallucination. Before this gate,
        // a meeting with 10 minutes of silence would produce 120 "[감사합니다]"
        // phantom transcriptions.
        if !has_speech(&window.samples) {
            return Ok(String::new());
        }

        let mut state = self
            .ctx
            .create_state()
            .map_err(|e| format!("State error: {e}"))?;

        // Conservative signal-level boost only when genuinely needed.
        let normalized = normalize_for_whisper(&window.samples);

        let n_threads = std::thread::available_parallelism()
            .map(|n| (n.get() as i32).min(8).max(2))
            .unwrap_or(4);

        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 2 });
        params.set_language(Some(&self.language));
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_suppress_blank(true);
        params.set_single_segment(false);
        params.set_n_threads(n_threads);
        // Deterministic decoding reduces random hallucination.
        params.set_temperature(0.0);
        // Restored to whisper's original default. 0.3 (our earlier value) was
        // too permissive and caused silent windows to be transcribed as
        // hallucinated Korean YouTube end-screen phrases.
        params.set_no_speech_thold(0.6);
        // Don't let previous window tokens bias this window.
        params.set_no_context(true);
        // Inject user-authored domain vocabulary ("initial_prompt").
        // Especially useful for proper nouns and technical jargon.
        if !self.initial_prompt.is_empty() {
            params.set_initial_prompt(&self.initial_prompt);
        }

        state
            .full(params, &normalized)
            .map_err(|e| format!("Whisper decode error: {e}"))?;

        let num_segments = state.full_n_segments();
        let mut text = String::new();
        for i in 0..num_segments {
            if let Some(segment) = state.get_segment(i) {
                if let Ok(s) = segment.to_str() {
                    text.push_str(s);
                }
            }
        }

        Ok(clean_whisper_output(text.trim()))
    }
}

/// Top-level cleaner applied to every whisper output. Order matters:
///   1. Strip known meta tokens (`[BLANK_AUDIO]`, `[MUSIC]`, etc.) and
///      whole-segment bracket-wrapped outputs (whisper's "I'm unsure" marker).
///   2. Drop known hallucination phrases (Korean / English YouTube end-screen
///      phrases that whisper invents when confused).
///   3. Collapse whitespace and trim.
pub(crate) fn clean_whisper_output(raw: &str) -> String {
    let after_meta = strip_whisper_meta_tokens(raw);
    let after_halluc = drop_if_known_hallucination(&after_meta);
    after_halluc.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Keep the old name as the canonical meta-token stripper (used by
/// whisper_engine.rs 2-pass pipeline too).
///
/// Removes both specific meta patterns (`[speaking Korean]`, `[BLANK_AUDIO]`)
/// AND any segment whose entire content is wrapped in a single pair of
/// brackets or parens, because whisper only emits bracket-wrapped text for
/// its own meta-annotations. Real transcripts are never fully bracketed.
pub(crate) fn strip_whisper_meta_tokens(raw: &str) -> String {
    let trimmed = raw.trim();

    // Whole-segment bracket/paren wrap: strip entirely.
    // Covers whisper outputs like "[감사합니다]", "(thank you)".
    if (trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() > 2)
        || (trimmed.starts_with('(') && trimmed.ends_with(')') && trimmed.len() > 2)
    {
        let inner = &trimmed[1..trimmed.len() - 1];
        // Only strip if the brackets are NOT re-opened inside — i.e. the
        // whole thing is one bracketed unit.
        if !inner.contains('[') && !inner.contains(']')
            && !inner.contains('(') && !inner.contains(')')
        {
            return String::new();
        }
    }

    let mut out = String::with_capacity(raw.len());
    let mut depth_square = 0i32;
    let mut depth_paren = 0i32;
    let mut buffer: Vec<char> = Vec::new();

    for ch in raw.chars() {
        match ch {
            '[' => {
                depth_square += 1;
                buffer.push(ch);
            }
            ']' => {
                if depth_square > 0 {
                    depth_square -= 1;
                    buffer.push(ch);
                    if depth_square == 0 {
                        let segment: String = buffer.iter().collect();
                        if !is_meta_token(&segment) {
                            out.push_str(&segment);
                        }
                        buffer.clear();
                    }
                } else {
                    out.push(ch);
                }
            }
            '(' => {
                depth_paren += 1;
                buffer.push(ch);
            }
            ')' => {
                if depth_paren > 0 {
                    depth_paren -= 1;
                    buffer.push(ch);
                    if depth_paren == 0 {
                        let segment: String = buffer.iter().collect();
                        if !is_meta_token(&segment) {
                            out.push_str(&segment);
                        }
                        buffer.clear();
                    }
                } else {
                    out.push(ch);
                }
            }
            _ => {
                if depth_square > 0 || depth_paren > 0 {
                    buffer.push(ch);
                } else {
                    out.push(ch);
                }
            }
        }
    }
    out.extend(buffer.iter());
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_meta_token(s: &str) -> bool {
    let lower = s.to_lowercase();
    let patterns = [
        "speaking in foreign language",
        "speaking foreign language",
        "speaking in a foreign language",
        "speaking in ",
        "speaking ",
        "music",
        "applause",
        "laughter",
        "blank_audio",
        "blank audio",
        "silence",
        "inaudible",
        "background noise",
        "pause",
        "sighs",
        "coughs",
    ];
    patterns.iter().any(|p| lower.contains(p))
}

/// Discard outputs that match known whisper hallucination phrases.
///
/// Whisper was trained heavily on YouTube captions, so when given silence or
/// ambiguous noise it invents **specific YouTube channel outros** — not
/// generic greetings. This blocklist therefore only contains phrases that
/// a meeting participant would almost never say, even briefly:
///   - "두 번째 영상은 여기까지입니다" (YouTube mini-series outro)
///   - "구독과 좋아요 부탁드립니다" (creator call-to-action)
///   - "시청해주셔서 감사합니다" (full sentence — not just "감사합니다")
///   - "thanks for watching", "please subscribe", etc.
///
/// DO NOT add generic phrases here:
///   - ❌ "감사합니다" / "thank you" / "좋은 하루 보내세요" / "bye bye"
///     → These are absolutely normal in real meetings. VAD + bracket-strip
///       already handle the silence case. Blanket-dropping these destroys
///       valid transcripts where someone opens or closes a meeting.
///
/// Matching is whole-segment after normalization (punctuation/whitespace
/// removed, lowercased). Partial matches are never filtered here.
pub(crate) fn drop_if_known_hallucination(text: &str) -> String {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let normalized: String = trimmed
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(*c, '.' | ',' | '!' | '?' | '~'))
        .collect::<String>()
        .to_lowercase();

    // Only include phrases that are:
    //   1. Compound (more than one word / meaningfully long)
    //   2. Specific to YouTube content-creator idiom
    //   3. Extremely unlikely to appear alone as a full utterance in a
    //      business / personal / study meeting
    const HALLUCINATIONS: &[&str] = &[
        // Korean YouTube-specific outros (compound phrases only)
        "시청해주셔서감사합니다",
        "시청해주셔서감사드립니다",
        "구독과좋아요부탁드립니다",
        "구독과좋아요부탁드려요",
        "구독좋아요부탁드려요",
        "다음영상에서만나요",
        "두번째영상은여기까지입니다",
        "두번째요리는여기까지",
        "두번째요리",
        "두번째도착",
        "mbc뉴스",
        // English YouTube-creator outros
        "thanksforwatching",
        "thankyouforwatching",
        "pleasesubscribe",
        "subscribeandlike",
        "seeyouinthenextvideo",
        "seeyounexttime",
        "dontforgettolikeandsubscribe",
        "likeandsubscribe",
    ];

    if HALLUCINATIONS.iter().any(|h| &normalized == h) {
        return String::new();
    }
    trimmed.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_speaking_korean_placeholder() {
        assert_eq!(
            strip_whisper_meta_tokens("[speaking Korean] Hello [BLANK_AUDIO]"),
            "Hello"
        );
    }

    #[test]
    fn strips_paren_speaking_foreign() {
        assert_eq!(
            strip_whisper_meta_tokens("(speaking in foreign language) world"),
            "world"
        );
    }

    #[test]
    fn keeps_normal_brackets_and_parens_if_not_meta() {
        // A mixed sentence with brackets inside retains them.
        assert_eq!(
            strip_whisper_meta_tokens("Call me (maybe) tomorrow at [5pm]"),
            "Call me (maybe) tomorrow at [5pm]"
        );
    }

    #[test]
    fn strips_music_and_applause() {
        assert_eq!(
            strip_whisper_meta_tokens("[MUSIC] thank you [APPLAUSE]"),
            "thank you"
        );
    }

    #[test]
    fn strips_whole_bracket_wrapped_output() {
        // This was the user-reported bug: whisper emits "[감사합니다]"
        // wrapping a hallucinated phrase. Entire wrapped segment must go.
        assert_eq!(strip_whisper_meta_tokens("[감사합니다]"), "");
        assert_eq!(strip_whisper_meta_tokens("(두 번째 요리)"), "");
    }

    #[test]
    fn drops_youtube_specific_compound_phrases() {
        // YouTube-specific compound phrases: dropped.
        assert_eq!(
            drop_if_known_hallucination("시청해주셔서 감사합니다"),
            ""
        );
        assert_eq!(
            drop_if_known_hallucination("구독과 좋아요 부탁드립니다"),
            ""
        );
        assert_eq!(
            drop_if_known_hallucination("두 번째 영상은 여기까지입니다"),
            ""
        );
        assert_eq!(
            drop_if_known_hallucination("Thanks for watching!"),
            ""
        );
    }

    #[test]
    fn keeps_generic_greetings_and_thank_yous() {
        // These are things real meeting participants say. Must NOT be dropped.
        assert_eq!(drop_if_known_hallucination("감사합니다"), "감사합니다");
        assert_eq!(drop_if_known_hallucination("감사합니다."), "감사합니다.");
        assert_eq!(drop_if_known_hallucination("Thank you"), "Thank you");
        assert_eq!(
            drop_if_known_hallucination("좋은 하루 보내세요"),
            "좋은 하루 보내세요"
        );
        assert_eq!(drop_if_known_hallucination("Bye bye"), "Bye bye");
        assert_eq!(drop_if_known_hallucination("you"), "you");
    }

    #[test]
    fn keeps_meeting_sentences_with_thanks() {
        // When 감사합니다 is part of a longer utterance, it must stay intact
        // (it's only the EXACT-match case that's filtered).
        assert_eq!(
            drop_if_known_hallucination("오늘 회의 참석해주셔서 감사합니다"),
            "오늘 회의 참석해주셔서 감사합니다"
        );
        assert_eq!(
            drop_if_known_hallucination("Thank you for attending today's meeting"),
            "Thank you for attending today's meeting"
        );
    }

    #[test]
    fn clean_whisper_output_combines_defenses() {
        // Bracket-wrapped (whisper "unsure" marker) → stripped by meta filter.
        assert_eq!(clean_whisper_output("[MUSIC] 시청해주셔서 감사합니다"), "");
        // Bracket-wrapped generic greeting → still stripped (bracket is the signal).
        assert_eq!(clean_whisper_output("[감사합니다]"), "");
        // Plain generic greeting → preserved.
        assert_eq!(clean_whisper_output("감사합니다"), "감사합니다");
        // Normal sentence with meta-tag junk → cleaned, sentence kept.
        assert_eq!(
            clean_whisper_output("[BLANK_AUDIO] 오늘은   좋은 회의였습니다"),
            "오늘은 좋은 회의였습니다"
        );
    }

    #[test]
    fn rms_detects_silence() {
        let silence = vec![0.0f32; 16000];
        assert!(rms(&silence) < 0.001);
        assert!(!has_speech(&silence));
    }

    #[test]
    fn rms_detects_speech() {
        // 16kHz sine wave at ~0.2 amplitude = RMS ~0.14 — clearly speech-level.
        let speech: Vec<f32> = (0..16000)
            .map(|i| 0.2 * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / 16000.0).sin())
            .collect();
        assert!(rms(&speech) > 0.1);
        assert!(has_speech(&speech));
    }

    #[test]
    fn normalize_does_not_overboost_noise() {
        // Noise floor around 0.003 — below the 0.015 gate, returned unchanged.
        let quiet: Vec<f32> = (0..1000).map(|i| 0.003 * ((i as f32).sin())).collect();
        let out = normalize_for_whisper(&quiet);
        assert_eq!(out, quiet);
    }

    #[test]
    fn normalize_boosts_quiet_speech() {
        // Peak 0.05 → should be boosted by 3x (capped), giving peak 0.15.
        let samples: Vec<f32> = (0..1000)
            .map(|i| 0.05 * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / 16000.0).sin())
            .collect();
        let out = normalize_for_whisper(&samples);
        let out_peak = out.iter().map(|s| s.abs()).fold(0.0f32, f32::max);
        assert!(out_peak >= 0.10 && out_peak <= 0.20,
                "expected peak ~0.15 after 3x cap, got {out_peak}");
    }

    #[test]
    fn collapses_whitespace() {
        assert_eq!(
            strip_whisper_meta_tokens("[BLANK_AUDIO]   [speaking Korean]   hello   world  "),
            "hello world"
        );
    }
}
