alter table public.copy_trading_subscriptions
    drop column if exists encrypted_token,
    drop column if exists token_iv,
    drop column if exists token_tag;
