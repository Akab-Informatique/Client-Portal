import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, Check, KeyRound, ListChecks, Loader2, LogOut, Plus, ShieldCheck, ShieldOff, Trash2, UsersRound, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { errorText, PasswordDialog, SecretDialog, type GGroup, type GUserDetail } from "./googleCommon";

type Detail = { user: GUserDetail; groups: { id: string; email: string; name: string }[]; protectedAccount: boolean };
const FIELDS = ["givenName", "familyName", "title", "department", "workPhone", "recoveryEmail", "recoveryPhone"] as const;
type Field = (typeof FIELDS)[number];

/** A user of the company's Google Workspace in a window over the list: information (editable), addresses, groups and security. */
export function GoogleUserWindow({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const manage = can("clientGoogle.manageUsers");
  const manageGroups = can("clientGoogle.manageGroups");
  const k = ["client-google", "user", userId];
  const q = useQuery({ queryKey: k, queryFn: () => api.get<Detail>(`/client-google/users/${encodeURIComponent(userId)}`) });
  const [form, setForm] = useState<Record<Field, string> | null>(null);
  const [alias, setAlias] = useState("");
  const [groupId, setGroupId] = useState("");
  const [shown, setShown] = useState<{ title: string; hint: string; values: string[] } | null>(null);
  const [pw, setPw] = useState<{ email: string; password: string } | null>(null);
  const u = q.data?.user;
  const groups = useQuery({ queryKey: ["client-google", "groups"], queryFn: () => api.get<GGroup[]>("/client-google/groups"), enabled: manageGroups });
  useEffect(() => {
    if (u && !form) setForm(Object.fromEntries(FIELDS.map((f) => [f, u[f]])) as Record<Field, string>);
  }, [u, form]);
  const done = () => {
    void qc.invalidateQueries({ queryKey: k });
    void qc.invalidateQueries({ queryKey: ["client-google", "users"] });
  };
  const fail = (e: unknown) => toast.error(errorText(t, e));
  const base = `/client-google/users/${encodeURIComponent(userId)}`;
  const save = useMutation({
    mutationFn: () => api.patch(base, Object.fromEntries(FIELDS.filter((f) => u && form && form[f] !== u[f]).map((f) => [f, form![f]]))),
    onSuccess: () => {
      setForm(null);
      done();
      toast.success(t("clientGoogle.win.saved"));
    },
    onError: fail,
  });
  const mustChange = useMutation({ mutationFn: (v: boolean) => api.patch(base, { mustChangePassword: v }), onSuccess: done, onError: fail });
  const suspend = useMutation({ mutationFn: (v: boolean) => api.put(`${base}/suspended`, { suspended: v }), onSuccess: done, onError: fail });
  const reset = useMutation({
    mutationFn: () => api.post<{ email: string; temporaryPassword: string }>(`${base}/reset-password`, {}),
    onSuccess: (r) => setPw({ email: r.email, password: r.temporaryPassword }),
    onError: fail,
  });
  const signOut = useMutation({ mutationFn: () => api.post(`${base}/sign-out`, {}), onSuccess: () => toast.success(t("clientGoogle.win.signedOut")), onError: fail });
  const twoStepOff = useMutation({
    mutationFn: () => api.post(`${base}/two-step/off`, {}),
    onSuccess: () => {
      done();
      toast.success(t("clientGoogle.win.twoStepOffDone"));
    },
    onError: fail,
  });
  const codes = useMutation({
    mutationFn: () => api.post<{ email: string; codes: string[] }>(`${base}/backup-codes`, {}),
    onSuccess: (r) => setShown({ title: t("clientGoogle.win.codesTitle"), hint: t("clientGoogle.win.codesHint", { email: r.email }), values: r.codes }),
    onError: fail,
  });
  const addAlias = useMutation({
    mutationFn: () => api.post(`${base}/aliases`, { alias: alias.trim() }),
    onSuccess: () => {
      setAlias("");
      done();
    },
    onError: fail,
  });
  const delAlias = useMutation({ mutationFn: (a: string) => api.del(`${base}/aliases/${encodeURIComponent(a)}`), onSuccess: done, onError: fail });
  const addGroup = useMutation({
    mutationFn: () => api.post(`/client-google/groups/${encodeURIComponent(groupId)}/members`, { email: u!.email, role: "MEMBER" }),
    onSuccess: () => {
      setGroupId("");
      done();
      void qc.invalidateQueries({ queryKey: ["client-google", "groups"] });
    },
    onError: fail,
  });
  const leaveGroup = useMutation({
    mutationFn: (gid: string) => api.del(`/client-google/groups/${encodeURIComponent(gid)}/members/${encodeURIComponent(u!.email)}`),
    onSuccess: () => {
      done();
      void qc.invalidateQueries({ queryKey: ["client-google", "groups"] });
    },
    onError: fail,
  });
  const ask = (title: string, description: string, confirmLabel: string, run: () => void) => void confirm({ title, description, confirmLabel }).then((ok) => ok && run());
  const dirty = !!(u && form && FIELDS.some((f) => form[f] !== u[f]));
  const lock = !manage || q.data?.protectedAccount;
  const left = (q.data?.groups ?? []).map((g) => g.id);
  const open = (groups.data ?? []).filter((g) => !left.includes(g.id));
  const label = (f: Field) => t(`clientGoogle.win.f.${f}`);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogTitle className="flex flex-wrap items-center gap-2">
          {u?.name ?? t("clientGoogle.win.loading")}
          {u?.admin && <Badge variant="outline" className="border-[color:var(--gold)]/40 text-primary">{t("clientGoogle.users.admin")}</Badge>}
          {u?.suspended && <Badge variant="secondary">{t("clientGoogle.users.suspended")}</Badge>}
          {u?.archived && <Badge variant="secondary">{t("clientGoogle.win.archived")}</Badge>}
        </DialogTitle>
        <DialogDescription>{u?.email ?? ""}</DialogDescription>
        {q.isLoading || !u || !form ? (
          q.isError ? <p className="text-sm text-destructive">{errorText(t, q.error)}</p> : <Skeleton className="h-64 rounded-xl" />
        ) : (
          <div className="space-y-5">
            {q.data?.protectedAccount && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{t("clientGoogle.errors.protected_account")}</p>}

            {/* quick actions: small icons */}
            {manage && (
              <div className="flex flex-wrap gap-1.5">
                <IconBtn icon={KeyRound} label={t("clientGoogle.users.reset")} disabled={lock || reset.isPending} onClick={() => ask(t("clientGoogle.users.resetTitle", { email: u.email }), t("clientGoogle.users.resetText"), t("clientGoogle.users.reset"), () => reset.mutate())} />
                <IconBtn icon={LogOut} label={t("clientGoogle.win.signOut")} disabled={lock || signOut.isPending} onClick={() => ask(t("clientGoogle.win.signOutTitle", { email: u.email }), t("clientGoogle.win.signOutText"), t("clientGoogle.win.signOut"), () => signOut.mutate())} />
                <IconBtn icon={ListChecks} label={t("clientGoogle.win.codes")} disabled={lock || codes.isPending} onClick={() => ask(t("clientGoogle.win.codesAsk", { email: u.email }), t("clientGoogle.win.codesText"), t("clientGoogle.win.codes"), () => codes.mutate())} />
                {u.twoStep && <IconBtn icon={ShieldOff} label={t("clientGoogle.win.twoStepOff")} disabled={lock || twoStepOff.isPending} onClick={() => ask(t("clientGoogle.win.twoStepOffTitle", { email: u.email }), t("clientGoogle.win.twoStepOffText"), t("clientGoogle.win.twoStepOff"), () => twoStepOff.mutate())} />}
                <IconBtn
                  icon={u.suspended ? Check : Ban}
                  label={u.suspended ? t("clientGoogle.users.reactivate") : t("clientGoogle.users.suspend")}
                  tone={u.suspended ? "text-emerald-400" : "text-destructive"}
                  disabled={lock || suspend.isPending}
                  onClick={() => ask(t(u.suspended ? "clientGoogle.users.reactivateTitle" : "clientGoogle.users.suspendTitle", { email: u.email }), t(u.suspended ? "clientGoogle.users.reactivateText" : "clientGoogle.users.suspendText"), t(u.suspended ? "clientGoogle.users.reactivate" : "clientGoogle.users.suspend"), () => suspend.mutate(!u.suspended))}
                />
              </div>
            )}

            {/* information */}
            <section className="space-y-3">
              <h3 className="text-sm font-semibold">{t("clientGoogle.win.info")}</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {FIELDS.map((f) => (
                  <div key={f} className="space-y-1.5">
                    <Label htmlFor={`gw-${f}`}>{label(f)}</Label>
                    <Input id={`gw-${f}`} value={form[f]} disabled={!manage} placeholder={f === "recoveryPhone" ? "+15145551234" : undefined} onChange={(e) => setForm((v) => ({ ...v!, [f]: e.target.value }))} />
                  </div>
                ))}
              </div>
              <dl className="grid gap-x-6 gap-y-1 text-xs text-muted-foreground sm:grid-cols-3">
                <div>
                  <dt className="inline">{t("clientGoogle.win.lastLogin")} : </dt>
                  <dd className="inline text-foreground">{u.lastLogin ? relativeTime(u.lastLogin) : t("clientGoogle.users.neverLogged")}</dd>
                </div>
                <div>
                  <dt className="inline">{t("clientGoogle.win.created")} : </dt>
                  <dd className="inline text-foreground">{u.created ? u.created.slice(0, 10) : "—"}</dd>
                </div>
                <div>
                  <dt className="inline">{t("clientGoogle.win.orgUnit")} : </dt>
                  <dd className="inline text-foreground">{u.orgUnit}</dd>
                </div>
              </dl>
              {manage && (
                <div className="flex justify-end">
                  <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
                    {save.isPending && <Loader2 className="size-4 animate-spin" />} {t("clientGoogle.win.save")}
                  </Button>
                </div>
              )}
            </section>

            {/* security */}
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                <ShieldCheck className="size-4 text-primary" /> {t("clientGoogle.win.security")}
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="outline" className={cn(u.twoStep ? "border-emerald-500/40 text-emerald-300" : "border-amber-500/40 text-amber-300")}>
                  {u.twoStep ? t("clientGoogle.win.twoStepOn") : t("clientGoogle.win.twoStepOffState")}
                </Badge>
                {u.twoStepEnforced && <Badge variant="outline">{t("clientGoogle.win.twoStepEnforced")}</Badge>}
                <label className="ml-auto flex items-center gap-2 text-muted-foreground">
                  <input type="checkbox" className="size-4 accent-[color:var(--gold)]" checked={u.mustChangePassword} disabled={lock || mustChange.isPending} onChange={(e) => mustChange.mutate(e.target.checked)} />
                  {t("clientGoogle.win.mustChange")}
                </label>
              </div>
            </section>

            {/* aliases */}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("clientGoogle.win.aliases")}</h3>
              <div className="flex flex-wrap gap-1.5">
                {u.aliases.map((a) => (
                  <Badge key={a} variant="outline" className="gap-1 pr-1">
                    {a}
                    {manage && (
                      <button type="button" className="rounded p-0.5 hover:bg-destructive/20" aria-label={t("clientGoogle.groups.delete")} onClick={() => delAlias.mutate(a)}>
                        <X className="size-3" />
                      </button>
                    )}
                  </Badge>
                ))}
                {!u.aliases.length && <span className="text-xs text-muted-foreground">{t("clientGoogle.win.noAliases")}</span>}
              </div>
              {manage && (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (alias.trim()) addAlias.mutate();
                  }}
                >
                  <Input className="h-9 flex-1" type="email" value={alias} onChange={(e) => setAlias(e.target.value)} placeholder={t("clientGoogle.win.aliasPlaceholder")} />
                  <Button type="submit" size="sm" disabled={addAlias.isPending}>
                    <Plus className="size-4" /> {t("clientGoogle.groups.addMember")}
                  </Button>
                </form>
              )}
            </section>

            {/* groups */}
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                <UsersRound className="size-4 text-primary" /> {t("clientGoogle.tabs.groups")}
              </h3>
              <ul className="divide-y rounded-xl border">
                {q.data?.groups.map((g) => (
                  <li key={g.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">
                      {g.name} <span className="text-xs text-muted-foreground">{g.email}</span>
                    </span>
                    {manageGroups && (
                      <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={leaveGroup.isPending} onClick={() => leaveGroup.mutate(g.id)}>
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </li>
                ))}
                {!q.data?.groups.length && <li className="p-3 text-center text-xs text-muted-foreground">{t("clientGoogle.win.noGroups")}</li>}
              </ul>
              {manageGroups && open.length > 0 && (
                <div className="flex gap-2">
                  <select className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                    <option value="">{t("clientGoogle.win.pickGroup")}</option>
                    {open.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} — {g.email}
                      </option>
                    ))}
                  </select>
                  <Button size="sm" disabled={!groupId || addGroup.isPending} onClick={() => addGroup.mutate()}>
                    <Plus className="size-4" /> {t("clientGoogle.groups.addMember")}
                  </Button>
                </div>
              )}
            </section>
          </div>
        )}
        {pw && <PasswordDialog email={pw.email} password={pw.password} onClose={() => setPw(null)} />}
        {shown && <SecretDialog {...shown} onClose={() => setShown(null)} />}
      </DialogContent>
    </Dialog>
  );
}

function IconBtn({ icon: Icon, label, onClick, disabled, tone }: { icon: typeof KeyRound; label: string; onClick: () => void; disabled?: boolean; tone?: string }) {
  return (
    <Button size="sm" variant="outline" className="h-8 gap-1.5 px-2.5 text-xs" title={label} aria-label={label} disabled={disabled} onClick={onClick}>
      <Icon className={cn("size-3.5", tone)} /> {label}
    </Button>
  );
}
