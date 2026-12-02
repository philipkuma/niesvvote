-- Each organisation sends from its own verified domain. EMAIL_FROM stays as the platform fallback.
alter table organisations add column if not exists email_from text;
