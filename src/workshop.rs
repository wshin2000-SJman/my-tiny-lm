//! 5단계: 사용자가 데이터와 모양을 정해 만드는 모델.
//!
//! 한 줄이 문장 하나다. 같은 줄의 앞 글자를 가까운 것부터 최대 `context`개 보고 다음 글자를 맞힌다.
//! 어텐션을 넣으면 3단계처럼 비율대로 섞고, 빼면 2단계처럼 자리대로 이어 tanh 층을 거친다.

use crate::common::{
    Rng, add_back, add_outer, cross_entropy, descend, dot, mat_vec, softmax,
};
use crate::mlp::add_to;
use std::ops::Range;

/// 앞뒤 줄바꿈까지 센 글자 수.
pub const MAX_LETTERS: usize = 300;
/// 줄바꿈까지 센 글자 종류 수.
pub const MAX_KINDS: usize = 40;
/// 줄바꿈 말고도 두 종류는 있어야 맞힐 것이 생긴다.
const MIN_KINDS: usize = 3;

#[derive(Debug, PartialEq)]
pub enum TextProblem {
    Few,
    Many,
    Long,
}

#[derive(Clone, Copy)]
pub struct Design {
    /// 앞 글자를 몇 개까지 볼까
    pub context: usize,
    /// 글자 하나를 숫자 몇 개로 나타낼까
    pub size: usize,
    pub attention: bool,
}

/// 가중치가 놓인 순서. 맨 앞은 글자 임베딩이다.
struct Layout {
    /// "몇 칸 앞인가"의 임베딩. 어텐션이 있을 때만 쓴다.
    place: Range<usize>,
    /// 어텐션의 q·k·v 행렬 셋, 또는 자리마다 하나씩인 은닉층 행렬.
    middle: Range<usize>,
    out: Range<usize>,
    bias: Range<usize>,
}

impl Design {
    fn layout(&self, kinds: usize) -> Layout {
        let next = |start: usize, len: usize| start..start + len;
        let square = self.size * self.size;
        let place = next(kinds * self.size, if self.attention { self.context * self.size } else { 0 });
        let middle = next(place.end, square * if self.attention { 3 } else { self.context });
        let out = next(middle.end, kinds * self.size);
        let bias = next(out.end, kinds);
        Layout { place, middle, out, bias }
    }

    pub fn param_count(&self, kinds: usize) -> usize {
        self.layout(kinds).bias.end
    }
}

pub struct Problem {
    /// 가까운 글자가 앞에 온다. 줄의 시작이 보이면 맨 끝은 줄바꿈이다.
    pub context: Vec<usize>,
    pub target: usize,
}

pub struct Workshop {
    vocab: Vec<char>,
    design: Design,
    problems: Vec<Problem>,
    params: Vec<f64>,
    rng: Rng,
}

/// 줄바꿈은 글의 첫 글자라 늘 0번이다.
const LINE: usize = 0;

struct Forward {
    /// 어텐션: 글자 임베딩 + 자리 임베딩
    placed: Vec<Vec<f64>>,
    query: Vec<f64>,
    keys: Vec<Vec<f64>>,
    values: Vec<Vec<f64>>,
    ratios: Vec<f64>,
    h: Vec<f64>,
    scores: Vec<f64>,
}

impl Workshop {
    /// `text`는 줄바꿈으로 시작하고 끝난다. `engine.js`가 그렇게 만들어 넘긴다.
    pub fn new(text: &str, design: Design, seed: u32) -> Result<Self, TextProblem> {
        let mut vocab = Vec::new();
        let mut ids = Vec::new();
        for ch in text.chars() {
            let id = vocab.iter().position(|&v| v == ch).unwrap_or_else(|| {
                vocab.push(ch);
                vocab.len() - 1
            });
            ids.push(id);
        }
        if vocab.len() < MIN_KINDS {
            return Err(TextProblem::Few);
        }
        if ids.len() > MAX_LETTERS {
            return Err(TextProblem::Long);
        }
        if vocab.len() > MAX_KINDS {
            return Err(TextProblem::Many);
        }
        let mut problems = Vec::new();
        let mut line_start = 0;
        for (i, &target) in ids.iter().enumerate().skip(1) {
            if ids[i - 1] == LINE {
                line_start = i - 1;
            }
            let from = line_start.max(i.saturating_sub(design.context));
            problems.push(Problem { context: ids[from..i].iter().rev().copied().collect(), target });
        }
        let mut rng = Rng::new(seed);
        let l = design.layout(vocab.len());
        let mut params = vec![0.0; l.bias.end];
        // 출력층은 0에서 시작한다. 그래서 학습 전의 예측은 기본 점수(편향)만으로 정해진다.
        params[..l.out.start].fill_with(|| rng.range(1.0 / (design.size as f64).sqrt()));
        Ok(Self { vocab, design, problems, params, rng })
    }

    pub fn vocab(&self) -> &[char] {
        &self.vocab
    }

    pub fn problems(&self) -> &[Problem] {
        &self.problems
    }

    pub fn params_mut(&mut self) -> &mut [f64] {
        &mut self.params
    }

    fn layout(&self) -> Layout {
        self.design.layout(self.vocab.len())
    }

    fn embed(&self, id: usize) -> &[f64] {
        &self.params[id * self.design.size..][..self.design.size]
    }

    /// `given`이 있으면 어텐션이 정한 비율 대신 그 비율로 섞는다.
    fn run(&self, context: &[usize], given: Option<&[f64]>) -> Forward {
        let l = self.layout();
        let p = &self.params;
        let d = self.design.size;
        let mut f = Forward {
            placed: vec![],
            query: vec![],
            keys: vec![],
            values: vec![],
            ratios: vec![],
            h: vec![0.0; d],
            scores: vec![],
        };
        let middle = &p[l.middle];
        if self.design.attention {
            let (q, rest) = middle.split_at(d * d);
            let (k, v) = rest.split_at(d * d);
            for (&id, place) in context.iter().zip(p[l.place].chunks(d)) {
                f.placed.push(self.embed(id).iter().zip(place).map(|(e, p)| e + p).collect());
                f.values.push(mat_vec(v, self.embed(id)));
            }
            f.query = mat_vec(q, &f.placed[0]);
            f.keys = f.placed.iter().map(|z| mat_vec(k, z)).collect();
            f.ratios = given.map_or_else(|| self.ratios(context, &f), <[f64]>::to_vec);
            f.h.copy_from_slice(self.embed(context[0]));
            for (ratio, v) in f.ratios.iter().zip(&f.values) {
                f.h.iter_mut().zip(v).for_each(|(h, v)| *h += ratio * v);
            }
        } else {
            for (&id, matrix) in context.iter().zip(middle.chunks(d * d)) {
                add_to(&mut f.h, &mat_vec(matrix, self.embed(id)));
            }
            f.h.iter_mut().for_each(|h| *h = h.tanh());
        }
        f.scores = mat_vec(&p[l.out], &f.h).iter().zip(&p[l.bias]).map(|(s, b)| s + b).collect();
        f
    }

    /// 줄의 시작 표시는 보지 않는다. 보게 두면 글자 대신 "몇 번째 자리인가"만 외운다.
    fn ratios(&self, context: &[usize], f: &Forward) -> Vec<f64> {
        let root = (self.design.size as f64).sqrt();
        let seen = visible(context);
        let mut ratios =
            softmax(&f.keys[..seen].iter().map(|k| dot(&f.query, k) / root).collect::<Vec<_>>());
        ratios.resize(context.len(), 0.0);
        ratios
    }

    /// 문제 하나의 어텐션 비율과 예측 확률. 어텐션이 없으면 비율은 비어 있다.
    pub fn look(&self, problem: usize, given: Option<&[f64]>) -> (Vec<f64>, Vec<f64>) {
        let f = self.run(&self.problems[problem].context, given);
        (f.ratios, softmax(&f.scores))
    }

    pub fn loss(&self) -> f64 {
        let total: f64 = self
            .problems
            .iter()
            .map(|q| cross_entropy(&self.run(&q.context, None).scores, q.target))
            .sum();
        total / self.problems.len() as f64
    }

    fn add_grad(&self, problem: &Problem, grad: &mut [f64]) {
        let l = self.layout();
        let p = &self.params;
        let d = self.design.size;
        let context = &problem.context;
        let f = self.run(context, None);
        let mut d_scores = softmax(&f.scores);
        d_scores[problem.target] -= 1.0;
        add_to(&mut grad[l.bias], &d_scores);
        add_outer(&mut grad[l.out.clone()], &d_scores, &f.h);
        let mut d_h = vec![0.0; d];
        add_back(&p[l.out], &d_scores, &mut d_h);

        let middle = &p[l.middle.clone()];
        if !self.design.attention {
            d_h.iter_mut().zip(&f.h).for_each(|(g, h)| *g *= 1.0 - h * h);
            for (j, &id) in context.iter().enumerate() {
                let at = l.middle.start + j * d * d;
                add_outer(&mut grad[at..at + d * d], &d_h, self.embed(id));
                add_back(&middle[j * d * d..][..d * d], &d_h, &mut grad[id * d..][..d]);
            }
            return;
        }

        let (q, rest) = middle.split_at(d * d);
        let (k, v) = rest.split_at(d * d);
        let [q_at, k_at, v_at] = [0, 1, 2].map(|i| {
            let start = l.middle.start + i * d * d;
            start..start + d * d
        });
        add_to(&mut grad[context[0] * d..][..d], &d_h);
        // 비율을 조금 늘릴 때 손실이 얼마나 바뀌는지에서, 소프트맥스를 거꾸로 지나 점수의 기울기를 얻는다.
        let d_ratios: Vec<f64> = f.values.iter().map(|v| dot(&d_h, v)).collect();
        let mean = dot(&f.ratios, &d_ratios);
        let mut d_query = vec![0.0; d];
        for (j, &id) in context.iter().enumerate() {
            let d_value: Vec<f64> = d_h.iter().map(|g| g * f.ratios[j]).collect();
            add_outer(&mut grad[v_at.clone()], &d_value, self.embed(id));
            add_back(v, &d_value, &mut grad[id * d..][..d]);

            let d_match = f.ratios[j] * (d_ratios[j] - mean) / (d as f64).sqrt();
            d_query.iter_mut().zip(&f.keys[j]).for_each(|(g, k)| *g += d_match * k);
            let d_key: Vec<f64> = f.query.iter().map(|q| d_match * q).collect();
            add_outer(&mut grad[k_at.clone()], &d_key, &f.placed[j]);
            let mut d_placed = vec![0.0; d];
            add_back(k, &d_key, &mut d_placed);
            add_to(&mut grad[id * d..][..d], &d_placed);
            add_to(&mut grad[l.place.start + j * d..][..d], &d_placed);
        }
        add_outer(&mut grad[q_at], &d_query, &f.placed[0]);
        let mut d_placed = vec![0.0; d];
        add_back(q, &d_query, &mut d_placed);
        add_to(&mut grad[context[0] * d..][..d], &d_placed);
        add_to(&mut grad[l.place.start..][..d], &d_placed);
    }

    /// 모든 문제의 평균 기울기.
    pub fn grad(&self) -> Vec<f64> {
        let mut grad = vec![0.0; self.params.len()];
        self.problems.iter().for_each(|q| self.add_grad(q, &mut grad));
        let n = self.problems.len() as f64;
        grad.iter_mut().for_each(|g| *g /= n);
        grad
    }

    pub fn step(&mut self, lr: f64) {
        let grad = self.grad();
        descend(&mut self.params, &grad, lr);
    }

    /// 문장 하나를 처음부터 쓴다. 줄바꿈이 나오거나 `max_len`글자가 되면 멈춘다.
    pub fn generate(&mut self, start: usize, max_len: usize) -> Vec<usize> {
        let mut ids = vec![LINE];
        if start != LINE {
            ids.push(start);
        }
        while ids.len() <= max_len {
            let context: Vec<usize> = ids.iter().rev().take(self.design.context).copied().collect();
            let next = {
                let probs = softmax(&self.run(&context, None).scores);
                self.rng.pick(&probs)
            };
            if next == LINE {
                break;
            }
            ids.push(next);
        }
        ids.split_off(1)
    }
}

/// 어텐션이 볼 수 있는 글자 수. 다른 글자가 있으면 맨 끝의 줄바꿈은 가린다.
fn visible(context: &[usize]) -> usize {
    let n = context.len();
    if n > 1 && context[n - 1] == LINE { n - 1 } else { n }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ANIMALS: &str = "\n나비가 꽃에 앉는다\n새가 나무에 앉는다\n고양이가 집에 앉는다\n나비가 꽃을 본다\n새가 나무를 본다\n고양이가 집을 본다\n";
    const WITH: Design = Design { context: 8, size: 16, attention: true };
    const WITHOUT: Design = Design { context: 8, size: 16, attention: false };

    fn trained(design: Design, times: usize) -> Workshop {
        let mut w = Workshop::new(ANIMALS, design, 12345).unwrap();
        (0..times).for_each(|_| w.step(1.0));
        w
    }

    #[test]
    fn grad_matches_slope() {
        for attention in [true, false] {
            let mut w = trained(Design { context: 4, size: 4, attention }, 50);
            let (grad, h) = (w.grad(), 1e-5);
            for (i, g) in grad.iter().enumerate() {
                let before = w.params[i];
                w.params[i] = before + h;
                let up = w.loss();
                w.params[i] = before - h;
                let down = w.loss();
                w.params[i] = before;
                let slope = (up - down) / (2.0 * h);
                assert!((slope - g).abs() < 1e-7, "어텐션 {attention}, 파라미터 {i}: {slope} vs {g}");
            }
        }
    }

    #[test]
    fn param_count_follows_design() {
        assert_eq!(WITH.param_count(19), 1523);
        assert_eq!(WITHOUT.param_count(19), 2675);
        assert_eq!(Workshop::new(ANIMALS, WITH, 1).unwrap().params.len(), 1523);
    }

    #[test]
    fn untrained_model_depends_only_on_bias() {
        for design in [WITH, WITHOUT] {
            let mut w = Workshop::new(ANIMALS, design, 7).unwrap();
            let kinds = w.vocab.len();
            assert_eq!(kinds, 19);
            assert!((w.loss() - 19f64.ln()).abs() < 1e-12);
            let start = w.params.len() - kinds;
            w.params[start] = 1.5; // 줄바꿈의 기본 점수
            let share = w.problems.iter().filter(|q| q.target == LINE).count() as f64
                / w.problems.len() as f64;
            let expected = (1.5f64.exp() + 18.0).ln() - 1.5 * share;
            assert!((w.loss() - expected).abs() < 1e-12);
        }
    }

    #[test]
    fn learns_animals() {
        for design in [WITH, WITHOUT] {
            assert!(trained(design, 200).loss() < 0.4);
        }
    }

    #[test]
    fn line_start_is_hidden() {
        let w = trained(WITH, 100);
        for (i, q) in w.problems.iter().enumerate() {
            let (ratios, _) = w.look(i, None);
            assert_eq!(ratios.len(), q.context.len());
            assert!((ratios.iter().sum::<f64>() - 1.0).abs() < 1e-12);
            if q.context.len() > 1 && *q.context.last().unwrap() == LINE {
                assert_eq!(*ratios.last().unwrap(), 0.0);
            }
        }
    }

    #[test]
    fn given_ratios_match() {
        let w = trained(WITH, 100);
        for i in 0..w.problems.len() {
            let (ratios, probs) = w.look(i, None);
            assert_eq!(w.look(i, Some(&ratios)).1, probs);
        }
    }

    #[test]
    fn contexts_stay_in_line() {
        let w = Workshop::new("\n가나\n다가\n", Design { context: 8, ..WITH }, 1).unwrap();
        let seen: Vec<_> = w.problems.iter().map(|q| (q.context.clone(), q.target)).collect();
        assert_eq!(seen, [
            (vec![0], 1), (vec![1, 0], 2), (vec![2, 1, 0], 0),
            (vec![0], 3), (vec![3, 0], 1), (vec![1, 3, 0], 0),
        ]);
        let short = Workshop::new("\n가나다\n", Design { context: 1, ..WITHOUT }, 1).unwrap();
        assert!(short.problems.iter().all(|q| q.context.len() == 1));
    }

    #[test]
    fn text_limits() {
        let text = |n: u32, kinds: u32| -> String {
            let body = (0..n - 2).map(|i| char::from_u32(0xAC00 + i % (kinds - 1)).unwrap());
            std::iter::once('\n').chain(body).chain(['\n']).collect()
        };
        let problem = |t: &str| Workshop::new(t, WITH, 1).err();
        assert_eq!(problem("\n\n"), Some(TextProblem::Few));
        assert_eq!(problem("\n가가\n"), Some(TextProblem::Few));
        assert_eq!(problem("\n가나\n"), None);
        assert_eq!(problem(&text(300, 40)), None);
        assert_eq!(problem(&text(301, 40)), Some(TextProblem::Long));
        assert_eq!(problem(&text(300, 41)), Some(TextProblem::Many));
    }

    #[test]
    fn writes_until_line_end() {
        let mut w = trained(WITH, 300);
        let lines: Vec<Vec<usize>> = (0..20).map(|_| w.generate(LINE, 30)).collect();
        assert!(lines.iter().all(|l| l.len() <= 30 && !l.contains(&LINE)));
        let known = lines.iter().filter(|l| {
            let line: String = l.iter().map(|&i| w.vocab[i]).collect();
            ANIMALS.contains(&format!("\n{line}\n"))
        });
        assert!(known.count() >= 10);
    }

    #[test]
    fn writes_from_chosen_letter() {
        let mut w = trained(WITH, 300);
        for start in 1..w.vocab.len() {
            let line = w.generate(start, 30);
            assert!(line[0] == start && line.len() <= 30 && !line.contains(&LINE));
        }
        assert_eq!(w.generate(1, 1), [1]);
    }
}
