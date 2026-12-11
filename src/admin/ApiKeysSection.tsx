import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, KeyRound, Loader2, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { useMe } from "@/lib/session";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MODULES } from "@shared/permissions";
import { SectionHeader } from "./sections";

type Key = { id: string; name: string; prefix: string; permissions: string[]; write: boolean; expiresAt: string | null; lastUsedAt: string | null; lastIp: string | null; ownerId: string; ownerName: string | null; ownerActive: boolean; createdByName: string | null; oauth?: boolean; revokedAt: string | null; createdAt: string };
const KEY = ["admin", "api-keys"];

/** Admin › Clés d'API: keys (Bearer) for outside tools. Shown once; read only unless write is ticked. */
export function ApiKeysSection() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const qc = useQueryClient();
  const confirm = useConfirm();
  const keys = useQuery({ queryKey: KEY, queryFn: () => api.get<Key[]>("/admin/api-keys") });
  const people = useQuery({ queryKey: [...KEY, "people"], queryFn: () => api.get<{ id: string; name: string; email: string }[]>("/admin/api-keys/people") });
  const me = { data: { user: { id: useMe().id } } };
  /** The person the key acts as; "" = me */
  const [owner, setOwner] = useState("");
  const forId = owner || me.data?.user?.id || "";
  const rights = useQuery({ queryKey: [...KEY, "rights", owner], queryFn: () => api.get<string[]>(`/admin/api-keys/rights${owner ? `?userId=${owner}` : ""}`) });
  const allowed = new Set(rights.data ?? []);
  const [name, setName] = useState("");
  const [write, setWrite] = useState(false);
  const [days, setDays] = useState("90");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);
  /** The key being changed (its rights, write switch, name); null = a new key */
  const [editing, setEditing] = useState<Key | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: KEY, exact: true });
  const create = useMutation({
    mutationFn: () => api.post<{ key: string; name: string }>("/admin/api-keys", { name: name.trim(), permissions: [...picked], write, expiresInDays: days ? Number(days) : null, ...(owner ? { userId: owner } : {}) }),
    onSuccess: (r) => {
      setFresh({ name: r.name, key: r.key });
      setName("");
      setPicked(new Set());
      setWrite(false);
      refresh();
      // the key is shown once, at the top of the page: bring it into view
      toast.success(t("apiKeys.freshTitle", { name: r.name }));
      window.scrollTo({ top: 0, behavior: "smooth" });
      document.querySelector("[data-fresh-key]")?.scrollIntoView({ behavior: "smooth", block: "center" });
      requestAnimationFrame(() => document.querySelector("[data-fresh-key]")?.scrollIntoView({ behavior: "smooth", block: "center" }));
    },
    onError: () => toast.error(t("common.error")),
  });
  const update = useMutation({
    mutationFn: () => api.patch(`/admin/api-keys/${editing!.id}`, { name: name.trim(), permissions: [...picked], write }),
    onSuccess: () => {
      toast.success(t("apiKeys.updated"));
      stopEditing();
      refresh();
    },
    onError: () => toast.error(t("common.error")),
  });
  const stopEditing = () => {
    setEditing(null);
    setOwner("");
    setName("");
    setPicked(new Set());
    setWrite(false);
  };
  const startEditing = (k: Key) => {
    setEditing(k);
    setOwner(k.ownerId);
    setName(k.name);
    setPicked(new Set(k.permissions));
    setWrite(k.write);
    setFresh(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`/admin/api-keys/${id}`), onSuccess: refresh, onError: () => toast.error(t("common.error")) });
  const toggle = (k: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const mods = MODULES.map((m) => ({ ...m, permissions: m.permissions.filter((p) => allowed.has(p.key)) })).filter((m) => m.permissions.length);
  const viewKeys = [...allowed].filter((k) => k.endsWith(".view"));
  const copy = (s: string) => void navigator.clipboard.writeText(s).then(() => toast.success(t("apiKeys.copied")));
  return (
    <div>
      <SectionHeader title={t("apiKeys.title")} subtitle={t("apiKeys.subtitle")} />
      {fresh && (
        <section data-fresh-key className="mb-6 space-y-2 rounded-2xl border border-[color:var(--gold)]/50 bg-[color:var(--gold)]/10 p-4">
          <p className="text-sm font-medium">{t("apiKeys.freshTitle", { name: fresh.name })}</p>
          <p className="text-xs text-muted-foreground">{t("apiKeys.freshText")}</p>
          <div className="flex gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border bg-background/60 px-3 py-2 text-xs">{fresh.key}</code>
            <Button type="button" variant="outline" onClick={() => copy(fresh.key)}>
              <Copy className="size-4" /> {t("apiKeys.copy")}
            </Button>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setFresh(null)}>
            {t("apiKeys.done")}
          </Button>
        </section>
      )}
      <McpCard keyValue={fresh?.key ?? null} />
      <section className="mb-8 space-y-4 rounded-2xl border bg-card/60 p-4">
        <h3 className="flex items-center gap-2 font-semibold">
          <KeyRound className="size-4" /> {editing ? t("apiKeys.editing", { name: editing.name }) : t("apiKeys.new")}
        </h3>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{t("apiKeys.for")}</span>
          <select
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={forId}
            disabled={!!editing}
            onChange={(e) => {
              setOwner(e.target.value === me.data?.user?.id ? "" : e.target.value);
              setPicked(new Set());
            }}
          >
            {(people.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.id === me.data?.user?.id ? ` (${t("apiKeys.me")})` : ""}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted-foreground">{t("apiKeys.forHelp")}</span>
        </label>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_10rem]">
          <Input value={name} maxLength={80} placeholder={t("apiKeys.namePh")} onChange={(e) => setName(e.target.value)} aria-label={t("apiKeys.name")} />
          {editing ? <p className="self-center text-xs text-muted-foreground">{t("apiKeys.sameKey")}</p> : null}
          <Input value={days} inputMode="numeric" className={editing ? "hidden" : undefined} placeholder={t("apiKeys.days")} onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 3))} aria-label={t("apiKeys.days")} />
        </div>
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={write} onCheckedChange={setWrite} />
          <span>{t("apiKeys.write")}</span>
        </label>
        {write && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{t("apiKeys.writeWarn")}</p>}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{t("apiKeys.rights", { n: picked.size })}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => setPicked(new Set(viewKeys))}>
            {t("apiKeys.allView")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
            {t("apiKeys.clear")}
          </Button>
        </div>
        <div className="grid max-h-80 gap-3 overflow-y-auto rounded-xl border p-3 md:grid-cols-2">
          {mods.map((m) => (
            <fieldset key={m.key} className="space-y-1">
              <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{m.label[lang]}</legend>
              {m.permissions.map((p) => (
                <label key={p.key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={picked.has(p.key)} onChange={() => toggle(p.key)} />
                  {p.label[lang]}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        {editing ? (
          <div className="flex gap-2">
            <Button type="button" disabled={!name.trim() || picked.size === 0 || update.isPending} onClick={() => update.mutate()}>
              {update.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} {t("apiKeys.save")}
            </Button>
            <Button type="button" variant="ghost" onClick={stopEditing}>
              <X className="size-4" /> {t("apiKeys.cancel")}
            </Button>
          </div>
        ) : (
          <Button type="button" disabled={!name.trim() || picked.size === 0 || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {t("apiKeys.create")}
          </Button>
        )}
      </section>
      <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border">
        {keys.isLoading && (
          <li className="p-4">
            <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
          </li>
        )}
        {!keys.isLoading && (keys.data ?? []).length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">{t("apiKeys.none")}</li>}
        {(keys.data ?? []).map((k) => {
          const expired = k.expiresAt && new Date(k.expiresAt).getTime() < Date.now();
          return (
            <li key={k.id} className={cn("flex flex-wrap items-center gap-3 px-3 py-3", (k.revokedAt || expired) && "opacity-50")}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {k.name} {k.oauth ? <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">{t("oauth.badge")}</span> : <code className="text-xs text-muted-foreground">{k.prefix}…</code>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("apiKeys.owner", { name: k.ownerName ?? "?" })}
                  {k.createdByName && k.createdByName !== k.ownerName ? ` · ${t("apiKeys.madeBy", { name: k.createdByName })}` : ""}
                  {!k.ownerActive ? ` · ${t("apiKeys.ownerOff")}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">
                  {k.write ? t("apiKeys.modeWrite") : t("apiKeys.modeRead")} · {t("apiKeys.rights", { n: k.permissions.length })} ·{" "}
                  {k.lastUsedAt ? t("apiKeys.lastUsed", { when: dateTime(k.lastUsedAt) }) : t("apiKeys.never")}
                  {k.expiresAt ? ` · ${t(expired ? "apiKeys.expired" : "apiKeys.expires", { when: dateTime(k.expiresAt) })}` : ""}
                  {k.revokedAt ? ` · ${t("apiKeys.revoked")}` : ""}
                </p>
              </div>
              {!k.revokedAt && (
                <Button type="button" variant="ghost" size="icon" aria-label={t("apiKeys.edit")} title={t("apiKeys.edit")} onClick={() => startEditing(k)}>
                  <Pencil className="size-4" />
                </Button>
              )}
              {!k.revokedAt && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("apiKeys.revoke")}
                  onClick={async () => (await confirm({ title: t("apiKeys.revokeTitle", { name: k.name }), description: t("apiKeys.revokeText"), confirmLabel: t("apiKeys.revoke"), destructive: true })) && revoke.mutate(k.id)}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** How to plug Claude into the portal's MCP server (/api/mcp) with a key: ready-to-copy snippets */
function McpCard({ keyValue }: { keyValue: string | null }) {
  const { t } = useTranslation();
  const url = `${window.location.origin}/api/mcp`;
  const key = keyValue ?? "<clé>";
  const code = `claude mcp add --transport http akab-portail ${url} --header "Authorization: Bearer ${key}"`;
  const desktop = JSON.stringify({ mcpServers: { "akab-portail": { command: "npx", args: ["mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"], env: { AUTH_HEADER: `Bearer ${key}` } } } }, null, 2);
  const copy = (s: string) => void navigator.clipboard.writeText(s).then(() => toast.success(t("apiKeys.copied")));
  const block = (label: string, text: string) => (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="flex gap-2">
        <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border bg-background/60 px-3 py-2 text-xs">{text}</pre>
        <Button type="button" variant="outline" size="icon" aria-label={t("apiKeys.copy")} onClick={() => copy(text)}>
          <Copy className="size-4" />
        </Button>
      </div>
    </div>
  );
  return (
    <section className="mb-6 space-y-3 rounded-2xl border bg-card/60 p-4">
      <h3 className="flex items-center gap-2 font-semibold">
        <KeyRound className="size-4" /> {t("apiKeys.mcpTitle")}
      </h3>
      <p className="text-sm text-muted-foreground">{t("apiKeys.mcpText")}</p>
      {block(t("apiKeys.mcpUrl"), url)}
      {block(t("apiKeys.mcpCode"), code)}
      {block(t("apiKeys.mcpDesktop"), desktop)}
      {!keyValue && <p className="text-xs text-muted-foreground">{t("apiKeys.mcpKeyHint")}</p>}
    </section>
  );
}
