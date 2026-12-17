import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Cloud, Copy, KeyRound, Loader2, Search, ShieldCheck, ShieldOff, Trash2, UserPlus, Users } from "lucide-react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { PageHeader, Pane, Segmented } from "./ui";

type Dates = { known: boolean; renewsOn: string | null; endsOn: string | null; status: string | null };
type LicenseDetail = Dates & { id: string; name: string };
type MUser = { id: string; name: string; upn: string; enabled: boolean; title: string | null; licenses: string[]; skuIds?: string[]; licenseDetails?: LicenseDetail[]; created: string | null };
type Term = { status: string; next: string | null; trial: boolean; created: string | null; total: number };
type Sub = Dates & { id: string; part: string; name: string; purchased: number; assigned: number; available: number; terms?: Term[] };
type UserDetail = { id: string; name: string; givenName: string | null; surname: string | null; upn: string; title: string | null; department: string | null; phone: string | null; usageLocation: string | null; enabled: boolean; created: string | null; lastPasswordChange: string | null; synced: boolean };

const fmtDate = (iso: string | null | undefined, lang: string) => (iso ? new Date(iso).toLocaleDateString(lang === "fr" ? "fr-CA" : "en-CA", { year: "numeric", month: "short", day: "numeric" }) : "—");
const daysTo = (iso: string | null) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000) : null);

/** « Renouvelle le … » / « Se termine le … » (red inside 30 days), or nothing when Microsoft gave no date */
function DateTag({ d, className }: { d: Dates; className?: string }) {
  const { t, i18n } = useTranslation();
  const iso = d.endsOn ?? d.renewsOn;
  if (!d.known || !iso) return null;
  const left = daysTo(iso);
  const ends = Boolean(d.endsOn);
  return (
    <span className={`text-[11px] ${left != null && left <= 30 ? "text-amber-400" : "text-muted-foreground"} ${className ?? ""}`} title={t("clientO365.dates.hint")}>
      {t(ends ? "clientO365.dates.ends" : "clientO365.dates.renews", { date: fmtDate(iso, i18n.language) })}
    </span>
  );
}
type Status = { connected: boolean; name: string; domains: { name: string; isDefault: boolean }[] };
type Tab = "users" | "subscriptions";

/** Client portal › Gestion O365: the company's own Microsoft 365 (licensed users, paid subscriptions, new users, licenses). Each part has its own right. */
export function ClientO365Page() {
  const { t } = useTranslation();
  const can = useCan();
  const tabs = [
    { key: "users" as const, icon: Users, show: can("clientO365.view") },
    { key: "subscriptions" as const, icon: ShieldCheck, show: can("clientO365.licenses") },
  ].filter((x) => x.show);
  const [tab, setTab] = useState<Tab>("users");
  const status = useQuery({ queryKey: ["client-o365", "status"], queryFn: () => api.get<Status>("/client-o365/status"), retry: false });
  const current = tabs.some((x) => x.key === tab) ? tab : (tabs[0]?.key ?? "users");
  return (
    <div className="space-y-6">
      <PageHeader icon={Cloud} title={t("clientO365.title")} subtitle={status.data ? t("clientO365.subtitleOrg", { name: status.data.name }) : t("clientO365.subtitle")} />
      {status.isError ? (
        <Pane className="p-8 text-center text-sm text-muted-foreground">{status.error instanceof ApiError && ["not_connected", "not_found", "Forbidden"].includes(status.error.code) ? t("clientO365.notConnected") : errorText(t, status.error)}</Pane>
      ) : (
        <>
          {tabs.length > 1 && (
            <Segmented
              id="o365-tabs"
              className="pane sm:w-fit"
              value={current}
              onChange={setTab}
              options={tabs.map((x) => ({
                value: x.key,
                label: (
                  <>
                    <x.icon className="size-4" /> {t(`clientO365.tabs.${x.key}`)}
                  </>
                ),
              }))}
            />
          )}
          {current === "users" && <UsersTab domains={status.data?.domains ?? []} />}
          {current === "subscriptions" && <SubscriptionsTab domains={status.data?.domains ?? []} />}
        </>
      )}
    </div>
  );
}

function errorText(t: (k: string, o?: Record<string, unknown>) => string, e: unknown): string {
  if (e instanceof ApiError) return t(`clientO365.errors.${e.code.replace(/^m365_/, "")}`, { defaultValue: t("clientO365.errors.generic", { code: e.code }) });
  return t("common.error");
}

function PasswordDialog({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle>{t("clientO365.password.title")}</DialogTitle>
        <DialogDescription>{t("clientO365.password.hint", { email })}</DialogDescription>
        <div className="flex items-center gap-2 rounded-xl border bg-background/50 p-3">
          <code className="flex-1 select-all break-all font-mono text-sm">{password}</code>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void navigator.clipboard?.writeText(password);
              setCopied(true);
            }}
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("clientO365.password.once")}</p>
        <div className="flex justify-end">
          <Button onClick={onClose}>{t("clientO365.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function UsersTab({ domains }: { domains: Status["domains"] }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [licensedOnly, setLicensedOnly] = useState(true);
  const confirm = useConfirm();
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/client-o365/users/${encodeURIComponent(id)}`),
    onSuccess: () => {
      toast.success(t("clientO365.users.deleted"));
      refresh();
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const resetPw = useMutation({
    mutationFn: (u: MUser) => api.post<{ temporaryPassword: string }>(`/client-o365/users/${encodeURIComponent(u.id)}/password`, {}).then((r) => ({ email: u.upn, password: r.temporaryPassword })),
    onSuccess: (r) => setShown(r),
    onError: (e) => toast.error(errorText(t, e)),
  });
  const resetMfa = useMutation({
    mutationFn: (u: MUser) => api.post<{ removed: number; failed: number }>(`/client-o365/users/${encodeURIComponent(u.id)}/mfa-reset`, {}),
    onSuccess: (r) => (r.failed ? toast.warning(t("clientO365.users.mfaPartial", { removed: r.removed, failed: r.failed })) : toast.success(t("clientO365.users.mfaDone", { count: r.removed }))),
    onError: (e) => toast.error(errorText(t, e)),
  });
  const [adding, setAdding] = useState(false);
  const [opened, setOpened] = useState<MUser | null>(null);
  const [editing, setEditing] = useState<MUser | null>(null);
  const [shown, setShown] = useState<{ email: string; password: string } | null>(null);
  const list = useQuery({
    queryKey: ["client-o365", "users", term, licensedOnly],
    queryFn: () => api.get<{ users: MUser[]; next: string | null }>(`/client-o365/users?${new URLSearchParams({ ...(term ? { q: term } : {}), licensed: licensedOnly ? "1" : "0" })}`),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["client-o365", "users"] });
  return (
    <Pane className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-[color:var(--glass-border)] px-5 py-3">
        <form
          className="relative min-w-52 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setTerm(q.trim());
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-9 pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("clientO365.users.search")} />
        </form>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={licensedOnly} onCheckedChange={setLicensedOnly} /> {t("clientO365.users.licensedOnly")}
        </label>
        {can("clientO365.manageUsers") && (
          <Button size="sm" onClick={() => setAdding(true)} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
            <UserPlus className="size-4" /> {t("clientO365.users.add")}
          </Button>
        )}
      </div>
      {list.isLoading ? (
        <Skeleton className="m-5 h-40 rounded-xl" />
      ) : list.isError ? (
        <p className="p-6 text-sm text-destructive">{errorText(t, list.error)}</p>
      ) : (
        <div>
          <div className="hidden lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_7.5rem_auto] items-center gap-x-4 border-b border-[color:var(--glass-border)] px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            <span>{t("clientO365.cols.user")}</span>
            <span>{t("clientO365.cols.license")}</span>
            <span>{t("clientO365.cols.expiry")}</span>
            <span>{t("clientO365.cols.created")}</span>
            <span className="text-right">{t("clientO365.cols.actions")}</span>
          </div>
        <ul className="divide-y divide-[color:var(--glass-border)]">
          {list.data?.users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-white/[0.03] lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_7.5rem_auto]">
              <div className="min-w-0 flex-1 cursor-pointer" role="button" tabIndex={0} onClick={() => setOpened(u)} onKeyDown={(e) => e.key === "Enter" && setOpened(u)}>
                <p className="truncate text-sm font-medium">{u.name}</p>
                <p className="truncate text-xs text-muted-foreground">{u.upn}{u.title ? ` · ${u.title}` : ""}</p>
              </div>
              <span className="flex min-w-0 flex-col items-start gap-1">
                {u.licenseDetails?.length ? (
                  u.licenseDetails.map((l) => (
                    <Badge key={l.id} variant="outline" className="max-w-full truncate rounded-full border-[color:var(--gold)]/30 bg-[color:var(--gold)]/[0.06] text-[11px]">{l.name}</Badge>
                  ))
                ) : u.licenses.length ? (
                  u.licenses.map((l) => <Badge key={l} variant="outline" className="max-w-full truncate rounded-full border-[color:var(--gold)]/30 bg-[color:var(--gold)]/[0.06] text-[11px]">{l}</Badge>)
                ) : (
                  <span className="text-xs text-muted-foreground">{t("clientO365.users.noLicenses")}</span>
                )}
              </span>
              <span className="flex min-w-0 flex-col items-start gap-1">
                {u.licenseDetails?.length ? u.licenseDetails.map((l) => (l.known && (l.endsOn ?? l.renewsOn) ? <DateTag key={l.id} d={l} className="leading-[22px]" /> : <span key={l.id} className="text-[11px] leading-[22px] text-muted-foreground">—</span>)) : <span className="text-[11px] text-muted-foreground">—</span>}
              </span>
              <span className="text-xs text-muted-foreground" title={t("clientO365.cols.createdHint")}>{u.created ? fmtDate(u.created, i18n.language) : "—"}</span>
              <span className="flex items-center justify-end gap-1">
              {can("clientO365.manageLicenses") && (
                <Button size="sm" variant="outline" onClick={() => setEditing(u)}>
                  <ShieldCheck className="size-4" /> {t("clientO365.users.manageLicenses")}
                </Button>
              )}
              {can("clientO365.resetPasswords") && (
                <Button
                  size="sm"
                  variant="ghost"
                  title={t("clientO365.users.resetPassword")}
                  disabled={resetPw.isPending}
                  onClick={() => void confirm({ title: t("clientO365.users.resetPasswordTitle", { email: u.upn }), description: t("clientO365.users.resetPasswordText"), confirmLabel: t("clientO365.users.resetPassword") }).then((ok) => ok && resetPw.mutate(u))}
                >
                  <KeyRound className="size-4" />
                </Button>
              )}
              {can("clientO365.resetMfa") && (
                <Button
                  size="sm"
                  variant="ghost"
                  title={t("clientO365.users.resetMfa")}
                  disabled={resetMfa.isPending}
                  onClick={() => void confirm({ title: t("clientO365.users.resetMfaTitle", { email: u.upn }), description: t("clientO365.users.resetMfaText"), confirmLabel: t("clientO365.users.resetMfa") }).then((ok) => ok && resetMfa.mutate(u))}
                >
                  <ShieldOff className="size-4" />
                </Button>
              )}
              {can("clientO365.deleteUsers") && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  title={t("clientO365.users.delete")}
                  disabled={del.isPending}
                  onClick={() => void confirm({ title: t("clientO365.users.deleteTitle", { email: u.upn }), description: t("clientO365.users.deleteText"), confirmLabel: t("clientO365.users.delete") }).then((ok) => ok && del.mutate(u.id))}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
              </span>
            </li>
          ))}
          {!list.data?.users.length && <li className="p-6 text-center text-sm text-muted-foreground">{t("clientO365.users.none")}</li>}
        </ul>
        </div>
      )}
      {adding && (
        <NewUserDialog
          domains={domains}
          onClose={() => setAdding(false)}
          onDone={(email, password, licenseError) => {
            setAdding(false);
            refresh();
            if (licenseError) toast.warning(t("clientO365.users.licenseFailed", { error: t(`clientO365.errors.${licenseError.replace(/^m365_/, "")}`, { defaultValue: licenseError }) }));
            setShown({ email, password });
          }}
        />
      )}
      {opened && (
        <UserWindow
          user={opened}
          onClose={() => setOpened(null)}
          onChanged={refresh}
          onLicenses={() => { setEditing(opened); setOpened(null); }}
          onResetPassword={() => void confirm({ title: t("clientO365.users.resetPasswordTitle", { email: opened.upn }), description: t("clientO365.users.resetPasswordText"), confirmLabel: t("clientO365.users.resetPassword") }).then((ok) => ok && resetPw.mutate(opened))}
          onResetMfa={() => void confirm({ title: t("clientO365.users.resetMfaTitle", { email: opened.upn }), description: t("clientO365.users.resetMfaText"), confirmLabel: t("clientO365.users.resetMfa") }).then((ok) => ok && resetMfa.mutate(opened))}
          onDelete={() => void confirm({ title: t("clientO365.users.deleteTitle", { email: opened.upn }), description: t("clientO365.users.deleteText"), confirmLabel: t("clientO365.users.delete") }).then((ok) => { if (ok) { del.mutate(opened.id); setOpened(null); } })}
        />
      )}
      {editing && <LicensesDialog user={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); refresh(); }} />}
      {shown && <PasswordDialog email={shown.email} password={shown.password} onClose={() => setShown(null)} />}
    </Pane>
  );
}

function useSubs(enabled: boolean) {
  return useQuery({ queryKey: ["client-o365", "subscriptions"], queryFn: () => api.get<Sub[]>("/client-o365/subscriptions"), enabled });
}

function NewUserDialog({ domains, preset, onClose, onDone }: { domains: Status["domains"]; preset?: string; onClose: () => void; onDone: (email: string, password: string, licenseError: string | null) => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const canLic = can("clientO365.manageLicenses") && can("clientO365.licenses");
  const subs = useSubs(canLic);
  const [f, setF] = useState({ displayName: "", givenName: "", surname: "", username: "", domain: domains.find((d) => d.isDefault)?.name ?? domains[0]?.name ?? "", usageLocation: "CA" });
  const [skus, setSkus] = useState<string[]>(preset ? [preset] : []);
  const add = useMutation({
    mutationFn: () => api.post<{ user: { upn: string }; temporaryPassword: string; licenseError: string | null }>("/client-o365/users", { ...f, givenName: f.givenName || undefined, surname: f.surname || undefined, skuIds: skus }),
    onSuccess: (r) => onDone(r.user.upn, r.temporaryPassword, r.licenseError),
    onError: (e) => toast.error(errorText(t, e)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.displayName.trim() && f.username.trim() && f.domain && /^[A-Za-z]{2}$/.test(f.usageLocation)) add.mutate();
  };
  const field = (k: keyof typeof f, label: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`mu-${k}`}>{label}</Label>
      <Input id={`mu-${k}`} value={f[k]} onChange={(e) => setF((v) => ({ ...v, [k]: e.target.value }))} />
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{t("clientO365.users.add")}</DialogTitle>
        <DialogDescription>{t("clientO365.users.addHint")}</DialogDescription>
        <form onSubmit={submit} className="space-y-3">
          {field("displayName", t("clientO365.users.displayName"))}
          <div className="grid gap-3 sm:grid-cols-2">
            {field("givenName", t("clientO365.users.givenName"))}
            {field("surname", t("clientO365.users.surname"))}
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
            {field("username", t("clientO365.users.username"))}
            <span className="hidden pb-2 text-muted-foreground sm:block">@</span>
            <div className="space-y-1.5">
              <Label htmlFor="mu-domain">{t("clientO365.users.domain")}</Label>
              <select id="mu-domain" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.domain} onChange={(e) => setF((v) => ({ ...v, domain: e.target.value }))}>
                {domains.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {field("usageLocation", t("clientO365.users.usageLocation"))}
          {canLic && (
            <div className="space-y-1.5">
              <Label>{t("clientO365.users.licenses")}</Label>
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border p-2">
                {subs.data?.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm">
                    <Checkbox disabled={s.available < 1} checked={skus.includes(s.id)} onCheckedChange={(on) => setSkus((x) => (on ? [...x, s.id] : x.filter((y) => y !== s.id)))} />
                    <span className="flex-1 truncate">{s.name}</span>
                    <span className="text-xs text-muted-foreground">{t("clientO365.subs.available")} : {s.available}</span>
                  </label>
                ))}
                {subs.isLoading && <Skeleton className="h-8" />}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={add.isPending} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
              {add.isPending && <Loader2 className="size-4 animate-spin" />} {t("clientO365.users.add")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Which paid licenses a person has: ticking adds, unticking takes back (a usage location is asked only when the person has none) */
function LicensesDialog({ user, onClose, onDone }: { user: MUser; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const subs = useQuery({ queryKey: ["client-o365", "subscriptions"], queryFn: () => api.get<Sub[]>("/client-o365/subscriptions") });
  const has = (s: Sub) => user.licenses.includes(s.name);
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [loc, setLoc] = useState("");
  const current = chosen ?? new Set((subs.data ?? []).filter(has).map((s) => s.id));
  const save = useMutation({
    mutationFn: () => {
      const all = subs.data ?? [];
      const add = all.filter((s) => current.has(s.id) && !has(s)).map((s) => s.id);
      const remove = all.filter((s) => !current.has(s.id) && has(s)).map((s) => s.id);
      return api.post(`/client-o365/users/${encodeURIComponent(user.id)}/licenses`, { add, remove, ...(loc.trim() ? { usageLocation: loc.trim() } : {}) });
    },
    onSuccess: () => {
      toast.success(t("clientO365.users.licensesSaved"));
      onDone();
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle>{t("clientO365.users.licensesOf", { name: user.name })}</DialogTitle>
        <DialogDescription>{t("clientO365.users.licensesHint")}</DialogDescription>
        {subs.isLoading ? (
          <Skeleton className="h-24" />
        ) : (
          <div className="space-y-1.5 rounded-lg border p-3">
            {subs.data?.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={current.has(s.id)}
                  onCheckedChange={(on) => {
                    const n = new Set(current);
                    if (on) n.add(s.id);
                    else n.delete(s.id);
                    setChosen(n);
                  }}
                />
                <span className="flex-1 truncate">{s.name}</span>
                <span className="text-xs text-muted-foreground">{t("clientO365.subs.available")} : {s.available}</span>
              </label>
            ))}
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="lic-loc">{t("clientO365.users.usageLocation")}</Label>
          <Input id="lic-loc" maxLength={2} className="w-24" value={loc} onChange={(e) => setLoc(e.target.value.toUpperCase())} placeholder="CA" />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
            {save.isPending && <Loader2 className="size-4 animate-spin" />} {t("clientO365.users.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** One user in a window: details to edit, licenses with their dates, and the actions on the account */
function UserWindow({ user, onClose, onChanged, onLicenses, onResetPassword, onResetMfa, onDelete }: { user: MUser; onClose: () => void; onChanged: () => void; onLicenses: () => void; onResetPassword: () => void; onResetMfa: () => void; onDelete: () => void }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const q = useQuery({ queryKey: ["client-o365", "user", user.id], queryFn: () => api.get<UserDetail>(`/client-o365/users/${encodeURIComponent(user.id)}`) });
  const d = q.data;
  const edit = can("clientO365.manageUsers");
  const [f, setF] = useState<Record<string, string> | null>(null);
  const val = (k: string, fallback: string | null | undefined) => (f && k in f ? f[k]! : (fallback ?? ""));
  const set = (k: string, v: string) => setF((x) => ({ ...(x ?? {}), [k]: v }));
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch(`/client-o365/users/${encodeURIComponent(user.id)}`, body),
    onSuccess: () => {
      toast.success(t("clientO365.win.saved"));
      setF(null);
      void q.refetch();
      onChanged();
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const field = (k: string, label: string, v: string | null | undefined, max = 100) => (
    <div className="space-y-1">
      <Label htmlFor={`u-${k}`}>{label}</Label>
      <Input id={`u-${k}`} disabled={!edit || !d} maxLength={max} value={val(k, v)} onChange={(e) => set(k, k === "usageLocation" ? e.target.value.toUpperCase() : e.target.value)} />
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogTitle>{user.name}</DialogTitle>
        <DialogDescription>{user.upn}</DialogDescription>
        {q.isLoading || !d ? (
          <Skeleton className="h-40" />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {field("displayName", t("clientO365.win.displayName"), d.name)}
              {field("jobTitle", t("clientO365.win.jobTitle"), d.title)}
              {field("givenName", t("clientO365.win.givenName"), d.givenName, 60)}
              {field("surname", t("clientO365.win.surname"), d.surname, 60)}
              {field("department", t("clientO365.win.department"), d.department)}
              {field("mobilePhone", t("clientO365.win.phone"), d.phone, 40)}
              {field("usageLocation", t("clientO365.users.usageLocation"), d.usageLocation, 2)}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("clientO365.win.created", { date: fmtDate(d.created, i18n.language) })} · {t("clientO365.win.lastPassword", { date: fmtDate(d.lastPasswordChange, i18n.language) })}
              {d.synced ? ` · ${t("clientO365.win.synced")}` : ""}
            </p>
            {edit && (
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={d.enabled} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ accountEnabled: on })} /> {t("clientO365.win.signIn")}
                </label>
                <Button
                  size="sm"
                  className="ml-auto bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105"
                  disabled={!f || save.isPending}
                  onClick={() => save.mutate({ ...(f ?? {}) })}
                >
                  {save.isPending && <Loader2 className="size-4 animate-spin" />} {t("clientO365.users.save")}
                </Button>
              </div>
            )}
            <section className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">{t("clientO365.users.licenses")}</h4>
                {can("clientO365.manageLicenses") && (
                  <Button size="sm" variant="outline" onClick={onLicenses}>
                    <ShieldCheck className="size-4" /> {t("clientO365.users.manageLicenses")}
                  </Button>
                )}
              </div>
              {user.licenseDetails?.length ? (
                <ul className="space-y-1">
                  {user.licenseDetails.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-3 text-sm">
                      <span>{l.name}</span>
                      <DateTag d={l} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">{user.licenses.length ? user.licenses.join(", ") : t("clientO365.users.noLicenses")}</p>
              )}
            </section>
            <div className="flex flex-wrap justify-end gap-2">
              {can("clientO365.resetPasswords") && (
                <Button size="sm" variant="outline" onClick={onResetPassword}>
                  <KeyRound className="size-4" /> {t("clientO365.users.resetPassword")}
                </Button>
              )}
              {can("clientO365.resetMfa") && (
                <Button size="sm" variant="outline" onClick={onResetMfa}>
                  <ShieldOff className="size-4" /> {t("clientO365.users.resetMfa")}
                </Button>
              )}
              {can("clientO365.deleteUsers") && (
                <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={onDelete}>
                  <Trash2 className="size-4" /> {t("clientO365.users.delete")}
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One subscription: numbers, where each commercial subscription stands (renewal or end), and who holds it */
function SubDialog({ sub, onClose, onChanged, onCreate }: { sub: Sub; onClose: () => void; onChanged: () => void; onCreate?: () => void }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const confirm = useConfirm();
  const [term, setTerm] = useState("");
  const holders = useQuery({ queryKey: ["client-o365", "sub-users", sub.id], queryFn: () => api.get<{ users: { id: string; name: string; upn: string; enabled: boolean }[] }>(`/client-o365/subscriptions/${sub.id}/users`) });
  const change = useMutation({
    mutationFn: (v: { id: string; add: boolean }) => api.post(`/client-o365/users/${encodeURIComponent(v.id)}/licenses`, v.add ? { add: [sub.id] } : { remove: [sub.id] }),
    onSuccess: () => {
      toast.success(t("clientO365.users.licensesSaved"));
      void holders.refetch();
      void qc.invalidateQueries({ queryKey: ["client-o365"] });
      onChanged();
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const qc = useQueryClient();
  const manage = can("clientO365.manageLicenses");
  const found = useQuery({
    queryKey: ["client-o365", "sub-find", term],
    queryFn: () => api.get<{ users: MUser[] }>(`/client-o365/users?${new URLSearchParams({ q: term, licensed: "0" })}`),
    enabled: manage && term.length >= 2,
  });
  const holderIds = new Set((holders.data?.users ?? []).map((u) => u.id));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogTitle>{sub.name}</DialogTitle>
        <DialogDescription className="font-mono text-xs">{sub.part}</DialogDescription>
        <div className="grid grid-cols-3 gap-2 text-center">
          {([["purchased", sub.purchased], ["assigned", sub.assigned], ["available", sub.available]] as const).map(([k, v]) => (
            <div key={k} className="rounded-lg border p-2">
              <span className="block font-display text-xl font-semibold">{v}</span>
              <span className="block text-[11px] text-muted-foreground">{t(`clientO365.subs.${k}`)}</span>
            </div>
          ))}
        </div>
        <section className="space-y-1.5 rounded-lg border p-3">
          <h4 className="text-sm font-semibold">{t("clientO365.subs.terms")}</h4>
          {!sub.known ? (
            <p className="text-xs text-muted-foreground">{t("clientO365.subs.noDates")}</p>
          ) : (
            <>
              <ul className="space-y-1 text-sm">
                {(sub.terms ?? []).map((x, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-x-3">
                    <Badge variant="outline" className="text-[11px]">{t(`clientO365.subs.status.${x.status.toLowerCase()}`, { defaultValue: x.status })}</Badge>
                    <span>{x.total} {t("clientO365.subs.licensesShort")}</span>
                    {x.trial && <span className="text-xs text-amber-400">{t("clientO365.subs.trial")}</span>}
                    <span className="ml-auto text-xs text-muted-foreground">
                      {t(x.status.toLowerCase() === "enabled" ? "clientO365.dates.renews" : "clientO365.dates.ends", { date: fmtDate(x.next, i18n.language) })}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-muted-foreground">{t("clientO365.subs.autoRenewUnknown")}</p>
            </>
          )}
        </section>
        <section className="space-y-1.5 rounded-lg border p-3">
          <h4 className="text-sm font-semibold">{t("clientO365.subs.holders")}</h4>
          {holders.isLoading ? (
            <Skeleton className="h-12" />
          ) : holders.isError ? (
            <p className="text-xs text-destructive">{errorText(t, holders.error)}</p>
          ) : (
            <ul className="max-h-48 space-y-0.5 overflow-y-auto text-sm">
              {holders.data?.users.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3">
                  <span className="truncate">{u.name}</span>
                  <span className="ml-auto truncate text-xs text-muted-foreground">{u.upn}</span>
                  {manage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      title={t("clientO365.subs.removeFrom")}
                      disabled={change.isPending}
                      onClick={() => void confirm({ title: t("clientO365.subs.removeTitle", { name: u.name, license: sub.name }), description: t("clientO365.subs.removeText"), confirmLabel: t("clientO365.subs.removeFrom") }).then((ok) => ok && change.mutate({ id: u.id, add: false }))}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </li>
              ))}
              {!holders.data?.users.length && <li className="text-xs text-muted-foreground">{t("clientO365.subs.noHolders")}</li>}
            </ul>
          )}
        </section>
        {(manage || (can("clientO365.manageUsers") && onCreate)) && (
          <section className="space-y-2 rounded-lg border p-3">
            {manage && (
              <>
                <h4 className="text-sm font-semibold">{t("clientO365.subs.addUser")}</h4>
                {sub.available < 1 && <p className="text-xs text-amber-400">{t("clientO365.errors.no_license_left")}</p>}
                <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t("clientO365.users.search")} disabled={sub.available < 1} />
                {term.length >= 2 && (
                  <ul className="max-h-40 space-y-0.5 overflow-y-auto text-sm">
                    {found.data?.users.filter((u) => !holderIds.has(u.id)).map((u) => (
                      <li key={u.id} className="flex items-center justify-between gap-3">
                        <span className="truncate">{u.name} <span className="text-xs text-muted-foreground">{u.upn}</span></span>
                        <Button size="sm" variant="outline" disabled={change.isPending || sub.available < 1} onClick={() => change.mutate({ id: u.id, add: true })}>
                          {t("clientO365.subs.give")}
                        </Button>
                      </li>
                    ))}
                    {found.isFetching && <li className="text-xs text-muted-foreground">…</li>}
                    {!found.isFetching && !found.data?.users.filter((u) => !holderIds.has(u.id)).length && <li className="text-xs text-muted-foreground">{t("clientO365.users.none")}</li>}
                  </ul>
                )}
              </>
            )}
            {can("clientO365.manageUsers") && onCreate && (
              <Button size="sm" variant="outline" disabled={sub.available < 1} onClick={onCreate}>
                <UserPlus className="size-4" /> {t("clientO365.subs.createWith")}
              </Button>
            )}
          </section>
        )}
        <div className="flex justify-end">
          <Button onClick={onClose}>{t("clientO365.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SubscriptionsTab({ domains }: { domains: Status["domains"] }) {
  const { t, i18n } = useTranslation();
  const q = useSubs(true);
  const qc = useQueryClient();
  const [open, setOpen] = useState<Sub | null>(null);
  const [creating, setCreating] = useState<Sub | null>(null);
  const [shown, setShown] = useState<{ email: string; password: string } | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["client-o365"] });
  // keep the opened license fresh after a change
  const current = open ? ((q.data ?? []).find((x) => x.id === open.id) ?? open) : null;
  return (
    <div className="space-y-3">
      {current && <SubDialog sub={current} onClose={() => setOpen(null)} onChanged={refresh} onCreate={() => { setCreating(current); setOpen(null); }} />}
      {creating && (
        <NewUserDialog
          domains={domains}
          preset={creating.id}
          onClose={() => setCreating(null)}
          onDone={(email, password, licenseError) => {
            const back = creating;
            setCreating(null);
            refresh();
            if (licenseError) toast.warning(t("clientO365.users.licenseFailed", { error: t(`clientO365.errors.${licenseError.replace(/^m365_/, "")}`, { defaultValue: licenseError }) }));
            setShown({ email, password });
            setOpen(back);
          }}
        />
      )}
      {shown && <PasswordDialog email={shown.email} password={shown.password} onClose={() => setShown(null)} />}
      <p className="text-xs text-muted-foreground">{t("clientO365.subs.hint")}</p>
      {q.isLoading ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : q.isError ? (
        <p className="text-sm text-destructive">{errorText(t, q.error)}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {q.data?.map((s) => {
            const pct = s.purchased ? Math.min(100, Math.round((s.assigned / s.purchased) * 100)) : 0;
            const iso = s.endsOn ?? s.renewsOn;
            const left = daysTo(iso);
            return (
              <Pane key={s.id} className="cursor-pointer space-y-3 p-4 transition-colors hover:bg-white/[0.04]" role="button" tabIndex={0} onClick={() => setOpen(s)} onKeyDown={(e) => e.key === "Enter" && setOpen(s)}>
                <div>
                  <p className="truncate font-medium">{s.name}</p>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">{s.part}</p>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div className={`h-full rounded-full ${s.available < 1 ? "bg-amber-400" : "bg-[color:var(--gold)]"}`} style={{ width: `${pct}%` }} />
                </div>
                <div className="grid grid-cols-3 text-center">
                  {([["purchased", s.purchased], ["assigned", s.assigned], ["available", s.available]] as const).map(([k, v]) => (
                    <span key={k}>
                      <span className="block font-display text-lg font-semibold">{v}</span>
                      <span className="block text-[11px] text-muted-foreground">{t(`clientO365.subs.${k}`)}</span>
                    </span>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-xs">
                  <span className="text-muted-foreground">{s.status ? t(`clientO365.subs.status.${s.status}`, { defaultValue: s.status }) : "—"}</span>
                  <span className={left != null && left <= 30 ? "text-amber-400" : "text-muted-foreground"}>
                    {s.known && iso ? t(s.endsOn ? "clientO365.dates.ends" : "clientO365.dates.renews", { date: fmtDate(iso, i18n.language) }) : t("clientO365.subs.noDate")}
                  </span>
                </div>
              </Pane>
            );
          })}
          {!q.data?.length && <p className="col-span-full p-6 text-center text-sm text-muted-foreground">{t("clientO365.subs.none")}</p>}
        </div>
      )}
    </div>
  );
}
