use anchor_lang::prelude::*;

/// Hard caps. The admin cannot set fees above these, ever.
pub const MAX_REFUND_FEE_BPS: u16 = 1_000; // 10%
pub const MAX_GRADUATION_FEE_BPS: u16 = 1_000; // 10%
pub const MAX_CREATION_FEE_LAMPORTS: u64 = 1_000_000_000; // 1 SOL
pub const MIN_BUY_LAMPORTS: u64 = 1_000_000; // 0.001 SOL
pub const MIN_DURATION_SECS: i64 = 60;
pub const MAX_DURATION_SECS: i64 = 30 * 24 * 60 * 60;
pub const MAX_MIGRATION_GRACE_SECS: i64 = 7 * 24 * 60 * 60;
pub const TOKEN_DECIMALS: u8 = 6;
pub const MAX_NAME_LEN: usize = 32;
pub const MAX_SYMBOL_LEN: usize = 10;
pub const MAX_URI_LEN: usize = 200;

/// Platform settings. Every launch copies these at creation, so changing
/// them never alters the terms of a launch that is already live.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Debug, PartialEq)]
pub struct Terms {
    /// Fee on a voluntary exit before the deadline.
    pub early_exit_fee_bps: u16,
    /// Fee on refunds after a launch fails to bond.
    pub failed_refund_fee_bps: u16,
    /// Platform cut of the escrow when a launch graduates.
    pub graduation_fee_bps: u16,
    /// Flat fee to create a launch.
    pub creation_fee_lamports: u64,
    /// How long a launch has to bond.
    pub duration_secs: i64,
    /// Early exits are disabled this long before the deadline.
    pub exit_lock_secs: i64,
    /// If a graduated launch has no pool within this window (for example the
    /// pool program is paused), buyers can refund in full.
    pub migration_grace_secs: i64,
    /// Total token supply (base units).
    pub total_supply: u64,
    /// Tokens sold on the curve; the rest seeds the pool.
    pub curve_supply: u64,
    pub virtual_sol: u64,
    pub virtual_token: u64,
}

impl Terms {
    pub fn is_valid(&self) -> bool {
        self.early_exit_fee_bps <= MAX_REFUND_FEE_BPS
            && self.failed_refund_fee_bps <= MAX_REFUND_FEE_BPS
            && self.graduation_fee_bps <= MAX_GRADUATION_FEE_BPS
            && self.creation_fee_lamports <= MAX_CREATION_FEE_LAMPORTS
            && self.duration_secs >= MIN_DURATION_SECS
            && self.duration_secs <= MAX_DURATION_SECS
            && self.exit_lock_secs >= 0
            && self.exit_lock_secs < self.duration_secs
            && self.migration_grace_secs > 0
            && self.migration_grace_secs <= MAX_MIGRATION_GRACE_SECS
            && self.curve_supply > 0
            && self.curve_supply < self.total_supply
            && self.curve_supply < self.virtual_token
            && self.virtual_sol > 0
    }
}

/// Where graduated launches get their liquidity pool. These are read live at
/// migration time (not copied into launches) so the admin can react if the
/// pool program changes its config or costs.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Debug, PartialEq)]
pub struct PoolSettings {
    /// Raydium CPMM program id.
    pub program: Pubkey,
    /// Raydium AmmConfig account (fee tier) pools are created under.
    pub amm_config: Pubkey,
    /// Lamports held back from the pool to pay rent for the pool's accounts.
    /// Raydium's own pool-creation fee is read from `amm_config` on top.
    pub rent_reserve_lamports: u64,
}

pub const MAX_POOL_RENT_RESERVE_LAMPORTS: u64 = 500_000_000; // 0.5 SOL

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub fee_recipient: Pubkey,
    pub pool: PoolSettings,
    pub paused: bool,
    pub terms: Terms,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, PartialEq, Eq, Debug)]
pub enum LaunchStatus {
    /// Bonding. Buys and refunds are open.
    Active,
    /// Curve sold out. Anyone can now trigger pool creation.
    Graduated,
    /// Pool created and its LP tokens burned. Buyers can claim their tokens.
    Migrated,
}

#[account]
#[derive(InitSpace)]
pub struct Launch {
    pub creator: Pubkey,
    pub mint: Pubkey,
    pub status: LaunchStatus,
    pub terms: Terms,
    pub created_at: i64,
    pub deadline: i64,
    pub graduated_at: i64,
    /// Tokens currently held by buyers.
    pub tokens_sold: u64,
    /// Lamports held for buyers in the escrow account. Always equals the sum
    /// of open positions' `sol_paid`.
    pub sol_escrowed: u64,
    /// Liquidity pool address, set at migration.
    pub pool: Pubkey,
    pub bump: u8,
    pub escrow_bump: u8,
}

/// One buyer's stake in one launch.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub owner: Pubkey,
    pub launch: Pubkey,
    /// What this buyer paid in. This exact amount (minus fee) is refundable.
    pub sol_paid: u64,
    /// Tokens owed to this buyer once the launch migrates.
    pub tokens: u64,
    pub bump: u8,
}
