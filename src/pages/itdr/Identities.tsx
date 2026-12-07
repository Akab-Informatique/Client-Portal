import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, Search, ShieldOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Pager } from "@/components/Pager";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DirUser } from "../../../shared/itdr";
import { RiskPill, UserDrawer } from "./UserDrawer";

const selectCls = "h-9 rounded-md border bg-transparent px-2 text-sm";

/** Identities tab: every user / guest / admin of the tenant, with a drawer to look closer and respond */
export function IdentitiesTab({ tenant }: { tenant: string }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [risk, setRisk] = useState("");
  const [mfa, setMfa] = useState("");
  const [role, setRole] = useState("all");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const h = setTimeout(() => setDq(q.trim()), 300);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => setPage(1), [dq, risk, mfa, role, size, tenant]);

  const params = new URLSearchParams({ offset: String((page - 1) * size), limit: String(size), role });
  if (dq) params.set("q", dq);
  if (risk) params.set("risk", risk);
  if (mfa) params.set("mfa", mfa);
  const res = useQuery({ queryKey: ["itdr", "users", tenant, params.toString()], queryFn: () => api.get<{ items: DirUser[]; total: number }>(`/itdr/tenants/${tenant}/users?${params}`), placeholderData: keepPreviousData, retry: false });
  const items = res.data?.items ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("itdrId.users.search")} className="pl-8" />
        </div>
        <select value={risk} onChange={(e) => setRisk(e.target.value)} className={selectCls} aria-label={t("itdrId.users.risk")}>
          <option value="" className="bg-background">{t("itdrId.users.allRisks")}</option>
          {["high", "medium", "low", "none"].map((r) => (
            <option key={r} value={r} className="bg-background">{t(`itdrId.users.risk_${r}`)}</option>
          ))}
        </select>
        <select value={mfa} onChange={(e) => setMfa(e.target.value)} className={selectCls} aria-label={t("itdrId.users.mfa")}>
          <option value="" className="bg-background">{t("itdrId.users.allMfa")}</option>
          <option value="yes" className="bg-background">{t("itdrId.users.mfaYes")}</option>
          <option value="no" className="bg-background">{t("itdrId.users.mfaNo")}</option>
        </select>
        <select value={role} onChange={(e) => setRole(e.target.value)} className={selectCls} aria-label={t("itdrId.users.role")}>
          <option value="all" className="bg-background">{t("itdrId.users.allRoles")}</option>
          <option value="privileged" className="bg-background">{t("itdrId.users.privileged")}</option>
          <option value="guest" className="bg-background">{t("itdrId.users.guests")}</option>
        </select>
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
                <th className="px-3 py-2 font-medium">{t("itdrId.users.colUser")}</th>
                <th className="hidden px-3 py-2 font-medium lg:table-cell">{t("itdrId.users.colRoles")}</th>
                <th className="px-3 py-2 font-medium">{t("itdrId.users.colMfa")}</th>
                <th className="px-3 py-2 font-medium">{t("itdrId.users.colRisk")}</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">{t("itdrId.users.colLast")}</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">{t("itdrId.users.colState")}</th>
              </tr>
            </thead>
            <tbody>
              {res.isLoading && (
                <tr>
                  <td colSpan={6} className="px-3 py-10 text-center"><Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" /></td>
                </tr>
              )}
              {!res.isLoading && items.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-10 text-center text-muted-foreground">{t("itdrId.none")}</td>
                </tr>
              )}
              {items.map((u) => (
                <tr key={u.id} tabIndex={0} onClick={() => setOpen(u.id)} onKeyDown={(e) => e.key === "Enter" && setOpen(u.id)} className="cursor-pointer border-b last:border-0 hover:bg-accent/40 focus:bg-accent/40 focus:outline-none">
                  <td className="max-w-[16rem] px-3 py-2">
                    <p className="truncate font-medium">{u.name || u.upn}</p>
                    <p className="truncate text-xs text-muted-foreground">{u.upn}</p>
                  </td>
                  <td className="hidden max-w-[14rem] px-3 py-2 lg:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {u.isGuest && <Badge variant="outline">{t("itdrId.users.guest")}</Badge>}
                      {u.roles.slice(0, 2).map((r) => (
                        <Badge key={r} variant="outline" className="max-w-[10rem] truncate">{r}</Badge>
                      ))}
                      {u.roles.length > 2 && <span className="text-xs text-muted-foreground">+{u.roles.length - 2}</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {u.mfaRegistered === null ? (
                      <span className="text-muted-foreground" title={t("itdrId.unavailable")}>—</span>
                    ) : u.mfaRegistered ? (
                      <CheckCircle2 className="size-4 text-emerald-300" aria-label={t("itdrId.yes")} />
                    ) : (
                      <ShieldOff className="size-4 text-red-300" aria-label={t("itdrId.no")} />
                    )}
                  </td>
                  <td className="px-3 py-2"><RiskPill level={u.riskLevel} /></td>
                  <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-muted-foreground sm:table-cell">{u.lastSignInAt ? relativeTime(u.lastSignInAt) : t("itdrId.never")}</td>
                  <td className="hidden px-3 py-2 md:table-cell">
                    <span className={cn("text-xs", u.enabled ? "text-emerald-300" : "text-red-300")}>{t(u.enabled ? "itdrId.users.enabled" : "itdrId.users.disabled")}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager total={res.data?.total ?? 0} page={page} size={size} onPage={setPage} onSize={setSize} />
      </div>

      <UserDrawer tenant={tenant} userId={open} onClose={() => setOpen(null)} />
    </div>
  );
}
