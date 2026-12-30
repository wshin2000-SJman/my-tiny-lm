//! 3단계: 앞의 모든 글자 중 무엇을 볼지 스스로 정하는 모델(머리 1개짜리 셀프 어텐션).
//!
//! 지금 글자의 질문 q와 앞 글자들의 이름표 k를 견줘 비율을 정하고,
//! 그 비율대로 앞 글자들의 내용 v를 섞어 다음 글자를 맞힌다.

use crate::common::{
    Corpus, Net, Rng, add_back, add_outer, cross_entropy, dot, mat_vec, softmax,
};
use crate::mlp::add_to;
use std::ops::Range;

pub const DIM: usize = 8;

/// 난수 범위 = SCALE / √(입력 수)
const SCALE: f64 = 1.0;

pub struct Attention {
    corpus: Corpus,
    params: Vec<f64>,
    rng: Rng,
}

pub struct Layout {
    /// 글자 임베딩
    pub embed: Range<usize>,
    /// 위치 임베딩
    pub place: Range<usize>,
    pub query: Range<usize>,
    pub key: Range<usize>,
    pub value: Range<usize>,
    pub out: Range<usize>,
    pub out_bias: Range<usize>,
}

pub fn layout(vocab: usize, positions: usize) -> Layout {
    let next = |start: usize, len: usize| start..start + len;
    let embed = next(0, vocab * DIM);
    let place = next(embed.end, positions * DIM);
    let query = next(place.end, DIM * DIM);
    let key = next(query.end, DIM * DIM);
    let value = next(key.end, DIM * DIM);
    let out = next(value.end, vocab * DIM);
    let out_bias = next(out.end, vocab);
    Layout { embed, place, query, key, value, out, out_bias }
}

pub struct Forward {
    ids: Vec<usize>,
    /// 글자 임베딩 + 위치 임베딩. 어디를 볼지 정하는 q와 k에만 쓴다.
    placed: Vec<Vec<f64>>,
    pub query: Vec<f64>,
    pub keys: Vec<Vec<f64>>,
    /// 점수 q·k / √d
    pub match_scores: Vec<f64>,
    /// 점수를 소프트맥스로 바꾼 비율. 합이 1이다.
    pub ratios: Vec<f64>,
    pub values: Vec<Vec<f64>>,
    /// 비율대로 섞은 v
    pub mixed: Vec<f64>,
    /// 지금 글자의 임베딩 + mixed
    pub h: Vec<f64>,
    pub scores: Vec<f64>,
}

impl Attention {
    pub fn new(corpus: &Corpus, seed: u32) -> Self {
        let mut rng = Rng::new(seed);
        let l = layout(corpus.vocab.len(), corpus.ids.len() - 1);
        let mut params = vec![0.0; l.out_bias.end];
        params[..l.out.end].fill_with(|| rng.range(SCALE / (DIM as f64).sqrt()));
        Self { corpus: corpus.clone(), params, rng }
    }

    pub fn layout(&self) -> Layout {
        layout(self.corpus.vocab.len(), self.positions())
    }

    fn embed(&self, id: usize) -> &[f64] {
        let start = self.layout().embed.start + id * DIM;
        &self.params[start..start + DIM]
    }

    fn run(&self, so_far: &[usize]) -> Forward {
        let l = self.layout();
        let p = &self.params;
        // 위치 임베딩은 학습한 길이만큼만 있다. 더 길어지면 최근 글자만 본다.
        let ids = so_far[so_far.len().saturating_sub(self.positions())..].to_vec();
        let placed: Vec<Vec<f64>> = ids
            .iter()
            .zip(p[l.place].chunks(DIM))
            .map(|(&id, place)| self.embed(id).iter().zip(place).map(|(e, p)| e + p).collect())
            .collect();
        let now = ids.len() - 1;
        let query = mat_vec(&p[l.query], &placed[now]);
        let keys: Vec<_> = placed.iter().map(|z| mat_vec(&p[l.key.clone()], z)).collect();
        let values: Vec<_> = ids.iter().map(|&id| mat_vec(&p[l.value.clone()], self.embed(id))).collect();
        let root = (DIM as f64).sqrt();
        // 지금 글자까지만 견준다. 뒤 글자는 아예 보지 않으므로 정답을 훔쳐볼 수 없다.
        let match_scores: Vec<f64> = keys.iter().map(|k| dot(&query, k) / root).collect();
        let ratios = softmax(&match_scores);
        let mut mixed = vec![0.0; DIM];
        for (ratio, v) in ratios.iter().zip(&values) {
            mixed.iter_mut().zip(v).for_each(|(m, v)| *m += ratio * v);
        }
        let h: Vec<f64> = self.embed(ids[now]).iter().zip(&mixed).map(|(e, m)| e + m).collect();
        let scores =
            mat_vec(&p[l.out], &h).iter().zip(&p[l.out_bias]).map(|(s, b)| s + b).collect();
        Forward { ids, placed, query, keys, match_scores, ratios, values, mixed, h, scores }
    }

    pub fn forward(&self, pos: usize) -> Forward {
        self.run(&self.corpus.ids[..=pos])
    }

    /// 모든 위치의 어텐션 비율(T×T). 행은 지금 글자, 열은 보는 글자다.
    pub fn ratios(&self) -> Vec<f64> {
        let t = self.positions();
        let mut table = vec![0.0; t * t];
        for (pos, row) in table.chunks_mut(t).enumerate() {
            row[..=pos].copy_from_slice(&self.forward(pos).ratios);
        }
        table
    }

    /// 앞 글자를 섞지 않고 지금 글자만으로 예측할 때의 평균 손실. 어텐션이 하는 몫을 보여준다.
    pub fn loss_without_mixing(&self) -> f64 {
        let l = self.layout();
        let n = self.positions();
        let total: f64 = (0..n)
            .map(|pos| {
                let sums = mat_vec(&self.params[l.out.clone()], self.embed(self.corpus.ids[pos]));
                let scores: Vec<f64> =
                    sums.iter().zip(&self.params[l.out_bias.clone()]).map(|(s, b)| s + b).collect();
                cross_entropy(&scores, self.corpus.ids[pos + 1])
            })
            .sum();
        total / n as f64
    }
}

impl Net for Attention {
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
        let p = &self.params;
        let f = self.forward(pos);
        let now = f.ids.len() - 1;
        let root = (DIM as f64).sqrt();
        let embed_at = |j: usize| {
            let start = l.embed.start + f.ids[j] * DIM;
            start..start + DIM
        };

        // 출력층: 점수의 기울기는 1단계와 똑같이 p - y다.
        let mut d_scores = softmax(&f.scores);
        d_scores[self.corpus.ids[pos + 1]] -= 1.0;
        add_outer(&mut grad[l.out.clone()], &d_scores, &f.h);
        add_to(&mut grad[l.out_bias.clone()], &d_scores);
        let mut d_h = vec![0.0; DIM];
        add_back(&p[l.out.clone()], &d_scores, &mut d_h);

        // h = 임베딩 + mixed 이므로 기울기가 양쪽으로 그대로 흐른다.
        add_to(&mut grad[embed_at(now)], &d_h);

        // mixed = Σ 비율 × v
        let mut d_ratios = vec![0.0; f.ids.len()];
        for j in 0..=now {
            let d_v: Vec<f64> = d_h.iter().map(|d| d * f.ratios[j]).collect();
            add_outer(&mut grad[l.value.clone()], &d_v, self.embed(f.ids[j]));
            add_back(&p[l.value.clone()], &d_v, &mut grad[embed_at(j)]);
            d_ratios[j] = dot(&d_h, &f.values[j]);
        }

        // 소프트맥스를 거슬러 간다: 비율 × (자기 몫 - 평균)
        let average = dot(&f.ratios, &d_ratios);
        let mut d_query = vec![0.0; DIM];
        for j in 0..=now {
            let d_match = f.ratios[j] * (d_ratios[j] - average) / root;
            d_query.iter_mut().zip(&f.keys[j]).for_each(|(d, k)| *d += d_match * k);
            let d_key: Vec<f64> = f.query.iter().map(|q| d_match * q).collect();
            add_outer(&mut grad[l.key.clone()], &d_key, &f.placed[j]);
            let mut d_placed = vec![0.0; DIM];
            add_back(&p[l.key.clone()], &d_key, &mut d_placed);
            add_to(&mut grad[embed_at(j)], &d_placed);
            add_to(&mut grad[l.place.start + j * DIM..][..DIM], &d_placed);
        }
        add_outer(&mut grad[l.query.clone()], &d_query, &f.placed[now]);
        let mut d_placed = vec![0.0; DIM];
        add_back(&p[l.query.clone()], &d_query, &mut d_placed);
        add_to(&mut grad[embed_at(now)], &d_placed);
        add_to(&mut grad[l.place.start + now * DIM..][..DIM], &d_placed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::common::check::grad_matches_slope;

    const EASY: &str = "나는 나비 나무";
    const HARD: &str = "비 오면 우산 눈 오면 장갑";
    const LR: f64 = 0.5;

    fn net(text: &str, seed: u32) -> Attention {
        Attention::new(&Corpus::new(text).unwrap(), seed)
    }

    fn longest() -> String {
        "가나다라마바사아자차카타".chars().cycle().take(60).collect()
    }

    #[test]
    fn gradient_matches_numeric_slope() {
        grad_matches_slope(&mut net(EASY, 1));
        grad_matches_slope(&mut net(HARD, 2));
    }

    #[test]
    fn ratios_sum_to_one_and_never_look_ahead() {
        let m = net(HARD, 1);
        let t = m.positions();
        for (pos, row) in m.ratios().chunks(t).enumerate() {
            assert!((row.iter().sum::<f64>() - 1.0).abs() < 1e-12);
            assert!(row[pos + 1..].iter().all(|&r| r == 0.0));
        }
    }

    #[test]
    fn later_letters_do_not_change_earlier_predictions() {
        let m = net(HARD, 1);
        let mut other = net(HARD, 1);
        let last = other.corpus.ids.len() - 2;
        other.corpus.ids[last] = 0;
        assert_eq!(m.forward(last - 1).scores, other.forward(last - 1).scores);
        assert_ne!(m.forward(last).scores, other.forward(last).scores);
    }

    #[test]
    fn solves_the_text_that_three_letters_cannot() {
        // 시작값이 나쁘면 드물게 덜 배운 채로 막힌다. 화면에서도 다시 시작하라고 안내한다.
        let solved = (1..=10)
            .filter(|&seed| {
                let mut m = net(HARD, seed);
                (0..1000).for_each(|_| m.step_all(LR));
                m.loss() < 0.03
            })
            .count();
        assert!(solved >= 9, "10번 중 {solved}번");
    }

    /// 어텐션이 장식이 아니라 실제로 쓰이는지: 섞는 부분을 끄면 손실이 크게 나빠져야 한다.
    #[test]
    fn trained_model_depends_on_attention() {
        for text in [EASY, HARD] {
            let mut m = net(text, 3);
            (0..1000).for_each(|_| m.step_all(LR));
            let trained = m.loss();
            let without = m.loss_without_mixing();
            let value = m.layout().value;
            m.params[value].fill(0.0);
            assert!((m.loss() - without).abs() < 1e-12);
            assert!(without > 10.0 * trained && without > 0.3);
        }
    }

    #[test]
    fn longest_text_trains_and_generates_past_its_length() {
        let mut m = net(&longest(), 1);
        let before = m.loss();
        (0..50).for_each(|_| m.step_all(LR));
        assert!(m.loss().is_finite() && m.loss() < before);
        let mut short = net("바나나", 1);
        assert_eq!(short.generate(1, 20).len(), 20);
    }
}
