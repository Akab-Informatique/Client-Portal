import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, CheckCircle2, Copy, KeyRound, Loader2, LogOut, ShieldAlert, ShieldCheck, Trash2, UserCheck, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { api, ApiError } from "@/lib/api";
import { dateTime, relativeTime } from "@/lib/format";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { SentMailSection } from "./SentMail";
import type { AlertView, DirUser, InboxRule, OAuthGrant, ResponseAction, SignIn } from "../../../shared/itdr";

type Detail = { user: DirUser; signIns: SignIn[]; rules: InboxRule[]; grants: OAuthGrant[]; alerts: AlertView[]; methods: { id: string; type: string; detail: string }[] };

const SEV: Record<string, string> = {
  critical: "border-red-500/40 bg-red-500/10 text-red-300",
  high: "border-orange-500/40 bg-orange-500/10 text-orange-300",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  low: "border-sky-500/40 bg-sky-500/10 text-sky-300",
  info: "border-slate-500/40 bg-slate-500/10 text-slate-300",
};
const RISK_TONE: Record<string, string> = { high: SEV.critical, medium: SEV.medium, low: SEV.low, none: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300", unknown: SEV.info };

export function RiskPill({ level }: { level: string }) {
  const { t } = useTranslation();
  const k = ["none", "low", "medium", "high"].includes(level) ? level : "unknown";
  return <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium", RISK_TONE[k])}>{t(`itdrId.users.risk_${k}`)}</span>;
}

const ICONS: Record<ResponseAction, typeof LogOut> = {
  revoke_sessions: LogOut,
  disable_account: Ban,
  enable_account: UserCheck,
  force_password_change: KeyRound,
  confirm_compromised: ShieldAlert,
  dismiss_risk: ShieldCheck,
  delete_inbox_rule: Trash2,
};

const suspect = (r: InboxRule) => r.forwardTo.length > 0 || r.redirectTo.length > 0 || r.deletes;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** One response action asked for confirmation, then run (right `itdr.respond`) */
type Pending = { action: ResponseAction; rule?: InboxRule; force?: boolean };

export function UserDrawer({ tenant, userId, onClose }: { tenant: string; userId: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const respond = can("itdr.respond");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["itdr", "user", tenant, userId], queryFn: () => api.get<Detail>(`/itdr/tenants/${tenant}/users/${userId}`), enabled: Boolean(userId), retry: false });
  const [pending, setPending] = useState<Pending | null>(null);
  const [protectedHit, setProtectedHit] = useState(false);
  const [temp, setTemp] = useState<string | null>(null);

  const run = useMutation({
    mutationFn: (p: Pending) => api.post<{ ok: true; tempPassword?: string }>(`/itdr/tenants/${tenant}/users/${userId}/actions/${p.action}`, { confirm: true, ruleId: p.rule?.id, force: p.force ? true : undefined }),
    onSuccess: (r, p) => {
      toast.success(t("itdrId.drawer.done"));
      setPending(null);
      setProtectedHit(false);
      if (r.tempPassword) setTemp(r.tempPassword);
      void qc.invalidateQueries({ queryKey: ["itdr"] });
      if (p.action === "delete_inbox_rule") void q.refetch();
    },
    onError: (e) => {
      const code = e instanceof ApiError ? e.code : "error";
      if (code === "protected_account") {
        setProtectedHit(true);
        return;
      }
      toast.error(t(`itdrId.errors.${code}`, { defaultValue: t("itdrId.errors.generic", { code }) }));
    },
  });

  const d = q.data;
  const u = d?.user;
  const actions: ResponseAction[] = u
    ? [
        "revoke_sessions",
        u.enabled ? "disable_account" : "enable_account",
        "force_password_change",
        ...((u.riskLevel !== "none" && u.riskLevel !== "unknown" ? ["confirm_compromised", "dismiss_risk"] : []) as ResponseAction[]),
      ]
    : [];

  return (
    <>
      <Sheet open={Boolean(userId)} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle className="truncate">{u?.name ?? t("itdrId.drawer.title")}</SheetTitle>
            <SheetDescription className="truncate">{u?.upn ?? ""}</SheetDescription>
          </SheetHeader>
          <div className="space-y-6 px-4 pb-8">
            {q.isLoading && <Loader2 className="mx-auto my-10 size-5 animate-spin text-muted-foreground" />}
            {q.isError && <p className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-300">{t("itdrId.drawer.loadFailed", { code: q.error instanceof ApiError ? q.error.code : "error" })}</p>}
            {d && u && (
              <>
                <Section title={t("itdrId.drawer.summary")}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className={u.enabled ? "border-emerald-500/30 text-emerald-300" : "border-red-500/30 text-red-300"}>
                      {t(u.enabled ? "itdrId.users.enabled" : "itdrId.users.disabled")}
                    </Badge>
                    {u.isGuest && <Badge variant="outline">{t("itdrId.users.guest")}</Badge>}
                    <RiskPill level={u.riskLevel} />
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                    <dt className="text-muted-foreground">{t("itdrId.drawer.created")}</dt>
                    <dd>{u.createdAt ? dateTime(u.createdAt) : "—"}</dd>
                    <dt className="text-muted-foreground">{t("itdrId.drawer.lastSignIn")}</dt>
                    <dd>{u.lastSignInAt ? relativeTime(u.lastSignInAt) : t("itdrId.never")}</dd>
                    <dt className="text-muted-foreground">{t("itdrId.drawer.riskState")}</dt>
                    <dd className="break-words">{u.riskState || "—"}</dd>
                    <dt className="text-muted-foreground">{t("itdrId.drawer.roles")}</dt>
                    <dd className="flex flex-wrap gap-1">{u.roles.length ? u.roles.map((r) => <Badge key={r} variant="outline">{r}</Badge>) : <span className="text-muted-foreground">{t("itdrId.drawer.noRoles")}</span>}</dd>
                  </dl>
                </Section>

                <Section title={t("itdrId.drawer.actions")}>
                  {respond ? (
                    <>
                      <div className="flex flex-wrap gap-2">
                        {actions.map((a) => {
                          const Icon = ICONS[a];
                          return (
                            <Button key={a} variant="outline" size="sm" title={t(`itdrId.actionHelp.${a}`)} onClick={() => setPending({ action: a })}>
                              <Icon className="mr-1 size-4" />
                              {t(`itdrId.actionLabels.${a}`)}
                            </Button>
                          );
                        })}
                      </div>
                      <p className="text-xs text-muted-foreground">{t("itdrId.drawer.actionsHint")}</p>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t("itdrId.drawer.noRights")}</p>
                  )}
                </Section>

                {respond && (
                  <Section title={t("itdrSet.mail.title")}>
                    <SentMailSection tenant={tenant} userId={u.id} />
                  </Section>
                )}

                <Section title={t("itdrId.drawer.methods")}>
                  {d.methods.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("itdrId.drawer.noMethods")}</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {d.methods.map((m) => (
                        <li key={m.id} className="flex items-center gap-2 rounded-lg border bg-background/40 px-3 py-1.5">
                          <ShieldCheck className="size-4 shrink-0 text-emerald-300" />
                          <span className="truncate">{m.type}</span>
                          {m.detail && <span className="truncate text-xs text-muted-foreground">{m.detail}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>

                <Section title={t("itdrId.drawer.alerts")}>
                  {d.alerts.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("itdrId.drawer.noAlerts")}</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {d.alerts.map((a) => (
                        <li key={a.id} className="flex items-start gap-2 rounded-lg border bg-background/40 px-3 py-2 text-sm">
                          <span className={cn("mt-0.5 shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase", SEV[a.severity])}>{a.severity}</span>
                          <span className="min-w-0 flex-1 break-words">{a.title}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{relativeTime(a.lastSeenAt)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>

                <Section title={t("itdrId.drawer.rules")}>
                  {d.rules.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("itdrId.drawer.noRules")}</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {d.rules.map((r) => (
                        <li key={r.id} className={cn("rounded-lg border px-3 py-2 text-sm", suspect(r) ? "border-orange-500/40 bg-orange-500/5" : "bg-background/40")}>
                          <div className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                            {!r.enabled && <Badge variant="outline">{t("itdrId.drawer.ruleOff")}</Badge>}
                            {suspect(r) && <Badge variant="outline" className="border-orange-500/40 text-orange-300">{t("itdrId.drawer.ruleSuspect")}</Badge>}
                            {respond && (
                              <Button variant="ghost" size="icon" className="size-7 text-red-300" aria-label={t("itdrId.drawer.deleteRule")} title={t("itdrId.drawer.deleteRule")} onClick={() => setPending({ action: "delete_inbox_rule", rule: r })}>
                                <Trash2 className="size-4" />
                              </Button>
                            )}
                          </div>
                          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                            {r.forwardTo.length > 0 && <li className="break-all">{t("itdrId.drawer.ruleForward")} {r.forwardTo.join(", ")}</li>}
                            {r.redirectTo.length > 0 && <li className="break-all">{t("itdrId.drawer.ruleRedirect")} {r.redirectTo.join(", ")}</li>}
                            {r.deletes && <li>{t("itdrId.drawer.ruleDeletes")}</li>}
                            {r.markRead && <li>{t("itdrId.drawer.ruleMarkRead")}</li>}
                            {r.moveTo && <li>{t("itdrId.drawer.ruleMove")} {r.moveTo}</li>}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>

                <Section title={t("itdrId.drawer.grants")}>
                  {d.grants.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("itdrId.drawer.noGrants")}</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {d.grants.map((g) => (
                        <li key={g.id} className="rounded-lg border bg-background/40 px-3 py-2 text-sm">
                          <div className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate font-medium">{g.app}</span>
                            {g.consentType === "AllPrincipals" && <Badge variant="outline">{t("itdrId.drawer.allUsers")}</Badge>}
                            {g.publisherVerified === false && <Badge variant="outline" className="border-amber-500/40 text-amber-300">{t("itdrId.drawer.unverified")}</Badge>}
                          </div>
                          <p className="mt-1 break-words font-mono text-[11px] text-muted-foreground">{g.scopes.join(" ")}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>

                <Section title={t("itdrId.drawer.signIns")}>
                  {d.signIns.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("itdrId.drawer.noSignIns")}</p>
                  ) : (
                    <ul className="space-y-1">
                      {d.signIns.slice(0, 20).map((s) => (
                        <li key={s.id} className="flex items-start gap-2 rounded-lg border bg-background/40 px-3 py-1.5 text-xs">
                          {s.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-300" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-red-300" />}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm">{s.app || "—"}</p>
                            <p className="truncate text-muted-foreground">{[s.city, s.country, s.ip, s.client].filter(Boolean).join(" · ")}</p>
                            {!s.ok && s.failure && <p className="truncate text-red-300">{s.failure}</p>}
                          </div>
                          <span className="shrink-0 text-muted-foreground">{relativeTime(s.at)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={Boolean(pending)} onOpenChange={(o) => !o && !run.isPending && (setPending(null), setProtectedHit(false))}>
        <DialogContent className="sm:max-w-md">
          {pending && u && (
            <>
              <DialogHeader>
                <DialogTitle>{protectedHit ? t("itdrId.drawer.protectedTitle") : t("itdrId.drawer.confirmTitle", { action: t(`itdrId.actionLabels.${pending.action}`) })}</DialogTitle>
                <DialogDescription>
                  {protectedHit ? t("itdrId.drawer.protectedText") : pending.rule ? t("itdrId.drawer.confirmDelete", { rule: pending.rule.name, upn: u.upn }) : t("itdrId.drawer.confirmText", { upn: u.upn })}
                </DialogDescription>
              </DialogHeader>
              {!protectedHit && <p className="text-sm text-muted-foreground">{t(`itdrId.actionHelp.${pending.action}`)}</p>}
              <DialogFooter>
                <Button variant="outline" disabled={run.isPending} onClick={() => (setPending(null), setProtectedHit(false))}>
                  {t("itdrId.cancel")}
                </Button>
                <Button variant={pending.action === "delete_inbox_rule" || pending.action === "disable_account" ? "destructive" : "default"} disabled={run.isPending} onClick={() => run.mutate({ ...pending, force: protectedHit || pending.force })}>
                  {run.isPending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Check className="mr-1 size-4" />}
                  {protectedHit ? t("itdrId.drawer.force") : t("itdrId.drawer.run")}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={temp !== null} onOpenChange={(o) => !o && setTemp(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("itdrId.drawer.tempPasswordTitle")}</DialogTitle>
            <DialogDescription>{t("itdrId.drawer.tempPasswordText")}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 select-all break-all rounded-md border bg-background/60 px-3 py-2 font-mono text-sm">{temp}</code>
            <Button
              variant="outline"
              size="icon"
              aria-label={t("itdrId.drawer.copy")}
              onClick={() => {
                if (temp) void navigator.clipboard?.writeText(temp).then(() => toast.success(t("itdrId.drawer.copied")));
              }}
            >
              <Copy className="size-4" />
            </Button>
          </div>
          <DialogFooter>
            <Button onClick={() => setTemp(null)}>{t("itdrId.close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
