import { apiRequest } from "@/shared/lib/apiClient";

export interface CatalogService {
  id: string;
  category: string | null;
  name: string;
  description: string | null;
  image_data_url: string | null;
  process_steps: {
    title: string;
    description: string;
    image_data_url: string | null;
  }[];
  price: number;
  price_type: "fixed" | "starting";
  duration_minutes: number | null;
  is_visible: boolean;
  is_available: boolean;
  display_order: number;
}

export function getCatalogServiceDescription(service: Pick<CatalogService, "name" | "category" | "description">) {
  const description = service.description?.trim();
  if (description) return description;

  const name = service.name.trim().toLowerCase();
  const category = (service.category ?? "").trim().toLowerCase();
  if (name.includes("balayage")) {
    return "Hand-painted highlights create a softer, blended color effect. Your stylist can help choose placement and tone for your hair.";
  }
  if (name.includes("bang") || name.includes("fringe")) {
    return "A fringe trim tidies and reshapes the hair around your forehead. Bring a reference photo if you have a preferred length or shape.";
  }
  if (name.includes("foot spa")) {
    return "A relaxing foot-care service focused on cleansing, nail grooming and comfort. The exact steps depend on the selected service.";
  }
  if (name.includes("pedicure") || name.includes("manicure")) {
    return "Nail care can include shaping and grooming, with polish or other finishes depending on the selected service.";
  }
  if (category.includes("color")) {
    return "Hair color services refresh or change your shade. A consultation helps choose a suitable tone and confirm the final price.";
  }
  if (category.includes("treatment")) {
    return "A conditioning treatment is selected for your hair and finished as directed by your stylist. Ask which option suits your needs.";
  }
  if (category.includes("straighten")) {
    return "Straightening services smooth or relax hair. Your stylist can explain suitability, expected results and aftercare.";
  }
  if (category.includes("hand") || category.includes("foot") || category.includes("nail")) {
    return "Nail and foot-care services focus on grooming and finishing. Ask the salon team which steps are included in this option.";
  }
  if (category.includes("make up") || category.includes("makeup") || category.includes("styling")) {
    return "Styling and makeup services help create your preferred look. Confirm the finish and products with the salon team.";
  }
  if (category.includes("hair")) {
    return "A hair-care or styling service tailored to your chosen look. Ask the salon team what this option includes.";
  }
  return "Ask the salon team for details about this service, including its process and expected result.";
}

export interface CatalogStaff {
  id: string;
  full_name: string;
  staff_role: string | null;
  staff_role_label: string | null;
  account_role: "admin" | "staff";
  service_lane: "hair" | "nails" | "other";
  service_lanes: Array<"hair" | "nails">;
  is_active: boolean;
}

export interface PublicServiceSeat {
  id: string;
  label: string;
  category: string;
  isActive?: boolean;
  manualStatus?: "available" | "reserved" | "unavailable" | null;
  status: "available" | "reserved" | "busy" | "unavailable";
}

export interface CatalogPackage {
  id: string;
  title: string;
  description: string | null;
  package_type: "service_bundle" | "prepaid_sessions";
  price: number;
  sessions_count: number;
  image_data_url: string | null;
  service_package_items: {
    service_id: string;
    quantity: number;
    services: Pick<CatalogService, "id" | "name" | "price" | "duration_minutes"> | null;
  }[];
}

export interface WaitQuote {
  minutes: number | null;
  method?: string;
  reason?: "no_eligible_staff";
}

export interface PublicPromotion {
  id: string;
  title: string;
  promo_code: string | null;
  description: string | null;
  discount_type: "percent" | "fixed";
  discount_value: number;
  starts_at: string;
  ends_at: string;
  image_data_url: string | null;
  eligible_service_ids: string[];
  minimum_spend: number | null;
  maximum_discount: number | null;
  usage_limit: number | null;
  redemption_count: number;
  one_per_customer: boolean;
  exclude_packages: boolean;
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
  lines: {
    serviceId: string;
    serviceName: string;
    originalPrice: number;
    discountAmount: number;
    finalPrice: number;
  }[];
}

function removeDuplicateServices(services: CatalogService[]): CatalogService[] {
  const seen = new Set<string>();
  return services.filter((service) => {
    const key = `${service.name.trim().toLocaleLowerCase()}::${(service.category ?? "Other").trim().toLocaleLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function fetchJoinCatalog() {
  // Fetch both in parallel, but do NOT silently swallow staff errors —
  // the previous `.catch(() => ({ staff: [] }))` was hiding real 500s
  // from /api/catalog/staff, making the dropdown look "empty" with no
  // visible cause. Let both requests fail loudly so bugs surface.
  const [servicesRes, staffRes, packagesRes] = await Promise.all([
    apiRequest<{ services: CatalogService[] }>("/api/catalog/services"),
    apiRequest<{ staff: CatalogStaff[] }>("/api/catalog/staff"),
    apiRequest<{ packages: CatalogPackage[] }>("/api/catalog/packages"),
  ]);

  return {
    services: removeDuplicateServices(servicesRes.services),
    staff: staffRes.staff,
    packages: packagesRes.packages,
  };
}

export async function fetchPublicServiceSeats(): Promise<PublicServiceSeat[]> {
  const result = await apiRequest<{ seats: PublicServiceSeat[] }>("/api/catalog/service-seats");
  return result.seats;
}

export async function fetchPublicPromotions() {
  return apiRequest<{ promotions: PublicPromotion[] }>("/api/catalog/promotions");
}

export async function fetchPublicPackages(): Promise<CatalogPackage[]> {
  const result = await apiRequest<{ packages: CatalogPackage[] }>("/api/catalog/packages");
  return result.packages;
}

export async function validatePromoCode(input: {
  promoCode: string;
  serviceIds: string[];
  packageId: string | null;
  contactNumber: string;
}) {
  return apiRequest<{ quote: PromotionCodeQuote }>("/api/catalog/promotions/validate", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

const QUEUE_DEVICE_TOKEN_KEY = "lynco.queue-device-token";

function getQueueDeviceToken(): string | null {
  try {
    const storedToken = window.localStorage.getItem(QUEUE_DEVICE_TOKEN_KEY);
    if (storedToken && /^[a-f\d]{64}$/i.test(storedToken)) return storedToken;

    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    const token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    window.localStorage.setItem(QUEUE_DEVICE_TOKEN_KEY, token);
    return token;
  } catch (error) {
    console.warn("Unable to save the private queue matching token; queue booking will continue without device matching.", error);
    return null;
  }
}

export async function joinQueue(payload: {
  customerName: string;
  contactNumber: string;
  additionalNotes: string;
  referencePhotoDataUrl?: string;
  preferredStaffId: string;
  serviceIds: string[];
  packageId: string | null;
  promoCode: string;
  arrivalType: "walk_in" | "appointment";
  priorityType: "regular" | "senior" | "pwd";
  appointmentAt: string | null;
  servicePreferences: { serviceId: string; staffId: string }[];
  source: "qr_mobile" | "kiosk";
  privacyConsent: boolean;
  marketingConsent: boolean;
}) {
  return apiRequest<{
    entry: {
      id: string;
      ticket_number: number;
      assigned_service_seat_labels: string[];
      promo_code: string | null;
      promotion_name: string | null;
      discount_percentage: number | null;
      original_price: number;
      discount_amount: number;
      final_price: number;
    };
    wait: { ewtMinutes: number | null; source?: string; accuracyCaptureWarning?: string | null };
    estimatedWaitMinutes: number | null;
    ewtMethod: string | null;
  }>("/api/queue/join", {
    method: "POST",
    body: JSON.stringify({
      ...payload,
      customerDeviceToken: payload.source === "kiosk" ? null : getQueueDeviceToken(),
    }),
  });
}

export async function fetchWaitQuote(
  services: { serviceId: string; preferredStaffId?: string }[],
  arrivalType: "walk_in" | "appointment",
) {
  return apiRequest<WaitQuote>("/api/queue/get-wait-quote", {
    method: "POST",
    body: JSON.stringify({
      services,
      arrivalType,
    }),
  });
}

export async function fetchQueueStatus(entryId: string, preferSavedWait = false) {
  return apiRequest<{
    entry: {
      id: string;
      ticket_number: number;
      customer_name: string;
      status: string;
      position: number | null;
      estimated_duration: number;
      promotion_id: string | null;
      promo_code: string | null;
      promotion_name: string | null;
      promotion_discount_type: "percentage" | "fixed" | null;
      promotion_discount_value: number | null;
      discount_percentage: number | null;
      original_price: number | null;
      discount_amount: number;
      final_price: number | null;
      additional_notes: string | null;
      created_at: string;
      predicted_wait_min: number | null;
      ewt_method: string | null;
      receipt: {
        subtotal: number;
        discountAmount: number;
        totalAmount: number;
        paymentMethod: string;
        paidAt: string;
        services: { name: string; quantity: number; price: number }[];
      } | null;
      receiptUnavailable?: boolean;
      assigned_service_seats: {
        id: string;
        serviceName: string;
        status: string;
        customerStage: string;
        startedAt: string | null;
        completedAt: string | null;
        serviceStartedAt: string | null;
        staffStationLabel: string | null;
        assignedStaffName: string | null;
        staffUpdate: string | null;
        staffUpdatedAt: string | null;
        serviceSeatLabel: string | null;
      }[];
    };
    peopleAhead: number | null;
    wait: { ewtMinutes: number | null; source?: string; reason?: "no_eligible_staff" };
  }>(`/api/queue/${entryId}${preferSavedWait ? "?savedWait=1" : ""}`);
}

export interface PublicLiveQueueTicket {
  ticketNumber: number;
  status: "waiting" | "in_service";
  position: number | null;
  services: {
    name: string;
    status: string;
    stage: string;
  }[];
}

export async function fetchPublicLiveQueue(entryId: string) {
  return apiRequest<{
    tickets: PublicLiveQueueTicket[];
    updatedAt: string;
  }>(`/api/queue/${entryId}/live`);
}

export async function cancelQueueEntry(entryId: string) {
  return apiRequest(`/api/queue/${entryId}/cancel`, { method: "POST" });
}
