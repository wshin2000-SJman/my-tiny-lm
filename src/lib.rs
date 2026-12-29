//! My Tiny LM: 학습 과정을 들여다보기 위한 아주 작은 언어 모델.

pub mod common;
pub mod model;
#[cfg(target_arch = "wasm32")]
mod wasm;
