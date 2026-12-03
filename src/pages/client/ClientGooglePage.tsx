import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, Check, Copy, Globe, HardDrive, KeyRound, Loader2, Plus, Search, ShieldCheck, Trash2, UserPlus, Users, UsersRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/ConfirmDialog";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { PageHeader, Pane, Segmented } from "./ui";

type GUser = { id: string; email: string; name: string; suspended: boolean; admin: boolean; lastLogin: string | null; orgUnit: string };
type GGroup = { id: string; email: string; name: string; description: string; members: number };
type Member = { id: string; email: string; role: string; type: string };
type Tab = "users" | "groups" | "licenses" | "drive";

/** Client portal › Google Workspace: the company's own Workspace, through its own service account. Every part has its own right. */
export function ClientGooglePage() {
  const { t } = useTranslation();
  const can = useCan();
  const tabs = [
    { key: "users" as const, icon: Users, show: can("clientGoogle.view") },
    { key: "groups" as const, icon: UsersRound, show: can("clientGoogle.view") },
    { key: "licenses" as const, icon: ShieldCheck, show: can("clientGoogle.licenses") },
    { key: "drive" as const, icon: HardDrive, show: can("clientGoogle.drive") },
  ].filter((x) => x.show);
  const [tab, setTab] = useState<Tab>("users");
  const status = useQuery({ queryKey: ["client-google", "status"], queryFn: () => api.get<{ connected: boolean; domain: string }>("/client-google/status"), retry: false });
  const current = tabs.some((x) => x.key === tab) ? tab : (tabs[0]?.key ?? "users");
  return (
    <div className="space-y-6">
      <PageHeader icon={Globe} title={t("clientGoogle.title")} subtitle={status.data ? t("clientGoogle.subtitleDomain", { domain: status.data.domain }) : t("clientGoogle.subtitle")} />
      {status.isError ? (
        <Pane className="p-8 text-center text-sm text-muted-foreground">{status.error instanceof ApiError && ["not_connected", "not_found", "Forbidden"].includes(status.error.code) ? t("clientGoogle.notConnected") : errorText(t, status.error)}</Pane>
      ) : (
        <>
          <Segmented
            id="google-tabs"
            className="pane sm:w-fit"
            value={current}
            onChange={setTab}
            options={tabs.map((x) => ({
              value: x.key,
              label: (
                <>
                  <x.icon className="size-4" /> {t(`clientGoogle.tabs.${x.key}`)}
                </>
              ),
            }))}
          />
          {current === "users" && <UsersTab />}
          {current === "groups" && <GroupsTab />}
          {current === "licenses" && <LicensesTab />}
          {current === "drive" && <DriveTab />}
        </>
      )}
    </div>
  );
}

function errorText(t: (k: string, o?: Record<string, unknown>) => string, e: unknown): string {
  if (e instanceof ApiError) return t(`clientGoogle.errors.${e.code.replace(/^google_/, "")}`, { defaultValue: t("clientGoogle.errors.generic", { code: e.code }) });
  return t("common.error");
}

/** A temporary password is shown once, to the person who made or reset the account */
function PasswordDialog({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle>{t("clientGoogle.password.title")}</DialogTitle>
        <DialogDescription>{t("clientGoogle.password.hint", { email })}</DialogDescription>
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
        <p className="text-xs text-muted-foreground">{t("clientGoogle.password.once")}</p>
        <div className="flex justify-end">
          <Button onClick={onClose}>{t("clientGoogle.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function UsersTab() {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const manage = can("clientGoogle.manageUsers");
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<{ email: string; password: string } | null>(null);
  const list = useQuery({ queryKey: ["client-google", "users", term], queryFn: () => api.get<{ users: GUser[]; next: string | null }>(`/client-google/users${term ? `?q=${encodeURIComponent(term)}` : ""}`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["client-google", "users"] });
  const fail = (e: unknown) => toast.error(errorText(t, e));
  const suspend = useMutation({ mutationFn: (p: { id: string; suspended: boolean }) => api.put(`/client-google/users/${encodeURIComponent(p.id)}/suspended`, { suspended: p.suspended }), onSuccess: refresh, onError: fail });
  const reset = useMutation({
    mutationFn: (id: string) => api.post<{ email: string; temporaryPassword: string }>(`/client-google/users/${encodeURIComponent(id)}/reset-password`, {}),
    onSuccess: (r) => setShown({ email: r.email, password: r.temporaryPassword }),
    onError: fail,
  });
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
          <Input className="h-9 pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("clientGoogle.users.search")} />
        </form>
        {manage && (
          <Button size="sm" onClick={() => setAdding(true)} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
            <UserPlus className="size-4" /> {t("clientGoogle.users.add")}
          </Button>
        )}
      </div>
      {list.isLoading ? (
        <Skeleton className="m-5 h-40 rounded-xl" />
      ) : list.isError ? (
        <p className="p-6 text-sm text-destructive">{errorText(t, list.error)}</p>
      ) : (
        <ul className="divide-y divide-[color:var(--glass-border)]">
          {list.data?.users.map((u) => (
            <li key={u.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3", u.suspended && "opacity-60")}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{u.name}</p>
                <p className="truncate text-xs text-muted-foreground">{u.email}</p>
              </div>
              {u.admin && <Badge variant="outline" className="border-[color:var(--gold)]/40 text-primary">{t("clientGoogle.users.admin")}</Badge>}
              {u.suspended && <Badge variant="secondary">{t("clientGoogle.users.suspended")}</Badge>}
              <span className="w-32 text-right text-xs text-muted-foreground">{u.lastLogin ? t("clientGoogle.users.lastLogin", { when: relativeTime(u.lastLogin) }) : t("clientGoogle.users.neverLogged")}</span>
              {manage && (
                <span className="flex gap-1">
                  <Button size="sm" variant="ghost" title={t("clientGoogle.users.reset")} disabled={reset.isPending} onClick={() => void confirm({ title: t("clientGoogle.users.resetTitle", { email: u.email }), description: t("clientGoogle.users.resetText"), confirmLabel: t("clientGoogle.users.reset") }).then((ok) => ok && reset.mutate(u.id))}>
                    <KeyRound className="size-4" />
                  </Button>
                  <Button size="sm" variant="ghost" title={u.suspended ? t("clientGoogle.users.reactivate") : t("clientGoogle.users.suspend")} disabled={suspend.isPending} onClick={() => void confirm({ title: t(u.suspended ? "clientGoogle.users.reactivateTitle" : "clientGoogle.users.suspendTitle", { email: u.email }), description: t(u.suspended ? "clientGoogle.users.reactivateText" : "clientGoogle.users.suspendText"), confirmLabel: t(u.suspended ? "clientGoogle.users.reactivate" : "clientGoogle.users.suspend") }).then((ok) => ok && suspend.mutate({ id: u.id, suspended: !u.suspended }))}>
                    {u.suspended ? <Check className="size-4 text-emerald-400" /> : <Ban className="size-4 text-destructive" />}
                  </Button>
                </span>
              )}
            </li>
          ))}
          {!list.data?.users.length && <li className="p-6 text-center text-sm text-muted-foreground">{t("clientGoogle.users.none")}</li>}
        </ul>
      )}
      {adding && <NewUserDialog onClose={() => setAdding(false)} onDone={(email, password) => { setAdding(false); refresh(); setShown({ email, password }); }} />}
      {shown && <PasswordDialog email={shown.email} password={shown.password} onClose={() => setShown(null)} />}
    </Pane>
  );
}

function NewUserDialog({ onClose, onDone }: { onClose: () => void; onDone: (email: string, password: string) => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ givenName: "", familyName: "", email: "" });
  const add = useMutation({
    mutationFn: () => api.post<{ user: GUser; temporaryPassword: string }>("/client-google/users", f),
    onSuccess: (r) => onDone(r.user.email, r.temporaryPassword),
    onError: (e) => toast.error(errorText(t, e)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.givenName.trim() && f.familyName.trim() && f.email.trim()) add.mutate();
  };
  const field = (k: keyof typeof f, label: string, type = "text") => (
    <div className="space-y-1.5">
      <Label htmlFor={`gu-${k}`}>{label}</Label>
      <Input id={`gu-${k}`} type={type} value={f[k]} onChange={(e) => setF((v) => ({ ...v, [k]: e.target.value }))} />
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle>{t("clientGoogle.users.add")}</DialogTitle>
        <DialogDescription>{t("clientGoogle.users.addHint")}</DialogDescription>
        <form onSubmit={submit} className="space-y-3">
          {field("givenName", t("clientGoogle.users.givenName"))}
          {field("familyName", t("clientGoogle.users.familyName"))}
          {field("email", t("common.email"), "email")}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={add.isPending} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
              {add.isPending && <Loader2 className="size-4 animate-spin" />} {t("clientGoogle.users.add")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GroupsTab() {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const manage = can("clientGoogle.manageGroups");
  const [open, setOpen] = useState<GGroup | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useQuery({ queryKey: ["client-google", "groups"], queryFn: () => api.get<GGroup[]>("/client-google/groups") });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/client-google/groups/${encodeURIComponent(id)}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["client-google", "groups"] }),
    onError: (e) => toast.error(errorText(t, e)),
  });
  return (
    <Pane className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-[color:var(--glass-border)] px-5 py-3">
        <p className="text-xs text-muted-foreground">{t("clientGoogle.groups.hint")}</p>
        {manage && (
          <Button size="sm" onClick={() => setAdding(true)} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
            <Plus className="size-4" /> {t("clientGoogle.groups.add")}
          </Button>
        )}
      </div>
      {list.isLoading ? (
        <Skeleton className="m-5 h-40 rounded-xl" />
      ) : list.isError ? (
        <p className="p-6 text-sm text-destructive">{errorText(t, list.error)}</p>
      ) : (
        <ul className="divide-y divide-[color:var(--glass-border)]">
          {list.data?.map((g) => (
            <li key={g.id} className="flex items-center gap-3 px-5 py-3">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(g)}>
                <p className="truncate text-sm font-medium">{g.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {g.email} · {t("clientGoogle.groups.members", { count: g.members })}
                </p>
              </button>
              {manage && (
                <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => void confirm({ title: t("clientGoogle.groups.deleteTitle", { email: g.email }), description: t("clientGoogle.groups.deleteText"), confirmLabel: t("clientGoogle.groups.delete") }).then((ok) => ok && del.mutate(g.id))}>
                  <Trash2 className="size-4" />
                </Button>
              )}
            </li>
          ))}
          {!list.data?.length && <li className="p-6 text-center text-sm text-muted-foreground">{t("clientGoogle.groups.none")}</li>}
        </ul>
      )}
      {adding && <NewGroupDialog onClose={() => setAdding(false)} />}
      {open && <MembersDialog group={open} manage={manage} onClose={() => setOpen(null)} />}
    </Pane>
  );
}

function NewGroupDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState({ name: "", email: "", description: "" });
  const add = useMutation({
    mutationFn: () => api.post("/client-google/groups", { ...f, description: f.description || undefined }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["client-google", "groups"] });
      onClose();
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle>{t("clientGoogle.groups.add")}</DialogTitle>
        <DialogDescription>{t("clientGoogle.groups.addHint")}</DialogDescription>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (f.name.trim() && f.email.trim()) add.mutate();
          }}
        >
          {(["name", "email", "description"] as const).map((k) => (
            <div key={k} className="space-y-1.5">
              <Label htmlFor={`gg-${k}`}>{t(`clientGoogle.groups.f.${k}`)}</Label>
              <Input id={`gg-${k}`} type={k === "email" ? "email" : "text"} value={f[k]} onChange={(e) => setF((v) => ({ ...v, [k]: e.target.value }))} />
            </div>
          ))}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={add.isPending} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
              {add.isPending && <Loader2 className="size-4 animate-spin" />} {t("clientGoogle.groups.add")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MembersDialog({ group, manage, onClose }: { group: GGroup; manage: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const k = ["client-google", "members", group.id];
  const list = useQuery({ queryKey: k, queryFn: () => api.get<Member[]>(`/client-google/groups/${encodeURIComponent(group.id)}/members`) });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"MEMBER" | "MANAGER" | "OWNER">("MEMBER");
  const done = () => {
    void qc.invalidateQueries({ queryKey: k });
    void qc.invalidateQueries({ queryKey: ["client-google", "groups"] });
  };
  const add = useMutation({
    mutationFn: () => api.post(`/client-google/groups/${encodeURIComponent(group.id)}/members`, { email: email.trim(), role }),
    onSuccess: () => {
      setEmail("");
      done();
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const remove = useMutation({ mutationFn: (m: string) => api.del(`/client-google/groups/${encodeURIComponent(group.id)}/members/${encodeURIComponent(m)}`), onSuccess: done, onError: (e) => toast.error(errorText(t, e)) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{group.name}</DialogTitle>
        <DialogDescription>{group.email}</DialogDescription>
        {manage && (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (email.trim()) add.mutate();
            }}
          >
            <Input className="min-w-48 flex-1" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("clientGoogle.groups.memberEmail")} />
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
              {(["MEMBER", "MANAGER", "OWNER"] as const).map((r) => (
                <option key={r} value={r}>
                  {t(`clientGoogle.groups.role.${r}`)}
                </option>
              ))}
            </select>
            <Button type="submit" size="sm" disabled={add.isPending}>
              <Plus className="size-4" /> {t("clientGoogle.groups.addMember")}
            </Button>
          </form>
        )}
        {list.isLoading ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : (
          <ul className="max-h-80 divide-y overflow-y-auto rounded-xl border">
            {list.data?.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{m.email}</span>
                <Badge variant="outline">{t(`clientGoogle.groups.role.${m.role}`, { defaultValue: m.role })}</Badge>
                {manage && (
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={remove.isPending} onClick={() => remove.mutate(m.email)}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </li>
            ))}
            {!list.data?.length && <li className="p-4 text-center text-sm text-muted-foreground">{t("clientGoogle.groups.noMembers")}</li>}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LicensesTab() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["client-google", "licenses"], queryFn: () => api.get<{ product: string; sku: string; assigned: number }[]>("/client-google/licenses") });
  return (
    <Pane className="overflow-hidden">
      <p className="border-b border-[color:var(--glass-border)] px-5 py-3 text-xs text-muted-foreground">{t("clientGoogle.licenses.hint")}</p>
      {q.isLoading ? (
        <Skeleton className="m-5 h-32 rounded-xl" />
      ) : q.isError ? (
        <p className="p-6 text-sm text-destructive">{errorText(t, q.error)}</p>
      ) : (
        <ul className="divide-y divide-[color:var(--glass-border)]">
          {q.data?.map((l) => (
            <li key={`${l.product}/${l.sku}`} className="flex items-center gap-4 px-5 py-3 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{t(`clientGoogle.licenses.products.${l.product}`, { defaultValue: l.product })}</span>
                <span className="block truncate font-mono text-[11px] text-muted-foreground">{l.sku}</span>
              </span>
              <span className="font-display text-lg font-semibold">{l.assigned}</span>
              <span className="text-xs text-muted-foreground">{t("clientGoogle.licenses.assigned")}</span>
            </li>
          ))}
          {!q.data?.length && <li className="p-6 text-center text-sm text-muted-foreground">{t("clientGoogle.licenses.none")}</li>}
        </ul>
      )}
    </Pane>
  );
}

function DriveTab() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["client-google", "drives"], queryFn: () => api.get<{ id: string; name: string; created: string | null }[]>("/client-google/drives") });
  return (
    <Pane className="overflow-hidden">
      <p className="border-b border-[color:var(--glass-border)] px-5 py-3 text-xs text-muted-foreground">{t("clientGoogle.drive.hint")}</p>
      {q.isLoading ? (
        <Skeleton className="m-5 h-32 rounded-xl" />
      ) : q.isError ? (
        <p className="p-6 text-sm text-destructive">{errorText(t, q.error)}</p>
      ) : (
        <ul className="divide-y divide-[color:var(--glass-border)]">
          {q.data?.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-5 py-3 text-sm">
              <HardDrive className="size-4 text-primary" />
              <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
              {d.created && <span className="text-xs text-muted-foreground">{d.created}</span>}
            </li>
          ))}
          {!q.data?.length && <li className="p-6 text-center text-sm text-muted-foreground">{t("clientGoogle.drive.none")}</li>}
        </ul>
      )}
    </Pane>
  );
}
