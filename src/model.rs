//! 앞 글자 하나로 다음 글자를 맞히는 모델(bigram).
//!
//! 모델이 가진 것은 V×V 가중치 표 하나뿐이다. 행은 지금 글자, 열은 다음 글자다.

/// 표가 한 화면에 들어오도록 서로 다른 글자 수를 제한한다.
pub const MIN_VOCAB: usize = 2;
pub const MAX_VOCAB: usize = 12;

/// 시작 가중치는 [-INIT_RANGE, INIT_RANGE] 안의 난수다.
const INIT_RANGE: f64 = 0.01;

/// 글에 든 서로 다른 글자 수가 범위를 벗어났다. 안의 값은 실제 글자 수다.
#[derive(Debug, PartialEq)]
pub enum TextError {
    TooFew(usize),
    TooMany(usize),
}

pub struct Model {
    vocab: Vec<char>,
    weights: Vec<f64>,
    pairs: Vec<(usize, usize)>,
    rng: Rng,
}

impl Model {
    pub fn new(text: &str, seed: u32) -> Result<Self, TextError> {
        let mut vocab = Vec::new();
        let mut ids = Vec::new();
        for ch in text.chars() {
            let id = vocab.iter().position(|&v| v == ch).unwrap_or_else(|| {
                vocab.push(ch);
                vocab.len() - 1
            });
            ids.push(id);
        }
        match vocab.len() {
            n if n < MIN_VOCAB => return Err(TextError::TooFew(n)),
            n if n > MAX_VOCAB => return Err(TextError::TooMany(n)),
            _ => {}
        }
        let mut rng = Rng::new(seed);
        let weights = (0..vocab.len() * vocab.len())
            .map(|_| (rng.next() * 2.0 - 1.0) * INIT_RANGE)
            .collect();
        let pairs = ids.windows(2).map(|w| (w[0], w[1])).collect();
        Ok(Self { vocab, weights, pairs, rng })
    }

    pub fn vocab(&self) -> &[char] {
        &self.vocab
    }

    pub fn pairs(&self) -> &[(usize, usize)] {
        &self.pairs
    }

    pub fn weights(&self) -> &[f64] {
        &self.weights
    }

    pub fn set_weight(&mut self, row: usize, col: usize, value: f64) {
        let v = self.vocab.len();
        self.weights[row * v + col] = value;
    }

    /// 예측: p_c = e^(w_c) / Σ e^(w_k)  (소프트맥스)
    pub fn probs(&self, row: usize) -> Vec<f64> {
        let w = self.row(row);
        // 모든 가중치에서 최댓값을 빼도 확률은 같다. e^1000 같은 넘침만 막아 준다.
        let max = max_of(w);
        let exp: Vec<f64> = w.iter().map(|x| (x - max).exp()).collect();
        let sum: f64 = exp.iter().sum();
        exp.iter().map(|e| e / sum).collect()
    }

    /// 손실: L = -ln p_b  (b는 정답 글자)
    ///
    /// 확률을 먼저 구해 로그를 씌우면 확률이 0에 가까울 때 무한대가 된다.
    /// 그래서 같은 식을 풀어 쓴 -w_b + ln Σ e^(w_k)로 계산한다.
    pub fn pair_loss(&self, pair: usize) -> f64 {
        let (from, to) = self.pairs[pair];
        let w = self.row(from);
        let max = max_of(w);
        let log_sum = max + w.iter().map(|x| (x - max).exp()).sum::<f64>().ln();
        log_sum - w[to]
    }

    pub fn mean_loss(&self) -> f64 {
        let total: f64 = (0..self.pairs.len()).map(|i| self.pair_loss(i)).sum();
        total / self.pairs.len() as f64
    }

    /// 이 글에서 앞 글자 하나만 보고 얻을 수 있는 가장 낮은 평균 손실.
    ///
    /// 예측 확률이 글에 실제로 나온 비율과 똑같을 때의 손실이다.
    pub fn loss_floor(&self) -> f64 {
        let v = self.vocab.len();
        let mut counts = vec![0.0; v * v];
        for &(from, to) in &self.pairs {
            counts[from * v + to] += 1.0;
        }
        let mut total = 0.0;
        for row in counts.chunks(v) {
            let seen: f64 = row.iter().sum();
            for &n in row.iter().filter(|&&n| n > 0.0) {
                total -= n * (n / seen).ln();
            }
        }
        total / self.pairs.len() as f64
    }

    /// 기울기: ∂L/∂w_c = p_c - y_c  (y는 정답이면 1, 아니면 0)
    ///
    /// 손실 식을 가중치로 미분하면 이렇게 단순해진다. 지금 글자의 행에만 생긴다.
    pub fn pair_grad(&self, pair: usize) -> Vec<f64> {
        let (from, to) = self.pairs[pair];
        let mut grad = self.probs(from);
        grad[to] -= 1.0;
        grad
    }

    /// 모든 글자 쌍의 기울기를 평균 낸 V×V 표.
    pub fn mean_grad(&self) -> Vec<f64> {
        let v = self.vocab.len();
        let n = self.pairs.len() as f64;
        let mut grad = vec![0.0; v * v];
        for (i, &(from, _)) in self.pairs.iter().enumerate() {
            for (c, g) in self.pair_grad(i).into_iter().enumerate() {
                grad[from * v + c] += g / n;
            }
        }
        grad
    }

    /// 글자 쌍 하나만 보고 가중치를 고친다.
    pub fn step_pair(&mut self, pair: usize, lr: f64) {
        let v = self.vocab.len();
        let start = self.pairs[pair].0 * v;
        let grad = self.pair_grad(pair);
        descend(&mut self.weights[start..start + v], &grad, lr);
    }

    /// 모든 글자 쌍의 평균 기울기로 가중치를 고친다.
    pub fn step_all(&mut self, lr: f64) {
        let grad = self.mean_grad();
        descend(&mut self.weights, &grad, lr);
    }

    /// 이 글자 다음에 무엇이 오는지 본 적이 있는가.
    pub fn has_data(&self, row: usize) -> bool {
        self.pairs.iter().any(|&(from, _)| from == row)
    }

    /// 예측 확률에 따라 다음 글자를 뽑아 이어 쓴다. 결과는 시작 글자를 포함한다.
    pub fn generate(&mut self, start: usize, max_len: usize) -> Vec<usize> {
        let mut out = vec![start];
        let mut current = start;
        while out.len() < max_len && self.has_data(current) {
            let probs = self.probs(current);
            let mut left = self.rng.next();
            current = probs
                .iter()
                .position(|p| {
                    left -= p;
                    left < 0.0
                })
                .unwrap_or(probs.len() - 1);
            out.push(current);
        }
        out
    }

    fn row(&self, row: usize) -> &[f64] {
        let v = self.vocab.len();
        &self.weights[row * v..(row + 1) * v]
    }
}

/// 수정: w ← w - η · 기울기  (η는 학습률)
fn descend(weights: &mut [f64], grad: &[f64], lr: f64) {
    for (w, g) in weights.iter_mut().zip(grad) {
        *w -= lr * g;
    }
}

fn max_of(values: &[f64]) -> f64 {
    values.iter().copied().fold(f64::NEG_INFINITY, f64::max)
}

/// 같은 seed면 같은 순서로 나오는 간단한 난수(xorshift32).
struct Rng(u32);

impl Rng {
    fn new(seed: u32) -> Self {
        Self(seed.max(1))
    }

    /// 0 이상 1 미만의 난수.
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        f64::from(self.0) / 4_294_967_296.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEXT: &str = "나는 나비 나무";

    fn model() -> Model {
        Model::new(TEXT, 1).ok().unwrap()
    }

    #[test]
    fn builds_vocab_and_pairs() {
        let m = model();
        assert_eq!(m.vocab(), ['나', '는', ' ', '비', '무']);
        assert_eq!(
            m.pairs(),
            [(0, 1), (1, 2), (2, 0), (0, 3), (3, 2), (2, 0), (0, 4)]
        );
    }

    #[test]
    fn rejects_vocab_out_of_range() {
        assert!(matches!(Model::new("가가가", 1), Err(TextError::TooFew(1))));
        assert!(matches!(Model::new("", 1), Err(TextError::TooFew(0))));
        assert!(matches!(
            Model::new("가나다라마바사아자차카타파", 1),
            Err(TextError::TooMany(13))
        ));
        assert!(Model::new("가나다라마바사아자차카타", 1).is_ok());
    }

    #[test]
    fn starts_with_small_distinct_random_weights() {
        let m = model();
        assert!(m.weights().iter().all(|w| w.abs() <= 0.01));
        assert!(m.weights().windows(2).any(|w| w[0] != w[1]));
        assert_eq!(m.weights(), model().weights());
        assert!((m.mean_loss() - 5f64.ln()).abs() < 0.03);
    }

    #[test]
    fn gradient_matches_numeric_slope() {
        let m = model();
        let (g, h) = (m.mean_grad(), 1e-5);
        for r in 0..5 {
            for c in 0..5 {
                let w = m.weights()[r * 5 + c];
                let (mut up, mut down) = (model(), model());
                up.set_weight(r, c, w + h);
                down.set_weight(r, c, w - h);
                let slope = (up.mean_loss() - down.mean_loss()) / (2.0 * h);
                assert!((slope - g[r * 5 + c]).abs() < 1e-7);
            }
        }
    }

    #[test]
    fn pair_gradients_average_to_mean_gradient() {
        let m = model();
        let mut sum = vec![0.0; 25];
        for (i, &(r, _)) in m.pairs().iter().enumerate() {
            for (c, g) in m.pair_grad(i).iter().enumerate() {
                sum[r * 5 + c] += g / 7.0;
            }
        }
        assert!(sum.iter().zip(m.mean_grad()).all(|(a, b)| (a - b).abs() < 1e-12));
    }

    #[test]
    fn step_pair_changes_only_its_row() {
        let mut m = model();
        let (before, loss) = (m.weights().to_vec(), m.pair_loss(0));
        m.step_pair(0, 1.0);
        assert!(m.pair_loss(0) < loss);
        assert_eq!(m.weights()[5..], before[5..]);
    }

    #[test]
    fn training_approaches_floor() {
        let mut m = model();
        assert!((m.loss_floor() - 0.470834).abs() < 1e-6);
        for _ in 0..1000 {
            m.step_all(1.0);
        }
        assert!(m.mean_loss() > m.loss_floor() && m.mean_loss() < 0.48);
    }

    #[test]
    fn huge_learning_rate_makes_loss_jump_but_stay_finite() {
        let mut m = model();
        let first = m.mean_loss();
        let mut worst = first;
        for _ in 0..1000 {
            m.step_all(100.0);
            worst = worst.max(m.mean_loss());
        }
        assert!(worst > first && worst.is_finite());
    }

    #[test]
    fn extreme_weight_does_not_overflow() {
        let mut m = model();
        m.set_weight(0, 0, 1000.0);
        assert!(m.probs(0).iter().all(|p| p.is_finite()));
        assert!(m.mean_loss().is_finite());
    }

    #[test]
    fn generation_stops_at_character_without_next() {
        let mut m = model();
        assert!(!m.has_data(4));
        assert_eq!(m.generate(4, 20), [4]);
        assert!(m.generate(0, 20).len() <= 20);
    }
}
