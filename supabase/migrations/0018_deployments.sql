-- ============================================================================
-- 0018: Deployments log for the static-export → Hostinger publish pipeline
-- ============================================================================
-- Written only by the GitHub Actions workflow (.github/workflows/deploy-
-- static.yml), using the service-role key — RLS has no insert/update policy
-- for anyone else, by design. Read by the admin dashboard
-- (app/admin/(dashboard)/deployments) so a publish's outcome is visible
-- without a new Route Handler or any client-side GitHub API token.

create table public.deployments (
  id uuid primary key default gen_random_uuid(),
  status text not null check (status in ('queued', 'running', 'success', 'failed')),
  git_sha text,
  run_url text,
  triggered_by text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index deployments_created_at_idx on public.deployments (created_at desc);

create trigger set_deployments_updated_at before update on public.deployments for each row execute function public.set_updated_at();
alter table public.deployments enable row level security;
create policy "admins read deployments" on public.deployments for select using (public.is_admin());
