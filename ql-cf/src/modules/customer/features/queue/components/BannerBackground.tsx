import { useState, type CSSProperties, type ReactNode } from "react";
import { Droplets, Gift, Heart, Leaf, Scissors, Sparkles, Star } from "lucide-react";

interface BannerBackgroundProps {
  id: string;
  title: string;
  kind: "Promo" | "Package";
  imageUrl?: string | null;
  children: ReactNode;
}

function stableHash(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

function getWatermarkKind(title: string, kind: BannerBackgroundProps["kind"]) {
  if (kind === "Package") return "gift";
  const normalized = title.toLocaleLowerCase();
  if (/haircut|cut|trim/.test(normalized)) return "scissors";
  if (/color|dye|balayage|ombre/.test(normalized)) return "drop";
  if (/treatment|spa|care/.test(normalized)) return "heart";
  if (/nail|hand|foot/.test(normalized)) return "leaf";
  if (/package|bundle/.test(normalized)) return "star";
  return "sparkle";
}

function BannerWatermark({ title, kind, className }: Pick<BannerBackgroundProps, "title" | "kind"> & { className: string }) {
  const icon = getWatermarkKind(title, kind);
  const props = { className, strokeWidth: 1, "aria-hidden": true as const };
  if (icon === "gift") return <Gift {...props} />;
  if (icon === "scissors") return <Scissors {...props} />;
  if (icon === "drop") return <Droplets {...props} />;
  if (icon === "heart") return <Heart {...props} />;
  if (icon === "leaf") return <Leaf {...props} />;
  if (icon === "star") return <Star {...props} />;
  return <Sparkles {...props} />;
}

export function BannerBackground({ id, title, kind, imageUrl, children }: BannerBackgroundProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const angle = 118 + stableHash(`${id}:${title}`) % 70;
  const hasPhoto = Boolean(imageUrl && !imageFailed);
  const style = { "--banner-angle": `${angle}deg` } as CSSProperties;

  return (
    <div
      className={`relative isolate flex min-h-64 overflow-hidden rounded-[1.75rem] border border-[var(--app-border)] ${
        hasPhoto ? "bg-[var(--app-canvas)] text-[var(--app-ink)]" : "booking-banner-generated"
      }`}
      style={style}
    >
      {hasPhoto && (
        <>
          <img
            src={imageUrl ?? undefined}
            alt=""
            aria-hidden="true"
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover"
            onError={() => setImageFailed(true)}
          />
          <div className="booking-banner-photo absolute inset-0" aria-hidden="true" />
        </>
      )}
      <svg className="booking-banner-pattern" viewBox="0 0 1200 360" preserveAspectRatio="none" aria-hidden="true">
        <path d="M-20 240C170 58 300 58 470 240S770 420 950 230s260-170 360-60" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M-40 280C150 98 320 88 490 270S790 450 970 260s250-160 350-50" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M-60 320C130 138 340 118 510 300S810 480 990 290s240-150 340-40" fill="none" stroke="currentColor" strokeWidth="2" />
      </svg>
      <BannerWatermark title={title} kind={kind} className="absolute -right-5 top-1/2 h-48 w-48 -translate-y-1/2 opacity-[0.09] sm:-right-2 sm:h-64 sm:w-64" />
      <div className="relative z-10 flex min-h-64 w-full flex-col justify-end p-6 sm:p-8">
        {children}
      </div>
    </div>
  );
}
