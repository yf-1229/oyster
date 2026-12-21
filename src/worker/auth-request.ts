export const MAX_AUTH_BODY_BYTES = 4096;

export class AuthRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "AuthRequestError";
  }
}

export type ParsedAuthRequest = {
  /** 本文を読み直した、better-auth へ転送する Request。 */
  request: Request;
  body: Record<string, unknown>;
};

/** Content-Length が無い chunked request も、4 KiB を超えた時点で読み取りを止める。 */
async function readLimitedBody(request: Request): Promise<string> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_AUTH_BODY_BYTES) {
        await reader.cancel();
        throw new AuthRequestError(413, "body_too_large");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof AuthRequestError) throw error;
    await reader.cancel().catch(() => {});
    throw new AuthRequestError(400, "invalid_body");
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new AuthRequestError(400, "invalid_body");
  }
}

/** JSON 本文を上限付きで読み、同じ本文を持つ転送用 Request を作る。sign-out だけ空 body を許す。 */
export async function parseAuthRequest(
  request: Request,
  options: { allowEmpty?: boolean } = {},
): Promise<ParsedAuthRequest> {
  if (request.method !== "POST") throw new AuthRequestError(405, "method_not_allowed");
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (!options.allowEmpty && contentType !== "application/json") {
    throw new AuthRequestError(415, "invalid_content_type");
  }
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null) {
    if (!rawLength.trim()) throw new AuthRequestError(400, "invalid_body");
    const length = Number(rawLength);
    if (!Number.isInteger(length) || length < 0 || (length === 0 && !options.allowEmpty)) {
      throw new AuthRequestError(400, "invalid_body");
    }
    if (length > MAX_AUTH_BODY_BYTES) throw new AuthRequestError(413, "body_too_large");
  }

  const rawBody = await readLimitedBody(request);
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  if (options.allowEmpty && rawBody.length === 0) {
    return { request: new Request(request.url, { method: "POST", headers }), body: {} };
  }
  if (contentType !== "application/json") throw new AuthRequestError(415, "invalid_content_type");

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new AuthRequestError(400, "invalid_body");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AuthRequestError(400, "invalid_body");
  }

  return {
    request: new Request(request.url, { method: "POST", headers, body: rawBody }),
    body: body as Record<string, unknown>,
  };
}

export function authRequestErrorResponse(error: unknown): Response | null {
  if (!(error instanceof AuthRequestError)) return null;
  return new Response(JSON.stringify({ error: error.message }), {
    status: error.status,
    headers: { "content-type": "application/json" },
  });
}

export function normalizedAuthEmail(
  body: Record<string, unknown>,
  field: "email" | "newEmail" = "email",
): string | null {
  const value = body[field];
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email && email.length <= 320 ? email : null;
}

export function publicOtpType(body: Record<string, unknown>): "sign-in" | "email-verification" | null {
  return body.type === "sign-in" || body.type === "email-verification" ? body.type : null;
}
