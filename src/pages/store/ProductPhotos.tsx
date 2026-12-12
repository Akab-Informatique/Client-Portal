import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Camera, Loader2, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { blobToBase64, shotFromFile } from "@/lib/sop/image";

type Photo = { id: string; mime: string; width: number; height: number; position: number };
const MAX_WIDTH = 1600;

/** The picture's address (served by the API with its own type). */
export const photoUrl = (productId: string, photoId: string) => `/api/store/products/${productId}/photos/${photoId}`;

/**
 * The photos of a product: a strip, one tap to open the phone's camera (`capture`), drag and drop on a computer.
 * Every picture is re-encoded as a JPEG of at most 1600 px wide before it is sent.
 */
export function ProductPhotos({ productId, manage, autoOffer }: { productId: string; manage: boolean; autoOffer?: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [big, setBig] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const key = ["store", "photos", productId];
  const { data: photos } = useQuery({ queryKey: key, queryFn: () => api.get<Photo[]>(`/store/products/${productId}/photos`) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["store"], exact: true });
  };

  const upload = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    setBusy(true);
    try {
      for (const f of images) {
        const shot = await shotFromFile(f, MAX_WIDTH);
        await api.post(`/store/products/${productId}/photos`, { data: await blobToBase64(shot.blob), mime: "image/jpeg" });
      }
      refresh();
      toast.success(t("store.photos.added", { count: images.length }));
    } catch (e) {
      toast.error(t(`store.photos.errors.${e instanceof ApiError ? e.code : "x"}`, { defaultValue: t("common.error") }));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/store/products/${productId}/photos/${id}`),
    onSuccess: () => {
      setBig(null);
      refresh();
    },
    onError: () => toast.error(t("common.error")),
  });

  return (
    <div
      className={`space-y-2 rounded-xl border p-3 ${over ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/5" : ""}`}
      onDragOver={(e) => {
        if (!manage) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!manage) return;
        e.preventDefault();
        setOver(false);
        void upload([...e.dataTransfer.files]);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{t("store.photos.title", { count: photos?.length ?? 0 })}</p>
        {manage && (
          <>
            <input ref={input} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => void upload([...(e.target.files ?? [])])} />
            <Button type="button" size="sm" className={autoOffer ? "h-10 bg-grad-gold font-semibold text-[#1a1204]" : "h-9"} variant={autoOffer ? "default" : "outline"} disabled={busy} onClick={() => input.current?.click()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />} {t("store.photos.take")}
            </Button>
          </>
        )}
      </div>
      {photos && photos.length > 0 ? (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {photos.map((p) => (
            <button key={p.id} type="button" onClick={() => setBig(p.id)} className="size-20 shrink-0 overflow-hidden rounded-lg border bg-muted">
              <img src={photoUrl(productId, p.id)} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{manage ? t("store.photos.emptyManage") : t("store.photos.empty")}</p>
      )}
      {big && (
        <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 bg-black/85 p-4" onClick={() => setBig(null)}>
          <img src={photoUrl(productId, big)} alt="" className="max-h-[80dvh] max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
          <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
            {manage && (
              <Button variant="destructive" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(big)}>
                <Trash2 className="size-4" /> {t("store.photos.delete")}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setBig(null)}>
              <X className="size-4" /> {t("common.close")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
