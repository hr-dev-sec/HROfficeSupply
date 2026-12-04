-- ============================================================================
-- HR SupplyHub — Migrasi Database Modul Monitoring Obat PKK
-- PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory
-- Departemen Human Resources (HR Adm. & Operation · Klinik PKK)
-- ============================================================================
-- Jalankan script ini di Supabase Dashboard -> SQL Editor -> New Query.
-- Script bersifat IDEMPOTENT (aman dijalankan ulang tanpa merusak data lama).
-- ============================================================================

-- 1. TABEL MASTER OBAT PKK (Pelayanan Kesehatan Kerja)
create table if not exists public.pkk_medicines (
  id text primary key,
  code_obat text not null,
  nama_obat text not null,
  expired_date text not null default '', -- Format YYYY-MM (kosong jika tanpa ED)
  uom text not null default 'PCS',
  min_stock integer not null default 1 check (min_stock >= 0),
  current_stock integer not null default 0 check (current_stock >= 0),
  location text not null default 'Klinik PKK',
  notes text not null default '',
  archived boolean not null default false,
  sort_order integer,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_pkk_medicines_code on public.pkk_medicines(code_obat);
create index if not exists idx_pkk_medicines_expired on public.pkk_medicines(expired_date);
create index if not exists idx_pkk_medicines_archived on public.pkk_medicines(archived);

drop trigger if exists trg_pkk_medicines_updated_at on public.pkk_medicines;
create trigger trg_pkk_medicines_updated_at
before update on public.pkk_medicines
for each row execute function public.set_updated_at();

-- 2. TABEL TRANSAKSI HARIAN & PEMAKAIAN OBAT PKK
create table if not exists public.pkk_medicine_transactions (
  id text primary key,
  medicine_id text not null references public.pkk_medicines(id) on delete cascade,
  code_obat text not null default '',
  nama_obat text not null,
  uom text not null default 'PCS',
  type text not null check (
    type in ('TERIMA', 'PAKAI_PKK', 'PAKAI_DEPT', 'PAKAI_P3K', 'EXPIRED_DISPOSAL', 'OPNAME_ADJ')
  ),
  qty integer not null,
  tx_date date not null,
  period text not null, -- Format YYYY-MM
  recorded_by_user_id text references public.app_users(id) on delete set null,
  recorded_by_name text not null,
  note text not null default '',
  reference_no text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_pkk_tx_period on public.pkk_medicine_transactions(period);
create index if not exists idx_pkk_tx_medicine on public.pkk_medicine_transactions(medicine_id);
create index if not exists idx_pkk_tx_date on public.pkk_medicine_transactions(tx_date desc);

-- 3. TAMBAH KOLOM pkk_rows PADA TABEL monthly_reports
alter table public.monthly_reports
  add column if not exists pkk_rows jsonb;

-- 4. PERBARUI CHECK CONSTRAINT JENIS LAPORAN, TEMPLATE TTD & ARSIP DOKUMEN
--    agar mendukung 'OBAT_PKK', 'LAPORAN_OBAT_PKK', dan modul 'PKK'
do $$
begin
  -- signature_templates.jenis
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.signature_templates'::regclass
      and conname = 'signature_templates_jenis_check'
  ) then
    alter table public.signature_templates drop constraint signature_templates_jenis_check;
  end if;
  alter table public.signature_templates
    add constraint signature_templates_jenis_check
    check (jenis in ('OFFICE_SUPPLIES', 'OVERHEAD_GOODS', 'INVENTARIS_OVERHEAD', 'OBAT_PKK'));

  -- monthly_reports.jenis
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.monthly_reports'::regclass
      and conname = 'monthly_reports_jenis_check'
  ) then
    alter table public.monthly_reports drop constraint monthly_reports_jenis_check;
  end if;
  alter table public.monthly_reports
    add constraint monthly_reports_jenis_check
    check (jenis in ('OFFICE_SUPPLIES', 'OVERHEAD_GOODS', 'INVENTARIS_OVERHEAD', 'OBAT_PKK'));

  -- system_documents.category
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.system_documents'::regclass
      and conname = 'system_documents_category_check'
  ) then
    alter table public.system_documents drop constraint system_documents_category_check;
  end if;
  alter table public.system_documents
    add constraint system_documents_category_check
    check (
      category in (
        'LAPORAN_OFFICE_SUPPLIES',
        'LAPORAN_OVERHEAD_GOODS',
        'LAPORAN_INVENTARIS',
        'LAPORAN_OBAT_PKK',
        'ROLLING_FORECAST_GA',
        'STOCK_OPNAME',
        'BUKTI_SERAH_TERIMA',
        'SOP_MEMO'
      )
    );

  -- system_documents.linked_module
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.system_documents'::regclass
      and conname = 'system_documents_linked_module_check'
  ) then
    alter table public.system_documents drop constraint system_documents_linked_module_check;
  end if;
  alter table public.system_documents
    add constraint system_documents_linked_module_check
    check (
      linked_module in ('REPORTS', 'FORECAST', 'OPNAME', 'TRANSACTIONS', 'INVENTORY', 'PKK', 'GENERAL')
    );
end;
$$;

-- 5. IZIN AKSES (GRANT), ROW LEVEL SECURITY (RLS), & REALTIME
do $$
declare
  tbl text;
  pkk_tables text[] := array['pkk_medicines', 'pkk_medicine_transactions'];
begin
  foreach tbl in array pkk_tables loop
    execute format('grant select, insert, update, delete on table public.%I to anon, authenticated;', tbl);
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('drop policy if exists "hr_supplyhub_all_%I" on public.%I;', tbl, tbl);
    execute format(
      'create policy "hr_supplyhub_all_%I" on public.%I for all to anon, authenticated using (true) with check (true);',
      tbl,
      tbl
    );
    begin
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    exception
      when duplicate_object then
        null;
    end;
  end loop;
end;
$$;
