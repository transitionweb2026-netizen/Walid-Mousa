import { getAllPagesWithSeo } from "@/lib/cms/adminSeoQueries";
import { getSiteSettings } from "@/lib/cms/adminSettingsQueries";
import { PageSeoManager } from "@/components/admin/PageSeoManager";

export default async function AdminPageSeoPage() {
  const [entries, settings] = await Promise.all([getAllPagesWithSeo(), getSiteSettings()]);
  return (
    <div>
      <h1 className="text-xl font-bold text-brand-ink">Page SEO</h1>
      <p className="mt-1 text-sm text-brand-muted">SEO title, meta description, OG image, canonical URL and index/follow — independently for each of the 6 pages, in both languages.</p>
      <div className="mt-6">
        <PageSeoManager entries={entries} siteUrl={settings?.website_url || undefined} />
      </div>
    </div>
  );
}
