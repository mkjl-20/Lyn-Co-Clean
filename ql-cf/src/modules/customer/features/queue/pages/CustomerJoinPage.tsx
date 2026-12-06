import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { CalendarDays, Check, CircleHelp, Droplets, Hand, Heart, Package, Pencil, Phone, Scissors, Search, Sparkles, Upload, UserRound, X } from "lucide-react";

import { fetchJoinCatalog, fetchPublicPromotions, fetchWaitQuote, getCatalogServiceDescription, joinQueue, validatePromoCode, type CatalogPackage, type PromotionCodeQuote, type PublicPromotion, type WaitQuote } from "../services/joinQueueService";
import { useSalonBranding } from "@/shared/context/SalonBrandingContext";
import { useAuth } from "@/shared/context/useAuth";
import { PhilippinePhoneInput } from "@/shared/components/PhilippinePhoneInput";
import { ApiError, apiRequest } from "@/shared/lib/apiClient";
import { supabaseClient } from "@/shared/lib/supabaseClient";
import { useSalonHours } from "@/shared/hooks/useSalonHours";
import { formatSalonTime, isAppointmentTimeWithinSalonHours, isAppointmentWithinSalonHours } from "@/shared/lib/salonHours";
import { useFeedback } from "@/shared/components/FeedbackContext";
import { AppointmentDateTimePicker } from "../components/AppointmentDateTimePicker";
import { CustomerSalonMap } from "../components/CustomerSalonMap";
import { BookingHeader } from "../components/BookingHeader";

/* =========================================================
   TYPES
========================================================= */

interface Service {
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

interface Staff {
  id: string;
  full_name: string;
  staff_role: string | null;
  staff_role_label: string | null;
  service_lane: "hair" | "nails" | "other";
  service_lanes: Array<"hair" | "nails">;
  account_role: "admin" | "staff";
  is_active: boolean;
}

interface WaitQuoteSelection {
  key: string;
  quote: WaitQuote | null;
  unavailable: boolean;
}

// Priority is now independent from arrival mode — a VIP can walk in OR book
// an appointment, so "appointment" no longer lives in this list.
type CustomerType = "regular" | "senior" | "pwd";

type ArrivalType = "walk_in" | "appointment";
const JOIN_STEPS = ["Visit type", "Your details", "Services", "Review & confirm"] as const;

type ServicePreferences = Record<string, string>;
type ColorChartKind = "hair" | "nail";

interface ColorChartTarget {
  serviceId: string;
  kind: ColorChartKind;
}

interface ColorShade {
  group: string;
  code: string;
  name: string;
  value: string;
}

function customerServiceLane(category: string | null | undefined) {
  const normalized = (category ?? "").trim().toLowerCase();
  if (/hair|rebond|hairstyl|make[\s_-]?up|brows?|eyebrows?|lash/.test(normalized)) return "hair";
  if (/nail|mani|pedi|foot/.test(normalized)) return "nails";
  return "other";
}

function ServiceCategoryIcon({ category }: { category: string | null | undefined }) {
  const normalized = (category ?? "").trim().toLowerCase();
  const Icon = normalized === "all" || normalized === ""
    ? Sparkles
    : /color/.test(normalized)
      ? Droplets
      : /treatment/.test(normalized)
        ? Heart
        : normalized === "packages"
    ? Package
    : customerServiceLane(category) === "hair"
      ? Scissors
      : customerServiceLane(category) === "nails"
        ? Hand
        : Sparkles;
  return (
    <Icon aria-hidden="true" className="h-6 w-6 shrink-0" strokeWidth={2} />
  );
}

function staffForService(service: Service, staff: Staff[]) {
  const lane = customerServiceLane(service.category);
  return staff.filter((member) => {
    const availableLanes = member.service_lanes ?? [member.service_lane];
    if (member.account_role === "admin" && !availableLanes.includes("hair")) return false;
    if (lane === "hair" || lane === "nails") return availableLanes.includes(lane);
    return member.service_lane !== "other" && member.staff_role !== "receptionist";
  });
}

function staffSpecialtyDescription(member: Staff) {
  const lanes = member.service_lanes.length > 0 ? member.service_lanes : [member.service_lane];
  const specialties = [...new Set(lanes.map((lane) => (
    lane === "hair" ? "hair services" : lane === "nails" ? "nail services" : "salon services"
  )))];
  return `Specializes in ${specialties.join(" and ")}.`;
}

function colorChartKind(service: Service): ColorChartKind | null {
  const serviceDetails = `${service.name} ${service.category ?? ""}`;
  if (/\b(?:colou?r(?:ing)?|dye(?:ing)?|bleach(?:ing)?|highlights?|balayage|ombre|toner)\b/i.test(serviceDetails)) {
    return "hair";
  }
  if (customerServiceLane(service.category) === "nails"
    && /\b(?:polish|colou?r|gel|mani(?:cure)?|pedi(?:cure)?|nail art)\b/i.test(serviceDetails)) {
    return "nail";
  }
  return null;
}

function colorPreferenceKey(serviceId: string) {
  return `main:${serviceId}`;
}

const HAIR_COLOR_SHADES: ColorShade[] = [
  { group: "Natural", code: "11.00", name: "White", value: "#e9dfc8" },
  { group: "Natural", code: "10.0", name: "Lightest Blonde", value: "#e8d28d" },
  { group: "Natural", code: "9.0", name: "Very Light Blonde", value: "#d2b45e" },
  { group: "Natural", code: "8.0", name: "Light Blonde", value: "#bc9a4c" },
  { group: "Natural", code: "7.0", name: "Intense Medium Blonde", value: "#867346" },
  { group: "Natural", code: "6.0", name: "Intense Dark Blonde", value: "#63513c" },
  { group: "Natural", code: "5.0", name: "Intense Light Brown", value: "#4b3428" },
  { group: "Natural", code: "4.0", name: "Intense Medium Brown", value: "#34251f" },
  { group: "Natural", code: "3.0", name: "Dark Brown", value: "#261916" },
  { group: "Natural", code: "2.0", name: "Black", value: "#17191b" },
  { group: "Natural", code: "66.7", name: "Light Brown", value: "#79543e" },
  { group: "Natural", code: "55.7", name: "Darker Brown", value: "#52372c" },
  { group: "Natural", code: "44.7", name: "Deep Brown", value: "#452c25" },
  { group: "Natural", code: "0.43", name: "Orange", value: "#df852d" },
  { group: "Ash", code: "8.1", name: "Light Ash Blonde", value: "#927c59" },
  { group: "Ash", code: "7.1", name: "Medium Ash Blonde", value: "#66553f" },
  { group: "Ash", code: "6.1", name: "Dark Ash Blonde", value: "#3d3027" },
  { group: "Ash", code: "0.11", name: "Ash", value: "#777774" },
  { group: "Copper & Copper Gold", code: "8.41", name: "Sunset Pearl Red", value: "#97523a" },
  { group: "Copper & Copper Gold", code: "7.41", name: "Soft Flame Red", value: "#8e452e" },
  { group: "Copper & Copper Gold", code: "6.41", name: "Soft Autumn Red", value: "#70402d" },
  { group: "Copper & Copper Gold", code: "5.41", name: "Soft Autumn Chestnut", value: "#532f28" },
  { group: "Copper & Copper Gold", code: "8.43", name: "Celtic Copper", value: "#c8781d" },
  { group: "Copper & Copper Gold", code: "7.43", name: "Medium Copper Brown", value: "#a85c28" },
  { group: "Copper & Copper Gold", code: "6.43", name: "Medium Copper", value: "#944b27" },
  { group: "Copper & Copper Gold", code: "5.43", name: "Deep Copper", value: "#673626" },
  { group: "Copper & Copper Gold", code: "8.34", name: "Lightest Copper Gold", value: "#b37a3c" },
  { group: "Copper & Copper Gold", code: "7.34", name: "Medium Copper Gold", value: "#8d5b31" },
  { group: "Copper & Copper Gold", code: "6.34", name: "Deep Copper Gold", value: "#68472f" },
  { group: "Golden Yellow & Golden Blonde", code: "9.33", name: "Deep Light Golden Yellow", value: "#d49a32" },
  { group: "Golden Yellow & Golden Blonde", code: "8.33", name: "Light Golden Yellow", value: "#c59132" },
  { group: "Golden Yellow & Golden Blonde", code: "7.33", name: "Golden Yellow", value: "#a8792e" },
  { group: "Golden Yellow & Golden Blonde", code: "8.3", name: "Medium Golden Blonde", value: "#b98535" },
  { group: "Golden Yellow & Golden Blonde", code: "7.3", name: "Golden Blonde", value: "#90652d" },
  { group: "Golden Yellow & Golden Blonde", code: "6.3", name: "Dark Golden Blonde", value: "#654b2d" },
  { group: "Damson", code: "7.66", name: "Light Damson", value: "#81374b" },
  { group: "Damson", code: "6.66", name: "Damson", value: "#6b2e3b" },
  { group: "Damson", code: "5.66", name: "Bordeaux", value: "#542832" },
  { group: "Mahogany", code: "77.4", name: "Warm Mahogany Blonde", value: "#977044" },
  { group: "Mahogany", code: "66.4", name: "Rich Mahogany Blonde", value: "#68422f" },
  { group: "Mahogany", code: "6.5", name: "Mahogany", value: "#54332e" },
  { group: "Mahogany", code: "5.5", name: "Mahogany", value: "#3b2525" },
  { group: "Mahogany", code: "5.20", name: "Intense Violet Brown", value: "#321f2f" },
  { group: "Chestnuts", code: "7.4", name: "Flame Red", value: "#9b5335" },
  { group: "Chestnuts", code: "6.4", name: "Rich Autumn Red", value: "#783b2d" },
  { group: "Chestnuts", code: "5.4", name: "Deep Autumn Chestnut", value: "#512e28" },
  { group: "Chestnuts", code: "4.4", name: "Chestnut", value: "#332322" },
  { group: "Mix / Fashion Tones", code: "0.99", name: "Green", value: "#18764b" },
  { group: "Mix / Fashion Tones", code: "0.88", name: "Blue", value: "#263c73" },
  { group: "Mix / Fashion Tones", code: "0.66", name: "Red", value: "#c62632" },
  { group: "Mix / Fashion Tones", code: "0.33", name: "Yellow", value: "#e5bd32" },
  { group: "Mix / Fashion Tones", code: "0.22", name: "Violet", value: "#552d5e" },
];

const NAIL_COLOR_SHADES: ColorShade[] = [
  { group: "01-15", code: "01", name: "Soft Dusty Blue", value: "#83a9b0" },
  { group: "01-15", code: "02", name: "Slate Blue", value: "#628d9c" },
  { group: "01-15", code: "03", name: "Periwinkle Grey", value: "#9da5b3" },
  { group: "01-15", code: "04", name: "Cool Light Grey", value: "#c0c3c0" },
  { group: "01-15", code: "05", name: "Milky Off-White", value: "#e1ddce" },
  { group: "01-15", code: "06", name: "Buttercream Yellow", value: "#e6ce70" },
  { group: "01-15", code: "07", name: "Pastel Lemon Yellow", value: "#e4d44d" },
  { group: "01-15", code: "08", name: "Marigold Yellow", value: "#ef9f1d" },
  { group: "01-15", code: "09", name: "Mustard Amber", value: "#d77c16" },
  { group: "01-15", code: "10", name: "Warm Caramel Brown", value: "#79542f" },
  { group: "01-15", code: "11", name: "Warm Beige / Sand", value: "#c2a581" },
  { group: "01-15", code: "12", name: "Sage Olive", value: "#a3a346" },
  { group: "01-15", code: "13", name: "Chartreuse Olive", value: "#858c1b" },
  { group: "01-15", code: "14", name: "Warm Khaki Brown", value: "#8a7642" },
  { group: "01-15", code: "15", name: "Taupe Brown", value: "#786750" },
  { group: "16-30", code: "16", name: "Dusty Rose Pink", value: "#cc8e8d" },
  { group: "16-30", code: "17", name: "Warm Terracotta Brown", value: "#85483d" },
  { group: "16-30", code: "18", name: "Muted Peach Nude", value: "#bd8a7b" },
  { group: "16-30", code: "19", name: "Mauve Nude", value: "#b09391" },
  { group: "16-30", code: "20", name: "Soft Lavender", value: "#a58aad" },
  { group: "16-30", code: "21", name: "Dusty Lilac", value: "#93789f" },
  { group: "16-30", code: "22", name: "Medium Orchid Purple", value: "#815781" },
  { group: "16-30", code: "23", name: "Charcoal Plum", value: "#4b394e" },
  { group: "16-30", code: "24", name: "Cool Espresso Brown", value: "#5e4d49" },
  { group: "16-30", code: "25", name: "Dark Chocolate Brown", value: "#49312c" },
  { group: "16-30", code: "26", name: "Burnt Rust Orange", value: "#bd511e" },
  { group: "16-30", code: "27", name: "Tangerine Orange", value: "#f07817" },
  { group: "16-30", code: "28", name: "Lime Moss Green", value: "#b6b521" },
  { group: "16-30", code: "29", name: "Olive Leaf Green", value: "#6f8e20" },
  { group: "16-30", code: "30", name: "Forest Green", value: "#426037" },
  { group: "31-45", code: "31", name: "Wisteria Purple", value: "#9d81b0" },
  { group: "31-45", code: "32", name: "Royal Indigo", value: "#50349a" },
  { group: "31-45", code: "33", name: "Cobalt Blue", value: "#374bb4" },
  { group: "31-45", code: "34", name: "Deep Navy Blue", value: "#1e2d68" },
  { group: "31-45", code: "35", name: "Petrol Teal Blue", value: "#20465a" },
  { group: "31-45", code: "36", name: "Cerulean Blue", value: "#4d83a4" },
  { group: "31-45", code: "37", name: "Baby Sky Blue", value: "#82afc4" },
  { group: "31-45", code: "38", name: "Pale Dove Grey", value: "#c5c6c2" },
  { group: "31-45", code: "39", name: "Warm Apricot Nude", value: "#c99b79" },
  { group: "31-45", code: "40", name: "Terracotta Coral", value: "#d66843" },
  { group: "31-45", code: "41", name: "Crimson Red", value: "#ba2739" },
  { group: "31-45", code: "42", name: "Cherry Red", value: "#c21c2c" },
  { group: "31-45", code: "43", name: "Deep Ruby Red", value: "#a01425" },
  { group: "31-45", code: "44", name: "Dark Burgundy", value: "#70222d" },
  { group: "31-45", code: "45", name: "Deep Oxblood", value: "#4f2424" },
  { group: "46-60", code: "46", name: "Warm Putty Grey", value: "#c3bdb3" },
  { group: "46-60", code: "47", name: "Medium Cool Grey", value: "#969c9e" },
  { group: "46-60", code: "48", name: "Denim Slate Blue", value: "#586e7b" },
  { group: "46-60", code: "49", name: "Jet Black", value: "#17191a" },
  { group: "46-60", code: "50", name: "Dark Olive Taupe", value: "#58543d" },
  { group: "46-60", code: "51", name: "Medium Mocha Taupe", value: "#705b49" },
  { group: "46-60", code: "52", name: "Mauve Grey", value: "#9c8c98" },
  { group: "46-60", code: "53", name: "Pastel Lime Yellow", value: "#d7e83b" },
  { group: "46-60", code: "54", name: "Bright Lime Green", value: "#81ba21" },
  { group: "46-60", code: "55", name: "Deep Pine Green", value: "#265d45" },
  { group: "46-60", code: "56", name: "Muted Eucalyptus Teal", value: "#54877e" },
  { group: "46-60", code: "57", name: "Mint Aqua", value: "#67bdb6" },
  { group: "46-60", code: "58", name: "Cream Ivory", value: "#eee4c9" },
  { group: "46-60", code: "59", name: "Warm Tan / Camel", value: "#b58e65" },
  { group: "46-60", code: "60", name: "Chestnut Rust Brown", value: "#8c502f" },
];

/* =========================================================
   SHARED STYLES
   One place to tweak the look of every text field.
   - outline-none / ring-0 / shadow-none remove the extra thick focus ring
   - focus:border-sage-deep/50 makes the focus border lighter
========================================================= */

const customerInfoFieldClass =
  "w-full rounded-lg border border-mist bg-porcelain/40 px-3 py-2.5 text-base text-ink transition " +
  "outline-none focus:outline-none focus:ring-0 focus:shadow-none focus:border-sage/60";
const MAX_REFERENCE_PHOTO_SIZE = 5 * 1024 * 1024;
const REFERENCE_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

/* =========================================================
   COMPONENT
========================================================= */

export function CustomerJoinPage() {
  const { logoDataUrl } = useSalonBranding();
  const { salonHours, salonHoursError } = useSalonHours();
  const { user, loading: authLoading, logout } = useAuth();
  const { notify } = useFeedback();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const joinSource = location.pathname === "/kiosk" || searchParams.get("source") === "kiosk"
    ? "kiosk"
    : "qr_mobile";
  const initialPromotionCode = searchParams.get("promo")?.trim() ?? "";
  const initialPackageId = searchParams.get("package")?.trim() ?? "";
  const customerUser = user?.user_metadata?.account_role === "customer" ? user : null;

  async function handleCustomerSignOut() {
    await logout();
    navigate("/");
  }

  /* =======================================================
     CUSTOMER INFORMATION
  ======================================================= */

  const [customerName, setCustomerName] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [savedAccountLoaded, setSavedAccountLoaded] = useState(false);
  const [accountLoadError, setAccountLoadError] = useState<string | null>(null);

  /* =======================================================
     ARRIVAL TYPE (walk-in vs appointment)
  ======================================================= */

  const [arrivalType, setArrivalType] = useState<ArrivalType>("walk_in");
  const [appointmentDate, setAppointmentDate] = useState(""); // "YYYY-MM-DD"
  const [appointmentTime, setAppointmentTime] = useState(""); // "HH:MM", 24h

  /* =======================================================
     SERVICES
  ======================================================= */

  const [services, setServices] = useState<Service[]>([]);
  const [packages, setPackages] = useState<CatalogPackage[]>([]);
  const [selectedPackageId, setSelectedPackageId] = useState("");
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [colorChartTarget, setColorChartTarget] = useState<ColorChartTarget | null>(null);
  const [serviceColorSelections, setServiceColorSelections] = useState<Record<string, string>>({});
  const [activeCategory, setActiveCategory] = useState("all");
  const [serviceSearch, setServiceSearch] = useState("");
  const [servicesLoading, setServicesLoading] = useState(true);
  const [serviceCatalogUnavailable, setServiceCatalogUnavailable] = useState(false);
  const [waitQuoteSelection, setWaitQuoteSelection] = useState<WaitQuoteSelection | null>(null);
  const [, setPromotions] = useState<PublicPromotion[]>([]);
  const [, setPromotionLoadError] = useState(false);
  const [promoCode, setPromoCode] = useState(initialPromotionCode);
  const [promoCodeAutoApplyPending, setPromoCodeAutoApplyPending] = useState(Boolean(initialPromotionCode));
  const [promoCodeQuote, setPromoCodeQuote] = useState<PromotionCodeQuote | null>(null);
  const [promoCodeSelectionKey, setPromoCodeSelectionKey] = useState<string | null>(null);
  const [promoCodeFeedback, setPromoCodeFeedback] = useState<{
    selectionKey: string;
    error?: string;
    message?: string;
  } | null>(null);
  const [promoCodeLoading, setPromoCodeLoading] = useState(false);
  const [privacyNoticeOpen, setPrivacyNoticeOpen] = useState(false);
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const privacyDialogRef = useRef<HTMLElement>(null);
  const privacyConsentRef = useRef<HTMLInputElement>(null);

  /* =======================================================
     ADDITIONAL NOTES / ADD-ONS
  ======================================================= */

  const [additionalNotes, setAdditionalNotes] = useState("");
  const [referencePhotoDataUrl, setReferencePhotoDataUrl] = useState<string | null>(null);
  const [referencePhotoError, setReferencePhotoError] = useState<string | null>(null);

  /* =======================================================
     STAFF
  ======================================================= */

  const [staff, setStaff] = useState<Staff[]>([]);
  const [servicePreferences, setServicePreferences] = useState<ServicePreferences>({});
  const [staffLoading, setStaffLoading] = useState(true);

  /* =======================================================
     CUSTOMER TYPE (priority)
  ======================================================= */

  const [customerType, setCustomerType] = useState<CustomerType>("regular");

  /* =======================================================
     FORM STATE
  ======================================================= */

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState(0);

  useEffect(() => {
    let mounted = true;
    async function loadCustomerAccount() {
      if (joinSource === "kiosk" || !customerUser) return;
      const { data: { session } } = await supabaseClient.auth.getSession();
      if (!mounted || !session) return;
      try {
        const result = await apiRequest<{ account: { display_name: string; contact_number: string } }>("/api/customer/account");
        if (!mounted) return;
        setCustomerName(result.account.display_name);
        setContactNumber(result.account.contact_number);
        setSavedAccountLoaded(true);
      } catch (error) {
        if (!mounted || (error instanceof ApiError && [403, 404].includes(error.status))) return;
        console.error("Saved customer account load failed:", error);
        setAccountLoadError(error instanceof Error ? error.message : "Unable to load your saved customer details.");
      }
    }
    void loadCustomerAccount();
    return () => { mounted = false; };
  }, [customerUser, joinSource]);

  useEffect(() => {
    if (!privacyNoticeOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFrame = window.requestAnimationFrame(() => {
      privacyDialogRef.current?.querySelector<HTMLButtonElement>("button[aria-label='Close privacy notice']")?.focus();
    });
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setPrivacyNoticeOpen(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = previousOverflow;
    };
  }, [privacyNoticeOpen]);

  /* =======================================================
     LOAD CATALOG (via Express application layer)
  ======================================================= */

  useEffect(() => {
    let mounted = true;

    async function loadCatalog() {
      setServicesLoading(true);
      setStaffLoading(true);

      try {
        const catalog = await fetchJoinCatalog();
        if (!mounted) return;
        setServices(catalog.services as Service[]);
        setPackages(catalog.packages);
        setStaff(catalog.staff as Staff[]);
        setServiceCatalogUnavailable(false);
      } catch (error) {
        console.error("Catalog loading error:", error);
        if (!mounted) return;
        setServices([]);
        setPackages([]);
        setStaff([]);
        setServiceCatalogUnavailable(true);
        setErrorMessage("Unable to load available services. Please try again.");
      }

      setServicesLoading(false);
      setStaffLoading(false);
    }

    loadCatalog();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (joinSource === "kiosk") return;
    let mounted = true;
    fetchPublicPromotions()
      .then(({ promotions: activePromotions }) => {
        if (mounted) setPromotions(activePromotions);
      })
      .catch((error) => {
        console.error("Promotion loading error:", error);
        if (mounted) setPromotionLoadError(true);
      });
    return () => {
      mounted = false;
    };
  }, [joinSource]);

  /* =======================================================
     TOGGLE SERVICE
  ======================================================= */

  function toggleService(serviceId: string) {
    const wasSelected = selectedServiceIds.includes(serviceId);
    const service = services.find((item) => item.id === serviceId);
    setSelectedPackageId("");
    if (promoCode.trim()) setPromoCodeAutoApplyPending(true);
    setSelectedServiceIds((current) => {
      if (current.includes(serviceId)) {
        return current.filter((id) => id !== serviceId);
      }
      return [...current, serviceId];
    });
    if (wasSelected) {
      const key = colorPreferenceKey(serviceId);
      setServiceColorSelections((current) => Object.fromEntries(
        Object.entries(current).filter(([selectionKey]) => selectionKey !== key),
      ));
      if (colorChartTarget?.serviceId === serviceId) {
        setColorChartTarget(null);
      }
    } else if (service) {
      const kind = colorChartKind(service);
      if (kind) setColorChartTarget({ serviceId, kind });
    }
    setServicePreferences((current) => {
      if (!selectedServiceIds.includes(serviceId)) return current;
      return Object.fromEntries(Object.entries(current).filter(([id]) => id !== serviceId));
    });
  }

  function selectPackage(packageItem: CatalogPackage) {
    if (promoCode.trim()) setPromoCodeAutoApplyPending(true);
    if (selectedPackageId === packageItem.id) {
      setSelectedPackageId("");
      setSelectedServiceIds([]);
      setServicePreferences({});
      setServiceColorSelections((current) => Object.fromEntries(
        Object.entries(current).filter(([key]) => !key.startsWith("main:")),
      ));
      setColorChartTarget(null);
      return;
    }
    const packageServiceIds = packageItem.service_package_items.flatMap((item) =>
      Array.from({ length: packageItem.package_type === "service_bundle" ? item.quantity : 1 }, () => item.service_id)
    );
    setSelectedPackageId(packageItem.id);
    setSelectedServiceIds(packageServiceIds);
    setServicePreferences({});
    setServiceColorSelections((current) => Object.fromEntries(
      Object.entries(current).filter(([key]) =>
        !key.startsWith("main:") || packageServiceIds.includes(key.slice("main:".length))
      ),
    ));
    const colorService = services
      .filter((service) => packageServiceIds.includes(service.id))
      .map((service) => ({ service, kind: colorChartKind(service) }))
      .find((item): item is { service: Service; kind: ColorChartKind } => item.kind !== null);
    setColorChartTarget(colorService
      ? { serviceId: colorService.service.id, kind: colorService.kind }
      : null);
  }

  function updatePreferredStaff(serviceId: string, staffId: string) {
    setServicePreferences((current) => {
      const next = { ...current };
      if (staffId) next[serviceId] = staffId;
      else delete next[serviceId];
      return next;
    });
  }

  useEffect(() => {
    if (!initialPackageId || packages.length === 0) return;
    const packageItem = packages.find((item) => item.id === initialPackageId);
    if (packageItem) {
      // Apply a route-provided package once the catalog is available.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      selectPackage(packageItem);
      setColorChartTarget(null);
    }
    // The effect intentionally responds only to route state and catalog availability.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPackageId, packages]);

  /* =======================================================
     SELECTED SERVICES
  ======================================================= */

  const selectedServices = useMemo(() => {
    return services.filter((service) => selectedServiceIds.includes(service.id));
  }, [services, selectedServiceIds]);
  const selectedServiceOccurrences = useMemo(
    () => selectedServiceIds
      .map((serviceId) => services.find((service) => service.id === serviceId))
      .filter((service): service is Service => Boolean(service)),
    [services, selectedServiceIds],
  );

  const selectedStaffId = selectedServiceIds[0] ? servicePreferences[selectedServiceIds[0]] ?? "" : "";
  const quoteServices = useMemo(
    () => selectedServiceOccurrences.map((service) => ({
      serviceId: service.id,
      preferredStaffId: servicePreferences[service.id] || undefined,
    })),
    [selectedServiceOccurrences, servicePreferences],
  );
  const quoteSelectionKey = JSON.stringify({ arrivalType, services: quoteServices });
  const currentWaitQuoteSelection = waitQuoteSelection?.key === quoteSelectionKey
    ? waitQuoteSelection
    : null;
  const waitQuote = currentWaitQuoteSelection?.quote ?? null;
  const waitQuoteUnavailable = currentWaitQuoteSelection?.unavailable ?? false;
  const waitQuoteLoading = quoteServices.length > 0 && currentWaitQuoteSelection === null;

  useEffect(() => {
    if (quoteServices.length === 0) return;

    let active = true;
    const key = quoteSelectionKey;

    const timer = window.setTimeout(() => {
      void fetchWaitQuote(quoteServices, arrivalType)
        .then((quote) => {
          if (!active) return;
          setWaitQuoteSelection({
            key,
            quote,
            unavailable: quote.minutes === null,
          });
        })
        .catch((error) => {
          console.error("Wait quote failed:", error);
          if (!active) return;
          setWaitQuoteSelection({ key, quote: null, unavailable: true });
        });
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [arrivalType, quoteSelectionKey, quoteServices]);

  /* =======================================================
     TOTAL PRICE / DURATION
  ======================================================= */

  const totalPrice = useMemo(() => {
    const selectedPackage = packages.find((packageItem) => packageItem.id === selectedPackageId);
    if (selectedPackage) return Number(selectedPackage.price);
    return selectedServices.reduce((total, service) => total + Number(service.price || 0), 0);
  }, [packages, selectedPackageId, selectedServices]);

  const promotionSelectionKey = JSON.stringify({
    serviceIds: selectedServiceIds,
    packageId: selectedPackageId,
    contactNumber: contactNumber.trim(),
  });
  const appliedPromotion = promoCodeSelectionKey === promotionSelectionKey ? promoCodeQuote : null;
  const promoCodeError = promoCodeFeedback?.selectionKey === promotionSelectionKey ? promoCodeFeedback.error : null;
  const promoCodeMessage = promoCodeFeedback?.selectionKey === promotionSelectionKey ? promoCodeFeedback.message : null;

  const totalDuration = useMemo(() => {
    if (selectedServiceOccurrences.length !== selectedServiceIds.length
      || selectedServiceOccurrences.some((service) => service.duration_minutes === null)) return null;
    return selectedServiceOccurrences.reduce(
      (total, service) => total + Number(service.duration_minutes),
      0
    );
  }, [selectedServiceIds.length, selectedServiceOccurrences]);

  const serviceCategories = useMemo(
    () => {
      const requestedCategories = ["Hair Color", "Hair Care", "Hair Treatment", "Hair Straightening", "Hand & Foot"];
      const availableCategories = new Set(services.map((service) => (service.category || "Services").trim()));
      const requested = requestedCategories.filter((category) =>
        [...availableCategories].some((available) => available.toLocaleLowerCase() === category.toLocaleLowerCase())
      );
      const otherCategories = [...availableCategories].filter((category) =>
        !requestedCategories.some((requestedCategory) => requestedCategory.toLocaleLowerCase() === category.toLocaleLowerCase())
      );
      return [...requested, ...otherCategories];
    },
    [services]
  );

  const visibleServices = services.filter((service) => {
    const matchesCategory = activeCategory === "all"
      || (service.category || "Services").trim().toLocaleLowerCase() === activeCategory.toLocaleLowerCase();
    const query = serviceSearch.trim().toLocaleLowerCase();
    const matchesSearch = !query
      || `${service.name} ${service.description ?? ""}`.toLocaleLowerCase().includes(query);
    return matchesCategory && matchesSearch;
  });
  function advanceJoinStep() {
    setErrorMessage(null);

    if (activeStep === 0 && arrivalType === "appointment") {
      if (!appointmentDate || !appointmentTime) {
        setErrorMessage("Choose an appointment date and time to continue.");
        return;
      }
      if (isPastAppointment(appointmentDate, appointmentTime)) {
        setErrorMessage("That appointment time has already passed. Choose a future time.");
        return;
      }
      if (!salonHours) {
        setErrorMessage(salonHoursError ?? "Salon business hours are still loading. Please try again.");
        return;
      }
      if (!isAppointmentWithinSalonHours(`${appointmentDate}T${appointmentTime}`, salonHours)) {
        setErrorMessage(`Choose a time during salon hours (${formatSalonTime(salonHours.openingTime)}–${formatSalonTime(salonHours.closingTime)}).`);
        return;
      }
    }

    if (activeStep === 1) {
      if (!customerName.trim()) {
        setErrorMessage("Please enter your name.");
        return;
      }
      if (!/^09\d{9}$/.test(contactNumber.trim())) {
        setErrorMessage("Enter a valid Philippine mobile number: 11 digits starting with 09.");
        return;
      }
    }

    if (activeStep === 2 && selectedServiceIds.length === 0) {
      setErrorMessage(serviceCatalogUnavailable || services.length === 0
        ? "Services are unavailable right now. Please try again later."
        : "Please select at least one service.");
      return;
    }

    if (activeStep === 2 && promoCodeAutoApplyPending && promoCode.trim()) {
      setPromoCodeAutoApplyPending(false);
      void applyPromoCode();
    }

    setColorChartTarget(null);
    setActiveStep((current) => Math.min(current + 1, JOIN_STEPS.length - 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* =======================================================
     FORMATTERS
  ======================================================= */

  function formatCurrency(value: number) {
    return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);
  }

  function isPastAppointment(date: string, time: string) {
    const scheduled = new Date(`${date}T${time}:00`);
    return !Number.isNaN(scheduled.getTime()) && scheduled.getTime() <= Date.now();
  }

  function formatServicePrice(service: Service) {
    return formatCurrency(Number(service.price || 0));
  }

  function formatDuration(minutes: number) {
    if (minutes <= 0) return "—";
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    if (remainingMinutes === 0) return `${hours} hr${hours > 1 ? "s" : ""}`;
    return `${hours} hr${hours > 1 ? "s" : ""} ${remainingMinutes} min`;
  }

  async function applyPromoCode() {
    setPromoCodeAutoApplyPending(false);
    setPromoCodeFeedback(null);
    if (selectedServiceIds.length === 0) {
      setPromoCodeFeedback({ selectionKey: promotionSelectionKey, error: "Choose at least one service before applying a promo code." });
      return;
    }
    if (!promoCode.trim()) {
      setPromoCodeFeedback({ selectionKey: promotionSelectionKey, error: "Enter a promo code." });
      return;
    }

    setPromoCodeLoading(true);
    try {
      const { quote } = await validatePromoCode({
        promoCode,
        serviceIds: selectedServiceIds,
        packageId: selectedPackageId || null,
        contactNumber: contactNumber.trim(),
      });
      setPromoCodeQuote(quote);
      setPromoCodeSelectionKey(promotionSelectionKey);
      setPromoCode(quote.promoCode);
      setPromoCodeFeedback({
        selectionKey: promotionSelectionKey,
        message: `${quote.promotionName} applied. You save ${formatCurrency(quote.discountAmount)}.`,
      });
    } catch (error) {
      console.error("Promo code validation failed:", error);
      setPromoCodeQuote(null);
      setPromoCodeSelectionKey(null);
      setPromoCodeFeedback({
        selectionKey: promotionSelectionKey,
        error: error instanceof Error ? error.message : "Unable to apply this promo code.",
      });
    } finally {
      setPromoCodeLoading(false);
    }
  }

  /* =======================================================
     SUBMIT
  ======================================================= */

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeStep !== JOIN_STEPS.length - 1) {
      advanceJoinStep();
      return;
    }

    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanName = customerName.trim();
    const cleanContact = contactNumber.trim();
    const cleanNotes = additionalNotes.trim();
    const colorPreferenceNotes = selectedServices
      .map((service) => {
        const shade = serviceColorSelections[colorPreferenceKey(service.id)];
        return shade ? `${service.name}: ${shade}` : null;
      })
      .filter((note): note is string => Boolean(note));
    const bookingNotes = [
      cleanNotes,
      colorPreferenceNotes.length > 0 ? `Color preferences: ${colorPreferenceNotes.join("; ")}` : "",
    ].filter(Boolean).join("\n");

    if (bookingNotes.length > 500) {
      setErrorMessage("Your notes and color preferences exceed the 500-character limit. Shorten your notes or remove some color selections.");
      return;
    }

    if (cleanContact && !/^09\d{9}$/.test(cleanContact)) {
      setErrorMessage("Enter a valid Philippine mobile number: 11 digits starting with 09.");
      return;
    }

    if (!cleanName) {
      setErrorMessage("Please enter your name.");
      return;
    }

    if (!cleanContact) {
      setErrorMessage("Enter a mobile number so you can receive queue updates.");
      return;
    }

    if (!privacyConsent) {
      setErrorMessage("Please agree to the privacy notice before joining the queue.");
      privacyConsentRef.current?.focus();
      return;
    }

    if (selectedServiceIds.length === 0) {
      setErrorMessage("Please select at least one service.");
      return;
    }

    if (selectedServices.length === 0) {
      setErrorMessage("The selected services are no longer available.");
      return;
    }

    if (arrivalType === "appointment") {
      if (!appointmentDate || !appointmentTime) {
        notify("error", "Please select an appointment date and time.");
        return;
      }

      const scheduled = new Date(`${appointmentDate}T${appointmentTime}:00`);

      if (Number.isNaN(scheduled.getTime())) {
        notify("error", "Invalid appointment date or time.");
        return;
      }

      if (scheduled.getTime() <= Date.now()) {
        notify("error", "That appointment time has already passed. Choose a future time.");
        return;
      }

      if (!salonHours) {
        notify("error", salonHoursError ?? "Salon business hours are still loading. Please try again.");
        return;
      }

      if (!isAppointmentWithinSalonHours(`${appointmentDate}T${appointmentTime}`, salonHours)) {
        notify("error", `Appointments must start during salon hours (${formatSalonTime(salonHours.openingTime)}–${formatSalonTime(salonHours.closingTime)}).`);
        return;
      }
    }

    setIsSubmitting(true);

    try {
      const appointmentAt =
        arrivalType === "appointment" && appointmentDate && appointmentTime
          ? `${appointmentDate}T${appointmentTime}:00`
          : null;

      const result = await joinQueue({
        customerName: cleanName,
        contactNumber: cleanContact,
        additionalNotes: bookingNotes,
        ...(referencePhotoDataUrl ? { referencePhotoDataUrl } : {}),
        preferredStaffId: selectedStaffId,
        servicePreferences: Object.entries(servicePreferences)
          .filter(([serviceId, staffId]) => selectedServiceIds.includes(serviceId) && Boolean(staffId))
          .map(([serviceId, staffId]) => ({ serviceId, staffId })),
        serviceIds: selectedServiceIds,
        packageId: selectedPackageId || null,
        promoCode: appliedPromotion?.promoCode ?? "",
        arrivalType,
        priorityType: customerType,
        appointmentAt,
        source: joinSource,
        privacyConsent,
        marketingConsent,
      });

      setSuccessMessage(
        arrivalType === "appointment"
          ? "Your appointment has been booked."
          : "You have successfully joined the queue."
      );

      navigate(joinSource === "kiosk"
        ? `/kiosk/queue-status/${result.entry.id}`
        : `/queue-status/${result.entry.id}`);
    } catch (error) {
      console.error("Join queue failed:", error);
      const message = error instanceof Error ? error.message : "Unable to join the queue.";
      notify("error", message);
    } finally {
      setIsSubmitting(false);
    }
  }

  /* =========================================================
     UI
  ========================================================= */

  return (
    <div className={`customer-gradient-page customer-join-step-${activeStep} min-h-screen text-ink ${joinSource === "kiosk" ? "kiosk-queue-page" : ""}`}>
      <BookingHeader
        authLoading={authLoading}
        activeStep={activeStep}
        logoDataUrl={logoDataUrl}
        kioskMode={joinSource === "kiosk"}
        customer={joinSource !== "kiosk" && customerUser ? {
          fullName: String(customerUser.user_metadata.full_name ?? customerUser.email?.split("@")[0] ?? "Customer"),
          identifier: customerUser.email ?? "Customer account",
          onSignOut: handleCustomerSignOut,
        } : undefined}
      />

      <main className={`mx-auto w-full ${activeStep === 2 ? "max-w-7xl" : "max-w-6xl"} px-3 pt-4 sm:px-6 sm:pt-8 lg:px-8 ${
        joinSource === "kiosk"
          ? `kiosk-queue-layout pb-36 ${activeStep === 3 ? "customer-queue-summary-main flex min-h-[calc(100dvh-4rem)] flex-col justify-center" : activeStep < 2 ? "customer-booking-centered-main flex min-h-[calc(100dvh-7rem)] flex-col" : ""}`
          : activeStep === 3
            ? "customer-queue-summary-main flex min-h-[calc(100dvh-4rem)] flex-col justify-center pb-36"
            : activeStep < 2
              ? "customer-booking-centered-main flex min-h-[calc(100dvh-7rem)] flex-col pb-36"
              : "pb-36"
      }`}>
        <form
          id="booking"
          onSubmit={handleSubmit}
          className={`customer-booking-form mx-auto grid w-full items-start gap-3 sm:gap-4 xl:gap-6 ${joinSource === "kiosk" ? "kiosk-square" : ""} ${
            activeStep === 3 ? "max-w-3xl" : activeStep === 2 ? "max-w-7xl" : "max-w-3xl"
          }`}
          aria-busy={isSubmitting}
        >
          <div className="min-w-0 space-y-4 sm:space-y-6">
            {errorMessage && (
              <div role="alert" className="dashboard-error-message">{errorMessage}</div>
            )}
            {successMessage && (
              <div role="status" className="border border-success/30 bg-success-soft px-4 py-3 text-sm text-success">{successMessage}</div>
            )}
            {activeStep === 0 && <section className="mx-auto w-full max-w-3xl rounded-[1.75rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-5 shadow-[var(--app-shadow)] sm:p-8">
              <div className="mb-5 h-1 w-14 rounded-full bg-[var(--app-accent)]" aria-hidden="true" />
              <h2 className="font-display text-2xl font-semibold text-[var(--app-ink)] sm:text-3xl">How would you like to visit?</h2>
              <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4" role="group" aria-label="Visit type">
                <button
                  type="button"
                  onClick={() => {
                    setArrivalType("walk_in");
                    setErrorMessage(null);
                    setActiveStep(1);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  aria-pressed={arrivalType === "walk_in"}
                  className={`inline-flex min-h-40 flex-col items-center justify-center gap-3 rounded-[1.375rem] border-2 px-3 py-5 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] sm:min-h-48 sm:text-base ${
                    arrivalType === "walk_in"
                      ? "border-[var(--app-accent-strong)] bg-[var(--app-accent-strong)] text-[var(--app-on-primary)]"
                      : "border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] hover:border-[var(--app-accent)]"
                  }`}
                >
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,currentColor_14%,transparent)]">
                    <UserRound size={28} strokeWidth={2} aria-hidden="true" />
                  </span>
                  <span className="font-display text-xl sm:text-2xl">Walk-in</span>
                  <span className="text-center text-xs font-normal opacity-80">Join the queue when you arrive</span>
                </button>
                <button
                  type="button"
                  onClick={() => setArrivalType("appointment")}
                  aria-pressed={arrivalType === "appointment"}
                  className={`inline-flex min-h-40 flex-col items-center justify-center gap-3 rounded-[1.375rem] border-2 px-3 py-5 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] sm:min-h-48 sm:text-base ${
                    arrivalType === "appointment"
                      ? "border-[var(--app-accent-strong)] bg-[var(--app-accent-strong)] text-[var(--app-on-primary)]"
                      : "border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] hover:border-[var(--app-accent)]"
                  }`}
                >
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,currentColor_14%,transparent)]">
                    <CalendarDays size={28} strokeWidth={2} aria-hidden="true" />
                  </span>
                  <span className="font-display text-xl sm:text-2xl">Appointment</span>
                  <span className="text-center text-xs font-normal opacity-80">Choose a date and time</span>
                </button>
              </div>
              {arrivalType === "appointment" && (
                <AppointmentDateTimePicker
                  date={appointmentDate}
                  time={appointmentTime}
                  salonHours={salonHours}
                  salonHoursError={salonHoursError}
                  serviceSummary={selectedServices.map((service) => service.name).join(" · ")}
                  durationSummary={totalDuration === null ? "" : formatDuration(totalDuration)}
                  onDateChange={(nextDate) => {
                    setAppointmentDate(nextDate);
                    setErrorMessage(null);
                    if (appointmentTime && isPastAppointment(nextDate, appointmentTime)) {
                      setAppointmentTime("");
                      notify("error", "That appointment time has already passed. Choose a future time.");
                    }
                  }}
                  onTimeChange={(nextTime) => {
                    if (nextTime && salonHours && !isAppointmentTimeWithinSalonHours(nextTime, salonHours)) {
                      setAppointmentTime("");
                      notify("error", `Choose a time during salon hours (${formatSalonTime(salonHours.openingTime)}–${formatSalonTime(salonHours.closingTime)}).`);
                      return;
                    }
                    if (nextTime && appointmentDate && isPastAppointment(appointmentDate, nextTime)) {
                      setAppointmentTime("");
                      notify("error", "That appointment time has already passed. Choose a future time.");
                      return;
                    }
                    setAppointmentTime(nextTime);
                    setErrorMessage(null);
                  }}
                />
              )}
            </section>}

            {activeStep === 1 && <section className="customer-details-card mx-auto w-full max-w-3xl rounded-[1.75rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-5 shadow-[var(--app-shadow)] sm:p-8">
              <div className="mb-5 h-1 w-14 rounded-full bg-[var(--app-accent)]" aria-hidden="true" />
              <div className="mb-4 flex items-end justify-between gap-3">
                <h2 className="font-display text-2xl font-semibold sm:text-3xl">Your details</h2>
              </div>
              {accountLoadError && <p role="status" className="mb-3 text-sm text-clay">{accountLoadError}</p>}
              {savedAccountLoaded && <p className="mb-3 text-sm text-sage-deep">Your saved account details will be attached to this visit.</p>}
              <div className="grid gap-5 md:grid-cols-2">
                <label htmlFor="customer-name" className="block text-sm font-semibold text-[var(--app-ink)]">
                  <span className="mb-2 flex items-center gap-2">
                    <UserRound size={20} strokeWidth={2} aria-hidden="true" />
                    Name
                  </span>
                  <input
                    id="customer-name"
                    type="text"
                    value={customerName}
                    onChange={(event) => setCustomerName(event.target.value)}
                    readOnly={savedAccountLoaded}
                    placeholder="Your name"
                    autoComplete={joinSource === "kiosk" ? "off" : "name"}
                    maxLength={100}
                    required
                    className={`${customerInfoFieldClass} border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] focus:border-[var(--app-accent)]`}
                  />
                </label>
                <label htmlFor="contact-number" className="block text-sm font-semibold text-[var(--app-ink)]">
                  <span className="mb-2 flex items-center gap-2">
                    <Phone size={20} strokeWidth={2} aria-hidden="true" />
                    Mobile number
                  </span>
                  <PhilippinePhoneInput
                    id="contact-number"
                    value={contactNumber}
                    onChange={setContactNumber}
                    readOnly={savedAccountLoaded}
                    autoComplete={joinSource === "kiosk" ? "off" : undefined}
                    required
                    className="mt-1.5"
                  />
                </label>
              </div>
              <fieldset className="mt-7">
                <legend className="text-sm font-semibold text-[var(--app-ink)]">Customer type</legend>
                <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Customer type">
                  {([
                    ["regular", "Regular"],
                    ["pwd", "PWD"],
                    ["senior", "Senior Citizen"],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={customerType === value}
                      onClick={() => setCustomerType(value)}
                      className={`min-h-11 rounded-full border px-5 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] ${
                        customerType === value
                          ? "border-[var(--app-accent-strong)] bg-[var(--app-accent-strong)] text-[var(--app-on-primary)]"
                          : "border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] hover:bg-[var(--app-accent-soft)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[var(--app-ink-muted)]">
                  Senior Citizen and PWD discounts are subject to in-person ID verification by salon staff.
                </p>
                {customerType !== "regular" && (
                  <p role="status" className="mt-2 text-xs leading-relaxed text-[var(--app-ink-muted)]">
                    Please bring a valid {customerType === "senior" ? "Senior Citizen" : "PWD"} ID to the salon.
                  </p>
                )}
              </fieldset>
            </section>}

            {activeStep === 2 && <>
            <section className="customer-services-kiosk border-b border-[var(--app-border)] pb-6">
              <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div>
                  <h2 className="font-display text-2xl font-semibold sm:text-3xl">Choose your services</h2>
                  <p className="mt-1 text-sm font-semibold text-[var(--app-ink-muted)]" aria-live="polite">
                    {selectedServiceIds.length} selected
                  </p>
                </div>
                <div className="relative w-full md:max-w-md">
                  <label htmlFor="service-search" className="sr-only">Search services</label>
                  <Search size={20} strokeWidth={2} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--app-ink-muted)]" aria-hidden="true" />
                  <input
                    id="service-search"
                    type="search"
                    value={serviceSearch}
                    onChange={(event) => setServiceSearch(event.target.value)}
                    placeholder="Search services"
                    className="min-h-14 w-full rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] pl-12 pr-12 text-base text-[var(--app-ink)] outline-none placeholder:text-[var(--app-ink-muted)] focus:border-[var(--app-accent)] focus-visible:ring-2 focus-visible:ring-[var(--app-accent)]"
                  />
                  {serviceSearch && (
                    <button
                      type="button"
                      onClick={() => setServiceSearch("")}
                      aria-label="Clear service search"
                      className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-[var(--app-ink-muted)] hover:bg-[var(--app-accent-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--app-accent)]"
                    >
                      <X size={18} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {selectedPackageId && (
                <p className="mt-3 rounded-xl bg-[var(--app-accent-soft)] px-4 py-3 text-sm font-medium text-[var(--app-accent)]">
                  Package selected: {packages.find((item) => item.id === selectedPackageId)?.title}
                </p>
              )}

              <div className="mt-5 grid gap-5 md:grid-cols-[minmax(9rem,12rem)_minmax(0,1fr)] md:gap-6">
                <nav id="service-categories" className="booking-category-list -mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-2 md:sticky md:top-36 md:mx-0 md:flex-col md:overflow-visible md:px-0" aria-label="Service categories">
                  {["all", ...serviceCategories].map((category) => {
                    const selected = activeCategory === category;
                    const label = category === "all" ? "All services" : category;
                    return (
                      <button
                        key={category}
                        type="button"
                        onClick={() => setActiveCategory(category)}
                        aria-pressed={selected}
                        aria-label={`${label}${selected ? ", selected" : ""}`}
                        className={`flex min-h-16 min-w-[5.5rem] shrink-0 snap-start flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-2 text-center text-[10px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] md:min-h-12 md:min-w-0 md:flex-row md:justify-start md:gap-3 md:rounded-xl md:px-3 md:text-left md:text-sm ${
                          selected
                            ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                            : "border-transparent bg-transparent text-[var(--app-ink-muted)] hover:border-[var(--app-border)] hover:bg-[var(--app-surface)]"
                        }`}
                      >
                        <ServiceCategoryIcon category={category} />
                        <span className="max-w-20 leading-tight md:max-w-none">{label}</span>
                      </button>
                    );
                  })}
                </nav>

                <div className="min-w-0">
                  {servicesLoading ? (
                    <div role="status" aria-label="Loading available services" className="grid animate-pulse grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:gap-4 xl:grid-cols-3 2xl:grid-cols-4">
                      {Array.from({ length: 3 }, (_, index) => (
                        <div key={index} aria-hidden="true" className="min-h-[19rem] overflow-hidden rounded-[1.375rem] border border-[var(--app-border)] bg-[var(--app-surface)]">
                          <div className="h-36 bg-[var(--app-surface-soft)]" />
                          <div className="space-y-3 p-4">
                            <div className="h-4 w-3/4 rounded bg-[var(--app-surface-soft)]" />
                            <div className="h-3 w-1/2 rounded bg-[var(--app-surface-soft)]" />
                            <div className="mt-6 h-9 w-full rounded-xl bg-[var(--app-surface-soft)]" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : serviceCatalogUnavailable ? (
                    <p className="py-8 text-sm text-danger" role="alert">Unable to load available services. Please try again.</p>
                  ) : visibleServices.length === 0 ? (
                    <p className="py-8 text-sm text-[var(--app-ink-muted)]">
                      {services.length === 0 ? "No services are available right now." : "No matching services. Try another search or category."}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:gap-4 xl:grid-cols-3 2xl:grid-cols-4">
                      {visibleServices.map((service) => {
                        const selected = selectedServiceIds.includes(service.id);
                        const processSteps = service.process_steps ?? [];
                        return (
                          <article
                            key={service.id}
                            className={`customer-service-card relative flex min-h-[19rem] min-w-0 flex-col rounded-[1.375rem] border-2 bg-[var(--app-surface)] transition focus-within:ring-2 focus-within:ring-[var(--app-accent)] focus-within:ring-offset-2 ${
                              selected
                                ? "border-[var(--app-accent)] ring-2 ring-[var(--app-accent)]/15"
                                : "border-[var(--app-border)]"
                            }`}
                          >
                            <button
                              type="button"
                              aria-label={`${selected ? "Remove" : "Select"} ${service.name}`}
                              aria-pressed={selected}
                              onClick={() => toggleService(service.id)}
                              className="absolute inset-0 z-0 cursor-pointer rounded-[1.25rem] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                            >
                              <span className="sr-only">{selected ? "Selected" : "Select service"}</span>
                            </button>
                            {service.image_data_url ? (
                              <img src={service.image_data_url} alt="" aria-hidden="true" loading="lazy" className="pointer-events-none h-36 w-full rounded-t-[1.2rem] object-cover" />
                            ) : (
                              <div className="pointer-events-none flex h-36 items-center justify-center rounded-t-[1.2rem] bg-[var(--app-accent-soft)] font-display text-5xl font-semibold text-[var(--app-accent)]" aria-hidden="true">
                                {service.name.trim().charAt(0).toLocaleUpperCase()}
                              </div>
                            )}
                            <div className="pointer-events-none relative z-10 flex flex-1 flex-col p-4">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <h3 className="break-words text-base font-semibold leading-snug text-[var(--app-ink)]">{service.name}</h3>
                                  <p className="mt-1 text-sm font-semibold text-[var(--app-accent)]">{formatServicePrice(service)}</p>
                                </div>
                                <details className="customer-info-popover pointer-events-auto relative z-20 shrink-0">
                                  <summary
                                    aria-label={`Information about ${service.name}`}
                                    title={`Information about ${service.name}`}
                                    className="flex h-14 w-14 cursor-pointer list-none items-center justify-center rounded-full border border-[var(--app-border)] text-[var(--app-ink-muted)] transition hover:bg-[var(--app-accent-soft)] hover:text-[var(--app-accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--app-accent)] [&::-webkit-details-marker]:hidden"
                                  >
                                    <CircleHelp size={24} strokeWidth={2} aria-hidden="true" />
                                  </summary>
                                  <div className="customer-info-popover-panel">
                                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--app-ink-muted)]">About this service</p>
                                    <p className="leading-relaxed text-[var(--app-ink-muted)]">{getCatalogServiceDescription(service)}</p>
                                    {processSteps.length > 0 && (
                                      <ol className="mt-3 space-y-3 border-t border-[var(--app-border)] pt-3">
                                        {processSteps.map((step, index) => (
                                          <li key={`${step.title}-${index}`} className="text-xs leading-relaxed">
                                            <p className="font-semibold text-[var(--app-ink)]">{index + 1}. {step.title}</p>
                                            <p className="mt-0.5 text-[var(--app-ink-muted)]">{step.description}</p>
                                            {step.image_data_url && <img src={step.image_data_url} alt={`${step.title} for ${service.name}`} loading="lazy" className="mt-2 h-24 w-full rounded-xl object-cover" />}
                                          </li>
                                        ))}
                                      </ol>
                                    )}
                                  </div>
                                </details>
                              </div>
                              <div className="mt-auto flex items-end justify-between gap-3 pt-4">
                                <span className="min-w-0 truncate text-xs text-[var(--app-ink-muted)]">{service.category || "Services"}</span>
                                {selected && (
                                  <span className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-[var(--app-accent-strong)] px-3 text-xs font-semibold text-[var(--app-on-primary)]">
                                    <Check size={16} aria-hidden="true" />
                                    Selected
                                  </span>
                                )}
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>

            </>}

            {activeStep === 3 && <section className="space-y-5 pb-2">
              <label htmlFor="additional-notes" className="block text-sm font-semibold text-[var(--app-ink)]">
                <span className="mb-2 flex items-center gap-2">
                  <Pencil size={20} strokeWidth={2} aria-hidden="true" />
                  Special preferences <span className="font-normal text-[var(--app-ink-muted)]">Optional</span>
                </span>
                <span className="sr-only">Special preferences for the salon team</span>
              </label>
              <textarea
                id="additional-notes"
                value={additionalNotes}
                onChange={(event) => setAdditionalNotes(event.target.value)}
                placeholder="Add preferences or anything the salon team should know"
                rows={3}
                maxLength={500}
                className="min-h-28 w-full resize-y rounded-[1.375rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-4 text-sm text-[var(--app-ink)] outline-none placeholder:text-[var(--app-ink-muted)] focus:border-[var(--app-accent)] focus-visible:ring-2 focus-visible:ring-[var(--app-accent)]"
              />
              <p className="text-right text-xs text-[var(--app-ink-muted)]">{additionalNotes.length}/500</p>
              <div>
                <label htmlFor="reference-photo" className="block text-sm font-semibold text-[var(--app-ink)]">
                  Add a reference photo <span className="font-normal text-[var(--app-ink-muted)]">Optional</span>
                </label>
                <label htmlFor="reference-photo" className="booking-upload-zone mt-3 flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 px-4 py-5 text-center text-[var(--app-ink)] focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--app-accent)]">
                  <Upload size={24} strokeWidth={2} aria-hidden="true" />
                  <span className="file-chooser-button">{referencePhotoDataUrl ? "Choose a different photo" : "Choose a reference photo"}</span>
                  <span className="text-xs text-[var(--app-ink-muted)]">JPG, PNG, or WebP · up to 5 MB</span>
                  <input
                    id="reference-photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      setReferencePhotoError(null);
                      if (!file) {
                        setReferencePhotoDataUrl(null);
                        return;
                      }
                      if (!REFERENCE_PHOTO_TYPES.includes(file.type)) {
                        setReferencePhotoError("Choose a JPG, PNG, or WebP image.");
                        setReferencePhotoDataUrl(null);
                        event.currentTarget.value = "";
                        return;
                      }
                      if (file.size > MAX_REFERENCE_PHOTO_SIZE) {
                        setReferencePhotoError("The photo must be 5 MB or smaller.");
                        setReferencePhotoDataUrl(null);
                        event.currentTarget.value = "";
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () => {
                        if (typeof reader.result === "string") setReferencePhotoDataUrl(reader.result);
                        else setReferencePhotoError("Unable to read this photo. Please try another image.");
                      };
                      reader.onerror = () => setReferencePhotoError("Unable to read this photo. Please try another image.");
                      reader.readAsDataURL(file);
                    }}
                  />
                </label>
                {referencePhotoError && <p className="mt-1 text-sm text-[var(--app-danger)]" role="alert">{referencePhotoError}</p>}
                {referencePhotoDataUrl && (
                  <div className="mt-3 flex items-start gap-3">
                    <img src={referencePhotoDataUrl} alt="Selected reference photo preview" className="h-24 w-24 rounded-2xl border border-[var(--app-border)] object-cover" />
                    <button
                      type="button"
                      onClick={() => {
                        setReferencePhotoDataUrl(null);
                        setReferencePhotoError(null);
                        const input = document.getElementById("reference-photo") as HTMLInputElement | null;
                        if (input) input.value = "";
                      }}
                      className="ui-action-danger min-h-11 rounded-full border px-4 text-sm font-semibold"
                    >
                      Remove photo
                    </button>
                  </div>
                )}
              </div>
            </section>}

            {activeStep === 3 && (
              <section className="rounded-[1.375rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-4 sm:p-5">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-[var(--app-ink)] sm:text-2xl">Preferred staff</h2>
                    <p className="mt-1 text-sm text-[var(--app-ink-muted)]">Choose a specialist for each service, or leave the assignment to the salon team.</p>
                  </div>
                  <span className="text-xs font-medium text-[var(--app-ink-muted)]">Optional</span>
                </div>
                <div className="mt-4 space-y-4">
                  {selectedServices.map((service) => {
                    const eligibleStaff = staffForService(service, staff);
                    const preferredStaffId = servicePreferences[service.id] ?? "";
                    return (
                      <fieldset key={service.id} className="rounded-2xl border border-[var(--app-border)] p-3 sm:p-4">
                        <legend className="px-1 text-sm font-semibold text-[var(--app-ink)]">{service.name}</legend>
                        <p className="text-xs text-[var(--app-ink-muted)]">Select a preferred person for this service.</p>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                          <label className={`flex min-h-24 cursor-pointer items-center gap-3 rounded-2xl border p-3 transition focus-within:ring-2 focus-within:ring-[var(--app-accent)] ${
                            preferredStaffId
                              ? "border-[var(--app-border)] bg-[var(--app-surface)]"
                              : "border-[var(--app-accent)] bg-[var(--app-accent-soft)]"
                          }`}>
                            <input
                              type="radio"
                              name={`preferred-staff-${service.id}`}
                              value=""
                              checked={!preferredStaffId}
                              onChange={() => updatePreferredStaff(service.id, "")}
                              disabled={staffLoading}
                              className="sr-only"
                            />
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--app-surface)] text-[var(--app-accent)]">
                              <UserRound size={22} aria-hidden="true" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-semibold text-[var(--app-ink)]">No preference</span>
                              <span className="mt-1 block text-xs font-normal leading-relaxed text-[var(--app-ink-muted)]">Let the salon team assign a suitable specialist.</span>
                            </span>
                            <span aria-hidden="true" className={`h-5 w-5 shrink-0 rounded-full border ${preferredStaffId ? "border-[var(--app-border)]" : "border-[5px] border-[var(--app-accent)]"}`} />
                          </label>
                          {eligibleStaff.map((member) => {
                            const selected = preferredStaffId === member.id;
                            const roleLabel = member.staff_role_label ?? (member.account_role === "admin" ? "Manager / hairstylist" : "Specialist");
                            return (
                              <div
                                key={member.id}
                                className={`customer-staff-option relative rounded-2xl border p-3 transition focus-within:ring-2 focus-within:ring-[var(--app-accent)] ${
                                  selected
                                    ? "border-[var(--app-accent)] bg-[var(--app-accent-soft)]"
                                    : "border-[var(--app-border)] bg-[var(--app-surface)] hover:border-[var(--app-accent)]"
                                }`}
                              >
                                <label className="flex min-h-24 cursor-pointer items-center gap-3 pr-12">
                                  <input
                                    type="radio"
                                    name={`preferred-staff-${service.id}`}
                                    value={member.id}
                                    checked={selected}
                                    onChange={() => updatePreferredStaff(service.id, member.id)}
                                    disabled={staffLoading}
                                    aria-label={`Choose ${member.full_name} for ${service.name}`}
                                    className="sr-only"
                                  />
                                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--app-accent-soft)] font-display text-base font-semibold text-[var(--app-accent)]">
                                    {member.full_name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join("").toLocaleUpperCase()}
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-semibold text-[var(--app-ink)]">{member.full_name}</span>
                                    <span className="mt-0.5 block truncate text-xs text-[var(--app-ink-muted)]">{roleLabel}</span>
                                  </span>
                                  <span aria-hidden="true" className={`h-5 w-5 shrink-0 rounded-full border ${selected ? "border-[5px] border-[var(--app-accent)]" : "border-[var(--app-border)]"}`} />
                                </label>
                                <details className="customer-info-popover absolute right-3 top-3">
                                  <summary
                                    aria-label={`Specialties for ${member.full_name}`}
                                    title={`Specialties for ${member.full_name}`}
                                    className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink-muted)] hover:bg-[var(--app-accent-soft)] hover:text-[var(--app-accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--app-accent)]"
                                  >
                                    <CircleHelp size={18} aria-hidden="true" />
                                  </summary>
                                  <div className="customer-info-popover-panel">
                                    <p className="text-sm font-semibold">{member.full_name}</p>
                                    <p className="mt-1 text-xs text-[var(--app-ink-muted)]">{roleLabel}</p>
                                    <p className="mt-3 text-sm leading-relaxed">{staffSpecialtyDescription(member)}</p>
                                  </div>
                                </details>
                              </div>
                            );
                          })}
                        </div>
                        {eligibleStaff.length === 0 && (
                          <p className="mt-3 text-xs text-[var(--app-ink-muted)]">No specialist is listed for this service; the salon team will assign one.</p>
                        )}
                      </fieldset>
                    );
                  })}
                </div>
              </section>
            )}
          </div>

          {activeStep === 3 && (
            <section className="rounded-[1.375rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-4 sm:p-5" aria-labelledby="promo-code-heading">
              <h2 id="promo-code-heading" className="text-sm font-semibold text-[var(--app-ink)]">Promo code</h2>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <label htmlFor="promo-code-input" className="sr-only">Promo code</label>
                <input
                  id="promo-code-input"
                  type="text"
                  autoComplete="off"
                  disabled={promoCodeLoading}
                  value={promoCode}
                  onChange={(event) => {
                    const nextCode = event.target.value;
                    setPromoCode(nextCode);
                    setPromoCodeAutoApplyPending(Boolean(nextCode.trim()));
                    setPromoCodeQuote(null);
                    setPromoCodeSelectionKey(null);
                    setPromoCodeFeedback(null);
                  }}
                  placeholder="Enter code"
                  className="min-h-12 min-w-0 flex-1 rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] px-4 text-sm uppercase text-[var(--app-ink)] outline-none focus:border-[var(--app-accent)] focus-visible:ring-2 focus-visible:ring-[var(--app-accent)]"
                />
                {appliedPromotion ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPromoCode("");
                      setPromoCodeAutoApplyPending(false);
                      setPromoCodeQuote(null);
                      setPromoCodeSelectionKey(null);
                      setPromoCodeFeedback(null);
                    }}
                    className="min-h-12 rounded-full border border-[var(--app-border)] px-5 text-sm font-semibold text-[var(--app-ink)] hover:bg-[var(--app-accent-soft)]"
                  >
                    Remove
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void applyPromoCode()}
                    disabled={promoCodeLoading || !promoCode.trim()}
                    className="min-h-12 rounded-full bg-[var(--app-accent-strong)] px-5 text-sm font-semibold text-[var(--app-on-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {promoCodeLoading ? "Checking…" : "Apply"}
                  </button>
                )}
              </div>
              {promoCodeError && <p className="mt-2 text-sm text-[var(--app-danger)]" role="alert">{promoCodeError}</p>}
              {promoCodeMessage && <p className="mt-2 text-sm font-medium text-[var(--app-success)]" role="status">{promoCodeMessage}</p>}
              {appliedPromotion && (
                <p className="mt-3 text-xs text-[var(--app-ink-muted)]">
                  {appliedPromotion.promotionName} applied · Save {formatCurrency(appliedPromotion.discountAmount)}
                </p>
              )}
            </section>
          )}

          {activeStep === 3 && <aside className="customer-booking-summary">
            <section className="rounded-[1.375rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-4 sm:p-6">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--app-accent)]">Order summary</p>
              <p className="mt-2 text-base font-semibold text-[var(--app-ink)]">{arrivalType === "appointment" ? "Appointment" : "Walk-in"}</p>

              <p className="mt-3 text-sm text-[var(--app-ink-muted)]">
                Customer type: {customerType === "regular" ? "Regular" : customerType === "senior" ? "Senior Citizen" : "PWD"}
              </p>
              {customerType !== "regular" && (
                <p role="status" className="mt-2 rounded-lg border border-gold/30 bg-gold-light px-3 py-2 text-xs leading-relaxed text-ink/75">
                  This selection is self-reported and cannot be verified by the system. Staff must check a valid {customerType === "senior" ? "Senior Citizen" : "PWD"} ID in person.
                </p>
              )}

              <div className="mt-5 border-t border-mist pt-4" aria-live="polite" aria-label="Selected services and estimated total">
                <h2 className="text-sm font-semibold">Your selection</h2>
                {selectedServices.length === 0 ? (
                  <p className="mt-3 text-sm text-ink/55">Choose a service to see your visit total.</p>
                ) : (
                  <>
                    {selectedPackageId && <p className="mt-3 text-xs font-semibold text-sage-deep">{packages.find((packageItem) => packageItem.id === selectedPackageId)?.title} package</p>}
                    <ul className="mt-3 space-y-2">
                      {selectedServices.map((service) => {
                        const kind = colorChartKind(service);
                        const shade = serviceColorSelections[colorPreferenceKey(service.id)];
                        return (
                          <li key={service.id} className="flex items-start justify-between gap-3 text-xs">
                            <span className="min-w-0 text-ink/65">
                              <span className="block">{service.name}</span>
                              {service.duration_minutes !== null && service.duration_minutes > 0 && (
                                <span className="mt-0.5 block text-[10px] text-ink/50">Duration: {formatDuration(service.duration_minutes)}</span>
                              )}
                              {kind && (
                                <button
                                  type="button"
                                  onClick={() => setColorChartTarget({ serviceId: service.id, kind })}
                                  className="mt-1 text-left font-semibold text-sage-deep underline underline-offset-2"
                                >
                                  {shade ? `Shade: ${shade} · Change` : "Choose a color"}
                                </button>
                              )}
                            </span>
                            <span className="shrink-0 font-semibold text-ink">{selectedPackageId ? "Included" : formatServicePrice(service)}</span>
                          </li>
                        );
                      })}
                    </ul>
                    <div className="mt-4 space-y-2 border-t border-mist pt-3">
                      {appliedPromotion && (
                        <div className="flex justify-between gap-3 text-xs">
                          <span className="text-ink/65">{appliedPromotion.promotionName} discount</span>
                          <span className="font-semibold text-success">−{formatCurrency(appliedPromotion.discountAmount)}</span>
                        </div>
                      )}
                      {totalDuration !== null && <div className="flex justify-between gap-3 text-xs"><span className="text-ink/65">Estimated duration</span><span className="font-semibold">{formatDuration(totalDuration)}</span></div>}
                      <div className="flex justify-between gap-3 text-sm"><span className="font-semibold">{appliedPromotion ? "Final price" : selectedServices.some((service) => service.price_type === "starting") ? "Estimated starting total" : "Estimated total"}</span><span className="font-semibold text-sage-deep">{formatCurrency(appliedPromotion?.finalPrice ?? totalPrice)}</span></div>
                      {waitQuoteLoading && (
                        <p className="text-xs text-ink/60" role="status">Estimating wait…</p>
                      )}
                      {waitQuote?.minutes !== null && waitQuote && (
                        <div className="text-xs text-ink/70">
                          <p className="font-semibold">
                            Estimated wait: about {Math.ceil(waitQuote.minutes)} min
                          </p>
                        </div>
                      )}
                      {!waitQuoteLoading && waitQuoteUnavailable && (
                        <p className="text-xs text-ink/60">
                          {waitQuote?.reason === "no_eligible_staff"
                            ? "No staff are currently available for the selected services."
                            : "Wait estimate unavailable right now."}
                        </p>
                      )}
                    </div>
                  </>
                )}
                {arrivalType === "appointment" && appointmentDate && appointmentTime && (
                  <p className="mt-3 border-t border-mist pt-3 text-xs text-ink/65">
                    {new Date(`${appointmentDate}T${appointmentTime}`).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" })}
                  </p>
                )}
              </div>

              <div className="mt-5 rounded-xl border border-mist bg-porcelain/70 p-3">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    ref={privacyConsentRef}
                    type="checkbox"
                    checked={privacyConsent}
                    onChange={(event) => setPrivacyConsent(event.target.checked)}
                    className="mt-1 h-4 w-4 shrink-0 accent-sage-deep"
                  />
                  <span className="text-xs leading-relaxed text-ink/80">
                    I agree that the salon may use my information to manage my queue and visit, as described in the privacy notice.
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => setPrivacyNoticeOpen(true)}
                  className="ml-7 mt-1 min-h-8 text-xs font-semibold text-sage-deep underline underline-offset-2 hover:text-ink"
                >
                  Read privacy notice
                </button>
              </div>

              {!privacyConsent && <p className="mt-2 text-center text-xs text-ink/55">Agree to the privacy notice to continue.</p>}
            </section>
          </aside>}

        </form>

        <nav aria-label="Queue form navigation" className="booking-sticky-actions fixed inset-x-0 bottom-0 z-40 border-t border-[var(--app-border)] p-3 shadow-[0_-8px_24px_color-mix(in_srgb,var(--app-ink)_12%,transparent)]">
            <div className="mx-auto flex w-full max-w-6xl flex-col gap-3">
              {activeStep === 2 && (
                <div className="flex items-center justify-between gap-3 text-sm" aria-live="polite">
                  <span className="font-semibold text-[var(--app-ink)]">
                    {selectedServiceIds.length} {selectedServiceIds.length === 1 ? "service" : "services"} selected
                  </span>
                  <span className="font-semibold text-[var(--app-accent)]">{formatCurrency(appliedPromotion?.finalPrice ?? totalPrice)}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
              {activeStep > 0 ? (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    setErrorMessage(null);
                    setActiveStep((current) => Math.max(0, current - 1));
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="min-h-12 min-w-0 flex-1 rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] px-3 text-sm font-semibold text-[var(--app-ink)] transition hover:bg-[var(--app-accent-soft)] disabled:opacity-50 sm:min-w-32 sm:flex-none sm:px-5"
                >
                  Back
                </button>
              ) : <span aria-hidden="true" className="flex-1 sm:flex-1" />}
              {activeStep < JOIN_STEPS.length - 1 ? (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={advanceJoinStep}
                  className="dashboard-primary-action min-h-12 min-w-0 flex-1 rounded-full px-3 text-sm font-semibold disabled:opacity-50 sm:min-w-48 sm:flex-none sm:px-6"
                >
                  {activeStep === 0 ? "Continue to your details" : activeStep === 1 ? "Continue to services" : "Review & confirm"}
                </button>
              ) : (
                <button
                  type="submit"
                  form="booking"
                  disabled={isSubmitting || promoCodeLoading || servicesLoading || selectedServiceIds.length === 0 || !privacyConsent}
                  className="dashboard-primary-action min-h-12 min-w-0 flex-1 rounded-full px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40 sm:min-w-48 sm:flex-none sm:px-6"
                >
                  {isSubmitting ? "Working…" : arrivalType === "appointment" ? "Book appointment" : "Join queue"}
                </button>
              )}
              </div>
            </div>
          </nav>

        {colorChartTarget && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-3 backdrop-blur-sm sm:p-6"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setColorChartTarget(null);
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="color-chart-title"
              className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-mist bg-white text-ink shadow-2xl"
            >
              <header className="flex shrink-0 items-start justify-between gap-4 border-b border-mist px-5 py-4 sm:px-6">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-sage-deep">Color guide</p>
                  <h2 id="color-chart-title" className="mt-1 font-display text-2xl font-semibold">
                    {colorChartTarget.kind === "hair" ? "Hair color chart" : "Nail color chart"}
                  </h2>
                  <p className="mt-1 text-sm text-ink/60">
                    Choose a shade preference for {services.find((service) => service.id === colorChartTarget.serviceId)?.name ?? "this service"}.
                    Swatches are visual guides; final results may vary.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setColorChartTarget(null)}
                  aria-label="Close color chart"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink/60 transition hover:bg-porcelain hover:text-ink"
                >
                  <X size={19} aria-hidden="true" />
                </button>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
                {Array.from(new Set(
                  (colorChartTarget.kind === "hair" ? HAIR_COLOR_SHADES : NAIL_COLOR_SHADES)
                    .map((shade) => shade.group),
                )).map((group) => (
                  <fieldset key={group} className="mb-5 last:mb-0">
                    <legend className="mb-2 text-sm font-semibold text-ink">{group}</legend>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {(colorChartTarget.kind === "hair" ? HAIR_COLOR_SHADES : NAIL_COLOR_SHADES)
                        .filter((shade) => shade.group === group)
                        .map((shade) => {
                          const selectionKey = colorPreferenceKey(colorChartTarget.serviceId);
                          const selected = serviceColorSelections[selectionKey] === `${shade.code} · ${shade.name}`;
                          return (
                            <button
                              key={`${shade.code}-${shade.name}`}
                              type="button"
                              aria-label={`${shade.code}, ${shade.name}`}
                              aria-pressed={selected}
                              onClick={() => {
                                setServiceColorSelections((current) => ({
                                  ...current,
                                  [selectionKey]: `${shade.code} · ${shade.name}`,
                                }));
                                setColorChartTarget(null);
                              }}
                              className={`flex min-h-12 items-center gap-3 rounded-lg border px-3 py-2 text-left transition ${
                                selected ? "border-sage-deep bg-sage-light" : "border-mist hover:border-sage-deep/60 hover:bg-porcelain"
                              }`}
                            >
                              <span
                                className="h-7 w-7 shrink-0 rounded-full border border-black/15"
                                style={{ backgroundColor: shade.value }}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block text-xs font-bold">{shade.code}</span>
                                <span className="block text-xs text-ink/65">{shade.name}</span>
                              </span>
                              {selected && <span className="text-xs font-semibold text-sage-deep">Selected</span>}
                            </button>
                          );
                        })}
                    </div>
                  </fieldset>
                ))}
              </div>
              <footer className="flex shrink-0 flex-col-reverse gap-2 border-t border-mist px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <button
                  type="button"
                  onClick={() => {
                    const selectionKey = colorPreferenceKey(colorChartTarget.serviceId);
                    setServiceColorSelections((current) => Object.fromEntries(
                      Object.entries(current).filter(([key]) => key !== selectionKey),
                    ));
                    setColorChartTarget(null);
                  }}
                  className="min-h-11 rounded-lg border border-mist px-4 text-sm font-semibold text-ink/75 transition hover:bg-porcelain"
                >
                  No preference
                </button>
                <button
                  type="button"
                  onClick={() => setColorChartTarget(null)}
                  className="min-h-11 rounded-lg bg-sage-deep px-5 text-sm font-semibold text-white transition hover:bg-clay"
                >
                  Done
                </button>
              </footer>
            </section>
          </div>
        )}

        {privacyNoticeOpen && (
          <div
            className="themed-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 backdrop-blur-sm sm:p-6"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setPrivacyNoticeOpen(false);
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="privacy-notice-title"
              ref={privacyDialogRef}
              className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] shadow-xl"
            >
              <header className="shrink-0 border-b border-[var(--app-border)] px-5 py-4 sm:px-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--app-accent)]">Data Privacy Act of 2012 · RA 10173</p>
                    <h2 id="privacy-notice-title" className="mt-1 font-display text-2xl font-semibold">Your privacy</h2>
                    <p className="mt-1 text-sm leading-relaxed text-[var(--app-ink-muted)]">Please review how we use your information to manage your visit.</p>
                  </div>
                  <button type="button" onClick={() => setPrivacyNoticeOpen(false)} aria-label="Close privacy notice" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--app-ink-muted)] transition hover:bg-[var(--app-accent-soft)] hover:text-[var(--app-ink)]">
                    <X size={19} aria-hidden="true" />
                  </button>
                </div>
              </header>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
                <p className="text-sm leading-relaxed text-[var(--app-ink-muted)]">
                  Lyn &amp; Co Salon and Spa collects and uses personal information in accordance with the Data Privacy Act of 2012 (Republic Act No. 10173) and its implementing rules.
                </p>
                <dl className="divide-y divide-[var(--app-border)]">
                  <div className="grid gap-1 py-3 sm:grid-cols-[9rem_1fr] sm:gap-4">
                    <dt className="text-sm font-semibold">What we collect</dt>
                    <dd className="text-sm leading-relaxed text-[var(--app-ink-muted)]">Your name, contact number if provided, selected services, visit or appointment details, queue status, and any optional note you submit. Non-kiosk bookings also use a random token stored in this browser; the server stores only its hash to suggest possible repeat-customer matches. If you log in, we may also use your saved customer account details.</dd>
                  </div>
                  <div className="grid gap-1 py-3 sm:grid-cols-[9rem_1fr] sm:gap-4">
                    <dt className="text-sm font-semibold">How we use it</dt>
                    <dd className="text-sm leading-relaxed text-[var(--app-ink-muted)]">To create and manage your queue or appointment, coordinate your requested salon services, provide wait updates, and maintain necessary service and transaction records. Matching names and browser tokens with different phone numbers may be flagged for staff review; they are not automatically treated as the same person.</dd>
                  </div>
                  <div className="grid gap-1 py-3 sm:grid-cols-[9rem_1fr] sm:gap-4">
                    <dt className="text-sm font-semibold">Who sees it</dt>
                    <dd className="text-sm leading-relaxed text-[var(--app-ink-muted)]">Authorized salon staff who need it to provide your visit, and service providers that host or support the booking system. We do not sell your personal information.</dd>
                  </div>
                  <div className="grid gap-1 py-3 sm:grid-cols-[9rem_1fr] sm:gap-4">
                    <dt className="text-sm font-semibold">Storage &amp; retention</dt>
                    <dd className="text-sm leading-relaxed text-[var(--app-ink-muted)]">We use reasonable safeguards and keep information only as needed to manage the visit and meet applicable record-keeping requirements.</dd>
                  </div>
                  <div className="grid gap-1 py-3 sm:grid-cols-[9rem_1fr] sm:gap-4">
                    <dt className="text-sm font-semibold">Your rights</dt>
                    <dd className="text-sm leading-relaxed text-[var(--app-ink-muted)]">You may ask salon staff to access, correct, or request deletion of your information, or withdraw consent for future processing. Some records may need to be retained where required by law.</dd>
                  </div>
                </dl>

                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--app-border)] bg-[var(--app-accent-soft)] p-3.5">
                  <input
                    type="checkbox"
                    checked={marketingConsent}
                    onChange={(event) => setMarketingConsent(event.target.checked)}
                    className="mt-1 h-4 w-4 shrink-0 accent-[var(--app-accent)]"
                  />
                  <span>
                    <span className="block text-sm font-semibold leading-relaxed">Send me promotions and package offers by text message.</span>
                    <span className="mt-1 block text-xs text-[var(--app-ink-muted)]">Optional.{!authLoading && (customerUser ? " You can change this preference in your account." : " Log in or create an account with this number to change your preference.")}</span>
                  </span>
                </label>
              </div>

              <footer className="flex shrink-0 flex-col-reverse gap-2 border-t border-[var(--app-border)] px-5 py-4 sm:flex-row sm:justify-end sm:px-6">
                <button
                  type="button"
                  onClick={() => setPrivacyNoticeOpen(false)}
                  className="min-h-11 rounded-lg bg-[var(--app-button)] px-5 text-sm font-semibold text-[var(--app-button-text)] transition hover:bg-[var(--app-button-hover)]"
                >
                  Close
                </button>
              </footer>
            </section>
          </div>
        )}

      </main>
      <CustomerSalonMap />
    </div>
  );
}
