import { z } from "zod";
import { registrationActionSchema } from "./mobile-registration";
import type { RegistrationIdentity, RegistrationAction } from "./mobile-registration";

const headers = { "Cache-Control": "private, no-store", Vary: "Authorization", "X-Content-Type-Options": "nosniff",
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
export const registrationCorsHeaders = headers;
async function readBody(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  const reader = request.body?.getReader(); if (!reader) return null;
  const chunks: Uint8Array[] = []; let bytes = 0;
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; if (bytes > 1024) { await reader.cancel(); return null; } chunks.push(value); }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(bytes); let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(body)); } catch { return null; }
}

export function createRegistrationHandler(dependencies: {
  authenticate: (token: string) => Promise<RegistrationIdentity | null>;
  process: (identity: RegistrationIdentity, action?: RegistrationAction) => Promise<{ data?: unknown; status?: number; code?: string; message?: string }>;
}) {
  return async (request: Request) => {
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
    try {
      const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
      if (!token || token.length > 8192) return json({ code: "UNAUTHENTICATED", message: "Sign in to continue." }, 401);
      const identity = await dependencies.authenticate(token);
      if (!identity) return json({ code: "UNAUTHENTICATED", message: "Your session expired. Sign in again." }, 401);
      const url = new URL(request.url); if (url.search) return json({ code: "INVALID_REQUEST", message: "Registration does not accept query parameters." }, 400);
      const action = request.method === "POST" ? registrationActionSchema.parse(await readBody(request)) : undefined;
      const result = await dependencies.process(identity, action);
      return result.status ? json({ code: result.code, message: result.message }, result.status) : json({ data: result.data });
    } catch (error) {
      if (error instanceof z.ZodError) return json({ code: "INVALID_REQUEST", message: error.issues[0]?.message ?? "Check the registration details." }, 400);
      return json({ code: "UNAVAILABLE", message: "Registration is temporarily unavailable. Please try again." }, 500);
    }
  };
}
