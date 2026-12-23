-- What a Supabase project already has, reduced to what the migrations need (local tests only).
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text);
-- The signed-in user, as PostgREST exposes it
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;
-- Supabase gives every right on each new table of "public" to these roles: what a migration does not take away stays open
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
create publication supabase_realtime;
-- The token's claims (aal: aal1 with the password, aal2 with a second factor) and the second factors of each account
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null);
-- One row per sign-in (aal2 once the second factor is given), with the browser and the address it came from
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null, created_at timestamptz not null default now(),
  aal text not null default 'aal1', user_agent text, ip inet);
-- Storage, reduced to its two tables (the bucket of the building's documents and its policies: 20261221100000)
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, owner uuid,
  created_at timestamptz default now());
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select, insert, update, delete on storage.objects to authenticated;
