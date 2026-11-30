import { redirect } from "next/navigation";
import { defaultLocale } from "@/lib/i18n";

// Normally unreachable — proxy.ts redirects bare "/" to a locale before this
// would ever render. Static export has no proxy/middleware, so this is the
// fallback for that target (and a safety net either way).
export default function RootPage() {
  redirect(`/${defaultLocale}`);
}
