import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Ban, CopyPlus, Map } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type Row = { key: string; direction: "both" | "onCreate" | "none" };
type MapData = { hasHandler: boolean; rows: Row[]; syncNotes: boolean; syncFrom: string | null; pushPortal: boolean; linked: number; lastRunAt: string | null; notes: { toMonday: number; toPortal: number } };

const ICON = { both: ArrowLeftRight, onCreate: CopyPlus, none: Ban } as const;
const TONE = { both: "text-emerald-400", onCreate: "text-amber-400", none: "text-muted-foreground" } as const;

/** « What is synced where »: every line between the portal and Monday, which way it goes, and what never leaves the portal. */
export function MondaySyncMap({ base }: { base: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ["monday-sync-map", base], queryFn: () => api.get<MapData>(`${base}-map`), enabled: open, retry: false });
  const p = "clientIntegrations.admin.mondaySync.map";
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Map className="mr-1.5 size-3.5" /> {t(`${p}.button`)}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t(`${p}.title`)}</DialogTitle>
            <DialogDescription>{t(`${p}.intro`)}</DialogDescription>
          </DialogHeader>
          {!data ? (
            <div className="h-24 animate-pulse rounded-lg bg-muted/30" />
          ) : !data.hasHandler ? (
            <p className="text-sm text-muted-foreground">{t(`${p}.none`)}</p>
          ) : (
            <div className="space-y-4 text-sm">
              <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-muted/20 p-3 text-xs">
                <span>{t(`${p}.linked`, { count: data.linked })}</span>
                <span>{data.syncFrom ? t(`${p}.from`, { date: data.syncFrom }) : t(`${p}.noFrom`)}</span>
                <span>{data.pushPortal ? t(`${p}.pushOn`) : t(`${p}.pushOff`)}</span>
                <span>{t(`${p}.notesCount`, { toMonday: data.notes.toMonday, toPortal: data.notes.toPortal })}</span>
                {data.lastRunAt && <span>{t(`${p}.last`, { date: dateTime(data.lastRunAt) })}</span>}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left">
                  <thead className="border-b text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-3">{t(`${p}.portal`)}</th>
                      <th className="px-3 py-2 text-center">{t(`${p}.way`)}</th>
                      <th className="px-3 py-2">{t(`${p}.monday`)}</th>
                      <th className="py-2 pl-3">{t(`${p}.detail`)}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.rows.map((r) => {
                      const Icon = ICON[r.direction];
                      return (
                        <tr key={r.key} className={cn(r.direction === "none" && "opacity-70")}>
                          <td className="py-2 pr-3 font-medium">{t(`${p}.rows.${r.key}.portal`)}</td>
                          <td className={cn("px-3 py-2", TONE[r.direction])}>
                            <span className="flex items-center justify-center gap-1.5 whitespace-nowrap text-xs">
                              <Icon className="size-4" /> {t(`${p}.dir.${r.direction}`)}
                            </span>
                          </td>
                          <td className="px-3 py-2">{t(`${p}.rows.${r.key}.monday`)}</td>
                          <td className="py-2 pl-3 text-xs text-muted-foreground">{t(`${p}.rows.${r.key}.note`)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
