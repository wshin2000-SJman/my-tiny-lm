//! 2단계: 앞 글자 3개를 보고 다음 글자를 맞히는 신경망.
//!
//! 글자 3개 → 임베딩(숫자 2개씩) → 이어 붙인 x(6개) → 은닉층 h(8개) → 글자별 점수 → 확률

use crate::common::{
    Corpus, Net, Rng, add_back, add_outer, cross_entropy, mat_vec, softmax,
};
use std::collections::HashMap;
use std::ops::Range;

pub const CONTEXT: usize = 3;
/// 글자를 평면 위의 점으로 그릴 수 있도록 숫자 2개로 나타낸다.
pub const EMBED: usize = 2;
pub const HIDDEN: usize = 8;
const INPUT: usize = CONTEXT * EMBED;

/// 층에 들어오는 값이 많을수록 작게 시작한다: 난수 범위 = SCALE / √(입력 수)
const SCALE: f64 = 1.0;

pub struct Mlp {
    corpus: Corpus,
    params: Vec<f64>,
    rng: Rng,
}

/// 파라미터를 한 줄로 이어 두고, 어디가 무엇인지 범위로 나눈다.
pub struct Layout {
    pub embed: Range<usize>,
    pub hidden: Range<usize>,
    pub hidden_bias: Range<usize>,
    pub out: Range<usize>,
    pub out_bias: Range<usize>,
}

pub fn layout(vocab: usize) -> Layout {
    let embed = 0..(vocab + 1) * EMBED; // 마지막 한 줄은 글이 시작하기 전의 빈자리(∅)
    let hidden = embed.end..embed.end + HIDDEN * INPUT;
    let hidden_bias = hidden.end..hidden.end + HIDDEN;
    let out = hidden_bias.end..hidden_bias.end + vocab * HIDDEN;
    let out_bias = out.end..out.end + vocab;
    Layout { embed, hidden, hidden_bias, out, out_bias }
}

/// 계산 도중의 값들. 화면의 카드와 역전파가 함께 쓴다.
pub struct Forward {
    pub context: [usize; CONTEXT],
    pub x: Vec<f64>,
    /// tanh에 넣기 전의 합
    pub sums: Vec<f64>,
    pub h: Vec<f64>,
    pub scores: Vec<f64>,
}

pub struct Backward {
    pub scores: Vec<f64>,
    pub h: Vec<f64>,
    pub x: Vec<f64>,
}

impl Mlp {
    pub fn new(corpus: &Corpus, seed: u32) -> Self {
        let mut rng = Rng::new(seed);
        let l = layout(corpus.vocab.len());
        let mut params = vec![0.0; l.out_bias.end];
        params[l.embed].fill_with(|| rng.range(SCALE));
        params[l.hidden].fill_with(|| rng.range(SCALE / (INPUT as f64).sqrt()));
        params[l.out].fill_with(|| rng.range(SCALE / (HIDDEN as f64).sqrt()));
        Self { corpus: corpus.clone(), params, rng }
    }

    pub fn layout(&self) -> Layout {
        layout(self.corpus.vocab.len())
    }

    /// 마지막 3글자. 모자라면 앞을 빈자리(∅)로 채운다.
    fn context(&self, so_far: &[usize]) -> [usize; CONTEXT] {
        let mut context = [self.corpus.vocab.len(); CONTEXT];
        let last = &so_far[so_far.len().saturating_sub(CONTEXT)..];
        context[CONTEXT - last.len()..].copy_from_slice(last);
        context
    }

    fn run(&self, so_far: &[usize]) -> Forward {
        let l = self.layout();
        let p = &self.params;
        let context = self.context(so_far);
        let embed = &p[l.embed];
        let x: Vec<f64> =
            context.iter().flat_map(|&id| &embed[id * EMBED..(id + 1) * EMBED]).copied().collect();
        // h = tanh(W·x + b)
        let sums: Vec<f64> =
            mat_vec(&p[l.hidden], &x).iter().zip(&p[l.hidden_bias]).map(|(s, b)| s + b).collect();
        let h: Vec<f64> = sums.iter().map(|s| s.tanh()).collect();
        // z = U·h + c
        let scores =
            mat_vec(&p[l.out], &h).iter().zip(&p[l.out_bias]).map(|(s, b)| s + b).collect();
        Forward { context, x, sums, h, scores }
    }

    pub fn forward(&self, pos: usize) -> Forward {
        self.run(&self.corpus.ids[..=pos])
    }

    /// 역전파: 손실에서 출발해 앞 계산을 거꾸로 거슬러 간다.
    pub fn backward(&self, pos: usize, f: &Forward) -> Backward {
        let l = self.layout();
        // 점수의 기울기는 1단계와 똑같이 p - y다.
        let mut d_scores = softmax(&f.scores);
        d_scores[self.corpus.ids[pos + 1]] -= 1.0;
        let mut d_h = vec![0.0; HIDDEN];
        add_back(&self.params[l.out], &d_scores, &mut d_h);
        // tanh를 거슬러 갈 때는 1 - h²을 곱한다.
        let d_sum = through_tanh(&d_h, &f.h);
        let mut d_x = vec![0.0; INPUT];
        add_back(&self.params[l.hidden], &d_sum, &mut d_x);
        Backward { scores: d_scores, h: d_h, x: d_x }
    }

    /// 앞 3글자가 같은데 다음 글자가 다른 곳 때문에 생기는, 3글자로 얻을 수 있는 가장 낮은 손실.
    pub fn context_limit(&self) -> f64 {
        let mut seen: HashMap<[usize; CONTEXT], Vec<f64>> = HashMap::new();
        for pos in 0..self.positions() {
            let counts = seen
                .entry(self.context(&self.corpus.ids[..=pos]))
                .or_insert_with(|| vec![0.0; self.corpus.vocab.len()]);
            counts[self.corpus.ids[pos + 1]] += 1.0;
        }
        let total: f64 = seen
            .values()
            .map(|counts| {
                let sum: f64 = counts.iter().sum();
                counts.iter().filter(|&&n| n > 0.0).map(|n| -n * (n / sum).ln()).sum::<f64>()
            })
            .sum();
        total.abs() / self.positions() as f64
    }
}

fn through_tanh(d_out: &[f64], h: &[f64]) -> Vec<f64> {
    d_out.iter().zip(h).map(|(d, h)| d * (1.0 - h * h)).collect()
}

impl Net for Mlp {
    fn corpus(&self) -> &Corpus {
        &self.corpus
    }

    fn params(&self) -> &[f64] {
        &self.params
    }

    fn params_mut(&mut self) -> &mut [f64] {
        &mut self.params
    }

    fn rng(&mut self) -> &mut Rng {
        &mut self.rng
    }

    fn next_probs(&self, so_far: &[usize]) -> Vec<f64> {
        softmax(&self.run(so_far).scores)
    }

    fn position_loss(&self, pos: usize) -> f64 {
        cross_entropy(&self.forward(pos).scores, self.corpus.ids[pos + 1])
    }

    fn add_grad(&self, pos: usize, grad: &mut [f64]) {
        let l = self.layout();
        let f = self.forward(pos);
        let d = self.backward(pos, &f);
        let d_sum = through_tanh(&d.h, &f.h);
        add_outer(&mut grad[l.out], &d.scores, &f.h);
        add_to(&mut grad[l.out_bias], &d.scores);
        add_outer(&mut grad[l.hidden], &d_sum, &f.x);
        add_to(&mut grad[l.hidden_bias], &d_sum);
        // 같은 글자가 여러 자리에 나오면 기울기가 그 글자의 임베딩에 모두 더해진다.
        for (id, d) in f.context.iter().zip(d.x.chunks(EMBED)) {
            let start = l.embed.start + id * EMBED;
            add_to(&mut grad[start..start + EMBED], d);
        }
    }
}

pub fn add_to(target: &mut [f64], values: &[f64]) {
    for (t, v) in target.iter_mut().zip(values) {
        *t += v;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::common::check::grad_matches_slope;

    const EASY: &str = "나는 나비 나무";
    const HARD: &str = "비 오면 우산 눈 오면 장갑";
    const LR: f64 = 0.5;

    fn net(text: &str, seed: u32) -> Mlp {
        Mlp::new(&Corpus::new(text).unwrap(), seed)
    }

    #[test]
    fn has_113_parameters_for_five_letters() {
        assert_eq!(net(EASY, 1).params().len(), 113);
    }

    #[test]
    fn pads_missing_context_with_blank() {
        let m = net(EASY, 1);
        assert_eq!(m.forward(0).context, [5, 5, 0]);
        assert_eq!(m.forward(3).context, [1, 2, 0]);
    }

    #[test]
    fn gradient_matches_numeric_slope() {
        grad_matches_slope(&mut net(EASY, 1));
        grad_matches_slope(&mut net(HARD, 2));
    }

    #[test]
    fn step_one_lowers_that_position_loss() {
        let mut m = net(EASY, 1);
        let before = m.position_loss(3);
        m.step_one(3, 0.1);
        assert!(m.position_loss(3) < before);
    }

    #[test]
    fn goes_far_below_the_bigram_floor() {
        for seed in 1..=10 {
            let mut m = net(EASY, seed);
            assert_eq!(m.context_limit(), 0.0);
            (0..500).for_each(|_| m.step_all(LR));
            assert!(m.loss() < 0.02, "seed {seed}: {}", m.loss());
        }
    }

    #[test]
    fn three_letters_are_not_enough_for_the_hard_text() {
        let mut m = net(HARD, 1);
        assert!((m.context_limit() - 2.0 * 2f64.ln() / 14.0).abs() < 1e-12);
        (0..2000).for_each(|_| m.step_all(LR));
        assert!(m.loss() > m.context_limit() && m.loss() < 0.11);
    }

    #[test]
    fn generation_stops_like_the_bigram() {
        let mut m = net(EASY, 1);
        assert_eq!(m.generate(4, 20), [4]);
        (0..1000).for_each(|_| m.step_all(LR));
        assert_eq!(m.generate(0, 20), [0, 1, 2, 0, 3, 2, 0, 4]);
    }
}
