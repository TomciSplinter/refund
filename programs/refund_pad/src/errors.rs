use anchor_lang::prelude::*;

#[error_code]
pub enum PadError {
    #[msg("Only the admin can do this")]
    Unauthorized,
    #[msg("Fee is above the hard cap")]
    FeeTooHigh,
    #[msg("Invalid curve or timing parameters")]
    InvalidParams,
    #[msg("Paused: no new launches or buys; refunds stay open")]
    Paused,
    #[msg("Name, symbol or URI is too long or empty")]
    InvalidMetadata,
    #[msg("Buy is below the minimum size")]
    BuyTooSmall,
    #[msg("Launch is not open for buys")]
    NotActive,
    #[msg("Launch deadline has passed")]
    DeadlinePassed,
    #[msg("Slippage: fewer tokens than the minimum requested")]
    SlippageExceeded,
    #[msg("Early exits are locked in the final window before the deadline")]
    ExitLocked,
    #[msg("Before the deadline only the position owner can exit")]
    OnlyOwnerBeforeDeadline,
    #[msg("Launch has graduated, refunds are closed")]
    RefundClosed,
    #[msg("Launch has not graduated")]
    NotGraduated,
    #[msg("Launch has not been migrated to a pool yet")]
    NotMigrated,
    #[msg("Pool account does not match the configured pool program")]
    InvalidPoolAccount,
    #[msg("Escrow is too small to fund a pool")]
    EscrowTooSmall,
    #[msg("Math overflow")]
    MathOverflow,
}
