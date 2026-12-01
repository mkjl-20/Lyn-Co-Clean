import { config } from "../config.js";
import { getSupabaseAdmin } from "../lib/supabase.js";
import { sendSmsMessage } from "./sms.js";
import { getSalonSettings } from "./systemSettings.js";

type MarketingConsentSource = "queue_join" | "account_settings";

interface PromotionalSmsCandidate {
  phone_number: string;
  customer_name: string;
  visit_id: string;
  delivered_campaign_keys: string[];
  recent_message_count: number;
  last_message_at: string | null;
}

interface ActivePromotion {
  id: string;
  name: string;
  description: string | null;
  discount_type: string;
  discount_value: number;
}

interface ActivePackage {
  id: string;
  title: string;
  description: string | null;
  price: number;
  sessions_count: number | null;
}

interface ActiveSmsOffer {
  campaignKey: string;
  description: string;
}

interface PendingMarketingSms {
  id: string;
  phone_number: string;
  customer_name: string;
  message_body: string;
  attempts: number;
}

let processing = false;

export function normalizePhilippineSmsPhone(value: string) {
  const digits = value.replace(/\D/g, "");
  if (/^09\d{9}$/.test(digits)) return `+63${digits.slice(1)}`;
  if (/^639\d{9}$/.test(digits)) return `+${digits}`;
  return null;
}

export async function saveMarketingSmsPreference(
  phone: string,
  marketingOptIn: boolean,
  source: MarketingConsentSource,
) {
  const normalizedPhone = normalizePhilippineSmsPhone(phone);
  if (!normalizedPhone) throw new Error("A valid Philippine mobile number is required for SMS preferences.");

  const now = new Date().toISOString();
  const supabase = getSupabaseAdmin();
  let consentedAt: string | null = marketingOptIn ? now : null;
  if (!marketingOptIn) {
    const { data, error } = await supabase
      .from("customer_sms_preferences")
      .select("consented_at")
      .eq("phone_number", normalizedPhone)
      .maybeSingle();
    if (error) throw new Error(`Unable to load promotional SMS consent history: ${error.message}`);
    consentedAt = data?.consented_at ?? null;
  }
  const preference = {
    phone_number: normalizedPhone,
    marketing_opt_in: marketingOptIn,
    consent_source: source,
    consented_at: consentedAt,
    opted_out_at: marketingOptIn ? null : now,
    updated_at: now,
  };
  const { error } = await supabase
    .from("customer_sms_preferences")
    .upsert(preference, { onConflict: "phone_number" });
  if (error) throw new Error(`Unable to save promotional SMS preference: ${error.message}`);

  if (!marketingOptIn) {
    const { error: cancelError } = await supabase
      .from("marketing_sms_outbox")
      .update({ status: "cancelled", last_error: "Customer opted out before delivery." })
      .eq("phone_number", normalizedPhone)
      .eq("status", "pending");
    if (cancelError) throw new Error(`Unable to cancel pending promotional SMS: ${cancelError.message}`);
  }
}

function buildPromotionDescription(promotion: ActivePromotion) {
  const discountValue = Number(promotion.discount_value);
  const discount = promotion.discount_type === "percent" || promotion.discount_type === "percentage"
    ? `${discountValue}% off`
    : `PHP ${discountValue} off`;
  return [promotion.name, discount, promotion.description?.trim()]
    .filter(Boolean)
    .join(" - ")
    .slice(0, 130);
}

function buildMessage(input: {
  customerName: string;
  salonName: string;
  offer?: ActiveSmsOffer;
  isReturnReminder: boolean;
}) {
  const firstName = input.customerName.trim().split(/\s+/)[0] || "there";
  const offer = input.offer ? ` Current offer: ${input.offer.description}.` : "";
  const reminder = input.isReturnReminder
    ? `Hi ${firstName}, we'd love to welcome you back to ${input.salonName}.`
    : `Hi ${firstName}, ${input.salonName} has an offer for you.`;
  return `${reminder}${offer} Log in or create an account with this number to manage promotional texts.`;
}

async function enqueueEligibleCampaigns() {
  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();
  const [candidateResult, promotionResult, packageResult, salonSettings] = await Promise.all([
    supabase.rpc("get_promotional_sms_candidates"),
    supabase
      .from("promotions")
      .select("id, name, description, discount_type, discount_value")
      .eq("is_active", true)
      .lte("start_date", now)
      .gte("end_date", now)
      .order("start_date", { ascending: false }),
    supabase
      .from("service_packages")
      .select("id, title, description, price, sessions_count")
      .eq("is_active", true)
      .eq("package_type", "service_bundle")
      .order("created_at", { ascending: false }),
    getSalonSettings(),
  ]);
  if (candidateResult.error) throw new Error(`Unable to load promotional SMS candidates: ${candidateResult.error.message}`);
  if (promotionResult.error) throw new Error(`Unable to load active promotions for SMS: ${promotionResult.error.message}`);
  if (packageResult.error) throw new Error(`Unable to load active packages for SMS: ${packageResult.error.message}`);

  const offers: ActiveSmsOffer[] = [
    ...((promotionResult.data ?? []) as ActivePromotion[]).map((promotion) => ({
      campaignKey: `promotion:${promotion.id}`,
      description: buildPromotionDescription(promotion),
    })),
    ...((packageResult.data ?? []) as ActivePackage[]).map((packageItem) => ({
      campaignKey: `package:${packageItem.id}`,
      description: [
        packageItem.title,
        `PHP ${Number(packageItem.price).toFixed(0)}`,
        packageItem.sessions_count ? `${packageItem.sessions_count} sessions` : "",
        packageItem.description?.trim() ?? "",
      ].filter(Boolean).join(" - ").slice(0, 130),
    })),
  ];
  for (const candidate of (candidateResult.data ?? []) as PromotionalSmsCandidate[]) {
    if (Number(candidate.recent_message_count) >= 2) continue;
    if (candidate.last_message_at
      && Date.now() - new Date(candidate.last_message_at).getTime() < 7 * 24 * 60 * 60 * 1000) continue;

    const deliveredKeys = new Set(candidate.delivered_campaign_keys ?? []);
    const visitKey = `visit:${candidate.visit_id}`;
    const isReturnReminder = !deliveredKeys.has(visitKey);
    const offer = offers.find((item) => !deliveredKeys.has(item.campaignKey));
    if (!isReturnReminder && !offer) continue;

    const campaignKeys = [
      ...(isReturnReminder ? [visitKey] : []),
      ...(offer ? [offer.campaignKey] : []),
    ];
    const { error } = await supabase.rpc("enqueue_promotional_sms", {
      p_phone_number: candidate.phone_number,
      p_customer_name: candidate.customer_name,
      p_message_body: buildMessage({
        customerName: candidate.customer_name,
        salonName: salonSettings.salonName,
        offer,
        isReturnReminder,
      }),
      p_campaign_keys: campaignKeys,
    });
    if (error) throw new Error(`Unable to queue promotional SMS: ${error.message}`);
  }
}

async function deliverPendingMessages() {
  if (!config.smsApiKey || !config.smsGatewayUrl) return;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("marketing_sms_outbox")
    .select("id, phone_number, customer_name, message_body, attempts")
    .eq("status", "pending")
    .lt("attempts", 5)
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) throw new Error(`Unable to load queued promotional SMS: ${error.message}`);

  for (const message of (data ?? []) as PendingMarketingSms[]) {
    const { data: preference, error: preferenceError } = await supabase
      .from("customer_sms_preferences")
      .select("marketing_opt_in")
      .eq("phone_number", message.phone_number)
      .maybeSingle();
    if (preferenceError) throw new Error(`Unable to verify promotional SMS consent: ${preferenceError.message}`);
    if (!preference?.marketing_opt_in) {
      const { error: cancelError } = await supabase
        .from("marketing_sms_outbox")
        .update({ status: "cancelled", last_error: "Customer opted out before delivery." })
        .eq("id", message.id)
        .eq("status", "pending");
      if (cancelError) throw new Error(`Unable to cancel opted-out promotional SMS: ${cancelError.message}`);
      continue;
    }

    const attempts = message.attempts + 1;
    try {
      await sendSmsMessage(message.phone_number.replace(/^\+63/, "0"), message.message_body);
      const { error: updateError } = await supabase
        .from("marketing_sms_outbox")
        .update({ status: "sent", attempts, sent_at: new Date().toISOString(), last_error: null })
        .eq("id", message.id)
        .eq("status", "pending");
      if (updateError) throw new Error(`Unable to mark promotional SMS as sent: ${updateError.message}`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Promotional SMS delivery failed.";
      const { error: updateError } = await supabase
        .from("marketing_sms_outbox")
        .update({
          status: attempts >= 5 ? "failed" : "pending",
          attempts,
          last_error: detail.slice(0, 500),
        })
        .eq("id", message.id)
        .eq("status", "pending");
      if (updateError) console.error("Promotional SMS retry state update failed:", updateError.message);
      console.error("Promotional SMS delivery failed:", detail);
    }
  }
}

export async function processMarketingSms() {
  if (processing || !config.smsApiKey || !config.smsGatewayUrl) return;
  processing = true;
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await deliverPendingMessages();
        await enqueueEligibleCampaigns();
        await deliverPendingMessages();
        return;
      } catch (error) {
        const detail = error instanceof Error ? error.message : "";
        const isNetworkDrop = /fetch failed|network|ECONNRESET|ENOTFOUND|ETIMEDOUT/i.test(detail);
        if (!isNetworkDrop || attempt === 1) throw error;
        await new Promise((resolve) => setTimeout(resolve, 5_000));
      }
    }
  } finally {
    processing = false;
  }
}
