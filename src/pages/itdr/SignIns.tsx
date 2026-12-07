import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, Search, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Pager } from "@/components/Pager";
import { api, ApiError } from "@/lib/api";
import { dateTime } from "@/lib/format";
import type { SignIn, TenantView } from "../../../shared/itdr";
import { RiskPill } from "./UserDrawer";

const selectCls = "h-9 rounded-md border bg-transparent px-2 text-sm";

/** Connexions tab: the sign-in log of the last 30 days */
export function SignInsTab({ tenant }: { tenant: string }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [ok, setOk] = useState("");
  const [legacy, setLegacy] = useState(false);
  const [country, setCountry] = useState("");
  const [risk, setRisk] = useState("");
  const [hours, setHours] = useState("168");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);

  useEffect(() => {
    const h = setTimeout(() => setDq(q.trim()), 300);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => setPage(1), [dq, ok, legacy, country, risk, hours, size, tenant]);

  const params = new URLSearchParams({ offset: String((page - 1) * size), limit: String(size), hours });
  if (dq) params.set("q", dq);
  if (ok) params.set("ok", ok);
  if (legacy) params.set("legacy", "1");
  if (country.trim()) params.set("country", country.trim().toUpperCase());
  if (risk) params.set("risk", risk);

  const tenants = useQuery({ queryKey: ["itdr", "tenants"], queryFn: () => api.get<{ tenants: TenantView[] }>("/itdr/tenants"), staleTime: 30_000 });
  const cap = tenants.data?.tenants.find((x) => x.id === tenant)?.capabilities.signins;
  const res = useQuery({ queryKey: ["itdr", "signins", tenant, params.toString()], queryFn: () => api.get<{ items: SignIn[]; total: number }>(`/itdr/tenants/${tenant}/signins?${params}`), placeholderData: keepPreviousData, retry: false });
  const items = res.data?.items ?? [];

  return (
    <div className="space-y-4">
      {cap && !cap.ok && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            {t("itdrId.unavailable")}. {t("itdrId.signIns.unavailable")}
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("itdrId.signIns.search")} className="pl-8" />
        </div>
        <select value={ok} onChange={(e) => setOk(e.target.value)} className={selectCls} aria-label={t("itdrId.signIns.colResult")}>
          <option value="" className="bg-background">{t("itdrId.signIns.all")}</option>
          <option value="0" className="bg-background">{t("itdrId.signIns.failedOnly")}</option>
          <option value="1" className="bg-background">{t("itdrId.signIns.okOnly")}</option>
        </select>
        <select value={hours} onChange={(e) => setHours(e.target.value)} className={selectCls} aria-label={t("itdrId.signIns.hours")}>
          {["24", "72", "168", "720"].map((h) => (
            <option key={h} value={h} className="bg-background">{t(`itdrId.signIns.h${h}`)}</option>
          ))}
        </select>
        <select value={risk} onChange={(e) => setRisk(e.target.value)} className={selectCls} aria-label={t("itdrId.signIns.risk")}>
          <option value="" className="bg-background">{t("itdrId.signIns.anyRisk")}</option>
          {["high", "medium", "low"].map((r) => (
            <option key={r} value={r} className="bg-background">{t(`itdrId.users.risk_${r}`)}</option>
          ))}
        </select>
        <Input value={country} onChange={(e) => setCountry(e.target.value.slice(0, 2))} placeholder={t("itdrId.signIns.country")} className="w-28" />
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={legacy} onChange={(e) => setLegacy(e.target.checked)} className="size-4 accent-[color:var(--gold)]" />
          {t("itdrId.signIns.legacy")}
        </label>
        {res.isFetching && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      </div>

      {res.isError && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
          <AlertTriangle className="size-4 shrink-0" />
          {t("itdrId.loadFailed", { code: res.error instanceof ApiError ? res.error.code : "error" })}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border bg-background/40">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <th className="px-3 py-2 font-medium">{t("itdrId.signIns.colWhen")}</th>
                <th className="px-3 py-2 font-medium">{t("itdrId.signIns.colUser")}</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">{t("itdrId.signIns.colApp")}</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">{t("itdrId.signIns.colPlace")}</th>
                <th className="hidden px-3 py-2 font-medium xl:table-cell">{t("itdrId.signIns.colClient")}</th>
                <th className="hidden px-3 py-2 font-medium lg:table-cell">{t("itdrId.signIns.colMfa")}</th>
                <th className="px-3 py-2 font-medium">{t("itdrId.signIns.colResult")}</th>
              </tr>
            </thead>
            <tbody>
              {res.isLoading && (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center"><Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" /></td>
                </tr>
              )}
              {!res.isLoading && items.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-muted-foreground">{t("itdrId.none")}</td>
                </tr>
              )}
              {items.map((s) => (
                <tr key={s.id} className="border-b align-top last:border-0">
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{dateTime(s.at)}</td>
                  <td className="max-w-[14rem] px-3 py-2">
                    <p className="truncate">{s.upn}</p>
                    <p className="truncate text-xs text-muted-foreground md:hidden">{s.app}</p>
                    {s.riskLevel && s.riskLevel !== "none" && <RiskPill level={s.riskLevel} />}
                  </td>
                  <td className="hidden max-w-[12rem] truncate px-3 py-2 md:table-cell">{s.app || "—"}</td>
                  <td className="hidden px-3 py-2 sm:table-cell">
                    <p className="whitespace-nowrap">{[s.city, s.country].filter(Boolean).join(", ") || "—"}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">{s.ip}</p>
                  </td>
                  <td className="hidden px-3 py-2 xl:table-cell">{s.client ? <Badge variant="outline">{s.client}</Badge> : "—"}</td>
                  <td className="hidden px-3 py-2 text-xs lg:table-cell">{s.mfa === null ? "—" : s.mfa ? t("itdrId.signIns.mfaYes") : t("itdrId.signIns.mfaNo")}</td>
                  <td className="px-3 py-2">
                    {s.ok ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-300"><CheckCircle2 className="size-4" />{t("itdrId.signIns.success")}</span>
                    ) : (
                      <span className="inline-flex items-start gap-1 text-xs text-red-300"><XCircle className="mt-0.5 size-4 shrink-0" /><span className="max-w-[12rem] break-words">{s.failure || t("itdrId.signIns.failure")}</span></span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager total={res.data?.total ?? 0} page={page} size={size} onPage={setPage} onSize={setSize} />
      </div>
    </div>
  );
}
