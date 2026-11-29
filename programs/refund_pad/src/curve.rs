//! Constant-product bonding curve, priced by tokens outstanding.
//!
//! The curve's state is a single number: how many tokens are currently held
//! by buyers (`tokens_sold`). Virtual reserves are derived from it:
//!
//!   virtual_token = virtual_token_initial - tokens_sold
//!   virtual_sol   = k / virtual_token          (k = initial product)
//!
//! When someone refunds, their tokens go back to the curve and the price
//! steps back down. Refunds always pay a buyer's own recorded cost, never the
//! curve price, so the escrow is solvent regardless of rounding here.

pub struct BuyQuote {
    /// Tokens the buyer receives.
    pub tokens_out: u64,
    /// Lamports actually charged (less than `sol_in` only on the final fill).
    pub sol_cost: u64,
    /// True if this buy sells the last curve token (graduation).
    pub fills_curve: bool,
}

fn ceil_div(a: u128, b: u128) -> Option<u128> {
    if b == 0 {
        return None;
    }
    Some(a / b + u128::from(a % b != 0))
}

pub fn quote_buy(
    virtual_sol_initial: u64,
    virtual_token_initial: u64,
    curve_supply: u64,
    tokens_sold: u64,
    sol_in: u64,
) -> Option<BuyQuote> {
    let k = (virtual_sol_initial as u128).checked_mul(virtual_token_initial as u128)?;
    let vt_now = (virtual_token_initial as u128).checked_sub(tokens_sold as u128)?;
    let remaining = (curve_supply as u128).checked_sub(tokens_sold as u128)?;
    // Round the SOL side up and the token side up: both rounding errors go
    // against the buyer, never against the escrow.
    let vs_now = ceil_div(k, vt_now)?;
    let vs_new = vs_now.checked_add(sol_in as u128)?;
    let vt_new = ceil_div(k, vs_new)?;
    let tokens_out = vt_now.saturating_sub(vt_new);

    if tokens_out >= remaining {
        // Final fill: sell exactly what is left and charge only its cost.
        let vt_end = vt_now.checked_sub(remaining)?;
        let cost = ceil_div(k, vt_end)?.saturating_sub(vs_now);
        let cost = cost.min(sol_in as u128);
        Some(BuyQuote {
            tokens_out: u64::try_from(remaining).ok()?,
            sol_cost: u64::try_from(cost).ok()?,
            fills_curve: true,
        })
    } else {
        Some(BuyQuote {
            tokens_out: u64::try_from(tokens_out).ok()?,
            sol_cost: sol_in,
            fills_curve: false,
        })
    }
}

pub fn bps_of(amount: u64, bps: u16) -> Option<u64> {
    u64::try_from((amount as u128).checked_mul(bps as u128)? / 10_000).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    const VS: u64 = 30_000_000_000;
    const VT: u64 = 1_073_000_000_000_000;
    const CURVE: u64 = 793_100_000_000_000;

    #[test]
    fn full_curve_costs_about_85_sol() {
        let q = quote_buy(VS, VT, CURVE, 0, 1_000_000_000_000).unwrap();
        assert!(q.fills_curve);
        assert_eq!(q.tokens_out, CURVE);
        // 30 * 793.1 / 279.9 = 85.005...
        assert!(q.sol_cost > 85_000_000_000 && q.sol_cost < 85_010_000_000);
    }

    #[test]
    fn price_rises_along_the_curve() {
        let a = quote_buy(VS, VT, CURVE, 0, 1_000_000_000).unwrap();
        let b = quote_buy(VS, VT, CURVE, a.tokens_out, 1_000_000_000).unwrap();
        assert!(b.tokens_out < a.tokens_out);
        assert!(!a.fills_curve && !b.fills_curve);
    }

    #[test]
    fn split_buys_never_beat_one_buy() {
        let one = quote_buy(VS, VT, CURVE, 0, 2_000_000_000).unwrap();
        let a = quote_buy(VS, VT, CURVE, 0, 1_000_000_000).unwrap();
        let b = quote_buy(VS, VT, CURVE, a.tokens_out, 1_000_000_000).unwrap();
        assert!(a.tokens_out + b.tokens_out <= one.tokens_out);
    }

    #[test]
    fn final_fill_is_clipped() {
        let sold = CURVE - 1_000_000;
        let q = quote_buy(VS, VT, CURVE, sold, 5_000_000_000).unwrap();
        assert!(q.fills_curve);
        assert_eq!(q.tokens_out, 1_000_000);
        assert!(q.sol_cost < 5_000_000_000);
    }
}
