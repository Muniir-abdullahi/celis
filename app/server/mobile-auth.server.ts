import { getServiceSupabase } from "~/lib/supabase/server";
export async function verifyMobileAccessToken(token: string) {
  const { data, error } = await getServiceSupabase().auth.getUser(token);
  if (error) {
    if ((error.status ?? 0) >= 500 || error.name === "AuthRetryableFetchError") throw new Error("Authentication service unavailable");
    return null;
  }
  return data.user ?? null;
}
