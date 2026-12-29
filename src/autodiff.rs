//! 4단계: 자동 미분기.
//!
//! 계산을 할 때마다 "무엇으로 무엇을 만들었는지"를 테이프에 적어 둔다.
//! 끝나면 테이프를 거꾸로 읽으며 연쇄법칙으로 기울기를 구한다. 식을 손으로 유도할 필요가 없다.

/// 테이프에 적힌 값의 번호.
pub type Var = usize;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Op {
    Leaf,
    Add,
    Sub,
    Mul,
    Div,
    Square,
    Exp,
    Ln,
    Tanh,
    Neg,
}

#[derive(Clone, Copy)]
pub struct Node {
    pub op: Op,
    pub a: Var,
    pub b: Var,
    pub value: f64,
}

#[derive(Default)]
pub struct Tape {
    pub nodes: Vec<Node>,
}

impl Tape {
    fn push(&mut self, op: Op, a: Var, b: Var, value: f64) -> Var {
        self.nodes.push(Node { op, a, b, value });
        self.nodes.len() - 1
    }

    pub fn value(&self, v: Var) -> f64 {
        self.nodes[v].value
    }

    pub fn leaf(&mut self, value: f64) -> Var {
        self.push(Op::Leaf, 0, 0, value)
    }

    pub fn leaves(&mut self, values: &[f64]) -> Vec<Var> {
        values.iter().map(|&v| self.leaf(v)).collect()
    }

    pub fn add(&mut self, a: Var, b: Var) -> Var {
        self.push(Op::Add, a, b, self.value(a) + self.value(b))
    }

    pub fn sub(&mut self, a: Var, b: Var) -> Var {
        self.push(Op::Sub, a, b, self.value(a) - self.value(b))
    }

    pub fn mul(&mut self, a: Var, b: Var) -> Var {
        self.push(Op::Mul, a, b, self.value(a) * self.value(b))
    }

    pub fn div(&mut self, a: Var, b: Var) -> Var {
        self.push(Op::Div, a, b, self.value(a) / self.value(b))
    }

    pub fn square(&mut self, a: Var) -> Var {
        self.push(Op::Square, a, a, self.value(a) * self.value(a))
    }

    pub fn exp(&mut self, a: Var) -> Var {
        self.push(Op::Exp, a, a, self.value(a).exp())
    }

    pub fn ln(&mut self, a: Var) -> Var {
        self.push(Op::Ln, a, a, self.value(a).ln())
    }

    pub fn tanh(&mut self, a: Var) -> Var {
        self.push(Op::Tanh, a, a, self.value(a).tanh())
    }

    pub fn neg(&mut self, a: Var) -> Var {
        self.push(Op::Neg, a, a, -self.value(a))
    }

    pub fn sum(&mut self, vars: &[Var]) -> Var {
        vars[1..].iter().fold(vars[0], |total, &v| self.add(total, v))
    }

    /// 작은 연산 하나의 미분: (∂결과/∂a, ∂결과/∂b). 자동 미분기가 아는 것은 이 표뿐이다.
    pub fn local(&self, v: Var) -> (f64, f64) {
        let n = self.nodes[v];
        let (a, b) = (self.value(n.a), self.value(n.b));
        match n.op {
            Op::Leaf => (0.0, 0.0),
            Op::Add => (1.0, 1.0),
            Op::Sub => (1.0, -1.0),
            Op::Mul => (b, a),
            Op::Div => (1.0 / b, -a / (b * b)),
            Op::Square => (2.0 * a, 0.0),
            Op::Exp => (n.value, 0.0),
            Op::Ln => (1.0 / a, 0.0),
            Op::Tanh => (1.0 - n.value * n.value, 0.0),
            Op::Neg => (-1.0, 0.0),
        }
    }

    /// `root`를 각 값으로 미분한 기울기. 뒤에서 앞으로 한 번만 훑는다.
    pub fn backward(&self, root: Var) -> Vec<f64> {
        let mut grad = vec![0.0; self.nodes.len()];
        grad[root] = 1.0; // 자기 자신에 대한 기울기
        for v in (0..=root).rev() {
            let n = self.nodes[v];
            let (da, db) = self.local(v);
            // 연쇄법칙: 뒤에서 온 기울기 × 이 연산의 미분. 여러 곳에 쓰인 값은 더해진다.
            grad[n.a] += grad[v] * da;
            grad[n.b] += grad[v] * db;
        }
        grad
    }
}

/// 놀이터의 식. 앞쪽 노드가 입력이고 마지막 노드가 L이다.
pub fn playground(kind: usize, inputs: &[f64]) -> Tape {
    let mut t = Tape::default();
    let v = t.leaves(inputs);
    match kind {
        // L = (a·b + c)²
        0 => {
            let ab = t.mul(v[0], v[1]);
            let sum = t.add(ab, v[2]);
            t.square(sum);
        }
        // L = (tanh(w₁x₁ + w₂x₂ + b) - 정답)²
        1 => {
            let first = t.mul(v[0], v[1]);
            let second = t.mul(v[2], v[3]);
            let both = t.add(first, second);
            let sum = t.add(both, v[4]);
            let out = t.tanh(sum);
            let miss = t.sub(out, v[5]);
            t.square(miss);
        }
        // L = -ln(e^w₁ / (e^w₁ + e^w₂ + e^w₃))
        _ => {
            let exp: Vec<Var> = v.iter().map(|&w| t.exp(w)).collect();
            let total = t.sum(&exp);
            let p = t.div(exp[0], total);
            let log = t.ln(p);
            t.neg(log);
        }
    }
    t
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slope_matches(kind: usize, inputs: &[f64]) {
        let tape = playground(kind, inputs);
        let grad = tape.backward(tape.nodes.len() - 1);
        for i in 0..inputs.len() {
            let at = |shift: f64| {
                let mut moved = inputs.to_vec();
                moved[i] += shift;
                playground(kind, &moved).nodes.last().unwrap().value
            };
            let slope = (at(1e-5) - at(-1e-5)) / 2e-5;
            assert!((slope - grad[i]).abs() < 1e-6, "식 {kind} 입력 {i}: {slope} vs {}", grad[i]);
        }
    }

    #[test]
    fn playground_gradients_match_numeric_slope() {
        slope_matches(0, &[2.0, 1.5, -1.0]);
        slope_matches(1, &[0.5, 1.0, -1.0, 0.5, 0.2, 1.0]);
        slope_matches(2, &[0.5, 1.0, -0.5]);
    }

    #[test]
    fn small_expression_has_known_gradients() {
        let tape = playground(0, &[2.0, 1.5, -1.0]);
        assert_eq!(tape.nodes.last().unwrap().value, 4.0);
        assert_eq!(tape.backward(5)[..3], [6.0, 8.0, 4.0]);
    }

    #[test]
    fn value_used_twice_adds_its_gradients() {
        let mut t = Tape::default();
        let a = t.leaf(3.0);
        let twice = t.add(a, a);
        let root = t.mul(twice, a); // 2a² → 4a
        assert_eq!(t.backward(root)[a], 12.0);
    }
}
