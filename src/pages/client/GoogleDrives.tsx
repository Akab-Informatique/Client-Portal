import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { HardDrive, Loader2, Pencil, Plus, Trash2, UsersRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { Pane } from "./ui";
import { errorText } from "./googleCommon";

type Drive = { id: string; name: string; created: string | null };
type Member = { id: string; email: string; name: string; role: string; type: string };
const ROLES = ["organizer", "fileOrganizer", "writer", "commenter", "reader"] as const;

/** Shared drives: the list, a new drive, and a window per drive to rename it and manage who has access (members and their role). */
export function DriveTab() {
  const { t } = useTranslation();
  const can = useCan();
  const manage = can("clientGoogle.manageDrives");
  const [open, setOpen] = useState<Drive | null>(null);
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState("");
  const q = useQuery({ queryKey: ["client-google", "drives"], queryFn: () => api.get<Drive[]>("/client-google/drives") });
  const rows = (q.data ?? []).filter((d) => d.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <Pane className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-[color:var(--glass-border)] px-5 py-3">
        <p className="min-w-52 flex-1 text-xs text-muted-foreground">{t("clientGoogle.drive.hint")}</p>
        <Input className="h-9 w-48" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("clientGoogle.drive.filter")} />
        {manage && (
          <Button size="sm" onClick={() => setAdding(true)} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
            <Plus className="size-4" /> {t("clientGoogle.drive.add")}
          </Button>
        )}
      </div>
      {q.isLoading ? (
        <Skeleton className="m-5 h-32 rounded-xl" />
      ) : q.isError ? (
        <p className="p-6 text-sm text-destructive">{errorText(t, q.error)}</p>
      ) : (
        <ul className="divide-y divide-[color:var(--glass-border)]">
          {rows.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-white/[0.03]">
              <HardDrive className="size-4 shrink-0 text-primary" />
              <button type="button" className="min-w-0 flex-1 truncate text-left font-medium" onClick={() => setOpen(d)}>
                {d.name}
              </button>
              {d.created && <span className="text-xs text-muted-foreground">{d.created}</span>}
              <Button size="icon" variant="ghost" className="size-8" title={t("clientGoogle.drive.access")} aria-label={t("clientGoogle.drive.access")} onClick={() => setOpen(d)}>
                <UsersRound className="size-4" />
              </Button>
            </li>
          ))}
          {!rows.length && <li className="p-6 text-center text-sm text-muted-foreground">{t("clientGoogle.drive.none")}</li>}
        </ul>
      )}
      {adding && <NewDriveDialog onClose={() => setAdding(false)} onMade={(d) => { setAdding(false); setOpen(d); }} />}
      {open && <DriveWindow drive={open} manage={manage} onClose={() => setOpen(null)} />}
    </Pane>
  );
}

function NewDriveDialog({ onClose, onMade }: { onClose: () => void; onMade: (d: Drive) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const make = useMutation({
    mutationFn: () => api.post<Drive>("/client-google/drives", { name: name.trim() }),
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: ["client-google", "drives"] });
      onMade(d);
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle>{t("clientGoogle.drive.add")}</DialogTitle>
        <DialogDescription>{t("clientGoogle.drive.addHint")}</DialogDescription>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) make.mutate();
          }}
        >
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t("clientGoogle.drive.name")} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={make.isPending || !name.trim()} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
              {make.isPending && <Loader2 className="size-4 animate-spin" />} {t("clientGoogle.drive.add")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DriveWindow({ drive, manage, onClose }: { drive: Drive; manage: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const k = ["client-google", "drive-members", drive.id];
  const base = `/client-google/drives/${encodeURIComponent(drive.id)}`;
  const list = useQuery({ queryKey: k, queryFn: () => api.get<Member[]>(`${base}/members`) });
  const [name, setName] = useState(drive.name);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<(typeof ROLES)[number]>("writer");
  const [type, setType] = useState<"user" | "group">("user");
  const done = () => void qc.invalidateQueries({ queryKey: k });
  const fail = (e: unknown) => toast.error(errorText(t, e));
  const rename = useMutation({
    mutationFn: () => api.put(base, { name: name.trim() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["client-google", "drives"] });
      toast.success(t("clientGoogle.win.saved"));
    },
    onError: fail,
  });
  const add = useMutation({
    mutationFn: () => api.post(`${base}/members`, { email: email.trim(), role, type }),
    onSuccess: () => {
      setEmail("");
      done();
    },
    onError: fail,
  });
  const setRoleOf = useMutation({ mutationFn: (p: { id: string; role: string }) => api.put(`${base}/members/${encodeURIComponent(p.id)}`, { role: p.role }), onSuccess: done, onError: fail });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`${base}/members/${encodeURIComponent(id)}`), onSuccess: done, onError: fail });
  const roleSelect = (value: string, onChange: (r: (typeof ROLES)[number]) => void, disabled = false) => (
    <select className="h-9 rounded-md border bg-background px-2 text-sm" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as (typeof ROLES)[number])}>
      {ROLES.map((r) => (
        <option key={r} value={r}>
          {t(`clientGoogle.drive.role.${r}`)}
        </option>
      ))}
    </select>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogTitle className="flex items-center gap-2">
          <HardDrive className="size-5 text-primary" /> {drive.name}
        </DialogTitle>
        <DialogDescription>{t("clientGoogle.drive.windowHint")}</DialogDescription>
        {manage && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim() && name.trim() !== drive.name) rename.mutate();
            }}
          >
            <Input className="h-9 flex-1" value={name} onChange={(e) => setName(e.target.value)} aria-label={t("clientGoogle.drive.name")} />
            <Button type="submit" size="sm" variant="outline" disabled={rename.isPending || !name.trim() || name.trim() === drive.name}>
              <Pencil className="size-4" /> {t("clientGoogle.drive.rename")}
            </Button>
          </form>
        )}
        <h3 className="text-sm font-semibold">{t("clientGoogle.drive.members")}</h3>
        {manage && (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (email.trim()) add.mutate();
            }}
          >
            <Input className="h-9 min-w-48 flex-1" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("clientGoogle.groups.memberEmail")} />
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              <option value="user">{t("clientGoogle.drive.typeUser")}</option>
              <option value="group">{t("clientGoogle.drive.typeGroup")}</option>
            </select>
            {roleSelect(role, setRole)}
            <Button type="submit" size="sm" disabled={add.isPending}>
              <Plus className="size-4" /> {t("clientGoogle.groups.addMember")}
            </Button>
          </form>
        )}
        {list.isLoading ? (
          <Skeleton className="h-32 rounded-xl" />
        ) : list.isError ? (
          <p className="text-sm text-destructive">{errorText(t, list.error)}</p>
        ) : (
          <ul className="max-h-96 divide-y overflow-y-auto rounded-xl border">
            {list.data?.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{m.name || m.email}</span>
                  {m.name && m.email && m.name !== m.email && <span className="block truncate text-xs text-muted-foreground">{m.email}</span>}
                </span>
                {m.type !== "user" && <Badge variant="outline">{t(`clientGoogle.drive.type.${m.type}`, { defaultValue: m.type })}</Badge>}
                {manage ? (
                  roleSelect(m.role, (r) => setRoleOf.mutate({ id: m.id, role: r }), setRoleOf.isPending)
                ) : (
                  <Badge variant="outline">{t(`clientGoogle.drive.role.${m.role}`, { defaultValue: m.role })}</Badge>
                )}
                {manage && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8 text-destructive hover:text-destructive"
                    disabled={remove.isPending}
                    onClick={() => void confirm({ title: t("clientGoogle.drive.removeTitle", { who: m.email || m.name }), description: t("clientGoogle.drive.removeText"), confirmLabel: t("clientGoogle.groups.delete") }).then((ok) => ok && remove.mutate(m.id))}
                  >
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
