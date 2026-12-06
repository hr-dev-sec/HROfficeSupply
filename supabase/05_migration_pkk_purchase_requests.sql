-- ============================================================================
-- HR SupplyHub — Migrasi Database Modul Request / Daftar Pembelian Obat PKK
-- PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory
-- Departemen Human Resources (HR Adm. & Operation · Klinik PKK)
-- ============================================================================
-- Jalankan script ini di Supabase Dashboard -> SQL Editor -> New Query.
-- Script bersifat IDEMPOTENT (aman dijalankan ulang tanpa merusak data lama).
-- ============================================================================

-- 1. TABEL DAFTAR PEMBELIAN / REQUEST OBAT & ALAT MEDIS PKK
create table if not exists public.pkk_purchase_requests (
  id text primary key,
  document_no text not null unique,
  period text not null, -- Format YYYY-MM (misal: 2026-12)
  period_label text not null, -- Misal: DESEMBER 2026
  place_date_text text not null,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'TERVALIDASI', 'SELESAI')),
  approver_name text not null default 'Mujibur Rokhman',
  approver_title text not null default 'Dept. Manager',
  doctor_name text not null default 'dr. Farah Shania',
  doctor_title text not null default 'dr. Perusahaan',
  paramedic_name text not null default 'Niswatul K.',
  paramedic_title text not null default 'Paramedis / GL Administration & Opr.',
  rows jsonb not null default '[]'::jsonb,
  signature_groups jsonb not null default '[]'::jsonb,
  doc_hash text,
  locked boolean not null default false,
  note text not null default '',
  validated_at timestamptz,
  validated_by_name text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_pkk_purchase_period on public.pkk_purchase_requests(period desc);
create index if not exists idx_pkk_purchase_status on public.pkk_purchase_requests(status);

drop trigger if exists trg_pkk_purchase_requests_updated_at on public.pkk_purchase_requests;
create trigger trg_pkk_purchase_requests_updated_at
before update on public.pkk_purchase_requests
for each row execute function public.set_updated_at();

-- 2. PERBARUI CHECK CONSTRAINT system_documents.category AGAR MENDUKUNG REQUEST_OBAT_PKK
do $$
begin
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
        'REQUEST_OBAT_PKK',
        'ROLLING_FORECAST_GA',
        'STOCK_OPNAME',
        'BUKTI_SERAH_TERIMA',
        'SOP_MEMO'
      )
    );
end;
$$;

-- 3. IZIN AKSES (GRANT), ROW LEVEL SECURITY (RLS), & REALTIME
grant select, insert, update, delete on table public.pkk_purchase_requests to anon, authenticated;
alter table public.pkk_purchase_requests enable row level security;
drop policy if exists "hr_supplyhub_all_pkk_purchase_requests" on public.pkk_purchase_requests;
create policy "hr_supplyhub_all_pkk_purchase_requests"
  on public.pkk_purchase_requests
  for all to anon, authenticated
  using (true)
  with check (true);

do $$
begin
  alter publication supabase_realtime add table public.pkk_purchase_requests;
exception
  when duplicate_object then
    null;
end;
$$;
