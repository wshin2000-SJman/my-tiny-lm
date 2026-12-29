//! 네 단계가 함께 쓰는 부품: 글 읽기, 난수, 소프트맥스, 학습 반복.

/// 표가 한 화면에 들어오도록 서로 다른 글자 수를 제한한다.
pub const MIN_VOCAB: usize = 2;
pub const MAX_VOCAB: usize = 12;

/// 글에 든 서로 다른 글자 수가 범위를 벗어났다. 안의 값은 실제 글자 수다.
#[derive(Debug, PartialEq)]
pub enum TextError {
    TooFew(usize),
    TooMany(usize),
}

/// 학습할 글. 글자마다 처음 나온 순서대로 번호를 붙인다.
#[derive(Clone)]
pub struct Corpus {
    pub vocab: Vec<char>,
    pub ids: Vec<usize>,
}

impl Corpus {
    pub fn new(text: &str) -> Result<Self, TextError> {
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
            n if n < MIN_VOCAB => Err(TextError::TooFew(n)),
            n if n > MAX_VOCAB => Err(TextError::TooMany(n)),
            _ => Ok(Self { vocab, ids }),
        }
    }

    /// 이 글자 다음에 무엇이 오는지 본 적이 있는가.
    pub fn has_next(&self, id: usize) -> bool {
        self.ids[..self.ids.len() - 1].contains(&id)
    }
}

/// 신경망과 어텐션이 함께 쓰는 학습 방법. 모델마다 다른 것은 한 위치의 계산뿐이다.
///
/// 위치 `pos`는 "글자 pos까지 보고 글자 pos+1을 맞히는 문제"다.
pub trait Net {
    fn corpus(&self) -> &Corpus;
    fn params(&self) -> &[f64];
    fn params_mut(&mut self) -> &mut [f64];
    fn rng(&mut self) -> &mut Rng;
    /// 지금까지의 글자를 보고 다음 글자의 확률을 구한다.
    fn next_probs(&self, so_far: &[usize]) -> Vec<f64>;
    fn position_loss(&self, pos: usize) -> f64;
    /// 한 위치의 기울기를 `grad`에 더한다.
    fn add_grad(&self, pos: usize, grad: &mut [f64]);

    fn positions(&self) -> usize {
        self.corpus().ids.len() - 1
    }

    fn loss(&self) -> f64 {
        let n = self.positions();
        (0..n).map(|p| self.position_loss(p)).sum::<f64>() / n as f64
    }

    fn position_grad(&self, pos: usize) -> Vec<f64> {
        let mut grad = vec![0.0; self.params().len()];
        self.add_grad(pos, &mut grad);
        grad
    }

    /// 모든 위치의 평균 기울기.
    fn grad(&self) -> Vec<f64> {
        let n = self.positions();
        let mut grad = vec![0.0; self.params().len()];
        (0..n).for_each(|p| self.add_grad(p, &mut grad));
        grad.iter_mut().for_each(|g| *g /= n as f64);
        grad
    }

    fn step_all(&mut self, lr: f64) {
        let grad = self.grad();
        descend(self.params_mut(), &grad, lr);
    }

    fn step_one(&mut self, pos: usize, lr: f64) {
        let grad = self.position_grad(pos);
        descend(self.params_mut(), &grad, lr);
    }

    /// 확률에 따라 이어 쓴다. 1단계와 같이, 다음 글자를 본 적 없는 글자에서 멈춘다.
    fn generate(&mut self, start: usize, max_len: usize) -> Vec<usize> {
        let mut out = vec![start];
        while out.len() < max_len && self.corpus().has_next(out[out.len() - 1]) {
            let probs = self.next_probs(&out);
            let next = self.rng().pick(&probs);
            out.push(next);
        }
        out
    }
}

/// 수정: w ← w - η · 기울기  (η는 학습률)
pub fn descend(weights: &mut [f64], grad: &[f64], lr: f64) {
    for (w, g) in weights.iter_mut().zip(grad) {
        *w -= lr * g;
    }
}

pub fn max_of(values: &[f64]) -> f64 {
    values.iter().copied().fold(f64::NEG_INFINITY, f64::max)
}

/// 점수를 확률로 바꾼다: p_c = e^(z_c) / Σ e^(z_k)
pub fn softmax(scores: &[f64]) -> Vec<f64> {
    // 모든 점수에서 최댓값을 빼도 확률은 같다. e^1000 같은 넘침만 막아 준다.
    let max = max_of(scores);
    let exp: Vec<f64> = scores.iter().map(|x| (x - max).exp()).collect();
    let sum: f64 = exp.iter().sum();
    exp.iter().map(|e| e / sum).collect()
}

/// 손실 L = -ln p_b를, 확률이 0에 가까워도 넘치지 않게 풀어 쓴 식으로 구한다.
pub fn cross_entropy(scores: &[f64], target: usize) -> f64 {
    let max = max_of(scores);
    max + scores.iter().map(|x| (x - max).exp()).sum::<f64>().ln() - scores[target]
}

/// 행렬 × 벡터. 행렬은 행 우선으로 펼친 것이고, 열 수는 벡터 길이와 같다.
pub fn mat_vec(matrix: &[f64], x: &[f64]) -> Vec<f64> {
    matrix.chunks(x.len()).map(|row| dot(row, x)).collect()
}

/// 역전파 때 쓰는 방향: 행렬을 뒤집어(전치) 출력 쪽 기울기를 입력 쪽으로 돌려보낸다.
pub fn add_back(matrix: &[f64], d_out: &[f64], d_in: &mut [f64]) {
    for (row, d) in matrix.chunks(d_in.len()).zip(d_out) {
        for (slot, w) in d_in.iter_mut().zip(row) {
            *slot += w * d;
        }
    }
}

/// 행렬의 기울기: 출력 쪽 기울기 × 입력.
pub fn add_outer(grad: &mut [f64], d_out: &[f64], x: &[f64]) {
    for (row, d) in grad.chunks_mut(x.len()).zip(d_out) {
        for (slot, x) in row.iter_mut().zip(x) {
            *slot += d * x;
        }
    }
}

pub fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(a, b)| a * b).sum()
}

/// 같은 seed면 같은 순서로 나오는 간단한 난수(xorshift32).
pub struct Rng(u32);

impl Rng {
    pub fn new(seed: u32) -> Self {
        Self(seed.max(1))
    }

    /// 0 이상 1 미만의 난수.
    pub fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        f64::from(self.0) / 4_294_967_296.0
    }

    /// [-limit, limit] 안의 난수.
    pub fn range(&mut self, limit: f64) -> f64 {
        (self.next() * 2.0 - 1.0) * limit
    }

    /// 확률에 따라 하나를 뽑는다.
    pub fn pick(&mut self, probs: &[f64]) -> usize {
        let mut left = self.next();
        probs
            .iter()
            .position(|p| {
                left -= p;
                left < 0.0
            })
            .unwrap_or(probs.len() - 1)
    }
}

#[cfg(test)]
pub mod check {
    use super::Net;

    /// 손으로 유도한 기울기를, 파라미터를 조금씩 바꿔 직접 잰 손실 변화와 비교한다.
    pub fn grad_matches_slope(net: &mut impl Net) {
        let (grad, h) = (net.grad(), 1e-5);
        for (i, g) in grad.iter().enumerate() {
            let w = net.params()[i];
            net.params_mut()[i] = w + h;
            let up = net.loss();
            net.params_mut()[i] = w - h;
            let down = net.loss();
            net.params_mut()[i] = w;
            let slope = (up - down) / (2.0 * h);
            assert!((slope - g).abs() < 1e-7, "파라미터 {i}: {slope} vs {g}");
        }
    }
}
