import { createClient } from "@supabase/supabase-js";

// No generated database schema is available, so keep dynamic table queries usable.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClientWithoutSchema = ReturnType<typeof createClient<any>>;

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? "";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

function createFallbackClient(): SupabaseClientWithoutSchema {
  const auth = {
    getSession: async () => ({ data: { session: null }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    signInWithPassword: async () => ({ data: { user: null, session: null }, error: null }),
    signOut: async () => ({ error: null }),
    signInWithOtp: async () => ({
      data: { user: null, session: null },
      error: new Error("Supabase is not configured, so phone verification is unavailable."),
    }),
    resetPasswordForEmail: async () => ({ data: null, error: null }),
    updateUser: async () => ({ data: { user: null }, error: null }),
  };

  const from = () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: null, error: null }),
        order: () => ({
          limit: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
      order: () => ({
        limit: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
      maybeSingle: async () => ({ data: null, error: null }),
    }),
    insert: async () => ({ data: null, error: null }),
    update: async () => ({ data: null, error: null }),
    delete: async () => ({ data: null, error: null }),
  });

  return {
    auth,
    from,
    storage: { from: () => ({ upload: async () => ({ data: null, error: null }), download: async () => ({ data: null, error: null }) }) },
    channel: () => ({ on: () => ({ subscribe: () => ({ unsubscribe: () => undefined }) }) }),
  } as unknown as SupabaseClientWithoutSchema;
}

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn("Supabase environment variables are not configured; using a local fallback client so the UI can still load.");
}

export const supabaseClient: SupabaseClientWithoutSchema = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey)
  : createFallbackClient();

export default supabaseClient; 