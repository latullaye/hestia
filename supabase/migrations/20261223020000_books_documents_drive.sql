-- The building's documents, where they also are in the owner's Google Drive: the file, and the folder that holds it.
-- Only Drive's identifiers are kept (they mean nothing without the owner's Google account); the app makes the addresses
-- (_shared/documents.ts). Empty: the document is not in Drive yet, which the app says. No table, no function: the rules of
-- access and the journal are those public.documents already has.
alter table public.documents
  add column drive_file_id text check (drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  add column drive_folder_id text check (drive_folder_id ~ '^[A-Za-z0-9_-]{10,200}$');
