import { createHash } from "node:crypto";
import { getSupabaseAdmin } from "./supabase.js";

export async function writeAuditLog({
  actorId,
  action,
  entityType,
  entityId,
  summary,
  metadata = {},
}: {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const { error } = await getSupabaseAdmin().from("audit_logs").insert({
    actor_id: actorId,
    action,
    entity_type: entityType,
    entity_id: entityId,
    metadata: { ...metadata, summary },
  });
  if (error) throw new Error(`Unable to record audit event "${action}": ${error.message}`);
}

export async function writeLoginAttemptAudit(input: {
  status: "success" | "failed";
  channel: "staff" | "customer";
  identifier: string;
  accountRole?: string;
  actorId?: string | null;
  entityId?: string | null;
  actorName?: string;
  failureReason?: string;
}): Promise<void> {
  const identifier = input.identifier.trim().toLowerCase();
  const metadata = {
    status: input.status,
    loginChannel: input.channel,
    accountRole: input.accountRole ?? "unknown",
    ...(input.status === "success" && input.actorName ? { actorName: input.actorName } : {}),
    ...(input.status === "success" && input.channel === "customer" && input.entityId
      ? { customerUserId: input.entityId }
      : {}),
    ...(input.status === "failed" && identifier
      ? { identifierHash: createHash("sha256").update(identifier).digest("hex") }
      : {}),
    ...(input.status === "failed" && input.failureReason
      ? { failureReason: input.failureReason }
      : {}),
    ...(input.status === "success" && input.channel === "staff" && identifier
      ? { username: identifier }
      : {}),
  };
  const actorId = input.status === "success" ? input.actorId ?? null : null;
  const event = {
    actorId,
    action: "auth.login",
    entityType: "session",
    entityId: input.status === "success" ? input.entityId ?? null : null,
    summary: input.status === "success"
      ? `${input.actorName ?? "User"} logged in.`
      : `Failed ${input.channel} login attempt (${input.failureReason ?? "invalid_credentials"}).`,
    metadata,
  };

  try {
    await writeAuditLog(event);
  } catch (error) {
    if (input.status === "success") throw error;
    console.error("Failed login attempt audit write failed:", error);
  }
}
