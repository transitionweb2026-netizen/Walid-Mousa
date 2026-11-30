import { getDeployments } from "@/lib/cms/adminQueries";

const STATUS_STYLES: Record<string, string> = {
  success: "bg-emerald-100 text-emerald-700",
  failed: "bg-red-100 text-red-700",
  running: "bg-amber-100 text-amber-700",
  queued: "bg-brand-teal-wash text-brand-teal-deep",
};

export default async function AdminDeploymentsPage() {
  const rows = await getDeployments();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-heading text-xl font-extrabold text-brand-ink">Public Site Deployments</h1>
        <p className="mt-1 text-sm text-brand-ink-soft">
          Every save to published content triggers a rebuild + redeploy of the public static site
          to Hostinger. This is a read-only log written by that pipeline
          (.github/workflows/deploy-static.yml) — there is nothing to edit here.
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="glass-card rounded-2xl p-6 text-sm text-brand-ink-soft">
          No deployments recorded yet.
        </div>
      ) : (
        <div className="glass-card overflow-hidden rounded-2xl">
          <table className="w-full text-start text-sm">
            <thead className="bg-white/50 text-xs font-bold uppercase tracking-wider text-brand-ink-soft">
              <tr>
                <th className="px-4 py-3 text-start">Status</th>
                <th className="px-4 py-3 text-start">Commit</th>
                <th className="px-4 py-3 text-start">Triggered by</th>
                <th className="px-4 py-3 text-start">When</th>
                <th className="px-4 py-3 text-start">Run</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-line/60">
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLES[row.status] ?? ""}`}>
                      {row.status}
                    </span>
                    {row.status === "failed" && row.error && (
                      <p className="mt-1 max-w-xs truncate text-xs text-red-600" title={row.error}>
                        {row.error}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-brand-ink-soft">{row.git_sha?.slice(0, 7) ?? "—"}</td>
                  <td className="px-4 py-3 text-brand-ink-soft">{row.triggered_by ?? "—"}</td>
                  <td className="px-4 py-3 text-brand-ink-soft">{new Date(row.created_at).toLocaleString()}</td>
                  <td className="px-4 py-3">
                    {row.run_url ? (
                      <a href={row.run_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-teal-deep hover:underline">
                        View logs
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
