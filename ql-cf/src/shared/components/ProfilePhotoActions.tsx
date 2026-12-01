import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, Eye, Trash2, X } from "lucide-react";

export function ProfilePhotoActions({
  photoUrl,
  onChangePhoto,
  onRemovePhoto,
  onClose,
  variant = "bottom-sheet",
}: {
  photoUrl: string;
  onChangePhoto: (file: File) => void;
  onRemovePhoto: () => void;
  onClose: () => void;
  variant?: "bottom-sheet" | "dialog";
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isViewingPhoto, setIsViewingPhoto] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (isViewingPhoto) setIsViewingPhoto(false);
        else onClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isViewingPhoto, onClose]);

  return createPortal(
    <div
      className={`fixed inset-0 ${variant === "dialog" ? "z-[130]" : "z-[110]"} flex justify-center bg-ink/50 backdrop-blur-sm ${
        isViewingPhoto || variant === "dialog" ? "items-center p-4" : "items-end p-0"
      }`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          if (isViewingPhoto) setIsViewingPhoto(false);
          else onClose();
        }
      }}
    >
      {isViewingPhoto && photoUrl ? (
        <section
          role="dialog"
          aria-modal="true"
          aria-label="Profile photo"
          className="relative max-h-[90dvh] max-w-[min(90vw,42rem)]"
        >
          <button
            type="button"
            aria-label="Close photo preview"
            onClick={() => setIsViewingPhoto(false)}
            className="absolute -right-3 -top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-white text-ink shadow-lg"
          >
            <X size={18} aria-hidden="true" />
          </button>
          <img
            src={photoUrl}
            alt="Profile photo"
            className="max-h-[85dvh] max-w-[min(90vw,42rem)] rounded-2xl object-contain shadow-2xl"
          />
        </section>
      ) : (
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-photo-actions-title"
          className={`${variant === "dialog" ? "profile-photo-dialog max-w-sm rounded-2xl" : "profile-photo-sheet max-w-sm rounded-t-3xl sm:rounded-2xl"} w-full border border-mist bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-ink shadow-2xl`}
        >
          <div className="flex items-center gap-3">
            <h2 id="profile-photo-actions-title" className="font-display text-lg font-semibold">Profile photo</h2>
          </div>
          {photoUrl && (
            <img src={photoUrl} alt="" className="mx-auto mt-4 h-28 w-28 rounded-full object-cover" />
          )}
          {errorMessage && <p role="alert" className="dashboard-error-message mt-3">{errorMessage}</p>}
          <div className="mt-4 grid gap-2">
            {photoUrl && (
              <button
                type="button"
                onClick={() => setIsViewingPhoto(true)}
                className="inline-flex min-h-12 items-center justify-start gap-3 rounded-xl px-3 text-sm font-semibold text-ink/75 hover:bg-porcelain"
              >
                <Eye size={16} aria-hidden="true" />
                View photo
              </button>
            )}
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="inline-flex min-h-12 items-center justify-start gap-3 rounded-xl px-3 text-sm font-semibold text-ink/75 hover:bg-porcelain"
            >
              <Camera size={16} aria-hidden="true" />
              Change photo
            </button>
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (!file) return;
                if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
                  setErrorMessage("Choose a JPG, PNG, or WebP profile photo.");
                  return;
                }
                if (file.size > 2 * 1024 * 1024) {
                  setErrorMessage("Profile photos must be 2 MB or smaller.");
                  return;
                }
                onChangePhoto(file);
                onClose();
              }}
            />
            {photoUrl && (
              <button
                type="button"
                onClick={() => {
                  onRemovePhoto();
                  onClose();
                }}
                className="ui-action-danger inline-flex min-h-12 items-center justify-start gap-3 rounded-xl px-3 text-sm font-semibold"
              >
                <Trash2 size={16} aria-hidden="true" />
                Remove profile picture
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="form-cancel-action min-h-12 rounded-xl border-t border-mist px-3 text-sm font-semibold"
            >
              Cancel
            </button>
          </div>
        </section>
      )}
    </div>,
    document.body,
  );
}
