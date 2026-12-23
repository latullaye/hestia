-- The building's documents go to the owner's Google Drive by themselves (function drive, _shared/drive.ts).
-- The family chooses one Drive folder per kind of document; a document that arrives asks for its copy at once, and every
-- hour the ones still missing are tried again. Nothing happens until Drive is linked (private.config.drive_refresh_token).

-- { "releve": "<id of a Drive folder>", "facture": …, "tal": …, "bail": …, "autre": … }
alter table public.buildings add column drive_folders jsonb not null default '{}'
  check (jsonb_typeof(drive_folders) = 'object');

create function private.copy_to_drive() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.config where key = 'drive_refresh_token')
     and exists (select 1 from public.documents where drive_file_id is null and uploaded_at is not null and deleted_at is null) then
    perform private.call_function('drive', '{}'::jsonb);
  end if;
end $$;

create function private.document_to_drive() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.copy_to_drive();
  return null;
end $$;
create trigger z_to_drive after insert or update of uploaded_at on public.documents
  for each row when (new.uploaded_at is not null and new.drive_file_id is null and new.deleted_at is null)
  execute function private.document_to_drive();

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then return; end if;
  perform cron.schedule('hestia-drive', '27 * * * *', $c$select private.copy_to_drive()$c$);
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
