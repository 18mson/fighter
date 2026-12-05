import { describe, expect, it } from 'vitest';
import { readSupabaseEnv } from './supabaseEnv';

describe('readSupabaseEnv', () => {
  it('accepts the new publishable key and the old anon key', () => {
    expect(readSupabaseEnv({ VITE_SUPABASE_URL: 'https://a.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' })).toEqual({
      url: 'https://a.supabase.co',
      key: 'sb_publishable_x',
    });
    expect(readSupabaseEnv({ VITE_SUPABASE_URL: 'u', VITE_SUPABASE_ANON_KEY: 'k' })?.key).toBe('k');
  });

  it('also reads NEXT_PUBLIC_ names when Vite exposes them', () => {
    expect(
      readSupabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: 'u', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'k' })
    ).toEqual({ url: 'u', key: 'k' });
  });

  it('prefers VITE_ names, trims, and returns null when something is missing', () => {
    expect(readSupabaseEnv({ VITE_SUPABASE_URL: ' u ', VITE_SUPABASE_PUBLISHABLE_KEY: 'a', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'b' })).toEqual({ url: 'u', key: 'a' });
    expect(readSupabaseEnv({ VITE_SUPABASE_URL: 'u' })).toBeNull();
    expect(readSupabaseEnv({ VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: 'k' })).toBeNull();
    expect(readSupabaseEnv({})).toBeNull();
  });
});
