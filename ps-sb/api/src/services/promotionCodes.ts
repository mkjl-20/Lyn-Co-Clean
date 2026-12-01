import type { SupabaseClient } from "@supabase/supabase-js";
import {
  calculatePromotionDiscount,
  promotionIneligibilityReason,
  type PromotionRuleSet,
} from "../lib/promotionRules.js";

interface PromotionCodeRecord extends PromotionRuleSet {
  id: string;
  name: string;
  description: string | null;
  promo_code: string;
  is_active: boolean;
  is_deleted: boolean;
  start_date: string;
  end_date: string;
  discount_type: string;
  discount_value: number;
  redemption_count: number;
}

interface PricedService {
  id: string;
  name: string;
  price: number;
  is_visible: boolean;
  is_available: boolean;
}

export interface PromotionPriceLine {
  serviceId: string;
  serviceName: string;
  originalPrice: number;
  discountAmount: number;
  finalPrice: number;
}

export interface PromotionCodeQuote {
  promotionId: string;
  promotionName: string;
  promoCode: string;
  discountType: "percent" | "fixed";
  discountValue: number;
  discountPercentage: number | null;
  originalPrice: number;
  discountAmount: number;
  finalPrice: number;
  lines: PromotionPriceLine[];
}

export class PromotionCodeError extends Error {
  constructor(message: string, readonly status: number = 400) {
    super(message);
  }
}

export function normalizePromotionCode(value: unknown) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function allocateAmount(amount: number, weights: number[]) {
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  let remainder = roundMoney(amount);
  return weights.map((weight, index) => {
    const allocation = index === weights.length - 1
      ? remainder
      : Math.min(remainder, roundMoney(totalWeight > 0 ? amount * weight / totalWeight : amount / weights.length));
    remainder = roundMoney(remainder - allocation);
    return allocation;
  });
}

export function allocateServicePrices(totalPrice: number, basePrices: number[]) {
  return allocateAmount(totalPrice, basePrices);
}

async function loadPricedServices(
  supabase: SupabaseClient,
  serviceIds: string[],
  packageId: string | null,
) {
  if (serviceIds.length === 0 || serviceIds.some((id) => !id.trim())) {
    throw new PromotionCodeError("Select at least one service before applying a promo code.");
  }

  const { data: services, error } = await supabase
    .from("services")
    .select("id, name, price, is_visible, is_available")
    .in("id", [...new Set(serviceIds)]);
  if (error) throw new Error(`Unable to load prices for the selected services: ${error.message}`);

  const servicesById = new Map((services ?? []).map((service) => [service.id, service as PricedService]));
  const selectedServices = serviceIds.map((id) => servicesById.get(id));
  if (selectedServices.some((service) => !service || !service.is_visible || !service.is_available)) {
    throw new PromotionCodeError("One or more selected services are no longer available.");
  }

  let packagePrice: number | null = null;
  if (packageId) {
    const { data: packageItem, error: packageError } = await supabase
      .from("service_packages")
      .select("id, price, package_type, is_active, service_package_items ( service_id, quantity )")
      .eq("id", packageId)
      .maybeSingle();
    if (packageError) throw new Error(`Unable to load the selected service package: ${packageError.message}`);
    if (!packageItem || !packageItem.is_active || packageItem.package_type !== "service_bundle") {
      throw new PromotionCodeError("The selected service package is no longer available.");
    }

    const packageServiceIds = packageItem.service_package_items.flatMap((item) =>
      Array.from({ length: item.quantity }, () => item.service_id),
    );
    if ([...packageServiceIds].sort().join("|") !== [...serviceIds].sort().join("|")) {
      throw new PromotionCodeError("The selected services do not match the selected package.");
    }
    packagePrice = Number(packageItem.price);
    if (!Number.isFinite(packagePrice) || packagePrice < 0) {
      throw new Error("The selected service package has an invalid price.");
    }
  } else if (new Set(serviceIds).size !== serviceIds.length) {
    throw new PromotionCodeError("The same service cannot be selected more than once.");
  }

  const basePrices = selectedServices.map((service) => Number(service!.price));
  if (basePrices.some((price) => !Number.isFinite(price) || price < 0)) {
    throw new Error("One or more selected services have an invalid price.");
  }
  const originalPrices = packagePrice === null
    ? basePrices.map(roundMoney)
    : allocateAmount(packagePrice, basePrices);
  const lines = selectedServices.map((service, index) => ({
    serviceId: service!.id,
    serviceName: service!.name,
    originalPrice: originalPrices[index],
  }));
  return {
    packagePrice,
    lines,
    originalPrice: roundMoney(packagePrice ?? originalPrices.reduce((sum, price) => sum + price, 0)),
  };
}

export async function resolvePromotionCodeQuote(
  supabase: SupabaseClient,
  input: {
    promoCode: unknown;
    serviceIds: string[];
    packageId?: string | null;
    contactNumber?: string | null;
    now?: number;
  },
): Promise<PromotionCodeQuote> {
  const promoCode = normalizePromotionCode(input.promoCode);
  if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(promoCode)) {
    throw new PromotionCodeError("Enter a valid promo code.");
  }

  const { data, error } = await supabase
    .from("promotions")
    .select("id, name, description, promo_code, is_active, is_deleted, start_date, end_date, discount_type, discount_value, eligible_service_ids, minimum_spend, maximum_discount, usage_limit, redemption_count, one_per_customer, exclude_packages")
    .eq("promo_code", promoCode)
    .eq("is_deleted", false)
    .maybeSingle();
  if (error) throw new Error(`Unable to validate the promo code: ${error.message}`);
  const promotion = data as PromotionCodeRecord | null;
  if (!promotion) throw new PromotionCodeError("Invalid promo code.", 404);
  if (!promotion.is_active) throw new PromotionCodeError("This promotion is currently inactive.");

  const now = input.now ?? Date.now();
  if (Date.parse(promotion.start_date) > now) {
    throw new PromotionCodeError("This promotion is not yet available.");
  }
  if (Date.parse(promotion.end_date) < now) {
    throw new PromotionCodeError("This promotion has expired.");
  }
  if (promotion.usage_limit !== null && promotion.redemption_count >= promotion.usage_limit) {
    throw new PromotionCodeError("This promotion has reached its redemption limit.");
  }

  const selection = await loadPricedServices(supabase, input.serviceIds, input.packageId ?? null);
  const contactNumber = input.contactNumber?.trim() || null;
  const ineligibilityReason = promotionIneligibilityReason(
    promotion,
    selection.lines.map((line) => ({ id: line.serviceId, price: line.originalPrice })),
    selection.packagePrice,
    contactNumber,
  );
  if (ineligibilityReason) throw new PromotionCodeError(ineligibilityReason);

  if (promotion.one_per_customer) {
    const normalizedPhone = contactNumber?.replace(/\D/g, "") ?? "";
    if (!/^09\d{9}$/.test(normalizedPhone)) {
      throw new PromotionCodeError("A valid mobile number is required for this promotion.");
    }
    const { data: redemption, error: redemptionError } = await supabase
      .from("promotion_code_redemptions")
      .select("id")
      .eq("promotion_id", promotion.id)
      .eq("customer_phone", normalizedPhone)
      .maybeSingle();
    if (redemptionError) throw new Error(`Unable to check promo code history: ${redemptionError.message}`);
    if (redemption) throw new PromotionCodeError("This promotion has already been used with this mobile number.");
  }

  const discountType = promotion.discount_type === "percentage" || promotion.discount_type === "percent"
    ? "percent"
    : promotion.discount_type === "fixed" ? "fixed" : null;
  if (!discountType) throw new Error(`Unsupported promotion discount type: ${promotion.discount_type}`);
  const discountValue = Number(promotion.discount_value);
  const discountAmount = calculatePromotionDiscount(
    promotion.discount_type,
    discountValue,
    selection.originalPrice,
    promotion.maximum_discount,
  );
  if (discountAmount <= 0) throw new PromotionCodeError("This promo code does not apply to the selected services.");

  const lineDiscounts = allocateAmount(
    discountAmount,
    selection.lines.map((line) => line.originalPrice),
  );
  return {
    promotionId: promotion.id,
    promotionName: promotion.name,
    promoCode: promotion.promo_code,
    discountType,
    discountValue,
    discountPercentage: discountType === "percent" ? discountValue : null,
    originalPrice: selection.originalPrice,
    discountAmount,
    finalPrice: roundMoney(selection.originalPrice - discountAmount),
    lines: selection.lines.map((line, index) => ({
      ...line,
      discountAmount: lineDiscounts[index],
      finalPrice: roundMoney(line.originalPrice - lineDiscounts[index]),
    })),
  };
}

export function allocatePriceLines(lines: PromotionPriceLine[], discountAmount: number) {
  const discounts = allocateAmount(discountAmount, lines.map((line) => line.originalPrice));
  return lines.map((line, index) => ({
    ...line,
    discountAmount: discounts[index],
    finalPrice: roundMoney(line.originalPrice - discounts[index]),
  }));
}
