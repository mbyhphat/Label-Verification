-- Fresh installations only. All writes go through the workspace RPCs.
create schema if not exists private;
create type public.project_role as enum ('owner', 'admin', 'reviewer', 'viewer');
create type public.review_status as enum ('pending', 'draft', 'completed');
create type public.export_selection as enum ('all', 'completed', 'approved', 'new_approved', 'remaining');

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);

create table public.project_members (
  project_id uuid not null references public.projects(id),
  user_id uuid not null references auth.users(id),
  role public.project_role not null,
  primary key (project_id, user_id)
);
create index project_members_user on public.project_members(user_id);

create table public.project_labels (
  project_id uuid not null references public.projects(id),
  label text not null check (label = btrim(label) and length(label) between 1 and 128),
  primary key (project_id, label)
);

create table public.datasets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  name text not null check (btrim(name) <> ''),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  unique (project_id, name)
);

create table public.import_runs (
  id uuid primary key default gen_random_uuid(),
  dataset_id uuid not null unique references public.datasets(id),
  project_id uuid not null references public.projects(id),
  file_sha256 text not null check (file_sha256 ~ '^[a-f0-9]{64}$'),
  sample_count integer not null check (sample_count > 0),
  next_index integer not null default 0 check (next_index between 0 and sample_count),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (project_id, file_sha256)
);

create table public.samples (
  id uuid primary key default gen_random_uuid(),
  dataset_id uuid not null references public.datasets(id),
  sample_index integer not null check (sample_index >= 0),
  language text not null check (btrim(language) <> ''),
  original_text text not null,
  original_annotations jsonb not null,
  text text not null check (btrim(text) <> ''),
  annotations jsonb not null,
  review_status public.review_status not null default 'pending',
  version integer not null default 1 check (version > 0),
  locked_by uuid references auth.users(id),
  locked_until timestamptz,
  lock_token uuid,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  completed_by uuid references auth.users(id),
  completed_at timestamptz,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  deleted_at timestamptz,
  unique (dataset_id, sample_index),
  check ((review_status = 'completed') = (completed_at is not null)),
  check ((completed_by is null) = (completed_at is null)),
  check ((approved_by is null) = (approved_at is null)),
  check (approved_at is null or (review_status = 'completed' and locked_by is null)),
  check ((locked_by is null) = (locked_until is null) and (locked_by is null) = (lock_token is null))
);
create index samples_queue on public.samples(dataset_id, review_status, sample_index)
  where deleted_at is null;
create index samples_annotations on public.samples using gin(annotations jsonb_path_ops)
  where deleted_at is null;

create table public.audit_events (
  id bigint generated always as identity primary key,
  dataset_id uuid not null references public.datasets(id),
  sample_id uuid references public.samples(id),
  actor_id uuid not null references auth.users(id),
  action text not null,
  changes jsonb not null,
  created_at timestamptz not null default now()
);
create index audit_dataset on public.audit_events(dataset_id, id);
create index audit_sample on public.audit_events(sample_id, id);

create table public.export_batches (
  id uuid primary key default gen_random_uuid(),
  dataset_id uuid not null references public.datasets(id),
  selection public.export_selection not null,
  sample_count integer not null default 0,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

-- One immutable copy per exported version, reused across batches.
create table private.export_snapshots (
  sample_id uuid not null references public.samples(id),
  version integer not null,
  payload jsonb not null,
  primary key (sample_id, version)
);
create table public.export_batch_items (
  batch_id uuid not null references public.export_batches(id),
  sample_index integer not null,
  sample_id uuid not null,
  version integer not null,
  primary key (batch_id, sample_index),
  foreign key (sample_id, version) references private.export_snapshots(sample_id, version)
);
create index exported_versions on public.export_batch_items(sample_id, version);

do $$
declare
  t regclass;
begin
  foreach t in array array['public.projects','public.project_members','public.project_labels',
      'public.datasets','public.import_runs','public.samples','public.audit_events',
      'public.export_batches','public.export_batch_items','private.export_snapshots']::regclass[]
  loop
    execute format('alter table %s enable row level security', t);
    execute format('revoke all on %s from public, anon, authenticated', t);
  end loop;
end;
$$;
