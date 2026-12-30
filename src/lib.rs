//! My Tiny LM: 학습 과정을 들여다보기 위한 아주 작은 언어 모델.

pub mod attention;
pub mod autodiff;
pub mod common;
pub mod mlp;
pub mod model;
pub mod verify;
#[cfg(target_arch = "wasm32")]
mod wasm;
pub mod workshop;
