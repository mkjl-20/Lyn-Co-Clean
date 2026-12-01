import { Router } from "express";
import { createSupabaseAuthClient, getSupabaseAdmin } from "../lib/supabase.js";
import { writeAuditLog, writeLoginAttemptAudit } from "../lib/auditLog.js";
import { bodyIdentityKey, rateLimit, requestIpKey } from "../middleware/rateLimit.js";
import { getAuthenticatedUser } from "./auth.js";
import { normalizePhilippineSmsPhone, saveMarketingSmsPreference } from "../services/marketingSms.js";

export const customerRouter = Router();

const CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION = "customer-account-v1";
const customerLoginRateLimit = rateLimit([
  { key: requestIpKey, limit: 30, windowMs: 15 * 60 * 1000 },
  { key: bodyIdentityKey("identifier"), limit: 10, windowMs: 15 * 60 * 1000 },
], "Too many login attempts. Please try again later.");

async function getCustomerAccount(userId: string) {
  return getSupabaseAdmin()
    .from("customer_accounts")
    .select("user_id, display_name, contact_number, privacy_consent_at, privacy_notice_version")
    .eq("user_id", userId)
    .maybeSingle();
}

async function ensureCustomerUser(userId: string) {
  const supabase = getSupabaseAdmin();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("account_role")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (profile && profile.account_role !== "customer") return false;
  return true;
}

customerRouter.post("/login", customerLoginRateLimit, async (req, res) => {
  const identifier = typeof req.body?.identifier === "string" ? req.body.identifier.trim() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
  const isPhone = /^\+639\d{9}$/.test(identifier);
  if ((!isEmail && !isPhone) || !password) {
    if (identifier || password) {
      await writeLoginAttemptAudit({
        status: "failed",
        channel: "customer",
        identifier,
        failureReason: !identifier
          ? "missing_identifier"
          : !isEmail && !isPhone
            ? "invalid_identifier"
            : "missing_password",
      });
    }
    res.status(400).json({ success: false, message: "Enter a valid email address or Philippine mobile number and password." });
    return;
  }

  try {
    const auth = createSupabaseAuthClient();
    const { data, error } = await auth.auth.signInWithPassword(
      isEmail
        ? { email: identifier.toLowerCase(), password }
        : { phone: identifier, password },
    );
    if (error || !data.user || !data.session) {
      await writeLoginAttemptAudit({
        status: "failed",
        channel: "customer",
        identifier,
        failureReason: "invalid_credentials",
      });
      res.status(401).json({ success: false, message: "Invalid customer login." });
      return;
    }

    const { data: profile, error: profileError } = await getSupabaseAdmin()
      .from("profiles")
      .select("account_role, is_active")
      .eq("id", data.user.id)
      .maybeSingle();
    if (profileError) throw profileError;

    const isCustomer = profile
      ? profile.account_role === "customer" && profile.is_active
      : data.user.user_metadata?.account_role === "customer";
    if (!isCustomer) {
      await writeLoginAttemptAudit({
        status: "failed",
        channel: "customer",
        identifier,
        accountRole: profile?.account_role ?? "unknown",
        failureReason: "inactive_or_unauthorized_account",
      });
      res.status(403).json({ success: false, message: "Staff and admin accounts must use the staff portal." });
      return;
    }

    const { data: account, error: accountError } = await getCustomerAccount(data.user.id);
    if (accountError) throw accountError;
    const actorName = account?.display_name
      ?? (typeof data.user.user_metadata?.full_name === "string" ? data.user.user_metadata.full_name : "Customer");
    await writeLoginAttemptAudit({
      status: "success",
      channel: "customer",
      identifier,
      actorId: null,
      entityId: data.user.id,
      actorName,
      accountRole: "customer",
    });
    res.json({ success: true, session: data.session });
  } catch (error) {
    console.error("Customer login failed:", error);
    res.status(500).json({ success: false, message: "Unable to process customer login." });
  }
});

customerRouter.get("/account", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "Log in to load your customer account." });
      return;
    }
    if (!await ensureCustomerUser(user.id)) {
      res.status(403).json({ success: false, message: "This account is not a customer account." });
      return;
    }
    const { data, error } = await getCustomerAccount(user.id);
    if (error) throw error;
    if (!data) {
      res.json({ success: true, account: null, privacyConsentRequired: true });
      return;
    }
    const privacyConsentRequired = data.privacy_notice_version !== CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION
      || !data.privacy_consent_at;
    res.json({
      success: true,
      account: privacyConsentRequired ? null : data,
      privacyConsentRequired,
    });
  } catch (error) {
    console.error("Customer account load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load customer account." });
  }
});

customerRouter.get("/active-queue-ticket", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "Log in to view your active queue ticket." });
      return;
    }
    if (!await ensureCustomerUser(user.id)) {
      res.status(403).json({ success: false, message: "This account is not a customer account." });
      return;
    }

    const account = await getCustomerAccount(user.id);
    if (account.error) throw account.error;
    if (!account.data
      || account.data.privacy_notice_version !== CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION
      || !account.data.privacy_consent_at) {
      res.status(403).json({ success: false, message: "Accept the current customer-account privacy notice to view your queue ticket." });
      return;
    }

    const { data: ticket, error } = await getSupabaseAdmin()
      .from("queue_entries")
      .select("id, ticket_number, status, position")
      .eq("customer_account_id", user.id)
      .in("status", ["waiting", "in_service"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;

    res.json({ success: true, ticket });
  } catch (error) {
    console.error("Active customer queue ticket load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load your active queue ticket." });
  }
});

customerRouter.get("/account/marketing-preference", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "Log in to view your SMS preferences." });
      return;
    }
    if (!await ensureCustomerUser(user.id)) {
      res.status(403).json({ success: false, message: "This account is not a customer account." });
      return;
    }

    const account = await getCustomerAccount(user.id);
    if (account.error) throw account.error;
    if (!account.data
      || account.data.privacy_notice_version !== CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION
      || !account.data.privacy_consent_at) {
      res.status(403).json({ success: false, message: "Complete the current privacy notice to view SMS preferences." });
      return;
    }

    const phone = normalizePhilippineSmsPhone(account.data.contact_number);
    if (!phone) {
      res.status(400).json({ success: false, message: "A valid mobile number is required for SMS preferences." });
      return;
    }
    const { data, error } = await getSupabaseAdmin()
      .from("customer_sms_preferences")
      .select("marketing_opt_in")
      .eq("phone_number", phone)
      .maybeSingle();
    if (error) throw error;

    res.json({ success: true, promotionalSmsOptIn: data?.marketing_opt_in ?? false });
  } catch (error) {
    console.error("Customer SMS preference load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load SMS preferences." });
  }
});

customerRouter.patch("/account/marketing-preference", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "Log in to update your SMS preferences." });
      return;
    }
    if (!await ensureCustomerUser(user.id)) {
      res.status(403).json({ success: false, message: "This account is not a customer account." });
      return;
    }
    if (typeof req.body?.promotionalSmsOptIn !== "boolean") {
      res.status(400).json({ success: false, message: "Choose whether to receive promotional text messages." });
      return;
    }

    const account = await getCustomerAccount(user.id);
    if (account.error) throw account.error;
    if (!account.data
      || account.data.privacy_notice_version !== CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION
      || !account.data.privacy_consent_at) {
      res.status(403).json({ success: false, message: "Complete the current privacy notice to update SMS preferences." });
      return;
    }

    await saveMarketingSmsPreference(
      account.data.contact_number,
      req.body.promotionalSmsOptIn,
      "account_settings",
    );
    res.json({ success: true, promotionalSmsOptIn: req.body.promotionalSmsOptIn });
  } catch (error) {
    console.error("Customer SMS preference update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update SMS preferences." });
  }
});

customerRouter.post("/account", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "Log in to set up your customer account." });
      return;
    }
    if (!await ensureCustomerUser(user.id)) {
      res.status(403).json({ success: false, message: "This account is not a customer account." });
      return;
    }

    if (req.body?.privacyConsent !== true
      || req.body?.privacyNoticeVersion !== CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION) {
      res.status(400).json({ success: false, message: "Please review and accept the current customer-account privacy notice." });
      return;
    }

    const existing = await getCustomerAccount(user.id);
    if (existing.error) throw existing.error;
    if (existing.data) {
      const { data, error } = await getSupabaseAdmin()
        .from("customer_accounts")
        .update({
          privacy_consent_at: new Date().toISOString(),
          privacy_notice_version: CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION,
        })
        .eq("user_id", user.id)
        .select("user_id, display_name, contact_number, privacy_consent_at, privacy_notice_version")
        .single();
      if (error) throw error;
      res.json({ success: true, account: data });
      return;
    }

    const displayName = typeof req.body?.displayName === "string"
      ? req.body.displayName.trim()
      : typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name.trim() : "";
    const contactNumber = typeof req.body?.contactNumber === "string"
      ? req.body.contactNumber.trim()
      : typeof user.user_metadata?.contact_number === "string" ? user.user_metadata.contact_number.trim() : "";
    if (!displayName || displayName.length > 100 || !/^09\d{9}$/.test(contactNumber)) {
      res.status(400).json({ success: false, message: "Enter your name and a valid Philippine mobile number." });
      return;
    }

    const { data, error } = await getSupabaseAdmin()
      .from("customer_accounts")
      .insert({
        user_id: user.id,
        display_name: displayName,
        contact_number: contactNumber,
        privacy_consent_at: new Date().toISOString(),
        privacy_notice_version: CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION,
      })
      .select("user_id, display_name, contact_number, privacy_consent_at, privacy_notice_version")
      .single();
    if (error) throw error;
    res.status(201).json({ success: true, account: data });
  } catch (error) {
    console.error("Customer account setup failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to set up customer account." });
  }
});

customerRouter.patch("/account", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "Log in to update your customer account." });
      return;
    }
    if (!await ensureCustomerUser(user.id)) {
      res.status(403).json({ success: false, message: "This account is not a customer account." });
      return;
    }

    const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
    const contactNumber = typeof req.body?.contactNumber === "string" ? req.body.contactNumber.trim() : "";
    if (!displayName || displayName.length > 100 || !/^09\d{9}$/.test(contactNumber)) {
      res.status(400).json({ success: false, message: "Enter your name and a valid Philippine mobile number." });
      return;
    }
    const verifiedPhoneDigits = (user.phone ?? "").replace(/\D/g, "");
    const verifiedPhone = /^639\d{9}$/.test(verifiedPhoneDigits)
      ? `0${verifiedPhoneDigits.slice(2)}`
      : /^09\d{9}$/.test(verifiedPhoneDigits) ? verifiedPhoneDigits : "";
    if (verifiedPhone !== contactNumber) {
      res.status(403).json({ success: false, message: "Verify this mobile number before saving it to your profile." });
      return;
    }

    const existing = await getCustomerAccount(user.id);
    if (existing.error) throw existing.error;
    if (!existing.data
      || existing.data.privacy_notice_version !== CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION
      || !existing.data.privacy_consent_at) {
      res.status(403).json({ success: false, message: "Complete the current privacy notice before updating your account." });
      return;
    }
    const { data, error } = await getSupabaseAdmin()
      .from("customer_accounts")
      .update({ display_name: displayName, contact_number: contactNumber })
      .eq("user_id", user.id)
      .select("user_id, display_name, contact_number, privacy_consent_at, privacy_notice_version")
      .single();
    if (error) throw error;

    if (existing.data.contact_number !== contactNumber) {
      await saveMarketingSmsPreference(existing.data.contact_number, false, "account_settings");
    }

    res.json({ success: true, account: data });
  } catch (error) {
    console.error("Customer account update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update customer account." });
  }
});

customerRouter.get("/transactions", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "Log in to view your transaction history." });
      return;
    }
    if (!await ensureCustomerUser(user.id)) {
      res.status(403).json({ success: false, message: "This account is not a customer account." });
      return;
    }
    const account = await getCustomerAccount(user.id);
    if (account.error) throw account.error;
    if (!account.data
      || account.data.privacy_notice_version !== CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION
      || !account.data.privacy_consent_at) {
      res.status(403).json({ success: false, message: "Accept the current customer-account privacy notice to view transaction history." });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: entries, error: entriesError } = await supabase
      .from("queue_entries")
      .select("id")
      .eq("customer_account_id", user.id)
      .order("created_at", { ascending: false })
      .limit(500);
    if (entriesError) throw entriesError;
    const entryIds = (entries ?? []).map((entry) => entry.id);
    if (entryIds.length === 0) {
      res.json({ success: true, transactions: [] });
      return;
    }

    const { data: transactions, error: transactionsError } = await supabase
      .from("pos_transactions")
      .select("id, queue_entry_id, ticket_number, subtotal, discount_amount, total_amount, payment_method, status, created_at, pos_transaction_items ( service_name, quantity, unit_price )")
      .in("queue_entry_id", entryIds)
      .eq("status", "paid")
      .order("created_at", { ascending: false })
      .limit(100);
    if (transactionsError) throw transactionsError;
    res.json({ success: true, transactions: transactions ?? [] });
  } catch (error) {
    console.error("Customer transaction history load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load transaction history." });
  }
});
