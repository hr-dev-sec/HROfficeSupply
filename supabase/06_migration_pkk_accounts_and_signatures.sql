-- ============================================================================
-- HR SupplyHub — Migrasi Akun Khusus Klinik PKK & Tanda Tangan Digital Request Obat PKK
-- PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory
-- Departemen Human Resources (HR Adm. & Operation · Klinik PKK)
-- ============================================================================
-- Jalankan script ini di Supabase Dashboard -> SQL Editor -> New Query.
-- Script bersifat IDEMPOTENT (aman dijalankan ulang tanpa merusak data lama).
-- ============================================================================

-- 1. PERBARUI CHECK CONSTRAINT app_users.role AGAR MENDUKUNG ROLE 'PKK_STAFF'
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.app_users'::regclass
      and conname = 'app_users_role_check'
  ) then
    alter table public.app_users drop constraint app_users_role_check;
  end if;
  alter table public.app_users
    add constraint app_users_role_check
    check (role in ('SUPER_ADMIN', 'STAFF', 'PKK_STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'));
end;
$$;

-- 2. TAMBAHKAN KOLOM TANDA TANGAN DIGITAL PADA TABEL pkk_purchase_requests
alter table if exists public.pkk_purchase_requests
  add column if not exists signature_groups jsonb not null default '[]'::jsonb;

alter table if exists public.pkk_purchase_requests
  add column if not exists doc_hash text;

alter table if exists public.pkk_purchase_requests
  add column if not exists locked boolean not null default false;

-- 3. UPSERT 3 AKUN KHUSUS KLINIK PKK (PKK_STAFF)
-- - Niswatul Khusnah (GL Administration/Opr. & Paramedis)
-- - dr. Farah Shania (dr. Perusahaan / Klinik PKK)
-- - Siti Wulan Refsi Pertiwi (Supporting Nakes PKK / Outsourcing)
insert into public.app_users (
  id, username, email, password_hash, name, role, jabatan, seksi, avatar_initials, active
) values
  (
    'usr-niswatul',
    'niswatul',
    'niswatul.khusnah@ajinomoto.co.id',
    'demo123',
    'Niswatul Khusnah',
    'PKK_STAFF',
    'GL Administration/Opr. & Paramedis',
    'Administration & Operation · Klinik PKK',
    'NK',
    true
  ),
  (
    'usr-farah',
    'farah',
    'farah.shania@ajinomoto.co.id',
    'demo123',
    'dr. Farah Shania',
    'PKK_STAFF',
    'dr. Perusahaan (Klinik PKK)',
    'Administration & Operation · Klinik PKK',
    'FS',
    true
  ),
  (
    'usr-siti-wulan',
    'wulan',
    'siti.wulan@ajinomoto.co.id',
    'demo123',
    'Siti Wulan Refsi Pertiwi',
    'PKK_STAFF',
    'Supporting Nakes PKK / Outsourcing',
    'Administration & Operation · Klinik PKK',
    'SW',
    true
  )
on conflict (id) do update set
  username = excluded.username,
  email = excluded.email,
  name = excluded.name,
  role = excluded.role,
  jabatan = excluded.jabatan,
  seksi = excluded.seksi,
  avatar_initials = excluded.avatar_initials,
  active = excluded.active;

-- 4. PERBARUI PENAMAAN TEMPLATE & LAPORAN PKK AGAR KONSISTEN
update public.signature_templates
set groups = replace(groups::text, 'Siti Wulan Resipertiwi', 'Siti Wulan Refsi Pertiwi')::jsonb
where id = 'tpl-obat-pkk-default'
  and groups::text like '%Siti Wulan Resipertiwi%';

update public.monthly_reports
set signature_groups = replace(signature_groups::text, 'Siti Wulan Resipertiwi', 'Siti Wulan Refsi Pertiwi')::jsonb
where jenis = 'OBAT_PKK'
  and signature_groups::text like '%Siti Wulan Resipertiwi%';
