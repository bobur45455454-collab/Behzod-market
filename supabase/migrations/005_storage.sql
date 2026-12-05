-- =====================================================================
-- Behzod Market — 005: mahsulot rasmlari uchun Storage bucket
-- Rasmlar ochiq o‘qiladi (katalogda ko‘rinishi uchun), yuklash esa faqat
-- Worker (service_role) orqali. Fayl nomi = rasmning SHA-256 hash’i.
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
