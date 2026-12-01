export const BRAND_THEMES = {
  monochrome: {
    label: "Black & white",
    ink: "#25282C",
    porcelain: "#FFFFFF",
    canvas: "#F3F4F5",
    surface: "#FFFFFF",
    surfaceSoft: "#E9EBED",
    border: "#D5D8DB",
    mist: "#C9CDD1",
    muted: "#64696F",
    accent: "#34383E",
    onPrimary: "#FFFFFF",
    accentSoft: "#E8EAEC",
    sage: "#D9DDE1",
    sageLight: "#F3F4F5",
    clay: "#191B1E",
    clayLight: "#E6E8EA",
    gold: "#858A90",
    goldLight: "#ECEEEF",
  },
  rose: {
    label: "Pastel pink",
    ink: "#633B4E",
    porcelain: "#FFF8FA",
    canvas: "#FFF5F8",
    surface: "#FFFFFF",
    surfaceSoft: "#FCEAF1",
    border: "#F4D8E3",
    mist: "#F4D8E3",
    muted: "#967889",
    accent: "#C15E83",
    onPrimary: "#FFFFFF",
    accentSoft: "#FCEAF1",
    sage: "#F4BDD0",
    sageLight: "#FFF5F8",
    clay: "#AE5577",
    clayLight: "#FCEFF4",
    gold: "#D894AA",
    goldLight: "#FFF3F6",
  },
  sage: {
    label: "Pastel green",
    ink: "#34483A",
    porcelain: "#FBFDFB",
    canvas: "#F3F8F3",
    surface: "#FFFFFF",
    surfaceSoft: "#EAF3EB",
    border: "#D3E3D5",
    mist: "#D3E3D5",
    muted: "#718074",
    accent: "#568064",
    onPrimary: "#FFFFFF",
    accentSoft: "#EAF3EB",
    sage: "#CFE3D2",
    sageLight: "#F3F8F3",
    clay: "#41674D",
    clayLight: "#E7F1E8",
    gold: "#B69A62",
    goldLight: "#F6F1E4",
  },
  ocean: {
    label: "Pastel blue",
    ink: "#34485A",
    porcelain: "#FBFDFF",
    canvas: "#F1F7FB",
    surface: "#FFFFFF",
    surfaceSoft: "#E7F1F8",
    border: "#CFE0EC",
    mist: "#CFE0EC",
    muted: "#718494",
    accent: "#557E9F",
    onPrimary: "#FFFFFF",
    accentSoft: "#E7F1F8",
    sage: "#C9E0F0",
    sageLight: "#F1F7FB",
    clay: "#3E6789",
    clayLight: "#E3EFF7",
    gold: "#B49258",
    goldLight: "#F5F0E4",
  },
  plum: {
    label: "Soft lavender",
    ink: "#493D5D",
    porcelain: "#FCFAFF",
    canvas: "#F6F2FB",
    surface: "#FFFFFF",
    surfaceSoft: "#EEE8F6",
    border: "#DED4EB",
    mist: "#DED4EB",
    muted: "#82768F",
    accent: "#80669F",
    onPrimary: "#FFFFFF",
    accentSoft: "#EEE8F6",
    sage: "#DFD2F0",
    sageLight: "#F6F2FB",
    clay: "#654D84",
    clayLight: "#ECE5F5",
    gold: "#B89B62",
    goldLight: "#F6F1E5",
  },
  lavender: {
    label: "Warm neutral",
    ink: "#51483E",
    porcelain: "#FFFCF8",
    canvas: "#F8F5EF",
    surface: "#FFFFFF",
    surfaceSoft: "#F0EBE2",
    border: "#E2D9CA",
    mist: "#E2D9CA",
    muted: "#83796C",
    accent: "#9B7757",
    onPrimary: "#FFFFFF",
    accentSoft: "#F0EBE2",
    sage: "#E5D6C1",
    sageLight: "#F8F5EF",
    clay: "#76583F",
    clayLight: "#EFE7DC",
    gold: "#B69457",
    goldLight: "#F5F0E3",
  },
  forest: {
    label: "Mint & cream",
    ink: "#354A46",
    porcelain: "#FBFDFC",
    canvas: "#F1F7F5",
    surface: "#FFFFFF",
    surfaceSoft: "#E5F0EC",
    border: "#CDDFD8",
    mist: "#CDDFD8",
    muted: "#71847F",
    accent: "#4F8073",
    onPrimary: "#FFFFFF",
    accentSoft: "#E5F0EC",
    sage: "#C9E3D9",
    sageLight: "#F1F7F5",
    clay: "#3E695E",
    clayLight: "#E2EFEA",
    gold: "#B2945B",
    goldLight: "#F5F0E5",
  },
  midnight: {
    label: "Charcoal",
    ink: "#E9EAEC",
    porcelain: "#15171A",
    canvas: "#15171A",
    surface: "#202328",
    surfaceSoft: "#292C32",
    border: "#3A3E45",
    mist: "#3A3E45",
    muted: "#A2A6AE",
    accent: "#B9BDC5",
    onPrimary: "#15171A",
    accentSoft: "#2D3037",
    sage: "#3D4149",
    sageLight: "#24272D",
    clay: "#D0D3D8",
    clayLight: "#31343B",
    gold: "#AFB3BB",
    goldLight: "#2A2D33",
  },
} as const;

export type BrandTheme = keyof typeof BRAND_THEMES;

export function isBrandTheme(value: unknown): value is BrandTheme {
  return typeof value === "string" && Object.hasOwn(BRAND_THEMES, value);
}

export function applyBrandTheme(theme: BrandTheme) {
  const palette = BRAND_THEMES[theme];
  const root = document.documentElement;
  const imageFilters: Record<BrandTheme, string> = {
    monochrome: "grayscale(1)",
    rose: "none",
    sage: "grayscale(1)",
    ocean: "grayscale(1)",
    plum: "grayscale(1)",
    lavender: "grayscale(1)",
    forest: "grayscale(1)",
    midnight: "grayscale(1)",
  };
  const imageFilter = imageFilters[theme];
  root.style.setProperty("--app-theme-image-filter", imageFilter);
  root.style.setProperty("--salon-brand-image-filter", imageFilter);
  root.style.setProperty("--salon-brand-primary", palette.accent);
  root.style.setProperty("--salon-brand-on-primary", palette.onPrimary);
  root.style.setProperty("--salon-brand-strong", palette.ink);
  root.style.setProperty("--salon-brand-soft", palette.accentSoft);
  root.style.setProperty("--salon-brand-canvas", palette.canvas);
  root.style.setProperty("--salon-brand-surface", palette.surface);
  root.style.setProperty("--salon-brand-border", palette.border);
  root.style.setProperty("--salon-brand-muted", palette.muted);
  root.style.setProperty("--salon-brand-button", palette.sage);
  root.style.setProperty("--color-ink", palette.ink);
  root.style.setProperty("--color-porcelain", palette.porcelain);
  root.style.setProperty("--app-ink", palette.ink);
  root.style.setProperty("--app-canvas", palette.canvas);
  root.style.setProperty("--app-canvas-strong", palette.surfaceSoft);
  root.style.setProperty("--app-surface", palette.surface);
  root.style.setProperty("--app-surface-soft", palette.surfaceSoft);
  root.style.setProperty("--app-border", palette.border);
  root.style.setProperty("--color-mist", palette.mist);
  root.style.setProperty("--app-ink-muted", palette.muted);
  root.style.setProperty("--app-accent", palette.accent);
  root.style.setProperty("--app-accent-strong", palette.clay);
  root.style.setProperty("--app-on-primary", palette.onPrimary);
  root.style.setProperty("--app-accent-soft", palette.accentSoft);
  root.style.setProperty("--app-button", palette.sage);
  root.style.setProperty("--app-button-hover", `color-mix(in srgb, ${palette.sage} 86%, ${palette.ink})`);
  root.style.setProperty("--app-button-text", palette.ink);
  root.style.setProperty("--color-sage", palette.sage);
  root.style.setProperty("--color-sage-light", palette.sageLight);
  root.style.setProperty("--color-sage-deep", palette.accent);
  root.style.setProperty("--color-clay", palette.clay);
  root.style.setProperty("--color-clay-light", palette.clayLight);
  root.style.setProperty("--color-gold", palette.gold);
  root.style.setProperty("--color-gold-light", palette.goldLight);
}
