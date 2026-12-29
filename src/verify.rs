//! 손으로 유도한 1~3단계의 기울기를 자동 미분기로 검산한다.
//!
//! 여기서는 앞으로 가는 계산만 적는다. 기울기 식은 하나도 쓰지 않는다.

use crate::attention::{self, Attention, DIM};
use crate::autodiff::{Tape, Var};
use crate::common::{Net, max_of};
use crate::mlp::{self, EMBED, Mlp};
use crate::model::Model;

pub struct Report {
    pub params: usize,
    pub nodes: usize,
    /// 두 방법으로 구한 기울기의 가장 큰 차이
    pub max_gap: f64,
}

pub fn check_bigram(model: &Model) -> Report {
    let v = model.vocab().len();
    let mut t = Tape::default();
    let w = t.leaves(model.weights());
    let losses: Vec<Var> =
        model.pairs().iter().map(|&(a, b)| cross_entropy(&mut t, &w[a * v..(a + 1) * v], b)).collect();
    compare(t, losses, &model.mean_grad())
}

pub fn check_mlp(net: &Mlp) -> Report {
    let l = mlp::layout(net.corpus().vocab.len());
    let mut t = Tape::default();
    let p = t.leaves(net.params());
    let losses: Vec<Var> = (0..net.positions())
        .map(|pos| {
            let x: Vec<Var> = net
                .forward(pos)
                .context
                .iter()
                .flat_map(|id| p[l.embed.clone()][id * EMBED..(id + 1) * EMBED].to_vec())
                .collect();
            let sums = affine(&mut t, &p[l.hidden.clone()], &p[l.hidden_bias.clone()], &x);
            let h: Vec<Var> = sums.into_iter().map(|s| t.tanh(s)).collect();
            let scores = affine(&mut t, &p[l.out.clone()], &p[l.out_bias.clone()], &h);
            cross_entropy(&mut t, &scores, net.corpus().ids[pos + 1])
        })
        .collect();
    compare(t, losses, &net.grad())
}

pub fn check_attention(net: &Attention) -> Report {
    let ids = &net.corpus().ids;
    let l = attention::layout(net.corpus().vocab.len(), net.positions());
    let mut t = Tape::default();
    let p = t.leaves(net.params());
    let embed = |id: usize| &p[l.embed.clone()][id * DIM..(id + 1) * DIM];
    let mut keys = Vec::new();
    let mut values = Vec::new();
    let mut losses = Vec::new();
    for pos in 0..net.positions() {
        let place = &p[l.place.clone()][pos * DIM..(pos + 1) * DIM];
        let placed: Vec<Var> = embed(ids[pos]).iter().zip(place).map(|(&e, &q)| t.add(e, q)).collect();
        let query = mat_vec(&mut t, &p[l.query.clone()], &placed);
        keys.push(mat_vec(&mut t, &p[l.key.clone()], &placed));
        values.push(mat_vec(&mut t, &p[l.value.clone()], embed(ids[pos])));
        let shrink = t.leaf(1.0 / (DIM as f64).sqrt());
        let matches: Vec<Var> = keys
            .iter()
            .map(|k| {
                let s = dot(&mut t, &query, k);
                t.mul(s, shrink)
            })
            .collect();
        let exp = shifted_exp(&mut t, &matches);
        let total = t.sum(&exp);
        let ratios: Vec<Var> = exp.iter().map(|&e| t.div(e, total)).collect();
        let h: Vec<Var> = (0..DIM)
            .map(|d| {
                let column: Vec<Var> = values.iter().map(|v| v[d]).collect();
                let mixed = dot(&mut t, &ratios, &column);
                t.add(embed(ids[pos])[d], mixed)
            })
            .collect();
        let scores = affine(&mut t, &p[l.out.clone()], &p[l.out_bias.clone()], &h);
        losses.push(cross_entropy(&mut t, &scores, ids[pos + 1]));
    }
    compare(t, losses, &net.grad())
}

/// 손실들의 평균을 내고 거꾸로 훑은 뒤, 손으로 유도한 기울기와 견준다. 파라미터는 테이프 맨 앞에 있다.
fn compare(mut t: Tape, losses: Vec<Var>, by_hand: &[f64]) -> Report {
    let total = t.sum(&losses);
    let count = t.leaf(losses.len() as f64);
    let mean = t.div(total, count);
    let auto = t.backward(mean);
    // f64::max는 NaN을 무시하므로, 계산할 수 없는 차이는 무한대로 바꿔 드러낸다.
    let max_gap = by_hand
        .iter()
        .zip(&auto)
        .map(|(a, b)| (a - b).abs())
        .map(|gap| if gap.is_nan() { f64::INFINITY } else { gap })
        .fold(0.0, f64::max);
    Report { params: by_hand.len(), nodes: t.nodes.len(), max_gap }
}

/// e^(z - 최댓값). 최댓값은 상수로 다룬다. 확률은 그대로이고 넘침만 막는다.
fn shifted_exp(t: &mut Tape, scores: &[Var]) -> Vec<Var> {
    let max = max_of(&scores.iter().map(|&s| t.value(s)).collect::<Vec<_>>());
    let max = t.leaf(max);
    scores
        .iter()
        .map(|&s| {
            let shifted = t.sub(s, max);
            t.exp(shifted)
        })
        .collect()
}

/// -ln p = ln Σ e^(z - m) - (z_정답 - m)
fn cross_entropy(t: &mut Tape, scores: &[Var], target: usize) -> Var {
    let max = max_of(&scores.iter().map(|&s| t.value(s)).collect::<Vec<_>>());
    let exp = shifted_exp(t, scores);
    let total = t.sum(&exp);
    let log = t.ln(total);
    let max = t.leaf(max);
    let answer = t.sub(scores[target], max);
    t.sub(log, answer)
}

fn dot(t: &mut Tape, a: &[Var], b: &[Var]) -> Var {
    let products: Vec<Var> = a.iter().zip(b).map(|(&a, &b)| t.mul(a, b)).collect();
    t.sum(&products)
}

fn mat_vec(t: &mut Tape, matrix: &[Var], x: &[Var]) -> Vec<Var> {
    matrix.chunks(x.len()).map(|row| dot(t, row, x)).collect()
}

fn affine(t: &mut Tape, matrix: &[Var], bias: &[Var], x: &[Var]) -> Vec<Var> {
    let sums = mat_vec(t, matrix, x);
    sums.into_iter().zip(bias).map(|(s, &b)| t.add(s, b)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::common::Corpus;

    fn agree(corpus: &Corpus, steps: usize) {
        let mut bigram = Model::from_corpus(corpus, 1);
        let mut mlp = Mlp::new(corpus, 1);
        let mut attention = Attention::new(corpus, 1);
        for _ in 0..steps {
            bigram.step_all(1.0);
            mlp.step_all(0.5);
            attention.step_all(0.5);
        }
        for r in [check_bigram(&bigram), check_mlp(&mlp), check_attention(&attention)] {
            assert!(r.max_gap < 1e-9 && r.nodes > r.params, "{} {}", r.max_gap, r.nodes);
        }
    }

    #[test]
    fn hand_written_gradients_agree() {
        for text in ["나는 나비 나무", "비 오면 우산 눈 오면 장갑", "바나나"] {
            agree(&Corpus::new(text).unwrap(), 0);
            agree(&Corpus::new(text).unwrap(), 200);
        }
        let longest: String = "가나다라마바사아자차카타".chars().cycle().take(60).collect();
        agree(&Corpus::new(&longest).unwrap(), 3);
    }

    #[test]
    fn broken_gradients_are_not_reported_as_equal() {
        let corpus = Corpus::new("나는 나비 나무").unwrap();
        let mut mlp = Mlp::new(&corpus, 1);
        mlp.params_mut()[0] = f64::NAN;
        assert_eq!(check_mlp(&mlp).max_gap, f64::INFINITY);
    }

    #[test]
    fn huge_weights_still_agree() {
        let corpus = Corpus::new("나는 나비 나무").unwrap();
        let mut bigram = Model::from_corpus(&corpus, 1);
        bigram.set_weight(0, 0, 1000.0);
        assert!(check_bigram(&bigram).max_gap < 1e-9);
        let mut mlp = Mlp::new(&corpus, 1);
        let mut attention = Attention::new(&corpus, 1);
        *mlp.params_mut().last_mut().unwrap() = 1000.0;
        *attention.params_mut().last_mut().unwrap() = 1000.0;
        assert!(check_mlp(&mlp).max_gap < 1e-9);
        assert!(check_attention(&attention).max_gap < 1e-9);
    }
}
