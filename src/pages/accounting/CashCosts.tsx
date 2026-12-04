import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Globe, Link2, Loader2, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { money } from "@/pages/crm/shared";
import { shortDate } from "@/pages/tickets/shared";

type Cadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly" | "once";
type CostItem = { itemKey: string; connector: string; vendorKey: string; vendorName: string; label: string; amountCents: number; cadence: Cadence; monthlyCents: number; date: string; clientHint?: string | null; amountUnknown?: boolean; expires?: string | null };
type Reason = "line_missing" | "line_ended" | "contract_inactive" | "contract_missing" | "no_billing_item" | "charge_missing" | "charge_not_billable" | "charge_not_in_billing" | "charge_excluded";
type LinkRow = { id: string; itemKey?: string | null; vendorKey?: string | null; vendorName?: string | null; kind: string; clientId?: string | null; clientName?: string | null; targetId?: string | null; targetLabel?: string | null; shareCents?: number | null; note?: string | null };
type Total = { count: number; monthlyCents?: number; lossCents?: number };
type Connector = { key: string; label: { fr: string; en: string }; ready: boolean };
type Report = {
  days: number;
  totals: { unmatched: Total; notBilled: Total; belowCost: Total };
  unmatched: CostItem[];
  notBilled: (CostItem & { linkId: string | null; auto: boolean; reason: Reason; client: { id: string; name: string } | null; target: { kind: string; id: string; label: string } | null })[];
  expiring?: (CostItem & { reason: "unlinked" | "contract_inactive"; daysLeft: number })[];
  belowCost: { type: "line" | "charge" | "link"; itemKey: string | null; clientId: string | null; clientName: string; label: string; priceCents: number; costCents: number; lossCents: number; target?: unknown }[];
  byConnector: (Connector & { items: number; monthlyCents: number; unmatched: number; unmatchedMonthlyCents: number })[];
  connectors: Connector[];
  links: LinkRow[];
};
type Targets = {
  contracts: { id: string; label: string; billingPeriod?: string; bundlePriceCents?: number | null; lines: { id: string; label: string; quantity: number; priceCents: number; costCents: number; kind?: string; source?: string }[] }[];
  charges: { id: string; label: string; quantity: number; priceCents: number; costCents: number; billable: boolean; date: string }[];
};
const KEY = ["cost-check", "report"];
const errMsg = (t: TFunction, e: unknown) => t(`costCheck.errors.${e instanceof ApiError ? e.message : "other"}`, { defaultValue: t("costCheck.errors.other") });

/** Suivi du cash flow › Coûts vs facturation: vendor costs against what is billed to clients. */
export function CashCosts() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("en") ? "en" : "fr";
  const manage = useCan()("accounting.manage");
  const qc = useQueryClient();
  const [days, setDays] = useState("90");
  const [linking, setLinking] = useState<CostItem | null>(null);
  const q = useQuery({ queryKey: [...KEY, days], queryFn: () => api.get<Report>(`/cost-check/report?days=${days}`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: KEY });
  const unlink = useMutation({
    mutationFn: (id: string) => api.del(`/cost-check/links/${id}`),
    onSuccess: () => {
      toast.success(t("costCheck.links.removed"));
      refresh();
    },
    onError: (e) => toast.error(errMsg(t, e)),
  });
  const gd = useQuery({ queryKey: ["cost-check", "godaddy"], queryFn: () => api.get<{ ready: boolean; lastSync: { ok: boolean; at: string; error?: string; domains?: number } | null }>("/cost-check/godaddy") });
  const gdSync = useMutation({
    mutationFn: () => api.post<{ ok: boolean; domains?: number; removed?: number; error?: string }>("/cost-check/godaddy/sync", {}),
    onSuccess: (r) => {
      if (r.ok) toast.success(t("costCheck.godaddy.synced", { count: r.domains ?? 0, removed: r.removed ?? 0 }));
      else toast.error(t(`costCheck.errors.${r.error ?? "other"}`, { defaultValue: t("costCheck.errors.other") }));
      void qc.invalidateQueries({ queryKey: ["cost-check"] });
    },
    onError: (e) => toast.error(errMsg(t, e)),
  });
  const r = q.data;
  const totals = r?.totals;
  const cadenceText = (c: Cadence) => t(`costCheck.cadence.${c}`);
  const m = (c?: number) => money(c ?? 0, i18n.language);

  const Tile = ({ k, tot }: { k: "unmatched" | "notBilled" | "belowCost"; tot?: Total }) => {
    const bad = (tot?.count ?? 0) > 0;
    return (
      <div className={cn("glass rounded-2xl border p-4", bad && "border-red-500/40")}>
        <p className="text-xs text-muted-foreground">{t(`costCheck.tiles.${k}`)}</p>
        <p className={cn("mt-1 text-2xl font-semibold tabular-nums", bad && "text-red-400")}>{tot?.count ?? 0}</p>
        <p className={cn("text-sm tabular-nums", bad ? "text-red-400" : "text-muted-foreground")}>
          {m((tot?.monthlyCents ?? tot?.lossCents))} {t("costCheck.perMonth")}
        </p>
      </div>
    );
  };
  const ClientLink = ({ id, name }: { id?: string | null; name?: string | null }) =>
    id ? (
      <Link to={`/crm/clients/${id}`} className="underline-offset-2 hover:underline">
        {name ?? id}
      </Link>
    ) : (
      <span>{name ?? ""}</span>
    );
  const Amount = ({ i }: { i: CostItem }) => (
    <div className="text-right">
      {i.amountUnknown ? (
        <p className="text-xs italic text-muted-foreground">{t("costCheck.amountUnknown")}</p>
      ) : (
        <>
          <p className="font-semibold tabular-nums">{m(i.amountCents)}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {m(i.monthlyCents)} {t("costCheck.perMonth")}
          </p>
        </>
      )}
    </div>
  );
  const ItemInfo = ({ i }: { i: CostItem }) => (
    <div className="min-w-0 flex-1">
      <p className="truncate font-medium">{i.vendorName}</p>
      <p className="truncate text-xs text-muted-foreground">{i.label}</p>
      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="rounded-full border px-1.5">{i.connector}</span>
        <span>{cadenceText(i.cadence)}</span>
        {i.date && <span>{shortDate(i.date)}</span>}
      </p>
    </div>
  );
  const Section = ({ k, count, children }: { k: "unmatched" | "notBilled" | "belowCost"; count: number; children: React.ReactNode }) => (
    <div className="glass overflow-hidden rounded-2xl border">
      <div className="border-b px-4 py-2.5">
        <h3 className="text-sm font-semibold">
          {t(`costCheck.sections.${k}`)} <span className="text-muted-foreground">({count})</span>
        </h3>
        <p className="text-xs text-muted-foreground">{t(`costCheck.sections.${k}Hint`)}</p>
      </div>
      {count === 0 ? <p className="p-4 text-sm text-muted-foreground">{t("costCheck.none")}</p> : <ul className="divide-y">{children}</ul>}
    </div>
  );

  return (
    <section className="space-y-4">
      <div className="glass flex flex-wrap items-start justify-between gap-3 rounded-2xl border p-4">
        <div className="max-w-3xl">
          <h2 className="text-lg font-semibold">{t("costCheck.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("costCheck.subtitle")}</p>
        </div>
        {gd.data?.ready && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Globe className="size-4" />
            <span>{gd.data.lastSync ? t("costCheck.godaddy.last", { when: shortDate(gd.data.lastSync.at.slice(0, 10)), count: gd.data.lastSync.domains ?? 0 }) : t("costCheck.godaddy.never")}</span>
            {manage && (
              <Button size="sm" variant="outline" disabled={gdSync.isPending} onClick={() => gdSync.mutate()}>
                {gdSync.isPending && <Loader2 className="size-3.5 animate-spin" />} {t("costCheck.godaddy.sync")}
              </Button>
            )}
          </div>
        )}
        <div className="space-y-1">
          <Label>{t("costCheck.days")}</Label>
          <Select value={days} onValueChange={setDays}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[30, 90, 180, 365].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {t("costCheck.daysOption", { n })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {q.isLoading && <Skeleton className="h-40 rounded-2xl" />}
      {q.isError && <p className="glass rounded-2xl border border-dashed p-4 text-sm text-red-400">{t("costCheck.loadFailed")}</p>}

      {r && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Tile k="unmatched" tot={totals?.unmatched} />
            <Tile k="notBilled" tot={totals?.notBilled} />
            <Tile k="belowCost" tot={totals?.belowCost} />
          </div>

          <Section k="unmatched" count={r.unmatched?.length ?? 0}>
            {(r.unmatched ?? []).map((i) => (
              <li key={i.itemKey} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <ItemInfo i={i} />
                <Amount i={i} />
                {manage && (
                  <Button size="sm" variant="outline" onClick={() => setLinking(i)}>
                    <Link2 className="size-3.5" /> {t("costCheck.associate")}
                  </Button>
                )}
              </li>
            ))}
          </Section>

          <Section k="notBilled" count={r.notBilled?.length ?? 0}>
            {(r.notBilled ?? []).map((n) => (
              <li key={n.itemKey} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <ItemInfo i={n} />
                <div className="text-xs text-muted-foreground">
                  <p>
                    {t("costCheck.row.linkedTo")} <ClientLink id={n.client?.id} name={n.client?.name ?? n.clientHint} />
                  </p>
                  {n.target?.label && <p>{n.target.label}</p>}
                  <span className="mt-1 inline-block rounded-full bg-red-500/15 px-2 py-0.5 text-red-400">{t(`costCheck.reason.${n.reason}`, { defaultValue: n.reason })}</span>
                </div>
                <Amount i={n} />
                {manage && n.linkId && !n.auto && (
                  <Button size="sm" variant="ghost" disabled={unlink.isPending} onClick={() => window.confirm(t("costCheck.links.confirm")) && unlink.mutate(n.linkId!)}>
                    <Unlink className="size-3.5" />
                  </Button>
                )}
              </li>
            ))}
          </Section>

          {(r.expiring?.length ?? 0) > 0 && (
            <div className="glass overflow-hidden rounded-2xl border border-amber-500/40">
              <div className="border-b px-4 py-2.5">
                <h3 className="text-sm font-semibold">
                  {t("costCheck.expiring.title")} <span className="text-muted-foreground">({r.expiring!.length})</span>
                </h3>
                <p className="text-xs text-muted-foreground">{t("costCheck.expiring.hint")}</p>
              </div>
              <ul className="divide-y">
                {r.expiring!.map((e) => (
                  <li key={e.itemKey} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                    <ItemInfo i={e} />
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-400">
                      {e.daysLeft < 0 ? t("costCheck.expiring.expired") : t("costCheck.expiring.inDays", { count: e.daysLeft })} · {t(`costCheck.expiring.${e.reason}`)}
                    </span>
                    {manage && e.reason === "unlinked" && (
                      <Button size="sm" variant="outline" onClick={() => setLinking(e)}>
                        <Link2 className="size-3.5" /> {t("costCheck.associate")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Section k="belowCost" count={r.belowCost?.length ?? 0}>
            {(r.belowCost ?? []).map((b, idx) => (
              <li key={`${b.itemKey}-${b.label}-${idx}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    <ClientLink id={b.clientId} name={b.clientName} />
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {t(`costCheck.kind.${b.type}`, { defaultValue: b.type })} · {b.label}
                  </p>
                </div>
                <div className="text-right text-xs text-muted-foreground tabular-nums">
                  <p>
                    {t("costCheck.row.price")} {m(b.priceCents)} · {t("costCheck.row.cost")} {m(b.costCents)}
                  </p>
                  <p className="text-sm font-semibold text-red-400">
                    {t("costCheck.row.gap")} {m(b.lossCents)}{b.type === "link" ? ` ${t("costCheck.perMonth")}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </Section>

          <details className="glass rounded-2xl border">
            <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">{t("costCheck.links.title", { count: r.links?.length ?? 0 })}</summary>
            {(r.links ?? []).length === 0 ? (
              <p className="border-t p-4 text-sm text-muted-foreground">{t("costCheck.links.none")}</p>
            ) : (
              <ul className="divide-y border-t">
                {(r.links ?? []).map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{l.vendorName ?? l.vendorKey ?? l.itemKey ?? ""}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {l.vendorKey && !l.itemKey && `${t("costCheck.links.vendorWide")} · `}
                        {l.kind === "internal" ? t("costCheck.links.internal") : [l.clientName, l.targetLabel].filter(Boolean).join(" · ")}
                        {l.note ? ` — ${l.note}` : ""}
                      </p>
                    </div>
                    {l.shareCents != null && <span className="tabular-nums">{m(l.shareCents)}</span>}
                    {manage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={unlink.isPending}
                        onClick={() => {
                          if (window.confirm(t("costCheck.links.confirm"))) unlink.mutate(l.id);
                        }}
                      >
                        <Unlink className="size-3.5" /> {t("costCheck.links.unlink")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </details>

          <div className="space-y-1 text-xs text-muted-foreground">
            <p className="font-medium">{t("costCheck.connectors.title")}</p>
            <ul className="flex flex-wrap gap-2">
              {(r.byConnector?.length ? r.byConnector : (r.connectors ?? []) as Report["byConnector"]).map((c) => (
                <li key={c.key} className="rounded-full border px-2 py-0.5">
                  {c.label?.[lang] ?? c.key} · {c.items != null && `${c.items} · ${c.unmatched} ${t("costCheck.connectors.unmatched")} · `}<span className={c.ready ? "text-emerald-400" : ""}>{c.ready ? t("costCheck.connectors.ready") : t("costCheck.connectors.notReady")}</span>
                </li>
              ))}
            </ul>
            <p>{t("costCheck.connectors.later")}</p>
          </div>
        </>
      )}

      {linking && <LinkDialog item={linking} onClose={() => setLinking(null)} onDone={refresh} />}
    </section>
  );
}

type Mode = "internal" | "contract_service" | "contract" | "charge";

function LinkDialog({ item, onClose, onDone }: { item: CostItem; onClose: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const [mode, setMode] = useState<Mode>("contract_service");
  const [search, setSearch] = useState("");
  const [clientId, setClientId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [share, setShare] = useState("");
  const [note, setNote] = useState("");
  const [all, setAll] = useState(false);
  const clients = useQuery({ queryKey: ["cost-check", "crm-clients"], queryFn: () => api.get<{ id: string; name: string; active?: boolean }[]>("/crm/clients"), staleTime: 5 * 60_000 });
  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (clients.data ?? []).filter((c) => c.active !== false && (!s || c.name.toLowerCase().includes(s))).slice(0, 80);
  }, [clients.data, search]);
  const targets = useQuery({ queryKey: ["cost-check", "targets", clientId], queryFn: () => api.get<Targets>(`/cost-check/targets?clientId=${encodeURIComponent(clientId)}`), enabled: mode !== "internal" && Boolean(clientId) });
  const options = useMemo(() => {
    const d = targets.data;
    if (!d) return [] as { id: string; label: string }[];
    if (mode === "contract_service") return (d.contracts ?? []).flatMap((c) => (c.lines ?? []).map((l) => ({ id: l.id, label: `${c.label} · ${l.label} (${money(l.priceCents ?? 0, i18n.language)})` })));
    if (mode === "contract") return (d.contracts ?? []).map((c) => ({ id: c.id, label: c.label }));
    return (d.charges ?? []).map((c) => ({ id: c.id, label: `${c.label} (${money(c.priceCents ?? 0, i18n.language)})` }));
  }, [targets.data, mode, i18n.language]);

  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { kind: mode };
      if (all) body.vendorKey = item.vendorKey;
      else body.itemKey = item.itemKey;
      if (mode !== "internal") {
        body.clientId = clientId;
        body.targetId = targetId;
      }
      const cents = Math.round(Number(share.replace(/[\s$]/g, "").replace(",", ".")) * 100);
      if (share.trim() && Number.isFinite(cents)) body.shareCents = cents;
      if (note.trim()) body.note = note.trim();
      return api.post("/cost-check/links", body);
    },
    onSuccess: () => {
      toast.success(t("costCheck.assoc.saved"));
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errMsg(t, e)),
  });
  const ready = mode === "internal" || (Boolean(clientId) && Boolean(targetId));
  const selectCls = "h-9 w-full rounded-md border bg-background px-2 text-sm";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("costCheck.assoc.title")}</DialogTitle>
          <DialogDescription>
            {item.vendorName} · {item.label} · {money(item.amountCents ?? 0, i18n.language)}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) save.mutate();
          }}
        >
          <p className="text-sm text-muted-foreground">{t("costCheck.assoc.text")}</p>
          <div className="space-y-1">
            <Label>{t("costCheck.assoc.targetKind")}</Label>
            <select
              className={selectCls}
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as Mode);
                setTargetId("");
              }}
            >
              <option value="internal">{t("costCheck.assoc.internal")}</option>
              <option value="contract_service">{t("costCheck.assoc.contract_service")}</option>
              <option value="contract">{t("costCheck.assoc.contract")}</option>
              <option value="charge">{t("costCheck.assoc.charge")}</option>
            </select>
          </div>
          {mode !== "internal" && (
            <>
              <div className="space-y-1">
                <Label htmlFor="cc-client">{t("costCheck.assoc.client")}</Label>
                <Input id="cc-client" value={search} placeholder={t("costCheck.assoc.clientSearch")} onChange={(e) => setSearch(e.target.value)} />
                <select
                  className={selectCls}
                  aria-label={t("costCheck.assoc.client")}
                  value={clientId}
                  onChange={(e) => {
                    setClientId(e.target.value);
                    setTargetId("");
                  }}
                >
                  <option value="">{t("costCheck.assoc.clientNone")}</option>
                  {clientId && !list.some((c) => String(c.id) === clientId) && <option value={clientId}>{(clients.data ?? []).find((c) => String(c.id) === clientId)?.name ?? clientId}</option>}
                  {list.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              {clientId && (
                <div className="space-y-1">
                  <Label>{t("costCheck.assoc.target")}</Label>
                  {targets.isLoading ? (
                    <Skeleton className="h-9" />
                  ) : options.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t("costCheck.assoc.noTargets")}</p>
                  ) : (
                    <select className={selectCls} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                      <option value="">{t("costCheck.assoc.targetNone")}</option>
                      {options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="cc-share">{t("costCheck.assoc.share")}</Label>
                <Input id="cc-share" inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} />
                <p className="text-xs text-muted-foreground">{t("costCheck.assoc.shareHint")}</p>
              </div>
            </>
          )}
          <div className="space-y-1">
            <Label htmlFor="cc-note">{t("costCheck.assoc.note")}</Label>
            <Input id="cc-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> {t("costCheck.assoc.all")}
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("costCheck.assoc.cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending || !ready}>
              {save.isPending && <Loader2 className="size-3.5 animate-spin" />} {t("costCheck.assoc.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
