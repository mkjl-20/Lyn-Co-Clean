import { createContext, useContext } from "react";

export const DEFAULT_SALON_LOGO_SRC = "/lyn-co-logo.jpg";
export const DEFAULT_SALON_MARK_SRC = "/lyn-co-icon-512.png";

export interface SalonBrandingContextValue {
  logoDataUrl: string;
  setLogoDataUrl: (logoDataUrl: string) => void;
  bannerDataUrl: string;
  setBannerDataUrl: (bannerDataUrl: string) => void;
  queueUrl: string;
  setQueueUrl: (queueUrl: string) => void;
}

export const SalonBrandingContext = createContext<SalonBrandingContextValue | null>(null);

export function useSalonBranding() {
  const branding = useContext(SalonBrandingContext);
  if (!branding) throw new Error("useSalonBranding must be used inside BrandThemeLoader.");
  return branding;
}
