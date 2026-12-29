//! JavaScript가 부르는 함수. 계산은 모두 `model`에 맡긴다.
//!
//! 숫자 하나는 바로 돌려주고, 여러 개는 `OUTPUT`에 써 둔 뒤 그 주소를 돌려준다.

use crate::common::{MAX_VOCAB, TextError};
use crate::model::Model;
use std::cell::RefCell;

/// `engine.js`의 MAX_TEXT(60)보다 커야 한다.
const INPUT_LEN: usize = 64;
const OUTPUT_LEN: usize = MAX_VOCAB * MAX_VOCAB;

struct State {
    model: Option<Model>,
    input: [u32; INPUT_LEN],
    output: [f64; OUTPUT_LEN],
}

thread_local! {
    static STATE: RefCell<State> = const {
        RefCell::new(State { model: None, input: [0; INPUT_LEN], output: [0.0; OUTPUT_LEN] })
    };
}

/// 글을 불러온 뒤에만 부른다. `engine.js`가 이 순서를 지킨다.
fn with_model<T>(f: impl FnOnce(&mut Model) -> T) -> T {
    STATE.with_borrow_mut(|s| f(s.model.as_mut().expect("load를 먼저 불러야 한다")))
}

fn write_out(values: impl IntoIterator<Item = f64>) -> *const f64 {
    STATE.with_borrow_mut(|s| {
        for (slot, value) in s.output.iter_mut().zip(values) {
            *slot = value;
        }
        s.output.as_ptr()
    })
}

/// 글의 코드포인트를 써 넣을 자리.
#[unsafe(no_mangle)]
pub extern "C" fn input_ptr() -> *mut u32 {
    STATE.with_borrow_mut(|s| s.input.as_mut_ptr())
}

/// 성공하면 글자 종류 수(양수), 실패하면 -(글자 종류 수) - 1. 실패하면 이전 모델을 남긴다.
#[unsafe(no_mangle)]
pub extern "C" fn load(len: usize, seed: u32) -> i32 {
    STATE.with_borrow_mut(|s| {
        let len = len.min(INPUT_LEN);
        let text: String = s.input[..len].iter().filter_map(|&c| char::from_u32(c)).collect();
        match Model::new(&text, seed) {
            Ok(model) => {
                let count = model.vocab().len() as i32;
                s.model = Some(model);
                count
            }
            Err(TextError::TooFew(n) | TextError::TooMany(n)) => -(n as i32) - 1,
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn vocab() -> *const f64 {
    write_out(with_model(|m| m.vocab().iter().map(|&c| f64::from(c as u32)).collect::<Vec<_>>()))
}

#[unsafe(no_mangle)]
pub extern "C" fn pair_count() -> usize {
    with_model(|m| m.pairs().len())
}

#[unsafe(no_mangle)]
pub extern "C" fn pair_from(pair: usize) -> usize {
    with_model(|m| m.pairs()[pair].0)
}

#[unsafe(no_mangle)]
pub extern "C" fn pair_to(pair: usize) -> usize {
    with_model(|m| m.pairs()[pair].1)
}

#[unsafe(no_mangle)]
pub extern "C" fn weights() -> *const f64 {
    write_out(with_model(|m| m.weights().to_vec()))
}

#[unsafe(no_mangle)]
pub extern "C" fn set_weight(row: usize, col: usize, value: f64) {
    with_model(|m| m.set_weight(row, col, value));
}

#[unsafe(no_mangle)]
pub extern "C" fn probs(row: usize) -> *const f64 {
    write_out(with_model(|m| m.probs(row)))
}

#[unsafe(no_mangle)]
pub extern "C" fn pair_grad(pair: usize) -> *const f64 {
    write_out(with_model(|m| m.pair_grad(pair)))
}

#[unsafe(no_mangle)]
pub extern "C" fn mean_grad() -> *const f64 {
    write_out(with_model(|m| m.mean_grad()))
}

#[unsafe(no_mangle)]
pub extern "C" fn pair_loss(pair: usize) -> f64 {
    with_model(|m| m.pair_loss(pair))
}

#[unsafe(no_mangle)]
pub extern "C" fn mean_loss() -> f64 {
    with_model(|m| m.mean_loss())
}

#[unsafe(no_mangle)]
pub extern "C" fn loss_floor() -> f64 {
    with_model(|m| m.loss_floor())
}

#[unsafe(no_mangle)]
pub extern "C" fn has_data(row: usize) -> bool {
    with_model(|m| m.has_data(row))
}

#[unsafe(no_mangle)]
pub extern "C" fn step_pair(pair: usize, lr: f64) {
    with_model(|m| m.step_pair(pair, lr));
}

#[unsafe(no_mangle)]
pub extern "C" fn step_all(lr: f64, times: u32) {
    with_model(|m| (0..times).for_each(|_| m.step_all(lr)));
}

/// 글자 번호를 `OUTPUT`에 쓰고 개수를 돌려준다. 읽을 주소는 `output_ptr`로 얻는다.
#[unsafe(no_mangle)]
pub extern "C" fn generate(start: usize, max_len: usize) -> usize {
    let ids = with_model(|m| m.generate(start, max_len.min(OUTPUT_LEN)));
    let len = ids.len();
    write_out(ids.into_iter().map(|id| id as f64));
    len
}

#[unsafe(no_mangle)]
pub extern "C" fn output_ptr() -> *const f64 {
    STATE.with_borrow(|s| s.output.as_ptr())
}
