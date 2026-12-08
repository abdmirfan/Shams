//! JavaScript number semantics, so results match the TypeScript reference
//! implementations bit for bit (the TS code stays the oracle, see
//! docs/native-core.md). Every function here mirrors one ECMAScript
//! operation exactly; tests compare them with values printed by Node
//! (tests/jsnum.rs).

/// `Math.round(x)`: the integer closest to x, ties towards +infinity.
/// (`(x + 0.5).floor()` is wrong for 0.49999999999999994 and large odd values.)
#[inline]
pub fn round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    // x - floor(x) is exact for every finite double.
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    // Math.round keeps the sign of zero: -0.5 <= x <= -0 rounds to -0, not +0.
    if r == 0.0 && x.is_sign_negative() {
        -0.0
    } else {
        r
    }
}

/// ECMAScript ToInt32 (`x | 0`, `~~x`): truncate, wrap modulo 2^32.
#[inline]
pub fn to_int32(x: f64) -> i32 {
    if !x.is_finite() {
        return 0;
    }
    let t = x.trunc();
    if (-2147483648.0..=2147483647.0).contains(&t) {
        return t as i32;
    }
    let m = t.rem_euclid(4294967296.0);
    (m as u32) as i32
}

/// `Math.imul(a, b)`.
#[inline]
pub fn imul(a: i32, b: i32) -> i32 {
    a.wrapping_mul(b)
}

/// V8's `Math.hypot(x, y, z)` (builtins/math.tq): normalise by the largest
/// absolute value, Kahan-compensated sum of squares, sqrt, rescale.
/// Plain `sqrt(x*x+y*y+z*z)` differs from it in the last bit for many inputs.
#[inline]
pub fn hypot3(x: f64, y: f64, z: f64) -> f64 {
    let (ax, ay, az) = (x.abs(), y.abs(), z.abs());
    if x.is_nan() || y.is_nan() || z.is_nan() {
        if ax == f64::INFINITY || ay == f64::INFINITY || az == f64::INFINITY {
            return f64::INFINITY;
        }
        return f64::NAN;
    }
    let mut max = 0.0f64;
    for v in [ax, ay, az] {
        if v > max {
            max = v;
        }
    }
    if max == f64::INFINITY {
        return f64::INFINITY;
    }
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0f64;
    let mut compensation = 0.0f64;
    for v in [ax, ay, az] {
        let n = v / max;
        let summand = n * n - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
}

/// Byte classes of JavaScript's `\s` (WhiteSpace + LineTerminator) for ASCII
/// and the common non-ASCII ones (U+00A0, U+FEFF, U+2028/9, U+1680, U+2000-200A,
/// U+202F, U+205F, U+3000).
#[inline]
pub fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

/// `String.prototype.trim()` / `trimStart()` whitespace set.
pub fn trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}
pub fn trim_start(s: &str) -> &str {
    s.trim_start_matches(is_js_space)
}

/// `s.split(/\s+/)`: like JS, a leading separator gives an empty first
/// field and a trailing one an empty last field.
pub fn split_ws(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0usize;
    let mut in_sep = false;
    let mut sep_start = 0usize;
    for (i, c) in s.char_indices() {
        if is_js_space(c) {
            if !in_sep {
                in_sep = true;
                sep_start = i;
            }
        } else if in_sep {
            out.push(&s[start..sep_start]);
            start = i;
            in_sep = false;
        }
    }
    if in_sep {
        out.push(&s[start..sep_start]);
        out.push("");
    } else {
        out.push(&s[start..]);
    }
    out
}

/// Length of the longest prefix of `s` that is a StrDecimalLiteral
/// (`[+-]?(Infinity|digits[.digits][e[+-]digits]|.digits[e[+-]digits])`).
fn decimal_prefix(s: &[u8]) -> usize {
    let mut i = 0;
    if i < s.len() && (s[i] == b'+' || s[i] == b'-') {
        i += 1;
    }
    if s[i..].starts_with(b"Infinity") {
        return i + 8;
    }
    let int_start = i;
    while i < s.len() && s[i].is_ascii_digit() {
        i += 1;
    }
    let mut digits = i - int_start;
    if i < s.len() && s[i] == b'.' {
        let frac_start = i + 1;
        let mut j = frac_start;
        while j < s.len() && s[j].is_ascii_digit() {
            j += 1;
        }
        if digits > 0 || j > frac_start {
            digits += j - frac_start;
            i = j;
        }
    }
    if digits == 0 {
        return 0;
    }
    if i < s.len() && (s[i] == b'e' || s[i] == b'E') {
        let mut j = i + 1;
        if j < s.len() && (s[j] == b'+' || s[j] == b'-') {
            j += 1;
        }
        let exp_start = j;
        while j < s.len() && s[j].is_ascii_digit() {
            j += 1;
        }
        if j > exp_start {
            i = j;
        }
    }
    i
}

/// `parseFloat(s)` (leading whitespace skipped, longest valid prefix, NaN if none).
pub fn parse_float(s: &str) -> f64 {
    let t = trim_start(s);
    let b = t.as_bytes();
    let n = decimal_prefix(b);
    if n == 0 {
        return f64::NAN;
    }
    let p = &t[..n];
    let (sign, body) = match p.as_bytes()[0] {
        b'-' => (-1.0, &p[1..]),
        b'+' => (1.0, &p[1..]),
        _ => (1.0, p),
    };
    if body == "Infinity" {
        return sign * f64::INFINITY;
    }
    // Rust's parser is correctly rounded, like V8's; it accepts "1." and ".5".
    match body.parse::<f64>() {
        Ok(v) => sign * v,
        Err(_) => f64::NAN,
    }
}

/// `Number(s)` / unary `+s` for the strings an OBJ or STL file holds
/// (whole string must be a decimal literal after trimming; "" -> 0).
pub fn to_number(s: &str) -> f64 {
    let t = trim(s);
    if t.is_empty() {
        return 0.0;
    }
    let b = t.as_bytes();
    if b.len() > 2 && b[0] == b'0' && matches!(b[1], b'x' | b'X' | b'o' | b'O' | b'b' | b'B') {
        let bits = match b[1] {
            b'x' | b'X' => 4,
            b'o' | b'O' => 3,
            _ => 1,
        };
        return non_decimal(&b[2..], bits);
    }
    if decimal_prefix(b) != b.len() {
        return f64::NAN;
    }
    parse_float(t)
}

/// A 0x / 0o / 0b literal's digits (no sign, at least one digit; review N5),
/// correctly rounded to the nearest double as `Number("0x...")` is, however
/// many digits (overflow gives Infinity).
fn non_decimal(digits: &[u8], bits: u32) -> f64 {
    let radix = 1u32 << bits;
    let mut vals = Vec::with_capacity(digits.len());
    for &c in digits {
        match (c as char).to_digit(radix) {
            Some(d) => vals.push(d as u64),
            None => return f64::NAN,
        }
    }
    if vals.is_empty() {
        return f64::NAN;
    }
    // The top 64 bits, then whether any bit below them is set (a sticky bit is enough
    // for round-to-nearest-even: 64 bits leave 11 below the 53 kept).
    let mut hi = 0u64;
    let mut used = 0u32; // significant bits in `hi`
    let mut shift = 0i32; // bits dropped below `hi`
    let mut sticky = false;
    for d in vals {
        for k in (0..bits).rev() {
            let bit = (d >> k) & 1;
            if used == 0 && bit == 0 {
                continue; // leading zeros
            }
            if used < 64 {
                hi = (hi << 1) | bit;
                used += 1;
            } else {
                sticky |= bit == 1;
                shift += 1;
            }
        }
    }
    if sticky {
        hi |= 1;
    }
    // u64 -> f64 rounds to nearest, ties to even; the scaling by 2^shift is exact (or Infinity).
    (hi as f64) * 2f64.powi(shift)
}

/// `parseInt(s, 10)` as an f64 (NaN when there are no digits).
pub fn parse_int10(s: &str) -> f64 {
    let t = trim_start(s);
    let b = t.as_bytes();
    let mut i = 0;
    let mut sign = 1.0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        if b[i] == b'-' {
            sign = -1.0;
        }
        i += 1;
    }
    let start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i == start {
        return f64::NAN;
    }
    let digits = &t[start..i];
    // Exact for the integers an index can be; long digit strings round like V8 (via the decimal parser).
    let v: f64 = digits.parse().unwrap_or(f64::NAN);
    sign * v
}

/// `String(x)` for the integers that appear in hash keys (EdgesGeometry): -0 prints "0".
#[inline]
pub fn int_key(x: f64) -> i64 {
    if x == 0.0 {
        0
    } else {
        x as i64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_matches_js() {
        assert_eq!(round(0.49999999999999994), 0.0);
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(-0.5), 0.0);
        // The sign of zero as in V8: Math.round(-0.5), Math.round(-0.2), Math.round(-0) are -0.
        for x in [-0.5, -0.2, -0.0, -4.9e-324] {
            assert!(round(x) == 0.0 && round(x).is_sign_negative(), "{x}");
        }
        for x in [0.0, 0.2, 0.49999999999999994] {
            assert!(round(x) == 0.0 && round(x).is_sign_positive(), "{x}");
        }
        assert_eq!(round(4503599627370497.0), 4503599627370497.0);
    }

    #[test]
    fn non_decimal_literals_as_number() {
        // Values from V8: Number("0x+1"), Number("0x"), long hex, rounding ties.
        assert!(to_number("0x+1").is_nan());
        assert!(to_number("0x").is_nan());
        assert!(to_number("0b2").is_nan());
        assert_eq!(to_number("0xff"), 255.0);
        assert_eq!(to_number("0o17"), 15.0);
        assert_eq!(to_number("0B101"), 5.0);
        assert_eq!(to_number(&format!("0x1{}", "0".repeat(40))), 2f64.powi(160));
        assert_eq!(to_number(&format!("0x{}", "f".repeat(300))), f64::INFINITY);
        // 2^53 + 1 ties to even (2^53); 2^53 + 3 ties up to 2^53 + 4; a far sticky bit rounds up.
        assert_eq!(to_number("0x20000000000001"), 9007199254740992.0);
        assert_eq!(to_number("0x20000000000003"), 9007199254740996.0);
        assert_eq!(to_number(&format!("0x20000000000001{}1", "0".repeat(30))), (9007199254740994.0) * 2f64.powi(124));
    }

    #[test]
    fn int32_wraps() {
        assert_eq!(to_int32(4294967296.0 + 5.0), 5);
        assert_eq!(to_int32(2147483648.0), -2147483648);
        assert_eq!(to_int32(-1.9), -1);
        assert_eq!(to_int32(f64::NAN), 0);
    }

    #[test]
    fn split_like_js() {
        assert_eq!(split_ws("v 1 2 3"), vec!["v", "1", "2", "3"]);
        assert_eq!(split_ws(" a  b "), vec!["", "a", "b", ""]);
        assert_eq!(split_ws(""), vec![""]);
    }

    #[test]
    fn parse_float_prefixes() {
        assert_eq!(parse_float("1.5abc"), 1.5);
        assert_eq!(parse_float("  -2e3x"), -2000.0);
        assert_eq!(parse_float("1e"), 1.0);
        assert_eq!(parse_float(".5"), 0.5);
        assert_eq!(parse_float("5."), 5.0);
        assert!(parse_float("abc").is_nan());
        assert!(parse_float(".").is_nan());
        assert_eq!(parse_float("-Infinity"), f64::NEG_INFINITY);
        assert!(to_number("1.5abc").is_nan());
        assert_eq!(to_number(" 7 "), 7.0);
        assert_eq!(parse_int10("12/3"), 12.0);
        assert_eq!(parse_int10("-3"), -3.0);
        assert!(parse_int10("").is_nan());
    }
}
