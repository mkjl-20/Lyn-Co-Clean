import { supabaseClient } from "./supabaseClient";
import { getUserFacingApiErrorMessage, isTechnicalErrorMessage } from "./userFacingError";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number, readonly code?: string) {
    super(message);
    this.status = status;
  }
}

async function getAuthHeaders(init?: RequestInit): Promise<Headers> {
  const { data: { session } } = await supabaseClient.auth.getSession();
  const headers = new Headers(init?.headers ?? {});

  if (!headers.has("Content-Type") && !(init?.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  if (session?.access_token) {
    headers.set("Authorization", `Bearer ${session.access_token}`);
  }

  return headers;
}

function parseJsonPayload<T>(text: string): T & { success?: boolean; message?: string } {
  if (!text) return {} as T & { success?: boolean; message?: string };

  try {
    return JSON.parse(text) as T & { success?: boolean; message?: string };
  } catch {
    return {} as T & { success?: boolean; message?: string };
  }
}

function apiFailureMessage(
  path: string,
  response: Response,
  payload: { message?: string },
) {
  const message = typeof payload.message === "string" ? payload.message.trim() : "";
  if (message && isTechnicalErrorMessage(message)) {
    console.error("The API returned a technical error:", { path, status: response.status, message });
  }
  return getUserFacingApiErrorMessage(response.status, message);
}

async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  try {
    const headers = await getAuthHeaders(init);
    return await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch (error) {
    console.error(`The API request for ${path} failed:`, error);
    throw new ApiError(getUserFacingApiErrorMessage(0), 0);
  }
}

async function readBodyWithProgress(
  response: Response,
  onProgress?: (progressPercent: number | null, headers: Headers) => void,
): Promise<string> {
  const contentLength = response.headers.get("Content-Length");
  const totalBytes = contentLength ? Number.parseInt(contentLength, 10) : undefined;
  const reader = response.body?.getReader();

  if (!reader) {
    const text = await response.text();
    onProgress?.(totalBytes && totalBytes > 0 ? 100 : null, response.headers);
    return text;
  }

  onProgress?.(null, response.headers);

  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    if (value) {
      chunks.push(value);
      receivedBytes += value.length;
      if (totalBytes && totalBytes > 0) {
        const progressPercent = Math.min(100, Math.round((receivedBytes / totalBytes) * 100));
        onProgress?.(progressPercent, response.headers);
      }
    }
  }

  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Uint8Array(totalLength);
  let offset = 0;

  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  return new TextDecoder().decode(merged);
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetchApi(path, init);

  const payload = parseJsonPayload<T>(await response.text().catch(() => "")) as {
    success?: boolean;
    message?: string;
    code?: unknown;
  } & T;

  if (!response.ok || payload.success === false) {
    const code = typeof payload.code === "string" ? payload.code : undefined;
    throw new ApiError(apiFailureMessage(path, response, payload), response.status, code);
  }

  return payload;
}

export async function apiRequestWithProgress<T>(
  path: string,
  onProgress?: (progressPercent: number | null, headers: Headers) => void,
  init?: RequestInit,
): Promise<T> {
  const response = await fetchApi(path, init);

  const text = await readBodyWithProgress(response, onProgress);
  const payload = parseJsonPayload<T>(text) as {
    success?: boolean;
    message?: string;
  } & T;

  if (!response.ok || payload.success === false) {
    throw new ApiError(apiFailureMessage(path, response, payload), response.status);
  }

  return payload;
}

export async function apiDownload(path: string, filename?: string, init?: RequestInit): Promise<void> {
  const response = await fetchApi(path, init);

  if (!response.ok) {
    const payload = parseJsonPayload<{ message?: string }>(await response.text().catch(() => ""));
    throw new ApiError(apiFailureMessage(path, response, payload), response.status);
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename ?? path.split("/").pop() ?? "download";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
