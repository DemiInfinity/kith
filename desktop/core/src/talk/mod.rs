//! Calls with Pip (Talk): the call's small decisions, hands-free listening, the sound bits, and the
//! parts of Pip's Mac voice (Kokoro) that aren't the model run itself. No sound card or model here:
//! the app (app/src/features/talk.rs, app/src/services/) plays and records.

pub mod audio;
pub mod call;
pub mod kokoro;
pub mod session;
pub mod vad;
