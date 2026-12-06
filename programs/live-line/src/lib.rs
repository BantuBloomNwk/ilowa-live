//! Live Line: long or short a team while the match is live, with up to 3x leverage, cash out any minute.
//!
//! Each market is one outcome of one match (home win, draw, away win). Its price is that outcome's live
//! probability from TxLINE, between 0 and 1, scaled by PRICE_SCALE. One unit of size pays one dollar if the
//! outcome happens. Positions open at the top of TxLINE's confidence band and close at the bottom (the
//! provider's own uncertainty is the spread). At the final whistle the price snaps to 1 or 0.
//!
//! The pool of liquidity takes the other side of every trade, and every open is checked against the pool's
//! worst case at settlement. Trading suspends around goals and VAR (the keeper posts the score feed's state)
//! and the program suspends by itself if a single mark jumps more than the limit, so a goal that doesn't
//! stand can't liquidate anyone.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

declare_id!("3YApBY2HdUBvVXKe5BaQXLESo1WM4BWmJdmiQb1mS5YC");

/// A probability of 1.
pub const PRICE_SCALE: u64 = 1_000_000;
pub const BPS: u64 = 10_000;
pub const USDC_DECIMALS: u8 = 6;
/// Hard limits the admin can't exceed.
pub const MAX_LEVERAGE: u8 = 3;
pub const MAX_FEE_BPS: u16 = 200;

pub const CONFIG_SEED: &[u8] = b"config";
pub const VAULT_SEED: &[u8] = b"vault";
pub const MARKET_SEED: &[u8] = b"market";
pub const TRADER_SEED: &[u8] = b"trader";
pub const POSITION_SEED: &[u8] = b"position";

#[program]
pub mod live_line {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, settings: Settings) -> Result<()> {
        settings.check()?;
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.keeper = settings.keeper;
        c.usdc_mint = ctx.accounts.usdc_mint.key();
        c.settings = settings;
        c.pool = 0;
        c.locked = 0;
        c.bump = ctx.bumps.config;
        c.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    /// The admin adjusts the risk settings, always inside the hard limits.
    pub fn set_settings(ctx: Context<AdminOnly>, settings: Settings) -> Result<()> {
        settings.check()?;
        let c = &mut ctx.accounts.config;
        c.keeper = settings.keeper;
        c.settings = settings;
        Ok(())
    }

    pub fn fund_pool(ctx: Context<PoolMove>, amount: u64) -> Result<()> {
        require!(amount > 0, LiveError::ZeroAmount);
        let a = &ctx.accounts;
        token::transfer_checked(
            CpiContext::new(a.token_program.key(), TransferChecked {
                from: a.admin_usdc.to_account_info(), mint: a.usdc_mint.to_account_info(),
                to: a.vault.to_account_info(), authority: a.admin.to_account_info() }),
            amount, USDC_DECIMALS,
        )?;
        let c = &mut ctx.accounts.config;
        c.pool = c.pool.checked_add(amount).ok_or(LiveError::Math)?;
        Ok(())
    }

    /// Never below what open positions could need at settlement.
    pub fn defund_pool(ctx: Context<PoolMove>, amount: u64) -> Result<()> {
        require!(amount > 0, LiveError::ZeroAmount);
        let c = &ctx.accounts.config;
        require!(c.pool.checked_sub(c.locked).ok_or(LiveError::Math)? >= amount, LiveError::PoolCommitted);
        let (bump, a) = (c.bump, &ctx.accounts);
        token::transfer_checked(
            CpiContext::new_with_signer(a.token_program.key(), TransferChecked {
                from: a.vault.to_account_info(), mint: a.usdc_mint.to_account_info(),
                to: a.admin_usdc.to_account_info(), authority: a.config.to_account_info() },
                &[&[CONFIG_SEED, &[bump]]]),
            amount, USDC_DECIMALS,
        )?;
        let c = &mut ctx.accounts.config;
        c.pool -= amount;
        Ok(())
    }

    pub fn create_market(ctx: Context<CreateMarket>, fixture_id: u64, outcome: u8, kickoff: i64) -> Result<()> {
        require!(outcome <= 2, LiveError::BadOutcome);
        let m = &mut ctx.accounts.market;
        m.fixture_id = fixture_id;
        m.outcome = outcome;
        m.kickoff = kickoff;
        m.state = MarketState::Open as u8;
        m.final_price = 0;
        m.bump = ctx.bumps.market;
        Ok(())
    }

    /// The keeper's live mark: probability, TxLINE's confidence band, the match clock and the score feed's
    /// state. A single move larger than the jump limit suspends the market for the cooldown by itself.
    pub fn post_mark(ctx: Context<PostMark>, mark: MarkInput) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(mark.low <= mark.price && mark.price <= mark.high && mark.high <= PRICE_SCALE as u32, LiveError::BadMark);
        let s = ctx.accounts.config.settings;
        let m = &mut ctx.accounts.market;
        require!(m.state != MarketState::Settled as u8, LiveError::Settled);
        require!(mark.seq > m.seq, LiveError::StaleSequence);
        let jumped = m.mark_ts != 0 && (mark.price as i64 - m.price as i64).unsigned_abs() > s.jump as u64;
        m.price = mark.price;
        m.low = mark.low;
        m.high = mark.high;
        m.clock_secs = mark.clock_secs;
        m.seq = mark.seq;
        m.mark_ts = now;
        if mark.suspended || jumped {
            m.state = MarketState::Suspended as u8;
            // a jump holds the market for the full cooldown even if the keeper says all clear
            if jumped { m.suspended_until = m.suspended_until.max(now + s.cooldown_secs as i64); }
            emit!(Suspended { fixture_id: m.fixture_id, outcome: m.outcome, price: mark.price, by_jump: jumped, reason: mark.reason });
        } else if now >= m.suspended_until {
            m.state = MarketState::Open as u8;
        }
        Ok(())
    }

    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, LiveError::ZeroAmount);
        let a = &ctx.accounts;
        token::transfer_checked(
            CpiContext::new(a.token_program.key(), TransferChecked {
                from: a.owner_usdc.to_account_info(), mint: a.usdc_mint.to_account_info(),
                to: a.vault.to_account_info(), authority: a.owner.to_account_info() }),
            amount, USDC_DECIMALS,
        )?;
        let t = &mut ctx.accounts.trader;
        if t.owner == Pubkey::default() { t.owner = ctx.accounts.owner.key(); t.bump = ctx.bumps.trader; }
        t.balance = t.balance.checked_add(amount).ok_or(LiveError::Math)?;
        Ok(())
    }

    /// Only the owner, only to the owner's own dollar account.
    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        require!(amount > 0, LiveError::ZeroAmount);
        require!(ctx.accounts.trader.balance >= amount, LiveError::Insufficient);
        let bump = ctx.accounts.config.bump;
        let a = &ctx.accounts;
        token::transfer_checked(
            CpiContext::new_with_signer(a.token_program.key(), TransferChecked {
                from: a.vault.to_account_info(), mint: a.usdc_mint.to_account_info(),
                to: a.owner_usdc.to_account_info(), authority: a.config.to_account_info() },
                &[&[CONFIG_SEED, &[bump]]]),
            amount, USDC_DECIMALS,
        )?;
        ctx.accounts.trader.balance -= amount;
        Ok(())
    }

    /// A session key may open and close positions until it expires. It can never withdraw.
    pub fn set_session(ctx: Context<SetSession>, session: Pubkey, expires_at: i64) -> Result<()> {
        let t = &mut ctx.accounts.trader;
        t.session = session;
        t.session_expires = expires_at;
        Ok(())
    }

    /// Opens a position, or adds to one on the same side. Longs buy at the top of the band, shorts sell at
    /// the bottom. The margin is the position's most possible loss divided by the leverage.
    pub fn open(ctx: Context<Trade>, side: u8, size: u64, leverage: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(size > 0, LiveError::ZeroAmount);
        require!(side <= 1, LiveError::BadSide);
        let s = ctx.accounts.config.settings;
        require!(leverage >= 1 && leverage <= s.max_leverage, LiveError::BadLeverage);
        authorised(&ctx.accounts.trader, &ctx.accounts.signer.key(), now)?;
        let m = &ctx.accounts.market;
        tradable(m, &s, now)?;
        let entry = if side == Side::Long as u8 { m.high } else { m.low } as u64;
        require!(entry > 0 && entry < PRICE_SCALE, LiveError::NoRoom);
        let worst = max_loss(side, size, entry)?;
        let margin = worst.div_ceil(leverage as u64);
        let fee = mul_div(notional(size, entry)?, s.fee_bps as u64, BPS)?;
        let t = &mut ctx.accounts.trader;
        t.balance = t.balance.checked_sub(margin.checked_add(fee).ok_or(LiveError::Math)?).ok_or(LiveError::Insufficient)?;

        // add to the market's open interest, then check the pool can still cover the worst settlement
        let m = &mut ctx.accounts.market;
        let cost = mul_div(size, entry, PRICE_SCALE)?;
        if side == Side::Long as u8 { m.long_size += size; m.long_cost += cost; m.long_margin += margin; } else { m.short_size += size; m.short_cost += cost; m.short_margin += margin; }
        let need_after = pool_need(m)?;
        let c = &mut ctx.accounts.config;
        c.pool = c.pool.checked_add(fee).ok_or(LiveError::Math)?;
        let locked = c.locked.checked_sub(m.pool_need).ok_or(LiveError::Math)?.checked_add(need_after).ok_or(LiveError::Math)?;
        require!(locked <= c.pool, LiveError::PoolFull);
        c.locked = locked;
        m.pool_need = need_after;

        let p = &mut ctx.accounts.position;
        if p.size == 0 {
            p.market = m.key(); p.owner = ctx.accounts.trader.owner; p.side = side; p.bump = ctx.bumps.position;
            p.size = size; p.entry = entry as u32; p.margin = margin;
        } else {
            require!(p.side == side, LiveError::OppositeSide);
            // average entry, weighted by size
            let total = p.size.checked_add(size).ok_or(LiveError::Math)?;
            let avg = (p.size as u128 * p.entry as u128 + size as u128 * entry as u128) / total as u128;
            p.entry = avg as u32; p.size = total; p.margin = p.margin.checked_add(margin).ok_or(LiveError::Math)?;
        }
        emit!(Opened { owner: p.owner, fixture_id: m.fixture_id, outcome: m.outcome, side, size, entry: entry as u32, margin, fee });
        Ok(())
    }

    /// Cashes out the whole position at the band (longs sell at the bottom, shorts buy back at the top).
    pub fn close(ctx: Context<Trade>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        authorised(&ctx.accounts.trader, &ctx.accounts.signer.key(), now)?;
        let s = ctx.accounts.config.settings;
        tradable(&ctx.accounts.market, &s, now)?;
        let p = &ctx.accounts.position;
        require!(p.size > 0, LiveError::NoPosition);
        let exit = if p.side == Side::Long as u8 { ctx.accounts.market.low } else { ctx.accounts.market.high } as u64;
        let fee = mul_div(notional(p.size, exit)?, s.fee_bps as u64, BPS)?;
        settle_position(&mut ctx.accounts.config, &mut ctx.accounts.market, &mut ctx.accounts.trader, &mut ctx.accounts.position, exit, fee, None)?;
        Ok(())
    }

    /// Anyone may liquidate a position whose equity at the band is under the maintenance level, on a fresh
    /// mark and never while the market is suspended. The liquidator takes a share of what's left.
    pub fn liquidate(ctx: Context<Liquidate>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let s = ctx.accounts.config.settings;
        tradable(&ctx.accounts.market, &s, now)?;
        let p = &ctx.accounts.position;
        require!(p.size > 0, LiveError::NoPosition);
        let exit = if p.side == Side::Long as u8 { ctx.accounts.market.low } else { ctx.accounts.market.high } as u64;
        let equity = p.margin as i128 + pnl(p.side, p.size, p.entry as u64, exit)?;
        let maintenance = mul_div(p.margin, s.maintenance_bps as u64, BPS)? as i128;
        require!(equity < maintenance, LiveError::Healthy);
        let reward = if equity > 0 { mul_div(equity as u64, s.liquidation_reward_bps as u64, BPS)? } else { 0 };
        settle_position(&mut ctx.accounts.config, &mut ctx.accounts.market, &mut ctx.accounts.trader, &mut ctx.accounts.position, exit, 0,
            Some((&mut ctx.accounts.liquidator_trader, reward)))?;
        Ok(())
    }

    /// After the final whistle the keeper snaps the price to 1 or 0.
    pub fn settle(ctx: Context<PostMark>, happened: bool) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.state != MarketState::Settled as u8, LiveError::Settled);
        m.final_price = if happened { PRICE_SCALE as u32 } else { 0 };
        m.state = MarketState::Settled as u8;
        emit!(Settled { fixture_id: m.fixture_id, outcome: m.outcome, happened });
        Ok(())
    }

    /// Settles a position at the final price, with no fee.
    pub fn claim(ctx: Context<Trade>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        authorised(&ctx.accounts.trader, &ctx.accounts.signer.key(), now)?;
        let m = &ctx.accounts.market;
        require!(m.state == MarketState::Settled as u8, LiveError::NotSettled);
        require!(ctx.accounts.position.size > 0, LiveError::NoPosition);
        let price = m.final_price as u64;
        settle_position(&mut ctx.accounts.config, &mut ctx.accounts.market, &mut ctx.accounts.trader, &mut ctx.accounts.position, price, 0, None)?;
        Ok(())
    }
}

// ---------------------------------------------------------------------------------------------------------
// the arithmetic

fn mul_div(a: u64, b: u64, d: u64) -> Result<u64> {
    u64::try_from(a as u128 * b as u128 / d as u128).map_err(|_| error!(LiveError::Math))
}
/// What a position is worth at a price: size units at price dollars each.
fn notional(size: u64, price: u64) -> Result<u64> { mul_div(size, price, PRICE_SCALE) }
/// The most a position can lose: a long loses its price if the outcome doesn't happen, a short loses the
/// rest if it does.
fn max_loss(side: u8, size: u64, entry: u64) -> Result<u64> {
    if side == Side::Long as u8 { notional(size, entry) } else { notional(size, PRICE_SCALE - entry) }
}
fn pnl(side: u8, size: u64, entry: u64, exit: u64) -> Result<i128> {
    let d = exit as i128 - entry as i128;
    let v = size as i128 * d / PRICE_SCALE as i128;
    Ok(if side == Side::Long as u8 { v } else { -v })
}
/// What the pool would have to pay out at settlement, in the worse of the two results. The price ends at
/// exactly 1 or 0, so every losing position loses its whole most-possible-loss, which is at least its
/// margin: the pool collects exactly the losers' margins. If the outcome happens, longs win (size - cost)
/// and the shorts' margins come in; if not, shorts win their cost and the longs' margins come in.
fn pool_need(m: &Market) -> Result<u64> {
    let happens = m.long_size as i128 - m.long_cost as i128 - m.short_margin as i128;
    let doesnt = m.short_cost as i128 - m.long_margin as i128;
    Ok(happens.max(doesnt).max(0) as u64)
}

fn authorised(t: &Trader, signer: &Pubkey, now: i64) -> Result<()> {
    require!(*signer == t.owner || (*signer == t.session && now < t.session_expires && t.session != Pubkey::default()), LiveError::NotYours);
    Ok(())
}

fn tradable(m: &Market, s: &Settings, now: i64) -> Result<()> {
    require!(m.state != MarketState::Settled as u8, LiveError::Settled);
    require!(m.state == MarketState::Open as u8 && now >= m.suspended_until, LiveError::Suspended);
    require!(m.mark_ts > 0 && now - m.mark_ts <= s.max_mark_age_secs as i64, LiveError::StaleMark);
    Ok(())
}

/// Closes a position at `price`: releases its margin plus profit (or minus loss) to the trader, takes the
/// fee and any liquidation reward from the trader's side, moves the difference with the pool, and takes the
/// position out of the market's open interest.
fn settle_position(c: &mut Config, m: &mut Market, t: &mut Trader, p: &mut Position, price: u64, fee: u64,
                   liq: Option<(&mut Trader, u64)>) -> Result<()> {
    let liquidated = liq.is_some();
    let gain = pnl(p.side, p.size, p.entry as u64, price)?;
    // what the trader gets back: margin plus profit, never below zero (any shortfall is the pool's)
    let gross = p.margin as i128 + gain;
    let mut to_trader = gross.max(0) as u64;
    let paid_fee = fee.min(to_trader);
    to_trader -= paid_fee;
    let mut reward = 0;
    if let Some((_, r)) = &liq { reward = (*r).min(to_trader); to_trader -= reward; }
    // the pool pays the trader's profit or keeps their loss (up to the margin); fees go to the pool
    let pool_delta: i128 = -(gross.max(0) - p.margin as i128) + paid_fee as i128;
    c.pool = u64::try_from(c.pool as i128 + pool_delta).map_err(|_| error!(LiveError::PoolFull))?;
    t.balance = t.balance.checked_add(to_trader).ok_or(LiveError::Math)?;
    if let Some((lt, r)) = liq { let r = r.min(reward); lt.balance = lt.balance.checked_add(r).ok_or(LiveError::Math)?; }
    // out of the open interest, and re-lock what the pool now needs
    let cost = mul_div(p.size, p.entry as u64, PRICE_SCALE)?;
    if p.side == Side::Long as u8 { m.long_size -= p.size; m.long_cost = m.long_cost.saturating_sub(cost); m.long_margin = m.long_margin.saturating_sub(p.margin); }
    else { m.short_size -= p.size; m.short_cost = m.short_cost.saturating_sub(cost); m.short_margin = m.short_margin.saturating_sub(p.margin); }
    let need = pool_need(m)?;
    c.locked = c.locked.saturating_sub(m.pool_need).checked_add(need).ok_or(LiveError::Math)?;
    m.pool_need = need;
    emit!(Closed { owner: p.owner, fixture_id: m.fixture_id, outcome: m.outcome, side: p.side, size: p.size, exit: price as u32, paid: to_trader, liquidated });
    p.size = 0; p.margin = 0; p.entry = 0;
    Ok(())
}

// ---------------------------------------------------------------------------------------------------------
// state

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace)]
pub struct Settings {
    pub keeper: Pubkey,
    pub max_leverage: u8,
    pub fee_bps: u16,
    pub maintenance_bps: u16,
    pub liquidation_reward_bps: u16,
    /// the largest single-mark move, in PRICE_SCALE units, before the market suspends by itself
    pub jump: u32,
    pub cooldown_secs: u32,
    pub max_mark_age_secs: u32,
}
impl Settings {
    fn check(&self) -> Result<()> {
        require!(self.max_leverage >= 1 && self.max_leverage <= MAX_LEVERAGE, LiveError::BadSettings);
        require!(self.fee_bps <= MAX_FEE_BPS && self.maintenance_bps > 0 && self.maintenance_bps < BPS as u16, LiveError::BadSettings);
        require!(self.liquidation_reward_bps <= 2_000 && self.jump > 0 && self.max_mark_age_secs > 0, LiveError::BadSettings);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub usdc_mint: Pubkey,
    pub settings: Settings,
    /// the pool's dollars in the vault (traders' balances and margins are tracked separately)
    pub pool: u64,
    /// how much of the pool open positions could need at settlement, across every market
    pub locked: u64,
    pub bump: u8,
    pub vault_bump: u8,
}

#[repr(u8)]
pub enum MarketState { Open = 0, Suspended = 1, Settled = 2 }
#[repr(u8)]
pub enum Side { Long = 0, Short = 1 }

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub fixture_id: u64,
    /// 0 home win, 1 draw, 2 away win
    pub outcome: u8,
    pub kickoff: i64,
    pub state: u8,
    pub price: u32,
    pub low: u32,
    pub high: u32,
    pub clock_secs: u32,
    pub seq: u64,
    pub mark_ts: i64,
    pub suspended_until: i64,
    pub final_price: u32,
    pub long_size: u64,
    pub long_cost: u64,
    pub short_size: u64,
    pub short_cost: u64,
    /// margins held for each side: at settlement every losing position loses its whole margin, no more
    pub long_margin: u64,
    pub short_margin: u64,
    /// what this market currently locks in the pool
    pub pool_need: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Trader {
    pub owner: Pubkey,
    pub balance: u64,
    pub session: Pubkey,
    pub session_expires: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub side: u8,
    pub size: u64,
    pub entry: u32,
    pub margin: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct MarkInput {
    pub price: u32,
    pub low: u32,
    pub high: u32,
    pub clock_secs: u32,
    pub seq: u64,
    /// the score feed says a goal, an incident or a VAR review is unconfirmed
    pub suspended: bool,
    /// 0 none, 1 goal, 2 possible incident, 3 VAR, 4 withdrawn event
    pub reason: u8,
}

// ---------------------------------------------------------------------------------------------------------
// accounts

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Box<Account<'info, Config>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(init, payer = admin, seeds = [VAULT_SEED], bump, token::mint = usdc_mint, token::authority = config)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    #[account(address = config.admin @ LiveError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct PoolMove<'info> {
    #[account(address = config.admin @ LiveError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::authority = admin)]
    pub admin_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(fixture_id: u64, outcome: u8)]
pub struct CreateMarket<'info> {
    #[account(mut, address = config.admin @ LiveError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = 8 + Market::INIT_SPACE, seeds = [MARKET_SEED, &fixture_id.to_le_bytes(), &[outcome]], bump)]
    pub market: Box<Account<'info, Market>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PostMark<'info> {
    #[account(address = config.keeper @ LiveError::NotKeeper)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MARKET_SEED, &market.fixture_id.to_le_bytes(), &[market.outcome]], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init_if_needed, payer = owner, space = 8 + Trader::INIT_SPACE, seeds = [TRADER_SEED, owner.key().as_ref()], bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::authority = owner)]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [TRADER_SEED, owner.key().as_ref()], bump = trader.bump, constraint = trader.owner == owner.key() @ LiveError::NotYours)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// only ever the owner's own account
    #[account(mut, token::mint = usdc_mint, token::authority = owner)]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SetSession<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [TRADER_SEED, owner.key().as_ref()], bump = trader.bump, constraint = trader.owner == owner.key() @ LiveError::NotYours)]
    pub trader: Box<Account<'info, Trader>>,
}

#[derive(Accounts)]
pub struct Trade<'info> {
    /// the owner or their live session key; pays the position's rent the first time
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MARKET_SEED, &market.fixture_id.to_le_bytes(), &[market.outcome]], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [TRADER_SEED, trader.owner.as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(init_if_needed, payer = signer, space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), trader.owner.as_ref()], bump)]
    pub position: Box<Account<'info, Position>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Liquidate<'info> {
    pub liquidator: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MARKET_SEED, &market.fixture_id.to_le_bytes(), &[market.outcome]], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [TRADER_SEED, trader.owner.as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, seeds = [POSITION_SEED, market.key().as_ref(), trader.owner.as_ref()], bump = position.bump)]
    pub position: Box<Account<'info, Position>>,
    /// the liquidator's own Live Line balance takes the reward
    #[account(mut, seeds = [TRADER_SEED, liquidator.key().as_ref()], bump = liquidator_trader.bump,
        constraint = liquidator_trader.owner == liquidator.key() @ LiveError::NotYours)]
    pub liquidator_trader: Box<Account<'info, Trader>>,
}

// ---------------------------------------------------------------------------------------------------------
// events and errors

#[event]
pub struct Opened { pub owner: Pubkey, pub fixture_id: u64, pub outcome: u8, pub side: u8, pub size: u64, pub entry: u32, pub margin: u64, pub fee: u64 }
#[event]
pub struct Closed { pub owner: Pubkey, pub fixture_id: u64, pub outcome: u8, pub side: u8, pub size: u64, pub exit: u32, pub paid: u64, pub liquidated: bool }
#[event]
pub struct Suspended { pub fixture_id: u64, pub outcome: u8, pub price: u32, pub by_jump: bool, pub reason: u8 }
#[event]
pub struct Settled { pub fixture_id: u64, pub outcome: u8, pub happened: bool }

#[error_code]
pub enum LiveError {
    #[msg("math overflow")]
    Math,
    #[msg("amount must be more than zero")]
    ZeroAmount,
    #[msg("only the admin")]
    NotAdmin,
    #[msg("only the keeper")]
    NotKeeper,
    #[msg("only the owner or their live session key")]
    NotYours,
    #[msg("settings outside the hard limits")]
    BadSettings,
    #[msg("outcome must be 0 (home), 1 (draw) or 2 (away)")]
    BadOutcome,
    #[msg("side must be 0 (long) or 1 (short)")]
    BadSide,
    #[msg("leverage outside the allowed range")]
    BadLeverage,
    #[msg("a mark needs low <= price <= high <= 1")]
    BadMark,
    #[msg("an older mark can't replace a newer one")]
    StaleSequence,
    #[msg("trading is suspended while a goal or VAR decision is confirmed")]
    Suspended,
    #[msg("the price is too old to trade on")]
    StaleMark,
    #[msg("the market has settled")]
    Settled,
    #[msg("the market hasn't settled yet")]
    NotSettled,
    #[msg("not enough balance")]
    Insufficient,
    #[msg("the pool can't cover this position at settlement")]
    PoolFull,
    #[msg("that pool money backs open positions")]
    PoolCommitted,
    #[msg("no position here")]
    NoPosition,
    #[msg("close the other side first")]
    OppositeSide,
    #[msg("the position is above the maintenance level")]
    Healthy,
    #[msg("the price leaves no room to trade (0 or 1)")]
    NoRoom,
}
