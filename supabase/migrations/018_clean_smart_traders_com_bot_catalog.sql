-- Clean Smart Traders COM bot catalog.
-- Keep the default builder/runtime untouched, keep every admin category ready
-- for future uploads, and expose only the protected launch bots for now.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

INSERT INTO public.bot_categories (category_name, display_order, is_archived)
VALUES
    ('DIGITS TRADING BOTS', 10, false),
    ('UP AND DOWN BOTS', 20, false),
    ('TOUCH/NO TOUCH BOTS', 30, false),
    ('IN/OUT BOTS', 40, false),
    ('ASIANS BOTS', 50, false),
    ('RESET CALL/RESET PUT BOTS', 60, false),
    ('HIGH/LOW TICKS BOTS', 70, false),
    ('ONLY UPS & ONLY DOWNS BOTS', 80, false),
    ('MULTIPLIERS BOTS', 90, false),
    ('ACCUMULATORS BOTS', 100, false),
    ('ADVANCED HEDGING BOTS', 110, false),
    ('ACCUMULATORS', 120, false),
    ('HYBRID BOTS', 130, false)
ON CONFLICT (category_name) DO UPDATE
SET display_order = EXCLUDED.display_order,
    is_archived = false,
    updated_at = now();

DELETE FROM public.bots_data
WHERE bot_name NOT IN ('ULTIMATE HEDGING BOT', 'CANDLE MASTER PRO SMART TRADER BOT', 'UNDER 4 OVER 5 RECOVERY HEDGE BOT')
  AND bot_id NOT IN ('14', '3150', '4505');

INSERT INTO public.bots_data (
    bot_id,
    bot_name,
    bot_description,
    category_id,
    bot_file_url,
    is_archived,
    is_featured,
    featured_order,
    featured_at
)
VALUES (
    '14',
    'ULTIMATE HEDGING BOT',
    $description$A dual-mode trading bot designed for both single-direction and hedge strategies on Deriv synthetic indices. The bot features a built-in martingale recovery system, synchronized candle-open entry timing, and dynamic contract control - all configurable through simple variable blocks without changing any logic.

How to Configure
Set your preferred direction under Contract Type in the trade definition block. Choose Rise or Fall for single-direction trading, or Both to activate hedge mode. Toggle Hedge Enabled to TRUE to purchase both Rise and Fall contracts simultaneously, or FALSE to trade only your selected side. When hedge is disabled, the bot strictly purchases one contract per cycle in the direction you chose, and martingale applies with full precision - multiplying stake after each loss and resetting to base stake after every win. Toggle Synchronized Entry Enabled to TRUE for timed candle-open entries. Use the Synchronized Duration value together with the Synchronized Unit dropdown (ticks, seconds, minutes, hours, or days) to control exactly when the bot enters each trade. Set Synchronized Entry to FALSE for immediate tick-based purchasing.

Variable Defaults
Base Stake starts at 0.35 and serves as the martingale baseline. Martingale Factor defaults to 2, meaning each loss doubles the current stake. Current Stake mirrors Base Stake at start and updates dynamically. Synchronized Duration defaults to 2 with Synchronized Unit set to ticks. Hedge Enabled and Synchronized Entry Enabled both default to FALSE for a clean single-direction start.

How It Works
In single-direction mode with hedge disabled, the bot purchases one contract per cycle. On a winning trade, stake immediately resets to the base stake. On a losing trade, the current stake multiplies by the martingale factor and the next trade executes at the higher amount. This cycle continues precisely until a win recovers the losses and resets. In hedge mode, the bot automatically enables simultaneous contract purchasing and enters both Rise and Fall positions at the exact same time. Each hedge leg recovers independently using martingale, preventing cross-contamination between positions. When synchronized entry is active, the bot waits for the precise candle-open moment based on your configured duration and unit before placing any trade, ensuring both hedge legs enter at identical timing. The bot executes relentlessly without stopping during countdown windows.

Quick Start
Import the bot, set your direction under Contract Type, toggle Hedge Enabled for simultaneous trades or leave FALSE for single side, toggle Synchronized Entry Enabled for timed entries, adjust Base Stake and Martingale Factor to your preference, set your Synchronized Duration and pick a unit from the dropdown, then click Run Bot.$description$,
    (SELECT id FROM public.bot_categories WHERE category_name = 'ADVANCED HEDGING BOTS' LIMIT 1),
    '/generated-bots/ultimate-hedging-bot.xml?v=1783382400',
    false,
    true,
    1,
    COALESCE((SELECT featured_at FROM public.bots_data WHERE bot_id = '14'), now())
)
ON CONFLICT (bot_id) DO UPDATE
SET bot_name = EXCLUDED.bot_name,
    bot_description = EXCLUDED.bot_description,
    category_id = EXCLUDED.category_id,
    bot_file_url = EXCLUDED.bot_file_url,
    is_archived = false,
    is_featured = true,
    featured_order = 1,
    featured_at = COALESCE(public.bots_data.featured_at, now()),
    updated_at = now();

INSERT INTO public.bots_data (
    bot_id,
    bot_name,
    bot_description,
    category_id,
    bot_file_url,
    is_archived,
    is_featured,
    featured_order,
    featured_at
)
VALUES (
    '3150',
    'CANDLE MASTER PRO SMART TRADER BOT',
    'Stable candle-open Rise/Fall bot with startup controls for Base Stake, Current Stake, Martingale Factor, Profit Cycle Target, and strict 1-30 Market Count.',
    (SELECT id FROM public.bot_categories WHERE category_name = 'UP AND DOWN BOTS' LIMIT 1),
    '/generated-bots/candle-master-pro-smart-trader.xml?v=1781180000',
    false,
    true,
    2,
    COALESCE((SELECT featured_at FROM public.bots_data WHERE bot_id = '3150'), now())
)
ON CONFLICT (bot_id) DO UPDATE
SET bot_name = EXCLUDED.bot_name,
    bot_description = EXCLUDED.bot_description,
    category_id = EXCLUDED.category_id,
    bot_file_url = EXCLUDED.bot_file_url,
    is_archived = false,
    is_featured = true,
    featured_order = 2,
    featured_at = COALESCE(public.bots_data.featured_at, now()),
    updated_at = now();

INSERT INTO public.bots_data (
    bot_id,
    bot_name,
    bot_description,
    category_id,
    bot_file_url,
    is_archived,
    is_featured,
    featured_order,
    featured_at
)
VALUES (
    '4505',
    'UNDER 4 OVER 5 RECOVERY HEDGE BOT',
    'A digit hedge bot that purchases UNDER 4 and OVER 5 together with the same entry and expiry. The default base stake is 0.35 per leg, with an editable additive martingale step that keeps increasing recovery stake until the combined cycle profit turns positive, then resets back to base stake.',
    (SELECT id FROM public.bot_categories WHERE category_name = 'ADVANCED HEDGING BOTS' LIMIT 1),
    '/generated-bots/under4-over5-hedging-bot.xml?v=1783540000',
    false,
    true,
    3,
    COALESCE((SELECT featured_at FROM public.bots_data WHERE bot_id = '4505'), now())
)
ON CONFLICT (bot_id) DO UPDATE
SET bot_name = EXCLUDED.bot_name,
    bot_description = EXCLUDED.bot_description,
    category_id = EXCLUDED.category_id,
    bot_file_url = EXCLUDED.bot_file_url,
    is_archived = false,
    is_featured = true,
    featured_order = 3,
    featured_at = COALESCE(public.bots_data.featured_at, now()),
    updated_at = now();
