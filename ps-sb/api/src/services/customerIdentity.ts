import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export function hashCustomerDeviceToken(value: unknown): string | null {
  if (typeof value !== "string" || !/^[a-f\d]{64}$/i.test(value)) return null;
  return createHash("sha256").update(value.toLowerCase()).digest("hex");
}

export function normalizeCustomerIdentityName(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("en-US");
}

export function findCustomerIdentityCandidateIds(
  candidates: { id: string; customer_name: string; contact_number: string | null }[],
  input: { customerName: string; contactNumber: string },
) {
  const normalizedName = normalizeCustomerIdentityName(input.customerName);
  if (normalizedName.length < 2) return [];
  return candidates
    .filter((candidate) =>
      Boolean(candidate.contact_number)
      && candidate.contact_number !== input.contactNumber
      && normalizeCustomerIdentityName(candidate.customer_name) === normalizedName
    )
    .map((candidate) => candidate.id);
}

export async function createCustomerIdentityReviewSuggestions(input: {
  supabase: SupabaseClient;
  queueEntryId: string;
  customerName: string;
  contactNumber: string;
  deviceHash: string | null;
}) {
  const normalizedName = normalizeCustomerIdentityName(input.customerName);
  if (!input.deviceHash || normalizedName.length < 2) return;

  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: candidates, error: candidateError } = await input.supabase
    .from("queue_entries")
    .select("id, customer_name, contact_number")
    .eq("customer_device_hash", input.deviceHash)
    .neq("id", input.queueEntryId)
    .gte("created_at", cutoff)
    .order("created_at", { ascending: false })
    .limit(100);
  if (candidateError) throw candidateError;

  const candidateIds = findCustomerIdentityCandidateIds(candidates ?? [], input);
  const matches = candidateIds.map((candidateId) => ({
    queue_entry_id: input.queueEntryId,
    candidate_queue_entry_id: candidateId,
  }));
  if (matches.length === 0) return;

  const { error: insertError } = await input.supabase
    .from("customer_identity_review_flags")
    .upsert(matches, {
      onConflict: "queue_entry_id,candidate_queue_entry_id",
      ignoreDuplicates: true,
    });
  if (insertError) throw insertError;
}
