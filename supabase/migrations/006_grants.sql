-- =====================================================================
-- 006: Worker (service_role) uchun jadvallarga ruxsat.
-- Yangi Supabase loyihalarida yangi jadvallarga avtomatik ruxsat berilmaydi,
-- shuning uchun Worker "permission denied for table ..." xatosini olardi.
-- Qayta ishga tushirish xavfsiz.
-- =====================================================================
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
