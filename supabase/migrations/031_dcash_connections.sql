-- Migration 031 — D-Cash (Deripay) connection store
--
-- Mobile Services (D-Cash) is powered by the Deripay third-party Deriv
-- transactions API. Per that spec, the partner (this deployment) stores the
-- opaque `connection_id` returned by POST /api/deriv/customers/authorize on
-- the BACKEND against its own customer record — never in browser storage,
-- URLs, or logs.
--
-- One row per authorized Deriv login. Every read/write goes through the
-- server-side api/deripay.js proxy with the service role key; the browser
-- only ever receives a SANITIZED summary (the connection id is never
-- returned to any client).
--
-- Idempotent: safe to run multiple times. Apply in the Supabase SQL Editor.

create table if not exists public.dcash_connections (
    id uuid primary key default gen_random_uuid(),
    -- Our stable partner customer reference: 'st_' + the Deriv login id.
    external_customer_id text not null unique check (external_customer_id ~ '^st_[A-Za-z0-9]{2,32}$'),
    -- Opaque Deripay reference to this customer's Deriv connection. Sensitive:
    -- service-role access only, never exposed through any client API.
    deripay_connection_id text not null check (char_length(deripay_connection_id) between 8 and 128),
    -- The new-platform Deriv OAuth client id the customer authorized.
    deriv_client_id text not null,
    deriv_primary_login_id text not null check (deriv_primary_login_id ~ '^[A-Za-z0-9]{2,32}$'),
    -- Durable UI signal mirrored from Deripay's connection endpoint
    -- ('active' | 'reconnect_required'); never derived from token clocks.
    authorization_status text not null default 'active' check (authorization_status in ('active', 'reconnect_required')),
    -- The connection's saved default M-Pesa number (254XXXXXXXXX), stored on
    -- this partner connection only per the spec.
    default_phone_number text check (default_phone_number is null or default_phone_number ~ '^[0-9]{9,15}$'),
    reauthorized_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- One connection per authorized Deriv login: reauthorization UPSERTS this row
-- and always persists the connection_id from the latest successful response.
create unique index if not exists dcash_connections_loginid_idx
    on public.dcash_connections (deriv_primary_login_id);

alter table public.dcash_connections enable row level security;

-- Server-side only: the browser talks to /api/deripay, never to this table.
revoke all on table public.dcash_connections from public, anon, authenticated;
grant all on table public.dcash_connections to service_role;
