#![forbid(unsafe_code)]

/// 256-bit unsigned integer stored in little-endian 64-bit limbs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct U256(pub [u64; 4]);

impl U256 {
    pub const ZERO: Self = Self([0, 0, 0, 0]);
    pub const ONE: Self = Self([1, 0, 0, 0]);

    #[inline]
    pub const fn from_u64(v: u64) -> Self {
        Self([v, 0, 0, 0])
    }

    #[inline]
    pub const fn to_u64_checked(self) -> Option<u64> {
        if self.0[1] == 0 && self.0[2] == 0 && self.0[3] == 0 {
            Some(self.0[0])
        } else {
            None
        }
    }

    /// Multiplies `self` by `base` and adds `digit`, returning `None` on overflow (>= 2^256).
    fn mul_add_checked(self, base: u64, digit: u64) -> Option<Self> {
        let mut out = [0u64; 4];
        let mut carry = digit as u128;
        let b = base as u128;
        for i in 0..4 {
            let v = (self.0[i] as u128) * b + carry;
            out[i] = v as u64;
            carry = v >> 64;
        }
        if carry != 0 {
            None
        } else {
            Some(Self(out))
        }
    }

    /// Parses an ASCII decimal literal. Returns `None` if value >= 2^256 or invalid digit.
    pub fn parse_dec(s: &str) -> Option<Self> {
        let mut acc = Self::ZERO;
        for &b in s.as_bytes() {
            if !b.is_ascii_digit() {
                return None;
            }
            acc = acc.mul_add_checked(10, (b - b'0') as u64)?;
        }
        Some(acc)
    }

    /// Parses an ASCII hexadecimal literal (without 0x prefix). Returns `None` if value >= 2^256.
    pub fn parse_hex(s: &str) -> Option<Self> {
        let mut acc = Self::ZERO;
        for &b in s.as_bytes() {
            let d = match b {
                b'0'..=b'9' => (b - b'0') as u64,
                b'a'..=b'f' => (b - b'a' + 10) as u64,
                b'A'..=b'F' => (b - b'A' + 10) as u64,
                _ => return None,
            };
            acc = acc.mul_add_checked(16, d)?;
        }
        Some(acc)
    }

    /// Returns `(be_bytes, start_idx)` where `&be_bytes[start_idx..32]` is the minimal big-endian
    /// encoding (length 1..=32; zero encodes as single byte `[0x00]`).
    pub fn minimal_be_bytes(self) -> ([u8; 32], usize) {
        let mut buf = [0u8; 32];
        for i in 0..4 {
            let limb = self.0[3 - i].to_be_bytes();
            let base = i * 8;
            buf[base..base + 8].copy_from_slice(&limb);
        }
        let mut start = 0usize;
        while start < 31 && buf[start] == 0 {
            start += 1;
        }
        (buf, start)
    }

    /// Returns minimal big-endian byte length (1..=32), matching Python's `max(1, (v.bit_length()+7)//8)`.
    #[inline]
    pub fn minimal_be_len(self) -> usize {
        let (_, start) = self.minimal_be_bytes();
        32 - start
    }
}
