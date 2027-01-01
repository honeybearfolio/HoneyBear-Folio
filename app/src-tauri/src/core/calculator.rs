//! Exact decimal arithmetic for the assistant's `calculate` tool.
//!
//! Numbers are kept as a 128-bit integer mantissa and a decimal scale, so
//! `0.1 + 0.2` is exactly `0.3`. Results that do not terminate within
//! [`MAX_SCALE`] decimal places are rounded half away from zero.

const MAX_SCALE: u32 = 18;
const MAX_EXPR_LEN: usize = 500;
const MAX_DEPTH: usize = 64;
const MAX_EXPONENT: i128 = 64;

/// A decimal value: `m / 10^s`. Invariant: `s <= MAX_SCALE` outside of
/// intermediate multiplication results, which are rounded immediately.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Dec {
    m: i128,
    s: u32,
}

fn overflow() -> String {
    "result is too large".to_string()
}

fn pow10(n: u32) -> Result<i128, String> {
    10i128.checked_pow(n).ok_or_else(overflow)
}

/// Integer division rounding half away from zero.
fn div_round(n: i128, d: i128) -> i128 {
    let q = n / d;
    let r = n % d;
    if r.abs() * 2 >= d.abs() {
        q + n.signum() * d.signum()
    } else {
        q
    }
}

impl Dec {
    fn integer(m: i128) -> Dec {
        Dec { m, s: 0 }
    }

    /// Reduces the scale to `s` decimal places, rounding half away from zero.
    fn round_to(self, s: u32) -> Result<Dec, String> {
        if self.s <= s {
            return Ok(self);
        }
        let d = pow10(self.s - s)?;
        Ok(Dec {
            m: div_round(self.m, d),
            s,
        })
    }

    fn add(self, other: Dec) -> Result<Dec, String> {
        let s = self.s.max(other.s);
        let a = self
            .m
            .checked_mul(pow10(s - self.s)?)
            .ok_or_else(overflow)?;
        let b = other
            .m
            .checked_mul(pow10(s - other.s)?)
            .ok_or_else(overflow)?;
        Ok(Dec {
            m: a.checked_add(b).ok_or_else(overflow)?,
            s,
        })
    }

    fn neg(self) -> Result<Dec, String> {
        Ok(Dec {
            m: self.m.checked_neg().ok_or_else(overflow)?,
            s: self.s,
        })
    }

    fn mul(self, other: Dec) -> Result<Dec, String> {
        let m = self.m.checked_mul(other.m).ok_or_else(overflow)?;
        Dec {
            m,
            s: self.s + other.s,
        }
        .round_to(MAX_SCALE)
    }

    fn div(self, other: Dec) -> Result<Dec, String> {
        if other.m == 0 {
            return Err("division by zero".to_string());
        }
        // self / other = (self.m / other.m) * 10^(other.s - self.s); scale the
        // quotient to MAX_SCALE decimal places.
        let k = MAX_SCALE + other.s - self.s;
        let numerator = self.m.checked_mul(pow10(k)?).ok_or_else(overflow)?;
        Ok(Dec {
            m: div_round(numerator, other.m),
            s: MAX_SCALE,
        })
    }

    fn percent(self) -> Result<Dec, String> {
        Dec {
            m: self.m,
            s: self.s + 2,
        }
        .round_to(MAX_SCALE)
    }

    fn pow(self, exponent: Dec) -> Result<Dec, String> {
        let unit = pow10(exponent.s)?;
        if exponent.m % unit != 0 {
            return Err("exponent must be an integer".to_string());
        }
        let n = exponent.m / unit;
        if n.abs() > MAX_EXPONENT {
            return Err(format!(
                "exponent must be between -{MAX_EXPONENT} and {MAX_EXPONENT}"
            ));
        }
        let mut result = Dec::integer(1);
        for _ in 0..n.abs() {
            result = result.mul(self)?;
        }
        if n < 0 {
            Dec::integer(1).div(result)
        } else {
            Ok(result)
        }
    }

    fn format(self) -> String {
        if self.m == 0 {
            return "0".to_string();
        }
        let sign = if self.m < 0 { "-" } else { "" };
        let digits = format!(
            "{:0>width$}",
            self.m.unsigned_abs(),
            width = self.s as usize + 1
        );
        let split = digits.len() - self.s as usize;
        let (int_part, frac_part) = digits.split_at(split);
        let frac = frac_part.trim_end_matches('0');
        if frac.is_empty() {
            format!("{sign}{int_part}")
        } else {
            format!("{sign}{int_part}.{frac}")
        }
    }
}

struct Parser {
    chars: Vec<char>,
    pos: usize,
    depth: usize,
}

impl Parser {
    fn peek(&mut self) -> Option<char> {
        while self.chars.get(self.pos).is_some_and(|c| c.is_whitespace()) {
            self.pos += 1;
        }
        self.chars.get(self.pos).copied()
    }

    fn advance(&mut self) {
        self.pos += 1;
    }

    fn unexpected(&mut self) -> String {
        match self.peek() {
            Some(c) => format!("unexpected character '{c}'"),
            None => "unexpected end of expression".to_string(),
        }
    }

    fn expr(&mut self) -> Result<Dec, String> {
        let mut value = self.term()?;
        loop {
            match self.peek() {
                Some('+') => {
                    self.advance();
                    value = value.add(self.term()?)?;
                }
                Some('-') => {
                    self.advance();
                    value = value.add(self.term()?.neg()?)?;
                }
                _ => return Ok(value),
            }
        }
    }

    fn term(&mut self) -> Result<Dec, String> {
        let mut value = self.unary()?;
        loop {
            match self.peek() {
                Some('*') => {
                    self.advance();
                    value = value.mul(self.unary()?)?;
                }
                Some('/') => {
                    self.advance();
                    value = value.div(self.unary()?)?;
                }
                _ => return Ok(value),
            }
        }
    }

    fn unary(&mut self) -> Result<Dec, String> {
        match self.peek() {
            Some('-') => {
                self.advance();
                self.unary()?.neg()
            }
            Some('+') => {
                self.advance();
                self.unary()
            }
            _ => self.power(),
        }
    }

    /// `^` binds tighter than unary minus, so `-2^2` is `-4`.
    fn power(&mut self) -> Result<Dec, String> {
        let base = self.postfix()?;
        if self.peek() == Some('^') {
            self.advance();
            let exponent = self.unary()?;
            return base.pow(exponent);
        }
        Ok(base)
    }

    fn postfix(&mut self) -> Result<Dec, String> {
        let mut value = self.primary()?;
        while self.peek() == Some('%') {
            self.advance();
            value = value.percent()?;
        }
        Ok(value)
    }

    fn primary(&mut self) -> Result<Dec, String> {
        match self.peek() {
            Some('(') => {
                self.advance();
                self.depth += 1;
                if self.depth > MAX_DEPTH {
                    return Err("parentheses are nested too deeply".to_string());
                }
                let value = self.expr()?;
                if self.peek() != Some(')') {
                    return Err("missing closing parenthesis".to_string());
                }
                self.advance();
                self.depth -= 1;
                Ok(value)
            }
            Some(c) if c.is_ascii_digit() || c == '.' => self.number(),
            _ => Err(self.unexpected()),
        }
    }

    fn number(&mut self) -> Result<Dec, String> {
        let mut m: i128 = 0;
        let mut s: u32 = 0;
        let mut seen_point = false;
        let mut seen_digit = false;
        while let Some(c) = self.chars.get(self.pos).copied() {
            if let Some(d) = c.to_digit(10) {
                seen_digit = true;
                m = m
                    .checked_mul(10)
                    .and_then(|v| v.checked_add(i128::from(d)))
                    .ok_or_else(overflow)?;
                if seen_point {
                    s += 1;
                    if s > MAX_SCALE {
                        return Err(format!("at most {MAX_SCALE} decimal places are supported"));
                    }
                }
            } else if c == '.' && !seen_point {
                seen_point = true;
            } else {
                break;
            }
            self.pos += 1;
        }
        if !seen_digit {
            return Err("expected a number after '.'".to_string());
        }
        Ok(Dec { m, s })
    }
}

/// Evaluates an arithmetic expression exactly and returns the result as a
/// plain decimal string (no exponent notation, no trailing zeros).
///
/// Supports `+ - * / ^`, postfix `%` (divide by 100), and parentheses.
/// `^` takes an integer exponent (negative allowed, magnitude up to 64).
pub fn evaluate(expression: &str) -> Result<String, String> {
    let trimmed = expression.trim();
    if trimmed.is_empty() {
        return Err("expression is empty".to_string());
    }
    if trimmed.chars().count() > MAX_EXPR_LEN {
        return Err(format!(
            "expression is longer than {MAX_EXPR_LEN} characters"
        ));
    }
    let mut parser = Parser {
        chars: trimmed.chars().collect(),
        pos: 0,
        depth: 0,
    };
    let value = parser.expr()?;
    if parser.peek().is_some() {
        return Err(parser.unexpected());
    }
    Ok(value.format())
}
