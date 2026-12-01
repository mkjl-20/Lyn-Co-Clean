import { lazy, Suspense, useEffect, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { useParams } from "react-router-dom";
import { apiRequest } from "@/shared/lib/apiClient";
import { AdminSettingsPage } from "../../settings/pages/AdminSettingsPage";
import { StatusBadge } from "@/shared/components/StatusBadge";
import { DashboardSkeletonGrid } from "@/shared/components/DashboardSkeletonGrid";

const AdminBusinessModules = lazy(async () => {
  const module = await import("./AdminBusinessModules");
  return { default: module.AdminBusinessModules };
});

interface ServiceRow {
  id: string;
  category: string | null;
  name: string;
  description: string | null;
  image_data_url: string | null;
  process_steps: ServiceProcessStep[];
  price: number;
  price_type: "fixed" | "starting";
  duration_minutes: number | null;
  is_visible: boolean;
  is_available: boolean;
}

interface ServiceProcessStep {
  title: string;
  description: string;
  image_data_url: string | null;
}

interface NewServiceForm {
  name: string;
  category: string;
  price: string;
  duration_minutes: string;
  description: string;
  image_data_url: string | null;
  process_steps: ServiceProcessStep[];
}

const MAX_SERVICE_IMAGE_DATA_URL_LENGTH = 700_000;

function emptyServiceForm(): NewServiceForm {
  return {
    name: "",
    category: "",
    price: "0",
    duration_minutes: "30",
    description: "",
    image_data_url: null,
    process_steps: [],
  };
}

async function prepareServiceImage(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Choose a JPG, PNG, or WebP image.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Choose an image smaller than 5 MB.");
  }

  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image preview is unavailable in this browser.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.72, 0.62, 0.52, 0.42]) {
      const imageDataUrl = canvas.toDataURL("image/webp", quality);
      if (imageDataUrl.length <= MAX_SERVICE_IMAGE_DATA_URL_LENGTH) return imageDataUrl;
    }
    throw new Error("This image could not be compressed enough. Choose a smaller or simpler image.");
  } finally {
    bitmap.close();
  }
}

function validateServiceDetails(description: string, processSteps: ServiceProcessStep[]) {
  if (description.length > 500) return "Service descriptions must be 500 characters or fewer.";
  if (processSteps.length > 8) return "Add no more than eight process steps.";
  if (processSteps.some((step) =>
    !step.title.trim() || step.title.length > 80 || !step.description.trim() || step.description.length > 300
  )) {
    return "Each process step needs a title and description within the displayed limits.";
  }
  return null;
}

function removeDuplicateServices(services: ServiceRow[]): ServiceRow[] {
  const seen = new Set<string>();
  return services.filter((service) => {
    const key = `${service.name.trim().toLocaleLowerCase()}::${(service.category ?? "Other").trim().toLocaleLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const MODULES: Record<string, { title: string; areas: string[] }> = {
  "service-catalog": { title: "Service Catalog Management", areas: ["Services", "Pricing", "Customer visibility"] },
  "customer-tagging": { title: "VIP & Customer Tagging", areas: ["VIP list", "Customer tags", "Tagging rules"] },
  "promotions-events": { title: "Promotions", areas: ["Create promotions", "Set discount rules", "Schedule active dates"] },
  "pos-transactions": { title: "POS Checkout", areas: ["Completed-ticket checkout"] },
  "settings-branding": { title: "Settings & Branding", areas: ["Salon information", "Logo, theme & queue QR code", "Business hours and alerts"] },
  "forecasting": { title: "Forecasting & Predictive Analytics", areas: ["Peak-hour and seasonal forecasts", "Staffing recommendations", "Forecast accuracy and model data"] },
  "reports": { title: "Reports", areas: ["Queue reports", "Revenue reports", "Staff reports"] },
  "audit-logs": { title: "Audit Logs", areas: ["Administrative activity", "Payments", "Backup events"] },
  "backup-restore": { title: "Backup & Restore", areas: ["Export admin data", "Backup history", "Restore data"] },
};

function isBusinessModule(
  module: string | undefined
): module is "customer-tagging" | "promotions-events" | "pos-transactions" | "reports" | "backup-restore" | "audit-logs" {
  return module === "customer-tagging"
    || module === "promotions-events"
    || module === "pos-transactions"
    || module === "reports"
    || module === "backup-restore"
    || module === "audit-logs";
}

export function AdminModulePage() {
  const { module } = useParams();
  const [serviceCatalogTab, setServiceCatalogTab] = useState<"services" | "packages">("services");
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [servicesLoaded, setServicesLoaded] = useState(false);
  const [servicesError, setServicesError] = useState<string | null>(null);
  const [serviceSearch, setServiceSearch] = useState("");
  const [serviceCategory, setServiceCategory] = useState("all");
  const [serviceVisibility, setServiceVisibility] = useState("all");
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [isCreatingService, setIsCreatingService] = useState(false);
  const [newService, setNewService] = useState<NewServiceForm>(emptyServiceForm);
  const [openServiceMenuId, setOpenServiceMenuId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Partial<ServiceRow>>({});
  const [savingServiceId, setSavingServiceId] = useState<string | null>(null);
  const config = MODULES[module ?? ""] ?? { title: "Admin module", areas: ["Module workspace"] };
  const servicesLoading = module === "service-catalog" && !servicesLoaded;
  const visibleServices = services.filter((service) => {
    const query = serviceSearch.trim().toLowerCase();
    const matchesSearch = !query || `${service.name} ${service.category ?? ""}`.toLowerCase().includes(query);
    const matchesCategory = serviceCategory === "all" || (service.category ?? "General") === serviceCategory;
    const matchesVisibility = serviceVisibility === "all" || (serviceVisibility === "visible" ? service.is_visible && service.is_available : !service.is_visible || !service.is_available);
    return matchesSearch && matchesCategory && matchesVisibility;
  });
  const serviceCategories = Array.from(new Set(services.map((service) => service.category ?? "General"))).sort();
  const servicesByCategory = visibleServices.reduce<Record<string, ServiceRow[]>>((groups, service) => {
    const category = service.category ?? "General";
    groups[category] ??= [];
    groups[category].push(service);
    return groups;
  }, {});

  useEffect(() => {
    if (module !== "service-catalog") return;

    let mounted = true;

    void apiRequest<{ services: ServiceRow[] }>("/api/admin/workspace/services")
      .then(({ services: data }) => {
        if (mounted) {
          setServices(removeDuplicateServices(data));
          setServicesError(null);
          setServicesLoaded(true);
        }
      })
      .catch((error: unknown) => {
        if (mounted) {
          setServicesError(error instanceof Error ? error.message : "Unable to load services.");
          setServicesLoaded(true);
        }
      });

    return () => {
      mounted = false;
    };
  }, [module]);

  function startEditing(service: ServiceRow) {
    setEditingServiceId(service.id);
    setEditForm(service);
    setServicesError(null);
  }

  function cancelEditing() {
    setEditingServiceId(null);
    setEditForm({});
  }

  async function saveService() {
    if (!editingServiceId) return;
    const detailsError = validateServiceDetails(editForm.description ?? "", editForm.process_steps ?? []);
    if (detailsError) {
      setServicesError(detailsError);
      return;
    }
    setSavingServiceId(editingServiceId);
    setServicesError(null);

    try {
      const { service } = await apiRequest<{ service: ServiceRow }>(`/api/admin/workspace/services/${editingServiceId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editForm.name?.trim(),
          category: editForm.category?.trim() || null,
          description: editForm.description ?? null,
          imageDataUrl: editForm.image_data_url ?? null,
          processSteps: (editForm.process_steps ?? []).map((step) => ({
            title: step.title,
            description: step.description,
            imageDataUrl: step.image_data_url,
          })),
          price: Number(editForm.price),
          durationMinutes: editForm.duration_minutes ?? undefined,
          isVisible: editForm.is_visible,
          isAvailable: editForm.is_available,
        })
      });
      setServices((current) => current.map((serviceItem) => serviceItem.id === editingServiceId ? service : serviceItem));
      cancelEditing();
    } catch (error) {
      setServicesError(error instanceof Error ? error.message : "Unable to save the service.");
    } finally {
      setSavingServiceId(null);
    }
  }

  async function createService() {
    const name = newService.name.trim();
    const price = Number(newService.price);
    const duration = Number(newService.duration_minutes);
    const detailsError = validateServiceDetails(newService.description, newService.process_steps);
    if (detailsError) {
      setServicesError(detailsError);
      return;
    }
    if (!name || !Number.isFinite(price) || price < 0 || !Number.isInteger(duration) || duration < 1) {
      setServicesError("Enter a service name, a non-negative price, and a duration of at least one minute.");
      return;
    }

    setSavingServiceId("new");
    setServicesError(null);
    try {
      const { service } = await apiRequest<{ service: ServiceRow }>("/api/admin/workspace/services", {
        method: "POST",
        body: JSON.stringify({
          name,
          category: newService.category.trim() || null,
          description: newService.description,
          imageDataUrl: newService.image_data_url,
          processSteps: newService.process_steps.map((step) => ({
            title: step.title,
            description: step.description,
            imageDataUrl: step.image_data_url,
          })),
          price,
          durationMinutes: duration,
          priceType: "fixed",
        })
      });
      setServices((current) => removeDuplicateServices([...current, service]));
      setNewService(emptyServiceForm());
      setIsCreatingService(false);
    } catch (error) {
      setServicesError(error instanceof Error ? error.message : "Unable to add the service.");
    } finally {
      setSavingServiceId(null);
    }
  }

  const serviceImageDataUrl = editingServiceId
    ? editForm.image_data_url ?? null
    : newService.image_data_url;
  const serviceProcessSteps = editingServiceId
    ? editForm.process_steps ?? []
    : newService.process_steps;
  const serviceDescription = editingServiceId
    ? editForm.description ?? ""
    : newService.description;

  function updateProcessSteps(update: (steps: ServiceProcessStep[]) => ServiceProcessStep[]) {
    if (editingServiceId) {
      setEditForm((current) => ({ ...current, process_steps: update(current.process_steps ?? []) }));
    } else {
      setNewService((current) => ({ ...current, process_steps: update(current.process_steps) }));
    }
  }

  function updateProcessStep(index: number, patch: Partial<ServiceProcessStep>) {
    updateProcessSteps((steps) => steps.map((step, stepIndex) =>
      stepIndex === index ? { ...step, ...patch } : step
    ));
  }

  async function loadServiceImage(event: ChangeEvent<HTMLInputElement>, onLoad: (imageDataUrl: string) => void) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    setServicesError(null);
    try {
      onLoad(await prepareServiceImage(file));
    } catch (error) {
      setServicesError(error instanceof Error ? error.message : "Unable to process this service image.");
    }
  }

  if (module === "settings-branding") return <AdminSettingsPage />;

  const isAuditLogs = module === "audit-logs";
  const isBackupRestore = module === "backup-restore";
  const isBusinessWorkspace = isBusinessModule(module);
  return (
    <main className={`admin-module-page pastel-pink-gradient-page text-ink ${
      isBusinessWorkspace
        ? "h-full min-h-0 overflow-hidden p-0"
        : isAuditLogs ? "h-full min-h-0 overflow-hidden px-3 py-3 sm:px-4 sm:py-4" : "h-full min-h-0 overflow-hidden p-3 sm:p-5"
    }`}>
      <div className={`admin-scroll-content mx-auto h-full min-h-0 ${isBusinessWorkspace ? "overflow-hidden" : "overflow-y-auto pb-10"} ${isAuditLogs ? "max-w-none" : "max-w-6xl"} ${isBackupRestore ? "flex flex-col" : ""}`}>
        {!["reports", "audit-logs", "backup-restore"].includes(module ?? "") && (
          <header className="admin-page-heading flex shrink-0 flex-wrap items-end justify-between gap-2 px-1 pb-3 pt-2">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{config.title}</h1>
              <p className="mt-1 text-sm text-[var(--app-ink-muted)]">{config.areas.join(" · ")}</p>
            </div>
          </header>
        )}
        {module === "service-catalog" ? (
          <div className="mt-2">
            <nav role="tablist" aria-label="Service catalog sections" className="admin-tab-bar grid w-full grid-cols-2 gap-2">
              <button type="button" role="tab" aria-selected={serviceCatalogTab === "services"} onClick={() => setServiceCatalogTab("services")} className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${serviceCatalogTab === "services" ? "bg-[var(--admin-page)] text-[var(--admin-ink)]" : "text-[var(--admin-secondary)] hover:bg-[var(--admin-page)] hover:text-[var(--admin-ink)]"}`}>Services</button>
              <button type="button" role="tab" aria-selected={serviceCatalogTab === "packages"} onClick={() => setServiceCatalogTab("packages")} className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${serviceCatalogTab === "packages" ? "bg-[var(--admin-page)] text-[var(--admin-ink)]" : "text-[var(--admin-secondary)] hover:bg-[var(--admin-page)] hover:text-[var(--admin-ink)]"}`}>Packages</button>
            </nav>
            {serviceCatalogTab === "services" ? (
          <section className="mt-2 overflow-hidden rounded-2xl border border-mist bg-white shadow-sm">
            <div className="border-b border-mist px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-ink">Customer services</h2>
              </div>
              <div className="admin-toolbar mt-3 flex flex-col gap-2 sm:flex-row">
                <input value={serviceSearch} onChange={(event) => setServiceSearch(event.target.value)} placeholder="Search services..." className="dashboard-filter-control w-full outline-none focus:border-sage sm:max-w-xs" aria-label="Search services" />
                <select value={serviceCategory} onChange={(event) => setServiceCategory(event.target.value)} className="dashboard-filter-control min-w-40 outline-none focus:border-sage" aria-label="Filter service category"><option value="all">All categories</option>{serviceCategories.map((category) => <option key={category} value={category}>{category}</option>)}</select>
                <select value={serviceVisibility} onChange={(event) => setServiceVisibility(event.target.value)} className="dashboard-filter-control min-w-40 outline-none focus:border-sage" aria-label="Filter service visibility"><option value="all">All statuses</option><option value="visible">Customer visible</option><option value="hidden">Hidden</option></select>
              </div>
            </div>
            {servicesLoading && <div className="px-5 py-3"><DashboardSkeletonGrid count={3} variant="queue" label="Loading services" /></div>}
            {servicesError && <p role="alert" className="px-5 py-8 text-sm text-clay">{servicesError}</p>}
            {!servicesLoading && !servicesError && visibleServices.length === 0 && <p className="px-5 py-8 text-sm text-ink/50">No matching services.</p>}
            {!servicesLoading && !servicesError && visibleServices.length > 0 && (
              <div className="admin-scroll-content max-h-[min(65dvh,48rem)] overflow-y-auto">
                {Object.entries(servicesByCategory).sort(([first], [second]) => first.localeCompare(second)).map(([category, categoryServices]) => (
                  <div key={category}>
                    <div className="border-b border-mist bg-porcelain px-5 py-2 text-[10px] font-bold uppercase tracking-[0.16em] text-ink/45">{category}</div>
                    <div className="hidden grid-cols-[minmax(0,1fr)_7rem_6rem_7rem_2rem] gap-3 border-b border-mist bg-white px-5 py-2.5 text-[10px] font-bold uppercase tracking-wide text-ink/40 sm:grid"><span>Service</span><span>Category</span><span>Price</span><span>Status</span><span /></div>
                    <div className="divide-y divide-mist">
                    {categoryServices.map((service, index) => (
                    <div key={service.id} className={`px-5 py-4 transition-colors hover:bg-porcelain/50 ${index % 2 === 0 ? "bg-white" : "bg-gray-50"}`}>
                      <div className="grid gap-3 text-sm sm:grid-cols-[minmax(0,1fr)_7rem_6rem_7rem_2rem] sm:items-center"><div className="flex min-w-0 items-center gap-3">{service.image_data_url && <img src={service.image_data_url} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />}<div className="min-w-0"><p className="font-semibold text-ink">{service.name}</p>{service.description && <p className="mt-1 line-clamp-2 text-xs text-ink/55">{service.description}</p>}<p className="mt-1 text-xs text-ink/45">{service.duration_minutes === null ? "Duration not set" : `${service.duration_minutes} min`}</p></div></div><p className="text-sm text-ink/60">{service.category || "General"}</p><p className="font-semibold text-ink">₱{Number(service.price).toLocaleString()}</p><StatusBadge status={service.is_visible && service.is_available ? "available" : "hidden"} className="w-fit px-2 py-0.5 text-[10px]">{service.is_visible && service.is_available ? "Visible" : "Hidden"}</StatusBadge><div className="relative">
                        <button type="button" onClick={() => setOpenServiceMenuId((current) => current === service.id ? null : service.id)} aria-label={`Options for ${service.name}`} title="Service options" className="dashboard-icon-control flex h-9 w-9 items-center justify-center text-ink/50 transition-colors hover:text-ink">
                          <span className="h-1 w-1 rounded-full bg-current" />
                          <span className="h-1 w-1 rounded-full bg-current" />
                          <span className="h-1 w-1 rounded-full bg-current" />
                        </button>
                        {openServiceMenuId === service.id && <div className="absolute right-0 top-8 z-10 w-28 rounded-lg border border-mist bg-white p-1 shadow-lg"><button type="button" onClick={() => { startEditing(service); setOpenServiceMenuId(null); }} className="ui-action-edit w-full rounded px-2 py-2 text-left text-xs">Edit</button></div>}
                      </div></div>
                    </div>
                    ))}
                    <div aria-hidden="true" className="h-8 bg-gray-100" />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {(isCreatingService || editingServiceId !== null) && (
              createPortal(<div className="fixed inset-0 z-[1000] flex items-end justify-center bg-ink/35 p-0 backdrop-blur-sm sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) { setIsCreatingService(false); cancelEditing(); } }}>
                <section role="dialog" aria-modal="true" aria-labelledby="service-dialog-title" className="max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl border border-[var(--app-border)] bg-white p-5 shadow-2xl sm:max-w-xl sm:rounded-2xl sm:p-6">
                  <div className="mb-5 flex items-start justify-between gap-4">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-sage-deep">Service catalog</p>
                      <h2 id="service-dialog-title" className="mt-1 font-display text-xl font-semibold text-ink">{editingServiceId ? "Edit service" : "Add service"}</h2>
                    </div>
                    <button type="button" aria-label="Close dialog" onClick={() => { setIsCreatingService(false); cancelEditing(); }} className="dashboard-icon-control ui-action-danger flex h-9 w-9 items-center justify-center transition-colors">×</button>
                  </div>
                  <form onSubmit={(event) => { event.preventDefault(); if (editingServiceId) void saveService(); else void createService(); }} className="grid gap-3 sm:grid-cols-2">
                    <label className="text-xs font-medium text-ink/65 sm:col-span-2">Service name<input required maxLength={100} autoFocus value={editingServiceId ? editForm.name ?? "" : newService.name} onChange={(event) => editingServiceId ? setEditForm((current) => ({ ...current, name: event.target.value })) : setNewService((current) => ({ ...current, name: event.target.value }))} className="mt-1 w-full rounded-lg border border-mist bg-white px-3 text-sm text-ink" /></label>
                    <label className="text-xs font-medium text-ink/65">Category<input required maxLength={60} value={editingServiceId ? editForm.category ?? "" : newService.category} onChange={(event) => editingServiceId ? setEditForm((current) => ({ ...current, category: event.target.value })) : setNewService((current) => ({ ...current, category: event.target.value }))} className="mt-1 w-full rounded-lg border border-mist bg-white px-3 text-sm text-ink" /></label>
                    <label className="text-xs font-medium text-ink/65">Price<input required type="number" min="0" step="0.01" value={editingServiceId ? editForm.price ?? "" : newService.price} onChange={(event) => editingServiceId ? setEditForm((current) => ({ ...current, price: Number(event.target.value) })) : setNewService((current) => ({ ...current, price: event.target.value }))} className="mt-1 w-full rounded-lg border border-mist bg-white px-3 text-sm text-ink" /></label>
                    <label className="text-xs font-medium text-ink/65">Duration in minutes<input required={!editingServiceId} type="number" min="1" step="1" placeholder={editingServiceId ? "Not set" : undefined} value={editingServiceId ? editForm.duration_minutes ?? "" : newService.duration_minutes} onChange={(event) => editingServiceId ? setEditForm((current) => ({ ...current, duration_minutes: event.target.value ? Number(event.target.value) : null })) : setNewService((current) => ({ ...current, duration_minutes: event.target.value }))} className="mt-1 w-full rounded-lg border border-mist bg-white px-3 text-sm text-ink" /></label>
                    <label className="text-xs font-medium text-ink/65 sm:col-span-2">Description<textarea maxLength={500} rows={3} value={serviceDescription} onChange={(event) => editingServiceId ? setEditForm((current) => ({ ...current, description: event.target.value })) : setNewService((current) => ({ ...current, description: event.target.value }))} placeholder="Describe the service for customers" className="mt-1 w-full rounded-lg border border-mist bg-white px-3 py-2 text-sm text-ink" /></label>
                    <div className="sm:col-span-2">
                      <p className="text-xs font-medium text-ink/65">Service photo <span className="font-normal text-ink/45">(optional)</span></p>
                      <div className="mt-1 flex flex-wrap items-center gap-3">
                        {serviceImageDataUrl && <img src={serviceImageDataUrl} alt="Service preview" className="h-20 w-20 rounded-lg border border-mist object-cover" />}
                        <label className="cursor-pointer rounded-lg border border-mist px-3 py-2 text-xs font-semibold text-ink/70 hover:bg-porcelain">
                          {serviceImageDataUrl ? "Replace photo" : "Choose photo"}
                          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => void loadServiceImage(event, (image_data_url) => editingServiceId ? setEditForm((current) => ({ ...current, image_data_url })) : setNewService((current) => ({ ...current, image_data_url })))} />
                        </label>
                        {serviceImageDataUrl && <button type="button" onClick={() => editingServiceId ? setEditForm((current) => ({ ...current, image_data_url: null })) : setNewService((current) => ({ ...current, image_data_url: null }))} className="ui-action-danger text-xs font-semibold hover:underline">Remove photo</button>}
                      </div>
                      <p className="mt-1 text-[11px] text-ink/45">JPG, PNG, or WebP; up to 5 MB. Images are resized before saving.</p>
                    </div>
                    <section className="space-y-3 sm:col-span-2" aria-labelledby="process-steps-heading">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h3 id="process-steps-heading" className="text-xs font-semibold text-ink/75">Service process</h3>
                          <p className="mt-0.5 text-[11px] text-ink/45">Optional steps shown to customers, up to 8.</p>
                        </div>
                        <button type="button" disabled={serviceProcessSteps.length >= 8} onClick={() => updateProcessSteps((steps) => [...steps, { title: "", description: "", image_data_url: null }])} className="rounded-lg border border-mist px-3 py-2 text-xs font-semibold text-ink/70 hover:bg-porcelain disabled:cursor-not-allowed disabled:opacity-40">Add step</button>
                      </div>
                      {serviceProcessSteps.map((step, index) => (
                        <div key={index} className="grid gap-2 rounded-xl border border-mist bg-porcelain/40 p-3 sm:grid-cols-2">
                          <label className="text-xs font-medium text-ink/65">Step {index + 1} title<input maxLength={80} required value={step.title} onChange={(event) => updateProcessStep(index, { title: event.target.value })} className="mt-1 w-full rounded-lg border border-mist bg-white px-3 text-sm text-ink" /></label>
                          <label className="text-xs font-medium text-ink/65">Description<textarea maxLength={300} rows={2} required value={step.description} onChange={(event) => updateProcessStep(index, { description: event.target.value })} className="mt-1 w-full rounded-lg border border-mist bg-white px-3 py-2 text-sm text-ink" /></label>
                          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                            {step.image_data_url && <img src={step.image_data_url} alt={`Step ${index + 1} preview`} className="h-14 w-14 rounded-lg border border-mist object-cover" />}
                            <label className="cursor-pointer rounded-lg border border-mist bg-white px-3 py-2 text-xs font-semibold text-ink/70 hover:bg-porcelain">
                              {step.image_data_url ? "Replace step photo" : "Add step photo"}
                              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => void loadServiceImage(event, (image_data_url) => updateProcessStep(index, { image_data_url }))} />
                            </label>
                            {step.image_data_url && <button type="button" onClick={() => updateProcessStep(index, { image_data_url: null })} className="ui-action-danger text-xs font-semibold hover:underline">Remove photo</button>}
                            <button type="button" onClick={() => updateProcessSteps((steps) => steps.filter((_, stepIndex) => stepIndex !== index))} className="ui-action-danger ml-auto text-xs font-semibold hover:underline">Remove step</button>
                          </div>
                        </div>
                      ))}
                    </section>
                    {editingServiceId && <div className="flex items-center gap-5 text-sm text-ink/70"><label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(editForm.is_visible)} onChange={(event) => setEditForm((current) => ({ ...current, is_visible: event.target.checked }))} /> Visible</label><label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(editForm.is_available)} onChange={(event) => setEditForm((current) => ({ ...current, is_available: event.target.checked }))} /> Available</label></div>}
                    {servicesError && <p role="alert" className="text-sm text-clay sm:col-span-2">{servicesError}</p>}
                    <div className="flex flex-col-reverse gap-2 pt-2 sm:col-span-2 sm:flex-row sm:justify-end">
                      <button type="button" onClick={() => { setIsCreatingService(false); cancelEditing(); }} className="form-cancel-action rounded-lg px-4 text-sm font-semibold">Cancel</button>
                      <button type="submit" disabled={savingServiceId !== null} className="dashboard-primary-action rounded-lg px-4 text-sm font-semibold disabled:opacity-50">{savingServiceId ? "Saving..." : editingServiceId ? "Save changes" : "Add service"}</button>
                    </div>
                  </form>
                </section>
              </div>, document.body)
            )}
          </section>
            ) : (
              <Suspense fallback={<DashboardSkeletonGrid count={2} variant="panel" label="Loading packages" className="grid-cols-1" />}>
                <AdminBusinessModules
                  key="service-catalog-packages"
                  module="promotions-events"
                  initialPromotionSection="packages"
                  embedded
                />
              </Suspense>
            )}
          </div>
        ) : isBusinessModule(module) ? (
          <Suspense fallback={<DashboardSkeletonGrid count={3} variant="panel" label="Loading workspace" className="mt-6" />}>
            <AdminBusinessModules
              key={module}
              module={module}
              showPaymentHistory
            />
          </Suspense>
        ) : (
          <section className="mt-6 grid gap-3 sm:grid-cols-3">
            {config.areas.map((area) => (
              <div key={area} className="rounded-xl border border-mist bg-white p-5">
                <p className="text-sm font-semibold text-ink">{area}</p>
              </div>
            ))}
          </section>
        )}
        {module === "service-catalog" && serviceCatalogTab === "services" && !isCreatingService && editingServiceId === null && (
          <div className="admin-floating-actions">
            <button
              type="button"
              onClick={() => {
                setNewService(emptyServiceForm());
                setEditForm({});
                setEditingServiceId(null);
                setServicesError(null);
                setIsCreatingService(true);
              }}
              className="dashboard-primary-action inline-flex min-h-11 items-center gap-2 rounded-lg px-5 text-sm font-semibold"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M12 5v14M5 12h14" strokeLinecap="round" />
              </svg>
              Add service
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
