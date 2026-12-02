import { useEffect, useRef, useState, type TouchEvent } from "react";
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Mail, MapPin, Phone, Scissors, Sparkles, TicketCheck, UserRound } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { PortalAccountMenu } from "@/shared/components/PortalAccountMenu";
import { SalonLogoImage } from "@/shared/components/SalonLogoImage";
import { DEFAULT_SALON_LOGO_SRC, useSalonBranding } from "@/shared/context/SalonBrandingContext";
import { useAuth } from "@/shared/context/useAuth";
import { apiRequest } from "@/shared/lib/apiClient";
import { fetchPublicPackages, fetchPublicPromotions, getCatalogServiceDescription, type CatalogPackage, type CatalogService, type PublicPromotion } from "../services/joinQueueService";

interface PublicSalonInfo {
  salonName: string;
  contactNumber: string;
  address: string;
}

const SERVICE_IMAGE_URLS = {
  hair: "https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?auto=format&fit=crop&w=800&q=80",
  nails: "https://images.unsplash.com/photo-1604654894610-df63bc536371?auto=format&fit=crop&w=800&q=80",
  feet: "https://images.unsplash.com/photo-1519014816548-bf5fe059798b?auto=format&fit=crop&w=800&q=80",
  beauty: "https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?auto=format&fit=crop&w=800&q=80",
};
const OFFER_FALLBACK_IMAGES = [
  SERVICE_IMAGE_URLS.hair,
  SERVICE_IMAGE_URLS.nails,
  SERVICE_IMAGE_URLS.feet,
  SERVICE_IMAGE_URLS.beauty,
];

function getServiceImage(service: CatalogService) {
  if (service.image_data_url) return service.image_data_url;
  const serviceDetails = `${service.name} ${service.category ?? ""}`.toLowerCase();
  if (/foot|pedicure/.test(serviceDetails)) return SERVICE_IMAGE_URLS.feet;
  if (/nail|manicure|mani/.test(serviceDetails)) return SERVICE_IMAGE_URLS.nails;
  if (/makeup|make up|brow|lash/.test(serviceDetails)) return SERVICE_IMAGE_URLS.beauty;
  return SERVICE_IMAGE_URLS.hair;
}

function getOfferFallbackImage(index: number) {
  return OFFER_FALLBACK_IMAGES[index % OFFER_FALLBACK_IMAGES.length];
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);
}

export function CustomerLandingPage() {
  const { logoDataUrl, bannerDataUrl } = useSalonBranding();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const customerUser = user?.user_metadata?.account_role === "customer" ? user : null;
  const [services, setServices] = useState<CatalogService[]>([]);
  const [popularServiceIds, setPopularServiceIds] = useState<string[]>([]);
  const [servicesLoading, setServicesLoading] = useState(true);
  const [servicesError, setServicesError] = useState<string | null>(null);
  const [promotions, setPromotions] = useState<PublicPromotion[]>([]);
  const [promotionsLoading, setPromotionsLoading] = useState(true);
  const [promotionsError, setPromotionsError] = useState<string | null>(null);
  const [packages, setPackages] = useState<CatalogPackage[]>([]);
  const [packagesLoading, setPackagesLoading] = useState(true);
  const [packagesError, setPackagesError] = useState<string | null>(null);
  const [currentHeroSlideIndex, setCurrentHeroSlideIndex] = useState(0);
  const [salonInfo, setSalonInfo] = useState<PublicSalonInfo | null>(null);
  const [salonInfoError, setSalonInfoError] = useState<string | null>(null);
  const heroTouchStartX = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ services: CatalogService[]; popularServiceIds?: string[] }>("/api/catalog/services?includePopularity=true")
      .then(({ services: catalogServices, popularServiceIds: pickedIds = [] }) => {
        if (active) {
          setServices(catalogServices);
          setPopularServiceIds(pickedIds);
        }
      })
      .catch((error: unknown) => {
        console.error("Landing page service load failed:", error);
        if (active) setServicesError(error instanceof Error ? error.message : "Unable to load salon services.");
      })
      .finally(() => {
        if (active) setServicesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetchPublicPromotions()
      .then(({ promotions: activePromotions }) => {
        if (active) {
          setPromotions(activePromotions);
          setCurrentHeroSlideIndex(0);
        }
      })
      .catch((error: unknown) => {
        console.error("Landing page promotion load failed:", error);
        if (active) setPromotionsError(error instanceof Error ? error.message : "Unable to load current promotions.");
      })
      .finally(() => {
        if (active) setPromotionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetchPublicPackages()
      .then((catalogPackages) => {
        if (active) {
          setPackages(catalogPackages);
          setCurrentHeroSlideIndex(0);
        }
      })
      .catch((error: unknown) => {
        console.error("Landing page package load failed:", error);
        if (active) setPackagesError(error instanceof Error ? error.message : "Unable to load salon packages.");
      })
      .finally(() => {
        if (active) setPackagesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest<{ salon: PublicSalonInfo }>("/api/catalog/salon-info")
      .then(({ salon }) => {
        if (active) setSalonInfo(salon);
      })
      .catch((error: unknown) => {
        console.error("Landing page salon contact load failed:", error);
        if (active) setSalonInfoError(error instanceof Error ? error.message : "Unable to load salon contact information.");
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSignOut() {
    await logout();
    navigate("/");
  }
  const topPickedServices = popularServiceIds
    .map((serviceId) => services.find((service) => service.id === serviceId))
    .filter((service): service is CatalogService => Boolean(service))
    .slice(0, 3);
  const highlightedServices = topPickedServices.length > 0 ? topPickedServices : services.slice(0, 3);
  const heroSlides = [
    {
      id: "salon-brand-banner",
      kind: "branding" as const,
      title: "Lyn & Co Salon and Spa",
      description: "Beauty, care, and time for you.",
      imageUrl: bannerDataUrl || "/salon-login-illustration.svg",
    },
    ...promotions.map((promotion, index) => ({
      id: promotion.id,
      kind: "promotion" as const,
      title: promotion.title,
      description: promotion.description,
      imageUrl: promotion.image_data_url || getOfferFallbackImage(index),
      promotion,
    })),
    ...packages.map((packageItem, index) => ({
      id: packageItem.id,
      kind: "package" as const,
      title: packageItem.title,
      description: packageItem.description,
      imageUrl: packageItem.image_data_url || getOfferFallbackImage(promotions.length + index),
      packageItem,
    })),
  ];
  const heroSlideCount = heroSlides.length;
  useEffect(() => {
    setCurrentHeroSlideIndex((index) => Math.min(index, Math.max(heroSlideCount - 1, 0)));
    if (heroSlideCount < 2) return;

    const timer = window.setInterval(() => {
      setCurrentHeroSlideIndex((index) => (index + 1) % heroSlideCount);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [heroSlideCount]);

  const activeHeroSlide = heroSlides[currentHeroSlideIndex] ?? heroSlides[0] ?? null;

  function moveHeroSlide(direction: -1 | 1) {
    if (heroSlides.length < 2) return;
    setCurrentHeroSlideIndex((index) => (index + direction + heroSlides.length) % heroSlides.length);
  }

  function handleTouchStart(event: TouchEvent<HTMLElement>, touchStartX: typeof heroTouchStartX) {
    touchStartX.current = event.changedTouches[0]?.clientX ?? null;
  }

  function handleTouchEnd(
    event: TouchEvent<HTMLElement>,
    touchStartX: typeof heroTouchStartX,
    move: (direction: -1 | 1) => void,
  ) {
    const startX = touchStartX.current;
    touchStartX.current = null;
    if (startX === null) return;
    const endX = event.changedTouches[0]?.clientX;
    if (endX === undefined) return;
    const distance = endX - startX;
    if (Math.abs(distance) > 48) {
      move(distance < 0 ? 1 : -1);
    }
  }

  function renderServiceCard(service: CatalogService) {
    return (
    <article key={service.id} className="customer-home-service-card rounded-[1.375rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-5 shadow-sm sm:p-6">
      <div className="relative -mx-5 -mt-5 mb-4 flex h-40 items-center justify-center overflow-hidden rounded-t-[1.375rem] bg-gradient-to-br from-[var(--app-surface-soft)] to-[var(--app-accent-soft)] sm:-mx-6 sm:-mt-6">
        <Sparkles size={30} className="text-[var(--app-accent)]" aria-hidden="true" />
        <img
          src={getServiceImage(service)}
          alt={`${service.name} service`}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
          onError={(event) => { event.currentTarget.hidden = true; }}
        />
      </div>
      <h3 className="mt-4 text-base font-semibold text-[var(--app-ink)]">{service.name}</h3>
      <p className="mt-2 text-sm font-semibold text-[var(--app-accent)]">
        {service.price_type === "starting" ? "Starting at " : ""}{formatCurrency(Number(service.price))}
      </p>
      <p className="mt-2 text-sm leading-relaxed text-[var(--app-ink-muted)]">{getCatalogServiceDescription(service)}</p>
    </article>
    );
  }

  return (
    <div className="customer-gradient-page min-h-screen text-[var(--app-ink)]">
      <header className="sticky top-0 z-30 border-b border-[var(--app-border)] bg-[var(--app-surface)]/90 backdrop-blur-md">
        <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <Link to="/" aria-label="Lyn & Co Salon and Spa home" className="flex min-w-0 items-center">
            <SalonLogoImage
              src={logoDataUrl || DEFAULT_SALON_LOGO_SRC}
              alt="Lyn & Co Salon and Spa"
              className="h-9 w-36 object-contain object-left sm:h-10 sm:w-44"
            />
          </Link>
          <nav aria-label="Main navigation" className="flex shrink-0 items-center gap-1">
            <a href="#services" className="hidden min-h-10 items-center rounded-lg px-3 text-sm font-medium text-[var(--app-ink-muted)] hover:bg-[var(--app-surface-soft)] sm:inline-flex">Services</a>
            {customerUser ? (
              <PortalAccountMenu
                fullName={String(customerUser.user_metadata.full_name ?? customerUser.email?.split("@")[0] ?? "Customer")}
                identifier={customerUser.email ?? "Customer account"}
                roleLabel="Customer"
                isActive
                accountHref="/customer-account"
                onSignOut={handleSignOut}
              />
            ) : (
              <Link
                to="/customer-account"
                aria-label="Customer registration or log in"
                className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-[var(--app-accent)] hover:bg-[var(--app-surface-soft)] sm:px-3"
              >
                <UserRound size={18} aria-hidden="true" />
                <span className="hidden sm:inline">Log in</span>
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section
          aria-label="Salon welcome and offers"
          aria-roledescription={heroSlides.length > 1 ? "carousel" : undefined}
          className="relative isolate overflow-hidden border-b border-[var(--app-border)] bg-[var(--app-surface-soft)]"
        >
          <img
            src={activeHeroSlide?.imageUrl || bannerDataUrl || "/salon-login-illustration.svg"}
            alt=""
            aria-hidden="true"
            className="theme-aware-image absolute inset-0 h-full w-full object-cover"
          />
          <div
            className={`absolute inset-0 ${
              activeHeroSlide?.kind === "branding"
                ? "bg-gradient-to-r from-[var(--app-canvas)]/85 via-[var(--app-canvas)]/55 to-[var(--app-canvas)]/25"
                : "bg-gradient-to-r from-[var(--app-canvas)] via-[var(--app-canvas)]/90 to-[var(--app-canvas)]/55"
            }`}
            aria-hidden="true"
          />
          <div className="relative mx-auto flex min-h-[30rem] max-w-7xl items-center px-18 pb-20 pt-10 sm:px-20 sm:pb-20 sm:pt-12 lg:min-h-[36rem] lg:px-24">
            <div
              className="w-full max-w-3xl touch-pan-y"
              onTouchStart={(event) => handleTouchStart(event, heroTouchStartX)}
              onTouchEnd={(event) => handleTouchEnd(event, heroTouchStartX, moveHeroSlide)}
              onTouchCancel={() => { heroTouchStartX.current = null; }}
            >
              {activeHeroSlide?.kind === "promotion" ? (
                <>
                  <p className="inline-flex items-center gap-2 rounded-full border border-[var(--app-border)] bg-[var(--app-surface)]/90 px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-[var(--app-accent)]">
                    <Sparkles size={14} aria-hidden="true" />
                    Current promotion
                  </p>
                  <p className="mt-5 text-sm font-semibold text-[var(--app-accent)] sm:text-base">
                    {activeHeroSlide.promotion.discount_type === "percent"
                      ? `${Number(activeHeroSlide.promotion.discount_value)}% off`
                      : `${formatCurrency(Number(activeHeroSlide.promotion.discount_value))} off`}
                  </p>
                  <h1 className="mt-2 max-w-2xl font-display text-4xl font-semibold leading-tight text-[var(--app-ink)] sm:text-5xl lg:text-6xl">
                    {activeHeroSlide.title}
                  </h1>
                  {activeHeroSlide.description && (
                    <p className="mt-4 max-w-xl text-base leading-relaxed text-[var(--app-ink-muted)] sm:text-lg">
                      {activeHeroSlide.description}
                    </p>
                  )}
                  <p className="mt-3 text-sm text-[var(--app-ink-muted)]">
                    {activeHeroSlide.promotion.promo_code && (
                      <>Use code <span className="font-bold tracking-wide text-[var(--app-ink)]">{activeHeroSlide.promotion.promo_code}</span> · </>
                    )}
                    Ends {new Date(activeHeroSlide.promotion.ends_at).toLocaleDateString()}
                  </p>
                  <Link
                    to={activeHeroSlide.promotion.promo_code
                      ? `/join-queue?promo=${encodeURIComponent(activeHeroSlide.promotion.promo_code)}`
                      : "/join-queue"}
                    className="dashboard-primary-action mt-7 inline-flex min-h-12 items-center rounded-full px-6 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                  >
                    {activeHeroSlide.promotion.promo_code ? "Use promotion" : "Join the queue"}
                  </Link>
                </>
              ) : activeHeroSlide?.kind === "package" ? (
                <>
                  <p className="inline-flex items-center gap-2 rounded-full border border-[var(--app-border)] bg-[var(--app-surface)]/90 px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-[var(--app-accent)]">
                    <Sparkles size={14} aria-hidden="true" />
                    Salon package
                  </p>
                  <h1 className="mt-5 max-w-2xl font-display text-4xl font-semibold leading-tight text-[var(--app-ink)] sm:text-5xl lg:text-6xl">
                    {activeHeroSlide.title}
                  </h1>
                  {activeHeroSlide.description && (
                    <p className="mt-4 max-w-xl text-base leading-relaxed text-[var(--app-ink-muted)] sm:text-lg">
                      {activeHeroSlide.description}
                    </p>
                  )}
                  <p className="mt-4 text-base font-semibold text-[var(--app-accent)]">
                    Package price {formatCurrency(Number(activeHeroSlide.packageItem.price))}
                  </p>
                  <p className="mt-1 text-sm text-[var(--app-ink-muted)]">
                    Includes {activeHeroSlide.packageItem.service_package_items.map((item) => item.services?.name).filter((name): name is string => Boolean(name)).join(", ") || "selected salon services"}
                  </p>
                  <Link
                    to={`/join-queue?package=${encodeURIComponent(activeHeroSlide.packageItem.id)}`}
                    className="dashboard-primary-action mt-6 inline-flex min-h-12 items-center rounded-full px-6 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                  >
                    Choose this package
                  </Link>
                </>
              ) : (
                <>
                  <p className="inline-flex items-center gap-2 rounded-full border border-[var(--app-border)] bg-[var(--app-surface)]/85 px-3 py-1.5 text-xs font-semibold text-[var(--app-accent)]">
                    <Sparkles size={14} aria-hidden="true" />
                    Beauty, care, and time for you
                  </p>
                  <h1 className="mt-5 max-w-2xl font-display text-4xl font-semibold leading-tight text-[var(--app-ink)] sm:text-5xl lg:text-6xl">
                    A little time for yourself goes a long way.
                  </h1>
                  <div className="mt-7 flex flex-wrap gap-3">
                    <Link
                      to="/join-queue"
                      className="dashboard-primary-action inline-flex min-h-12 items-center rounded-full px-6 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                    >
                      Join the queue
                    </Link>
                    <Link
                      to="/customer-signup"
                      className="inline-flex min-h-12 items-center rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] px-6 text-sm font-semibold text-[var(--app-ink)] transition hover:bg-[var(--app-surface-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                    >
                      Create an account
                    </Link>
                  </div>
                </>
              )}

              {(promotionsError || packagesError) && (
                <p role="status" className="mt-4 text-sm text-[var(--app-ink-muted)]">
                  {promotionsError && packagesError
                    ? "Promotions and packages are temporarily unavailable."
                    : promotionsError
                      ? "Promotions are temporarily unavailable."
                      : "Salon packages are temporarily unavailable."}
                </p>
              )}
              {promotions.length === 0 && packages.length === 0 && (promotionsLoading || packagesLoading) && (
                <p role="status" className="mt-4 text-sm text-[var(--app-ink-muted)]">Loading current offers…</p>
              )}

              {heroSlides.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => moveHeroSlide(-1)}
                    aria-label="Previous banner slide"
                    className="absolute left-1 top-1/2 z-20 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--app-border)] bg-[var(--app-surface)]/90 text-[var(--app-ink)] shadow-sm transition hover:bg-[var(--app-surface-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] sm:left-2 lg:left-4"
                  >
                    <ChevronLeft size={20} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveHeroSlide(1)}
                    aria-label="Next banner slide"
                    className="absolute right-1 top-1/2 z-20 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--app-border)] bg-[var(--app-surface)]/90 text-[var(--app-ink)] shadow-sm transition hover:bg-[var(--app-surface-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] sm:right-2 lg:right-4"
                  >
                    <ChevronRight size={20} aria-hidden="true" />
                  </button>
                  <div className="absolute bottom-2 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1" role="group" aria-label="Choose a banner slide">
                    {heroSlides.map((slide, index) => (
                      <button
                        key={`${slide.kind}-${slide.id}`}
                        type="button"
                        onClick={() => setCurrentHeroSlideIndex(index)}
                        aria-label={`Show ${slide.kind} ${index + 1}: ${slide.title}`}
                        aria-current={index === currentHeroSlideIndex ? "true" : undefined}
                        className="flex h-10 w-8 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--app-accent)]"
                      >
                        <span className={`block h-2.5 rounded-full transition-all ${index === currentHeroSlideIndex ? "w-6 bg-[var(--app-accent)]" : "w-2.5 bg-[var(--app-ink)]/40 hover:bg-[var(--app-ink)]/70"}`} />
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </section>

        <section aria-labelledby="customer-guide-title" className="border-b border-[var(--app-border)] bg-[var(--app-surface-soft)]">
          <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-[var(--app-accent)]">Your visit, made simple</p>
              <h2 id="customer-guide-title" className="mt-2 font-display text-3xl font-semibold text-[var(--app-ink)]">How to use the customer portal</h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--app-ink-muted)]">Follow these steps to join the salon queue and keep track of your visit.</p>
            </div>
            <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { title: "Choose your visit", description: "Start a walk-in visit or choose an available appointment time.", Icon: CalendarDays },
                { title: "Select services", description: "Pick the services or package you want, then add your visit details.", Icon: Scissors },
                { title: "Confirm your ticket", description: "Review your choices and keep the queue ticket shown after joining.", Icon: CheckCircle2 },
                { title: "Track your progress", description: "Open your ticket status to see queue updates and service progress.", Icon: TicketCheck },
              ].map(({ title, description, Icon }, index) => (
                <li key={title} className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 shadow-sm sm:p-5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--app-accent-soft)] text-[var(--app-accent)]">
                      <Icon size={20} aria-hidden="true" />
                    </span>
                    <span className="text-xs font-bold uppercase tracking-wide text-[var(--app-ink-muted)]">Step {index + 1}</span>
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-[var(--app-ink)]">{title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--app-ink-muted)]">{description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="services" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-[var(--app-accent)]">Explore Lyn &amp; Co</p>
              <h2 className="mt-2 font-display text-3xl font-semibold text-[var(--app-ink)] sm:text-4xl">Our services</h2>
            </div>
          </div>
          {servicesError ? (
            <p role="status" className="mt-6 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 text-sm text-[var(--app-ink-muted)]">
              Services are temporarily unavailable.
            </p>
          ) : servicesLoading ? (
            <div role="status" aria-label="Loading available services" className="mt-6 grid animate-pulse gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} aria-hidden="true" className="min-h-56 rounded-[1.375rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-5 sm:p-6">
                  <div className="h-11 w-11 rounded-2xl bg-[var(--app-surface-soft)]" />
                  <div className="mt-4 h-4 w-2/3 rounded bg-[var(--app-surface-soft)]" />
                  <div className="mt-3 h-3 w-1/3 rounded bg-[var(--app-surface-soft)]" />
                  <div className="mt-8 h-9 w-28 rounded-full bg-[var(--app-surface-soft)]" />
                </div>
              ))}
            </div>
          ) : services.length > 0 ? (
            <>
              <div className="mt-7">
                <h3 className="font-display text-xl font-semibold text-[var(--app-ink)]">
                  {topPickedServices.length > 0 ? "Top picked services" : "Service highlights"}
                </h3>
                <p className="mt-1 text-sm text-[var(--app-ink-muted)]">
                  {topPickedServices.length > 0 ? "Most chosen in customer visits." : "A few services to explore first."}
                </p>
                <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {highlightedServices.map(renderServiceCard)}
                  <Link
                    to="/join-queue"
                    className="customer-home-service-card flex min-h-56 flex-col items-start justify-between rounded-[1.375rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-5 text-left shadow-sm transition hover:border-[var(--app-accent)] hover:bg-[var(--app-surface-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] sm:p-6"
                    aria-label="Browse all services"
                  >
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--app-accent-soft)] font-display text-xl font-bold text-[var(--app-accent)]">
                      All
                    </span>
                    <span>
                      <span className="block text-base font-semibold text-[var(--app-ink)]">All services</span>
                      <span className="mt-1 block text-sm text-[var(--app-ink-muted)]">Browse and select every service</span>
                    </span>
                  </Link>
                </div>
              </div>
            </>
          ) : (
            <p role="status" className="mt-6 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 text-sm text-[var(--app-ink-muted)]">
              No services are currently listed.
            </p>
          )}
        </section>

      </main>
      <footer className="border-t border-[var(--app-border)] bg-[var(--app-surface)] px-4 py-8 text-[var(--app-ink)] sm:py-10">
        <div className="mx-auto grid max-w-7xl gap-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="flex items-start gap-3">
            {logoDataUrl && <SalonLogoImage src={logoDataUrl} alt="" className="h-11 w-11 shrink-0 rounded-xl object-contain" />}
            <div>
              <h2 className="font-display text-lg font-semibold">About {salonInfo?.salonName || "Lyn & Co Salon and Spa"}</h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--app-ink-muted)]">
                A welcoming place for beauty and self-care. Browse our services, learn what each visit includes, and join the queue when you’re ready.
              </p>
              <address className="mt-4 grid gap-2 text-sm not-italic text-[var(--app-ink-muted)]">
                {salonInfoError ? (
                  <p role="status">Salon contact information is temporarily unavailable.</p>
                ) : salonInfo ? (
                  <>
                    {salonInfo.address && (
                      <p className="flex items-start gap-2">
                        <MapPin size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span>{salonInfo.address}</span>
                      </p>
                    )}
                    {salonInfo.contactNumber && (
                      <a href={`tel:${salonInfo.contactNumber.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-10 items-center gap-2 font-medium hover:text-[var(--app-ink)]">
                        <Phone size={17} aria-hidden="true" />
                        {salonInfo.contactNumber}
                      </a>
                    )}
                    {!salonInfo.address && !salonInfo.contactNumber && (
                      <p>Address and contact number have not been added in salon settings yet.</p>
                    )}
                  </>
                ) : (
                  <p>Loading salon contact information…</p>
                )}
              </address>
            </div>
          </div>
          <nav aria-label="Footer navigation" className="flex flex-wrap gap-2 sm:justify-end">
            <a href="#services" className="inline-flex min-h-11 items-center rounded-full border border-[var(--app-border)] px-4 text-sm font-medium hover:bg-[var(--app-surface-soft)]">Services</a>
            <a href="https://www.facebook.com/p/Lyn-Co-Salon-And-Spa-V-Mapa-Branch-100064214076512/" target="_blank" rel="noopener noreferrer" aria-label="Visit Lyn & Co Salon and Spa on Facebook" title="Facebook" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[var(--app-border)] text-lg font-bold text-[var(--app-ink)] hover:bg-[var(--app-surface-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]">
              <span aria-hidden="true">f</span>
            </a>
            <a href="mailto:agbayanimaryrose0222@gmail.com" aria-label="Email Lyn & Co at agbayanimaryrose0222@gmail.com" title="Email" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[var(--app-border)] text-[var(--app-ink)] hover:bg-[var(--app-surface-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]">
              <Mail size={18} aria-hidden="true" />
            </a>
          </nav>
          <p className="text-xs text-[var(--app-ink-muted)] sm:col-span-2">{salonInfo?.salonName || "Lyn & Co Salon and Spa"}</p>
        </div>
      </footer>
    </div>
  );
}
