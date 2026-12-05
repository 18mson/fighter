export interface SupabaseEnv {
  url: string;
  key: string;
}

const URL_NAMES = ['VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL'];
// New Supabase projects call it a "publishable key" (sb_publishable_...). The older "anon" key works the same way.
const KEY_NAMES = [
  'VITE_SUPABASE_PUBLISHABLE_KEY',
  'VITE_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
];

/**
 * Finds the Supabase URL and public key in Vite's env. Note: Vite only exposes variables whose name starts
 * with `VITE_` unless `envPrefix` in vite.config includes more (e.g. ['VITE_', 'NEXT_PUBLIC_']).
 */
export function readSupabaseEnv(env: Record<string, unknown>): SupabaseEnv | null {
  const pick = (names: string[]): string | undefined => {
    for (const n of names) {
      const v = env[n];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return undefined;
  };
  const url = pick(URL_NAMES);
  const key = pick(KEY_NAMES);
  return url && key ? { url, key } : null;
}

export const SUPABASE_ENV_HELP =
  'Room list is off: Supabase settings not found. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local (a NEXT_PUBLIC_ name only works if vite.config has envPrefix: ["VITE_", "NEXT_PUBLIC_"]), then restart npm run dev. Joining by code still works.';
