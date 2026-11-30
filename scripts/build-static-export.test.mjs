import { test } from "node:test";
import assert from "node:assert/strict";
import { preflightCheckSupabase, preflightCheckSiteUrl } from "./build-static-export.mjs";

const FAKE_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: "https://fake.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "fake-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "fake-service-role-key",
};

function fakeClient(result) {
  return () => ({
    from() {
      return {
        select() {
          return {
            eq() {
              return { maybeSingle: async () => result };
            },
          };
        },
      };
    },
  });
}

test("preflight rejects when required env vars are missing", async () => {
  await assert.rejects(
    () => preflightCheckSupabase({ env: {}, createSupabaseClient: fakeClient({ data: { id: true }, error: null }) }),
    /missing required env var/
  );
});

test("preflight rejects when Supabase is unreachable / the query errors (outage)", async () => {
  await assert.rejects(
    () =>
      preflightCheckSupabase({
        env: FAKE_ENV,
        createSupabaseClient: fakeClient({ data: null, error: { message: "fetch failed" } }),
      }),
    /Supabase query failed/
  );
});

test("preflight rejects when site_settings has no row (unconfigured/unseeded project)", async () => {
  await assert.rejects(
    () =>
      preflightCheckSupabase({
        env: FAKE_ENV,
        createSupabaseClient: fakeClient({ data: null, error: null }),
      }),
    /unconfigured\/unseeded/
  );
});

test("preflight resolves when env vars are set and Supabase answers (legitimately empty content elsewhere is NOT what this checks)", async () => {
  await assert.doesNotReject(() =>
    preflightCheckSupabase({
      env: FAKE_ENV,
      createSupabaseClient: fakeClient({ data: { id: true }, error: null }),
    })
  );
});

test("site URL preflight rejects when NEXT_PUBLIC_SITE_URL is unset (would silently use the bundled fallback domain)", () => {
  assert.throws(() => preflightCheckSiteUrl({ env: {} }), /NEXT_PUBLIC_SITE_URL is not set/);
});

test("site URL preflight rejects a malformed value", () => {
  assert.throws(
    () => preflightCheckSiteUrl({ env: { NEXT_PUBLIC_SITE_URL: "not a url" } }),
    /not a valid absolute URL/
  );
});

test("site URL preflight rejects a non-http(s) scheme", () => {
  assert.throws(
    () => preflightCheckSiteUrl({ env: { NEXT_PUBLIC_SITE_URL: "ftp://example.com" } }),
    /must be an http\(s\) URL/
  );
});

test("site URL preflight accepts any explicitly-set, well-formed http(s) URL — it does not validate WHICH domain", () => {
  assert.doesNotThrow(() => preflightCheckSiteUrl({ env: { NEXT_PUBLIC_SITE_URL: "https://example-not-the-real-domain.test" } }));
});
