//! JavaScript가 부르는 함수. 계산은 모두 `model`에 맡긴다.
//!
//! 숫자 하나는 바로 돌려주고, 여러 개는 `OUTPUT`에 써 둔 뒤 그 주소를 돌려준다.

use crate::attention::Attention;
use crate::autodiff::playground;
use crate::common::{Corpus, Net, TextError, softmax};
use crate::mlp::Mlp;
use crate::model::Model;
use crate::verify::{check_attention, check_bigram, check_mlp};
use std::cell::RefCell;

/// `engine.js`의 MAX_TEXT(60)보다 커야 한다.
const INPUT_LEN: usize = 64;

/// 같은 글을 배우는 1~3단계 모델.
struct Models {
    corpus: Corpus,
    bigram: Model,
    mlp: Mlp,
    attention: Attention,
}

struct State {
    models: Option<Models>,
    input: [u32; INPUT_LEN],
    numbers: [f64; INPUT_NUMBERS],
    output: Vec<f64>,
}

/// 4단계 놀이터에 넣는 입력의 최대 개수.
const INPUT_NUMBERS: usize = 8;

thread_local! {
    static STATE: RefCell<State> = const {
        RefCell::new(State {
            models: None,
            input: [0; INPUT_LEN],
            numbers: [0.0; INPUT_NUMBERS],
            output: Vec::new(),
        })
    };
}

/// 글을 불러온 뒤에만 부른다. `engine.js`가 이 순서를 지킨다.
fn with_models<T>(f: impl FnOnce(&mut Models) -> T) -> T {
    STATE.with_borrow_mut(|s| f(s.models.as_mut().expect("load를 먼저 불러야 한다")))
}

fn with_model<T>(f: impl FnOnce(&mut Model) -> T) -> T {
    with_models(|m| f(&mut m.bigram))
}

/// 단계 번호(2 또는 3)로 신경망이나 어텐션을 고른다.
fn with_net<T>(stage: usize, f: impl FnOnce(&mut dyn Net) -> T) -> T {
    with_models(|m| if stage == 2 { f(&mut m.mlp) } else { f(&mut m.attention) })
}

/// 결과를 `OUTPUT`에 쓰고 개수를 돌려준다. 주소는 `output_ptr`로 얻는다.
fn write_len(values: Vec<f64>) -> usize {
    STATE.with_borrow_mut(|s| {
        s.output = values;
        s.output.len()
    })
}

fn write_out(values: impl IntoIterator<Item = f64>) -> *const f64 {
    write_len(values.into_iter().collect());
    output_ptr()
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
        match Corpus::new(&text) {
            Ok(corpus) => {
                let count = corpus.vocab.len() as i32;
                s.models = Some(Models {
                    bigram: Model::from_corpus(&corpus, seed),
                    mlp: Mlp::new(&corpus, seed),
                    attention: Attention::new(&corpus, seed),
                    corpus,
                });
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
    let ids = with_model(|m| m.generate(start, max_len));
    write_len(ids.into_iter().map(|id| id as f64).collect())
}

#[unsafe(no_mangle)]
pub extern "C" fn output_ptr() -> *const f64 {
    STATE.with_borrow(|s| s.output.as_ptr())
}

/// 단계 하나의 모델만 새 난수로 되돌린다.
#[unsafe(no_mangle)]
pub extern "C" fn reset(stage: usize, seed: u32) {
    with_models(|m| match stage {
        1 => m.bigram = Model::from_corpus(&m.corpus, seed),
        2 => m.mlp = Mlp::new(&m.corpus, seed),
        _ => m.attention = Attention::new(&m.corpus, seed),
    });
}

// ---------- 2·3단계 ----------

#[unsafe(no_mangle)]
pub extern "C" fn net_params(stage: usize) -> usize {
    write_len(with_net(stage, |n| n.params().to_vec()))
}

#[unsafe(no_mangle)]
pub extern "C" fn net_loss(stage: usize) -> f64 {
    with_net(stage, |n| n.loss())
}

#[unsafe(no_mangle)]
pub extern "C" fn net_position_loss(stage: usize, pos: usize) -> f64 {
    with_net(stage, |n| n.position_loss(pos))
}

#[unsafe(no_mangle)]
pub extern "C" fn net_position_grad(stage: usize, pos: usize) -> usize {
    write_len(with_net(stage, |n| n.position_grad(pos)))
}

#[unsafe(no_mangle)]
pub extern "C" fn net_step_all(stage: usize, lr: f64, times: u32) {
    with_net(stage, |n| (0..times).for_each(|_| n.step_all(lr)));
}

#[unsafe(no_mangle)]
pub extern "C" fn net_step_one(stage: usize, pos: usize, lr: f64) {
    with_net(stage, |n| n.step_one(pos, lr));
}

#[unsafe(no_mangle)]
pub extern "C" fn net_generate(stage: usize, start: usize, max_len: usize) -> usize {
    let ids = with_net(stage, |n| n.generate(start, max_len));
    write_len(ids.into_iter().map(|id| id as f64).collect())
}

#[unsafe(no_mangle)]
pub extern "C" fn net_set_param(stage: usize, index: usize, value: f64) {
    with_net(stage, |n| n.params_mut()[index] = value);
}

#[unsafe(no_mangle)]
pub extern "C" fn attention_loss_without_mixing() -> f64 {
    with_models(|m| m.attention.loss_without_mixing())
}

/// 앞 3글자만 봐서는 넘을 수 없는 손실.
#[unsafe(no_mangle)]
pub extern "C" fn mlp_limit() -> f64 {
    with_models(|m| m.mlp.context_limit())
}

/// 한 위치의 계산 과정: 문맥 3 · x 6 · tanh에 넣을 합 8 · h 8 · 확률 V · 점수의 기울기 V · h의 기울기 8 · x의 기울기 6
#[unsafe(no_mangle)]
pub extern "C" fn mlp_inspect(pos: usize) -> usize {
    write_len(with_models(|m| {
        let f = m.mlp.forward(pos);
        let d = m.mlp.backward(pos, &f);
        let context: Vec<f64> = f.context.iter().map(|&id| id as f64).collect();
        [context, f.x, f.sums, f.h, softmax(&f.scores), d.scores, d.h, d.x].concat()
    }))
}

/// 한 위치의 계산 과정: 점수 pos+1 · 비율 pos+1 · 섞은 결과 8 · h 8 · 확률 V
#[unsafe(no_mangle)]
pub extern "C" fn attention_inspect(pos: usize) -> usize {
    write_len(with_models(|m| {
        let f = m.attention.forward(pos);
        [f.match_scores, f.ratios, f.mixed, f.h, softmax(&f.scores)].concat()
    }))
}

/// 모든 위치의 어텐션 비율(T×T).
#[unsafe(no_mangle)]
pub extern "C" fn attention_ratios() -> usize {
    write_len(with_models(|m| m.attention.ratios()))
}

// ---------- 4단계 ----------

/// 놀이터에 넣을 입력을 쓰는 자리.
#[unsafe(no_mangle)]
pub extern "C" fn numbers_ptr() -> *mut f64 {
    STATE.with_borrow_mut(|s| s.numbers.as_mut_ptr())
}

/// 노드마다 [연산, a, b, 값, 기울기, ∂/∂a, ∂/∂b] 7개씩.
#[unsafe(no_mangle)]
pub extern "C" fn graph(kind: usize, inputs: usize) -> usize {
    let numbers = STATE.with_borrow(|s| s.numbers);
    let tape = playground(kind, &numbers[..inputs.min(INPUT_NUMBERS)]);
    let grad = tape.backward(tape.nodes.len() - 1);
    let rows = tape.nodes.iter().enumerate().flat_map(|(v, n)| {
        let (da, db) = tape.local(v);
        [f64::from(n.op as u8), n.a as f64, n.b as f64, n.value, grad[v], da, db]
    });
    write_len(rows.collect())
}

/// 손으로 유도한 기울기와 자동 미분기를 견준다: [파라미터 수, 노드 수, 가장 큰 차이]
#[unsafe(no_mangle)]
pub extern "C" fn verify(stage: usize) -> usize {
    let r = with_models(|m| match stage {
        1 => check_bigram(&m.bigram),
        2 => check_mlp(&m.mlp),
        _ => check_attention(&m.attention),
    });
    write_len(vec![r.params as f64, r.nodes as f64, r.max_gap])
}
