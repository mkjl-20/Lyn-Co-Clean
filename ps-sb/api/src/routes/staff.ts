import { Router } from "express";
import { randomBytes } from "node:crypto";
import { getSupabaseAdmin } from "../lib/supabase.js";
import { writeAuditLog } from "../lib/auditLog.js";
import { getAuthenticatedUser } from "./auth.js";
import { parseStaffRoles } from "../services/staffRoles.js";
import { normalizeStaffContactPhone } from "../services/staffContact.js";

export const staffRouter = Router();

staffRouter.get("/", async (req, res) => {
  try {
    const caller = await getAuthenticatedUser(req);
    if (!caller) {
      res.status(401).json({ success: false, message: "You must be logged in as an administrator." });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: callerProfile, error: callerProfileError } = await supabase
      .from("profiles")
      .select("account_role, is_active")
      .eq("id", caller.id)
      .maybeSingle();
    if (callerProfileError) throw callerProfileError;
    if (!callerProfile?.is_active || callerProfile.account_role !== "admin") {
      res.status(403).json({ success: false, message: "Only active administrators can view staff accounts." });
      return;
    }

    const { data: profiles, error: profilesError } = await supabase
      .from("profiles")
      .select("id, username, full_name, account_role, staff_role, contact_phone, is_active")
      .eq("account_role", "staff")
      .order("created_at", { ascending: false });
    if (profilesError) throw profilesError;

    const staff = await Promise.all((profiles ?? []).map(async (profile) => {
      const { data, error } = await supabase.auth.admin.getUserById(profile.id);
      if (error) throw error;
      return { ...profile, email: data.user.email ?? "" };
    }));

    res.json({ success: true, staff });
  } catch (error) {
    console.error("Staff account list failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load staff accounts." });
  }
});

staffRouter.post("/", async (req, res) => {
  const { username, email, password, full_name: fullName } = req.body ?? {};
  const contactPhone = normalizeStaffContactPhone(req.body?.contact_phone);
  const staffRoles = parseStaffRoles(req.body?.staff_roles ?? req.body?.staff_role);

  if (typeof username !== "string" || !username.trim()) {
    res.status(400).json({ success: false, message: "Username is required." });
    return;
  }
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ success: false, message: "Enter a valid staff email address." });
    return;
  }
  if (typeof password !== "string" || password.length < 6) {
    res.status(400).json({ success: false, message: "Password must be at least 6 characters." });
    return;
  }
  if (typeof fullName !== "string" || !fullName.trim()) {
    res.status(400).json({ success: false, message: "Full name is required." });
    return;
  }
  if (contactPhone === undefined) {
    res.status(400).json({ success: false, message: "Enter a valid Philippine contact number or leave it blank." });
    return;
  }
  if (!staffRoles) {
    res.status(400).json({ success: false, message: "Choose one or two valid staff roles." });
    return;
  }
  const staffRole = staffRoles.join(",");

  const cleanUsername = username.trim().toLowerCase();
  const cleanEmail = email.trim().toLowerCase();
  const cleanFullName = fullName.trim();
  try {
    const adminSupabase = getSupabaseAdmin();
    const caller = await getAuthenticatedUser(req);
    if (!caller) {
      res.status(401).json({ success: false, message: "You must be logged in as an administrator." });
      return;
    }

    const { data: callerProfile, error: callerProfileError } = await adminSupabase
      .from("profiles")
      .select("account_role")
      .eq("id", caller.id)
      .maybeSingle();
    if (callerProfileError) throw callerProfileError;
    if (callerProfile?.account_role !== "admin") {
      res.status(403).json({ success: false, message: "Only administrators can create staff accounts." });
      return;
    }

    const { data: existingProfile, error: usernameError } = await adminSupabase
      .from("profiles")
      .select("id")
      .eq("username", cleanUsername)
      .maybeSingle();

    if (usernameError) throw usernameError;
    if (existingProfile) {
      res.status(409).json({ success: false, message: "Username is already taken." });
      return;
    }

    const { data: authData, error: authError } = await adminSupabase.auth.admin.createUser({
      email: cleanEmail,
      password,
      email_confirm: true,
      user_metadata: {
        username: cleanUsername,
        full_name: cleanFullName,
        account_role: "staff",
        staff_role: staffRole,
        must_change_password: true,
      },
    });

    if (authError || !authData.user) {
      const message = authError?.message ?? "Staff Auth account was not created.";
      if (/already|registered|exists|duplicate/i.test(message)) {
        res.status(409).json({ success: false, message: "That email already belongs to an account." });
        return;
      }
      res.status(400).json({ success: false, message });
      return;
    }

    const { data: profile, error: profileError } = await adminSupabase
      .from("profiles")
      .insert({ id: authData.user.id, username: cleanUsername, full_name: cleanFullName, account_role: "staff", staff_role: staffRole, contact_phone: contactPhone, is_active: true, must_change_password: true })
      .select("id, username, full_name, account_role, staff_role, contact_phone, is_active")
      .single();

    if (profileError) {
      await adminSupabase.auth.admin.deleteUser(authData.user.id);
      throw profileError;
    }

    await writeAuditLog({
      actorId: caller.id,
      action: "staff.created",
      entityType: "staff",
      entityId: profile.id,
      summary: `Created staff account for ${cleanFullName}.`,
      metadata: { username: cleanUsername, email: cleanEmail, staffRole },
    });
    res.status(201).json({
      success: true,
      message: `Staff account created for ${cleanEmail}.`,
      staff: profile,
    });
  } catch (error) {
    console.error("Create staff error:", error);
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    const status = message.includes("SUPABASE_SERVICE_ROLE_KEY") ? 503 : 500;
    res.status(status).json({ success: false, message });
  }
});

staffRouter.patch("/:staffId", async (req, res) => {
  try {
    const caller = await getAuthenticatedUser(req);
    if (!caller) {
      res.status(401).json({ success: false, message: "You must be logged in as an administrator." });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: callerProfile, error: callerProfileError } = await supabase
      .from("profiles")
      .select("account_role, is_active")
      .eq("id", caller.id)
      .maybeSingle();
    if (callerProfileError) throw callerProfileError;
    if (!callerProfile?.is_active || callerProfile.account_role !== "admin") {
      res.status(403).json({ success: false, message: "Only active administrators can update staff accounts." });
      return;
    }

    const {
      full_name: fullName,
      is_active: isActive,
      contact_phone: contactPhoneInput,
      email: emailInput,
    } = req.body ?? {};
    const staffRolesInput = req.body?.staff_roles ?? req.body?.staff_role;
    const updates: Record<string, string | boolean | null> = {};
    let cleanEmail: string | undefined;
    if (emailInput !== undefined) {
      if (typeof emailInput !== "string" || emailInput.trim().length > 254
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.trim())) {
        res.status(400).json({ success: false, message: "Enter a valid staff email address." });
        return;
      }
      cleanEmail = emailInput.trim().toLowerCase();
    }
    if (fullName !== undefined) {
      if (typeof fullName !== "string" || !fullName.trim() || fullName.trim().length > 120) {
        res.status(400).json({ success: false, message: "Enter a staff name between 1 and 120 characters." });
        return;
      }
      updates.full_name = fullName.trim();
    }
    if (staffRolesInput !== undefined) {
      const staffRoles = parseStaffRoles(staffRolesInput);
      if (!staffRoles) {
        res.status(400).json({ success: false, message: "Choose one or two valid staff roles." });
        return;
      }
      updates.staff_role = staffRoles.join(",");
    }
    if (contactPhoneInput !== undefined) {
      const contactPhone = normalizeStaffContactPhone(contactPhoneInput);
      if (contactPhone === undefined) {
        res.status(400).json({ success: false, message: "Enter a valid Philippine contact number or leave it blank." });
        return;
      }
      updates.contact_phone = contactPhone;
    }
    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") {
        res.status(400).json({ success: false, message: "Staff account status must be active or inactive." });
        return;
      }
      updates.is_active = isActive;
    }
    let previousAuthEmail: string | null = null;
    let emailChanged = false;
    let currentStaffProfile: {
      id: string;
      username: string;
      full_name: string;
      account_role: string;
      staff_role: string | null;
      contact_phone: string | null;
      is_active: boolean;
    } | null = null;
    if (cleanEmail !== undefined) {
      const { data: currentStaff, error: currentStaffError } = await supabase
        .from("profiles")
        .select("id, username, full_name, account_role, staff_role, contact_phone, is_active")
        .eq("id", req.params.staffId)
        .eq("account_role", "staff")
        .maybeSingle();
      if (currentStaffError) throw currentStaffError;
      if (!currentStaff) {
        res.status(404).json({ success: false, message: "Staff account not found." });
        return;
      }
      currentStaffProfile = currentStaff;

      const { data: authData, error: authLookupError } = await supabase.auth.admin.getUserById(req.params.staffId);
      if (authLookupError) throw authLookupError;
      if (!authData.user) {
        res.status(404).json({ success: false, message: "Staff login account not found." });
        return;
      }
      previousAuthEmail = authData.user.email ?? null;
      if (previousAuthEmail?.trim().toLowerCase() !== cleanEmail) {
        const { error: emailUpdateError } = await supabase.auth.admin.updateUserById(req.params.staffId, {
          email: cleanEmail,
          email_confirm: true,
        });
        if (emailUpdateError) {
          const isDuplicateEmail = /already|registered|exists|duplicate/i.test(emailUpdateError.message);
          res.status(isDuplicateEmail ? 409 : 400).json({
            success: false,
            message: isDuplicateEmail ? "That email already belongs to an account." : emailUpdateError.message,
          });
          return;
        }
        emailChanged = true;
      }
    }
    if (Object.keys(updates).length === 0 && !emailChanged) {
      res.status(400).json({ success: false, message: "Provide a name, role, or account status to update." });
      return;
    }

    const rollbackEmailUpdate = async () => {
      if (!emailChanged) return;
      if (!previousAuthEmail) {
        console.error("Unable to roll back staff email update because the previous email was missing.");
        return;
      }
      const { error: rollbackError } = await supabase.auth.admin.updateUserById(req.params.staffId, {
        email: previousAuthEmail,
        email_confirm: true,
      });
      if (rollbackError) console.error("Unable to roll back staff email update:", rollbackError);
    };

    let staff = currentStaffProfile;
    if (Object.keys(updates).length > 0) {
      const { data: updatedStaff, error } = await supabase
        .from("profiles")
        .update(updates)
        .eq("id", req.params.staffId)
        .eq("account_role", "staff")
        .select("id, username, full_name, account_role, staff_role, contact_phone, is_active")
        .maybeSingle();
      if (error) {
        await rollbackEmailUpdate();
        throw error;
      }
      staff = updatedStaff;
    }
    if (!staff) {
      await rollbackEmailUpdate();
      res.status(404).json({ success: false, message: "Staff account not found." });
      return;
    }

    const action = isActive !== undefined ? "staff.status_updated" : "staff.updated";
    const summary = isActive !== undefined
      ? `${isActive ? "Activated" : "Deactivated"} staff account for ${staff.full_name}.`
      : `Updated staff account for ${staff.full_name}.`;
    const auditMetadata = { ...updates };
    if (emailChanged && cleanEmail) auditMetadata.email = cleanEmail;
    delete auditMetadata.contact_phone;
    await writeAuditLog({
      actorId: caller.id,
      action,
      entityType: "staff",
      entityId: staff.id,
      summary,
      metadata: auditMetadata,
    });
    res.json({ success: true, staff });
  } catch (error) {
    console.error("Staff account update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update staff account." });
  }
});

staffRouter.post("/:staffId/password-reset", async (req, res) => {
  try {
    const caller = await getAuthenticatedUser(req);
    if (!caller) {
      res.status(401).json({ success: false, message: "You must be logged in as an administrator." });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: callerProfile, error: callerProfileError } = await supabase
      .from("profiles")
      .select("account_role, is_active")
      .eq("id", caller.id)
      .maybeSingle();
    if (callerProfileError) throw callerProfileError;
    if (!callerProfile?.is_active || callerProfile.account_role !== "admin") {
      res.status(403).json({ success: false, message: "Only active administrators can reset staff passwords." });
      return;
    }

    const { data: staff, error: staffError } = await supabase
      .from("profiles")
      .select("id, username, full_name, must_change_password")
      .eq("id", req.params.staffId)
      .eq("account_role", "staff")
      .maybeSingle();
    if (staffError) throw staffError;
    if (!staff) {
      res.status(404).json({ success: false, message: "Staff account not found." });
      return;
    }

    const { data: authData, error: authUserError } = await supabase.auth.admin.getUserById(staff.id);
    if (authUserError) throw authUserError;
    const temporaryPassword = randomBytes(18).toString("base64url");

    const { error: profileUpdateError } = await supabase
      .from("profiles")
      .update({ must_change_password: true })
      .eq("id", staff.id)
      .eq("account_role", "staff");
    if (profileUpdateError) throw profileUpdateError;

    const { error: passwordUpdateError } = await supabase.auth.admin.updateUserById(staff.id, {
      password: temporaryPassword,
      user_metadata: {
        ...authData.user.user_metadata,
        must_change_password: true,
      },
    });
    if (passwordUpdateError) {
      const { error: rollbackError } = await supabase
        .from("profiles")
        .update({ must_change_password: staff.must_change_password })
        .eq("id", staff.id)
        .eq("account_role", "staff");
      if (rollbackError) console.error("Unable to roll back staff password-reset flag:", rollbackError);
      throw passwordUpdateError;
    }

    let warning: string | undefined;
    try {
      await writeAuditLog({
        actorId: caller.id,
        action: "staff.password_reset",
        entityType: "staff",
        entityId: staff.id,
        summary: `Reset password for ${staff.full_name ?? staff.username}.`,
        metadata: { username: staff.username, mustChangePassword: true },
      });
    } catch (auditError) {
      console.error("Staff password reset audit log failed:", auditError);
      warning = "The password was reset, but its audit record could not be saved.";
    }

    res.json({
      success: true,
      message: `Password reset for ${staff.full_name ?? staff.username}.`,
      temporaryPassword,
      warning,
    });
  } catch (error) {
    console.error("Staff password reset failed:", error);
    res.status(500).json({ success: false, message: "Unable to reset the staff password." });
  }
});