import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, Check, ChevronsUpDown, ExternalLink, Flag, Home, Inbox, Loader2, Mail, MailWarning, Paperclip, Plus, RefreshCw, Search, ShieldAlert, ShieldCheck, Star, Trash2, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ConfirmDialog";
import { MsQuarantine } from "./MsQuarantine";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";

type Team = { id: string; kind: "org" | "team"; parentId: string | null; label: string; disabled: boolean; domains: string[] };
type Teams = { own: string | null; teams: Team[] };
type Status = { configured: boolean; enabled: boolean; ready: boolean; region: "us" | "eu" };
type Overview = {
  teamId: string;
  range: { since: string; until: string };
  days: { date: string; neutral: number; caution: number; danger: number }[];
  totals: { neutral: number; caution: number; danger: number; total: number };
  categories: { category: string; count: number }[];
  reportedOpen: number;
  reportedKnown: boolean;
  mailboxes: number | null;
  fetchedAt: string;
};
type Message = { id: string; receivedAt: string | null; subject: string; senderEmail: string; senderName: string; recipients: string[]; threat: string | null; reasons: string[]; delivery: string | null; attachments: boolean; links: number; reports: { open: number; confirmed: number; rejected: number } };
type Reported = { id: string; title: string; status: string; resolution: string | null; severity: string; priority: string; route: string | null; createdAt: string | null; sender: string; count: number; reporters: string[]; labels: string[]; comments: string[]; ticket: { number: string; url: string | null } | null };
type Rule = { id: string; type: string; enabled: boolean; inherited: boolean; mailbox: string | null; updatedAt: string | null; updatedBy: string | null; value: string; subdomains?: boolean };
type Vip = { id: string; name: string; email: string; updatedAt: string | null; updatedBy: string | null };
type Lists = { allow: Rule[]; block: Rule[]; vips: Vip[] };
type Usage = { total: number; trial: boolean; trialEnd: string | null; asOf: string | null; teams: { id: string; name: string; mailboxes: number; skus: string[] }[] };

const TAB_KEYS = ["overview", "messages", "quarantine", "reported", "lists", "usage"] as const;
type TabKey = (typeof TAB_KEYS)[number];

const THREAT = {
  danger: { text: "text-red-300", bar: "bg-red-500", border: "border-red-500/40", soft: "bg-red-500/10" },
  caution: { text: "text-amber-300", bar: "bg-amber-400", border: "border-amber-500/40", soft: "bg-amber-500/10" },
  neutral: { text: "text-emerald-300", bar: "bg-emerald-500/70", border: "border-emerald-500/30", soft: "bg-emerald-500/10" },
} as const;
const nf = (n: number) => n.toLocaleString("fr-CA");

function useErr() {
  const { t } = useTranslation();
  return (e: unknown) => toast.error(e instanceof ApiError ? t(`inky.errors.${e.code}`, { defaultValue: t("inky.errors.generic") }) : t("common.error"));
}
const errCode = (e: unknown) => (e instanceof ApiError ? e.code : "inky_unreachable");

function ThreatBadge({ level }: { level: string | null }) {
  const { t } = useTranslation();
  const k = level === "danger" || level === "caution" || level === "neutral" ? level : null;
  if (!k) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <Badge variant="outline" className={cn("gap-1.5", THREAT[k].border, THREAT[k].text)}>
      <span className={cn("size-1.5 rounded-full", THREAT[k].bar)} />
      {t(`inky.threat.${k}`)}
    </Badge>
  );
}

/** The client picker: AKAB's own account first, then every client (searchable) */
function TeamPicker({ teams, extra, value, onChange }: { teams: Teams; extra: { key: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const list = useMemo(() => teams.teams.filter((x) => x.kind === "team" && !x.disabled), [teams]);
  const own = list.find((x) => x.id === teams.own) ?? null;
  const others = list.filter((x) => x.id !== own?.id).sort((a, b) => a.label.localeCompare(b.label));
  const cur = list.find((x) => x.id === value) ?? extra.map((x) => ({ id: x.key, label: x.label, domains: [] as string[] })).find((x) => x.id === value);
  const item = (x: Team) => (
    <CommandItem
      key={x.id}
      value={`${x.label} ${x.id} ${x.domains.join(" ")}`}
      onSelect={() => {
        onChange(x.id);
        setOpen(false);
      }}
    >
      <Check className={cn("mr-2 size-4", x.id === value ? "opacity-100" : "opacity-0")} />
      <span className="min-w-0 flex-1 truncate">{x.label}</span>
      {x.domains[0] && <span className="ml-2 truncate text-xs text-muted-foreground">{x.domains[0]}</span>}
    </CommandItem>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="h-11 min-w-64 justify-between gap-3 rounded-xl bg-card/80 px-4">
          <span className="flex min-w-0 items-center gap-2">
            {cur && cur.id === own?.id ? <Home className="size-4 text-primary" /> : <Users className="size-4 text-muted-foreground" />}
            <span className="truncate font-medium">{cur?.label ?? t("inky.pick")}</span>
            {cur && cur.id === own?.id && (
              <Badge variant="outline" className="border-primary/40 text-primary">
                {t("inky.mine")}
              </Badge>
            )}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[22rem] p-0">
        <Command>
          <CommandInput placeholder={t("inky.searchTeams")} />
          <CommandList className="max-h-80">
            <CommandEmpty>{t("inky.noTeam")}</CommandEmpty>
            {own && <CommandGroup heading={t("inky.mine")}>{item(own)}</CommandGroup>}
            {others.length > 0 && <CommandGroup heading={`${t("inky.clients")} (${others.length})`}>{others.map(item)}</CommandGroup>}
            {extra.length > 0 && <CommandGroup heading={t("inkyms.page.msOnly")}>{extra.map((x) => item({ id: x.key, kind: "team", parentId: null, label: x.label, disabled: false, domains: [] } as Team))}</CommandGroup>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function Tile({ icon: Icon, label, value, sub, tone }: { icon: typeof Mail; label: string; value: string; sub?: string; tone?: keyof typeof THREAT }) {
  return (
    <div className={cn("relative overflow-hidden rounded-2xl border bg-card/80 p-5", tone && THREAT[tone].border)}>
      {tone && <div className={cn("pointer-events-none absolute inset-x-0 top-0 h-px", THREAT[tone].bar)} />}
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <Icon className={cn("size-4", tone ? THREAT[tone].text : "text-muted-foreground")} />
      </div>
      <p className={cn("mt-3 font-display text-3xl font-semibold tabular-nums", tone && THREAT[tone].text)}>{value}</p>
      {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

/** Stacked bars, one per day: danger on top of caution on top of neutral */
function TrendChart({ days }: { days: Overview["days"] }) {
  const max = Math.max(1, ...days.map((d) => d.neutral + d.caution + d.danger));
  const [hover, setHover] = useState<number | null>(null);
  const h = days[hover ?? -1];
  return (
    <div>
      <div className="relative flex h-44 items-end gap-[3px]" onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => {
          const tot = d.neutral + d.caution + d.danger;
          const pct = (n: number) => `${(n / max) * 100}%`;
          return (
            <div key={d.date} className="group flex h-full min-w-0 flex-1 flex-col justify-end" onMouseEnter={() => setHover(i)}>
              <div className={cn("flex flex-col justify-end overflow-hidden rounded-t-sm transition-opacity", hover !== null && hover !== i && "opacity-50")} style={{ height: pct(tot) }}>
                <div className="bg-red-500" style={{ flex: d.danger }} />
                <div className="bg-amber-400" style={{ flex: d.caution }} />
                <div className="bg-emerald-500/60" style={{ flex: d.neutral }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex min-h-5 items-center justify-between text-xs text-muted-foreground">
        <span>{days[0]?.date}</span>
        {h ? (
          <span className="flex items-center gap-3 tabular-nums">
            <span className="text-foreground">{h.date}</span>
            <span className="text-red-300">{h.danger}</span>
            <span className="text-amber-300">{h.caution}</span>
            <span className="text-emerald-300">{h.neutral}</span>
          </span>
        ) : null}
        <span>{days[days.length - 1]?.date}</span>
      </div>
    </div>
  );
}

function OverviewTab({ team }: { team: string }) {
  const { t } = useTranslation();
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ["inky", "overview", team, days], queryFn: () => api.get<Overview>(`/inky/teams/${encodeURIComponent(team)}/overview?days=${days}`), staleTime: 60_000, retry: false });
  if (q.isLoading) return <Skeleton className="h-96 rounded-2xl" />;
  if (q.isError) return <Problem code={errCode(q.error)} />;
  const o = q.data!;
  const pct = (n: number) => (o.totals.total ? Math.round((n / o.totals.total) * 1000) / 10 : 0);
  const catMax = Math.max(1, ...o.categories.map((c) => c.count));
  const catTone = (c: string) => (c.startsWith("danger") ? "bg-red-500" : c.startsWith("caution") ? "bg-amber-400" : c === "neutral" ? "bg-emerald-500/70" : "bg-muted-foreground/50");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
          {[7, 30, 90].map((d) => (
            <button key={d} onClick={() => setDays(d)} className={cn("rounded-md px-3 py-1.5 text-sm transition-colors", days === d ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              {t(`inky.period.d${d}`)}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted-foreground">
          {o.range.since} → {o.range.until} · {t("inky.updatedAt", { when: relativeTime(o.fetchedAt) })}
        </span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Tile icon={Mail} label={t("inky.tile.total")} value={nf(o.totals.total)} />
        <Tile icon={ShieldAlert} label={t("inky.tile.danger")} value={nf(o.totals.danger)} sub={t("inky.overview.share", { pct: pct(o.totals.danger) })} tone="danger" />
        <Tile icon={AlertTriangle} label={t("inky.tile.caution")} value={nf(o.totals.caution)} sub={t("inky.overview.share", { pct: pct(o.totals.caution) })} tone="caution" />
        <Tile icon={ShieldCheck} label={t("inky.tile.neutral")} value={nf(o.totals.neutral)} sub={t("inky.overview.share", { pct: pct(o.totals.neutral) })} tone="neutral" />
        <Tile icon={Flag} label={t("inky.tile.reported")} value={o.reportedKnown ? nf(o.reportedOpen) : t("inky.overview.reportedUnknown")} sub={o.mailboxes !== null ? `${nf(o.mailboxes)} ${t("inky.tile.mailboxes").toLowerCase()}` : undefined} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="rounded-2xl border bg-card/80 p-6">
          <h3 className="mb-4 font-display text-lg font-semibold">{t("inky.overview.trend")}</h3>
          {o.days.length ? <TrendChart days={o.days} /> : <p className="py-10 text-center text-sm text-muted-foreground">{t("inky.overview.noData")}</p>}
        </section>
        <section className="rounded-2xl border bg-card/80 p-6">
          <h3 className="mb-4 font-display text-lg font-semibold">{t("inky.overview.categories")}</h3>
          {o.categories.length ? (
            <ul className="space-y-3">
              {o.categories.map((c) => (
                <li key={c.category}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate">{t(`inky.cat.${c.category}`, { defaultValue: c.category })}</span>
                    <span className="tabular-nums text-muted-foreground">{nf(c.count)}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted/60">
                    <div className={cn("h-full rounded-full", catTone(c.category))} style={{ width: `${(c.count / catMax) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">{t("inky.overview.noData")}</p>
          )}
        </section>
      </div>
    </div>
  );
}

type MsgFilter = { sender: string; fromDomain: string; recipient: string; threat: string; delivery: string; reported: boolean };
const NO_FILTER: MsgFilter = { sender: "", fromDomain: "", recipient: "", threat: "all", delivery: "all", reported: false };

function MessagesTab({ team }: { team: string }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<MsgFilter>(NO_FILTER);
  const [f, setF] = useState<MsgFilter>(NO_FILTER);
  const [rows, setRows] = useState<Message[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const url = (cursor?: string) => {
    const p = new URLSearchParams();
    if (f.sender) p.set("sender", f.sender);
    if (f.fromDomain) p.set("fromDomain", f.fromDomain);
    if (f.recipient) p.set("recipient", f.recipient);
    if (f.threat !== "all") p.set("threat", f.threat);
    if (f.delivery !== "all") p.set("delivery", f.delivery);
    if (f.reported) p.set("reported", "true");
    // a search by sender, domain or recipient looks 90 days back; the plain list shows the last 7 days
    if (f.sender || f.fromDomain || f.recipient) p.set("since", new Date(Date.now() - 90 * 86_400_000).toISOString());
    if (cursor) p.set("cursor", cursor);
    return `/inky/teams/${encodeURIComponent(team)}/messages?${p}`;
  };
  const q = useQuery({ queryKey: ["inky", "messages", team, f], queryFn: () => api.get<{ messages: Message[]; next: string | null }>(url()), staleTime: 30_000, retry: false });
  useEffect(() => {
    if (q.data) {
      setRows(q.data.messages);
      setNext(q.data.next);
    }
  }, [q.data]);
  const more = useMutation({
    mutationFn: () => api.get<{ messages: Message[]; next: string | null }>(url(next ?? undefined)),
    onSuccess: (r) => {
      setRows((x) => [...x, ...r.messages]);
      setNext(r.next);
    },
  });
  const apply = () => setF(draft);
  const set = <K extends keyof MsgFilter>(k: K, v: MsgFilter[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <form
        className="grid gap-3 rounded-2xl border bg-card/80 p-4 sm:grid-cols-2 xl:grid-cols-[1.4fr_1.2fr_1.4fr_auto_auto_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <Input value={draft.sender} onChange={(e) => set("sender", e.target.value)} placeholder={t("inky.messages.sender")} />
        <Input value={draft.fromDomain} onChange={(e) => set("fromDomain", e.target.value)} placeholder={t("inky.messages.domain")} />
        <Input value={draft.recipient} onChange={(e) => set("recipient", e.target.value)} placeholder={t("inky.messages.recipient")} />
        <Select value={draft.threat} onValueChange={(v) => set("threat", v)}>
          <SelectTrigger className="min-w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {["all", "danger", "caution", "neutral"].map((k) => (
              <SelectItem key={k} value={k}>
                {t(`inky.threat.${k}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={draft.delivery} onValueChange={(v) => set("delivery", v)}>
          <SelectTrigger className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {["all", "inbox", "junk", "user_quarantine", "admin_quarantine"].map((k) => (
              <SelectItem key={k} value={k}>
                {t(`inky.delivery.${k}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={draft.reported} onCheckedChange={(v) => set("reported", v === true)} />
            {t("inky.messages.onlyReported")}
          </label>
          <Button type="submit" size="sm">
            <Search className="mr-1 size-4" />
            {t("inky.messages.search")}
          </Button>
          {JSON.stringify(f) !== JSON.stringify(NO_FILTER) || JSON.stringify(draft) !== JSON.stringify(NO_FILTER) ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(NO_FILTER);
                setF(NO_FILTER);
              }}
            >
              {t("inky.messages.reset")}
            </Button>
          ) : null}
        </div>
      </form>
      <p className="text-xs text-muted-foreground">{t("inky.messages.hint")}</p>
      {q.isLoading ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : q.isError ? (
        <Problem code={errCode(q.error)} />
      ) : rows.length === 0 ? (
        <Empty text={t("inky.messages.empty")} />
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card/80">
          <ul className="divide-y">
            {rows.map((m, i) => {
              const key = `${m.id}-${i}`;
              const tone = m.threat === "danger" || m.threat === "caution" || m.threat === "neutral" ? THREAT[m.threat] : null;
              return (
                <li key={key}>
                  <button className="relative flex w-full items-start gap-4 px-5 py-3.5 text-left transition-colors hover:bg-muted/40" onClick={() => setOpen(open === key ? null : key)}>
                    <span className={cn("absolute inset-y-0 left-0 w-0.5", tone?.bar ?? "bg-transparent")} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-medium">{m.subject || t("inky.messages.noSubject")}</p>
                        {m.attachments && <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />}
                        {m.reports.open + m.reports.confirmed + m.reports.rejected > 0 && <Flag className="size-3.5 shrink-0 text-amber-300" />}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {m.senderName ? `${m.senderName} · ` : ""}
                        {m.senderEmail} → {m.recipients.slice(0, 2).join(", ")}
                        {m.recipients.length > 2 ? ` +${m.recipients.length - 2}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <ThreatBadge level={m.threat} />
                      <span className="text-xs text-muted-foreground">{m.receivedAt ? relativeTime(m.receivedAt) : ""}</span>
                    </div>
                  </button>
                  {open === key && (
                    <div className={cn("space-y-2 border-t px-5 py-4 text-sm", tone?.soft)}>
                      <p>
                        <span className="text-muted-foreground">{t("inky.messages.from")} : </span>
                        {m.senderName} &lt;{m.senderEmail}&gt;
                      </p>
                      <p>
                        <span className="text-muted-foreground">{t("inky.messages.to")} : </span>
                        {m.recipients.join(", ")}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {m.delivery && <Badge variant="outline">{t(`inky.delivery.${m.delivery}`, { defaultValue: m.delivery })}</Badge>}
                        {m.links > 0 && <Badge variant="outline">{t("inky.messages.links", { count: m.links })}</Badge>}
                        {m.reports.open + m.reports.confirmed + m.reports.rejected > 0 && <Badge variant="outline">{t("inky.messages.reports", { count: m.reports.open + m.reports.confirmed + m.reports.rejected })}</Badge>}
                      </div>
                      {m.reasons.length > 0 && (
                        <div>
                          <p className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">{t("inky.messages.reasons")}</p>
                          <ul className="flex flex-wrap gap-1.5">
                            {m.reasons.map((r) => (
                              <li key={r} className="rounded-md bg-background/60 px-2 py-1 text-xs">
                                {r}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {next && (
            <div className="border-t p-3 text-center">
              <Button variant="outline" size="sm" disabled={more.isPending} onClick={() => more.mutate()}>
                {more.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
                {t("inky.messages.more")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type QMessage = Message;
type Quarantine = { messages: QMessage[]; user: number; admin: number; more: boolean; days: number };

/** What INKY set aside: the user's and the admin's quarantine. Released or deleted in the INKY console (its API cannot); a sender can be allowed here. */
function InkyQuarantine({ team, region }: { team: string; region: "us" | "eu" }) {
  const { t } = useTranslation();
  const can = useCan();
  const canManage = can("inky.manage");
  const err = useErr();
  const confirm = useConfirm();
  const [days, setDays] = useState(7);
  const [which, setWhich] = useState<"all" | "user_quarantine" | "admin_quarantine">("all");
  const [allowed, setAllowed] = useState<Set<string>>(new Set());
  const q = useQuery({ queryKey: ["inky", "quarantine", team, days], queryFn: () => api.get<Quarantine>(`/inky/teams/${encodeURIComponent(team)}/quarantine?days=${days}`), staleTime: 30_000, retry: false });
  const allow = useMutation({
    mutationFn: (p: { kind: "sender" | "domain"; value: string }) => api.post(`/inky/teams/${encodeURIComponent(team)}/allow`, p),
    onSuccess: (_r, p) => {
      setAllowed((s) => new Set(s).add(`${p.kind}:${p.value}`));
      toast.success(t("inky.quarantine.allowed", { value: p.value }));
    },
    onError: err,
  });
  const ask = async (kind: "sender" | "domain", value: string) => {
    if (await confirm({ title: t(kind === "sender" ? "inky.quarantine.askSender" : "inky.quarantine.askDomain", { value }), description: t("inky.quarantine.askHelp"), confirmLabel: t("inky.quarantine.confirm") })) allow.mutate({ kind, value });
  };
  if (q.isLoading) return <Skeleton className="h-80 rounded-2xl" />;
  if (q.isError) return <Problem code={errCode(q.error)} />;
  const d = q.data!;
  const rows = d.messages.filter((m) => which === "all" || m.delivery === which);
  const chip = (k: typeof which, label: string, n: number) => (
    <button key={k} onClick={() => setWhich(k)} className={cn("flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors", which === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
      {label}
      <span className="tabular-nums opacity-70">{n}</span>
    </button>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card/80 px-5 py-4">
        <p className="max-w-3xl text-sm text-muted-foreground">{t("inky.quarantine.intro")}</p>
        <Button variant="outline" size="sm" asChild>
          <a href={`${region === "eu" ? "https://app.eu.inkyphishfence.com" : "https://app.inkyphishfence.com"}/triage`} target="_blank" rel="noreferrer noopener">
            <ExternalLink className="mr-1 size-4" />
            {t("inky.quarantine.openConsole")}
          </a>
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
          {chip("all", t("inky.quarantine.all"), d.messages.length)}
          {chip("user_quarantine", t("inky.quarantine.user"), d.user)}
          {chip("admin_quarantine", t("inky.quarantine.admin"), d.admin)}
        </div>
        <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
          {[7, 30].map((n) => (
            <button key={n} onClick={() => setDays(n)} className={cn("rounded-md px-3 py-1.5 text-sm transition-colors", days === n ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              {t(`inky.period.d${n}`)}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <Empty text={t("inky.quarantine.empty")} />
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card/80">
          <ul className="divide-y">
            {rows.map((m, i) => {
              const tone = m.threat === "danger" || m.threat === "caution" || m.threat === "neutral" ? THREAT[m.threat] : null;
              const dom = m.senderEmail.split("@")[1] ?? "";
              return (
                <li key={`${m.id}-${i}`} className="relative flex flex-wrap items-start gap-4 px-5 py-3.5">
                  <span className={cn("absolute inset-y-0 left-0 w-0.5", tone?.bar ?? "bg-transparent")} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-medium">{m.subject || t("inky.messages.noSubject")}</p>
                      {m.attachments && <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {m.senderName ? `${m.senderName} · ` : ""}
                      {m.senderEmail} → {m.recipients.slice(0, 2).join(", ")}
                      {m.recipients.length > 2 ? ` +${m.recipients.length - 2}` : ""}
                    </p>
                    {m.reasons.length > 0 && (
                      <p className="mt-1 flex flex-wrap gap-1.5">
                        {m.reasons.slice(0, 4).map((r) => (
                          <span key={r} className="rounded-md bg-muted/60 px-2 py-0.5 text-[11px]">
                            {r}
                          </span>
                        ))}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{t(`inky.delivery.${m.delivery}`, { defaultValue: m.delivery ?? "" })}</Badge>
                      <ThreatBadge level={m.threat} />
                    </div>
                    <span className="text-xs text-muted-foreground">{m.receivedAt ? relativeTime(m.receivedAt) : ""}</span>
                    {canManage && m.senderEmail && (
                      <div className="mt-1 flex gap-1.5">
                        <Button variant="outline" size="sm" disabled={allow.isPending || allowed.has(`sender:${m.senderEmail}`)} onClick={() => void ask("sender", m.senderEmail)}>
                          {allowed.has(`sender:${m.senderEmail}`) ? <Check className="mr-1 size-3.5" /> : <ShieldCheck className="mr-1 size-3.5" />}
                          {t("inky.quarantine.allowSender")}
                        </Button>
                        {dom && (
                          <Button variant="ghost" size="sm" disabled={allow.isPending || allowed.has(`domain:${dom}`)} onClick={() => void ask("domain", dom)}>
                            {t("inky.quarantine.allowDomain")}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {d.more && <p className="text-center text-xs text-muted-foreground">{t("inky.quarantine.more")}</p>}
    </div>
  );
}

/** Quarantine: what Microsoft 365 holds (released here) or what INKY set aside (read only) */
function QuarantineTab({ team, region }: { team: string; region: "us" | "eu" }) {
  const { t } = useTranslation();
  const [source, setSource] = useState<"ms" | "inky" | null>(null);
  const ms = useQuery({ queryKey: ["inky", "ms", team, "status"], queryFn: () => api.get<{ ready: boolean; linked: boolean }>(`/inky/ms/${encodeURIComponent(team)}/status`), retry: false });
  const noInky = team.startsWith("client:");
  const current = noInky ? "ms" : (source ?? (ms.data?.ready && ms.data.linked ? "ms" : "inky"));
  const chip = (k: "ms" | "inky") => (
    <button key={k} onClick={() => setSource(k)} className={cn("rounded-md px-3 py-1.5 text-sm transition-colors", current === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
      {t(`inkyms.source.${k}`)}
    </button>
  );
  return (
    <div className="space-y-4">
      {!noInky && (
        <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
          {chip("ms")}
          {chip("inky")}
        </div>
      )}
      {current === "ms" ? <MsQuarantine key={team} team={team} /> : <InkyQuarantine team={team} region={region} />}
    </div>
  );
}

function ReportedTab({ team }: { team: string }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Reported[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["inky", "reported", team], queryFn: () => api.get<{ records: Reported[]; next: string | null }>(`/inky/teams/${encodeURIComponent(team)}/reported`), staleTime: 30_000, retry: false });
  useEffect(() => {
    if (q.data) {
      setRows(q.data.records);
      setNext(q.data.next);
    }
  }, [q.data]);
  const more = useMutation({
    mutationFn: () => api.get<{ records: Reported[]; next: string | null }>(`/inky/teams/${encodeURIComponent(team)}/reported?cursor=${encodeURIComponent(next ?? "")}`),
    onSuccess: (r) => {
      setRows((x) => [...x, ...r.records]);
      setNext(r.next);
    },
  });
  if (q.isLoading) return <Skeleton className="h-80 rounded-2xl" />;
  if (q.isError) return <Problem code={errCode(q.error)} />;
  if (!rows.length) return <Empty text={t("inky.reported.empty")} />;
  const sev: Record<string, string> = { critical: "border-red-500/40 text-red-300", high: "border-red-500/30 text-red-300", medium: "border-amber-500/40 text-amber-300", low: "text-muted-foreground", informational: "text-muted-foreground" };
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <article key={r.id} className="rounded-2xl border bg-card/80 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h4 className="truncate font-medium">{r.title || r.sender || r.id}</h4>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {r.sender && `${r.sender} · `}
                {t("inky.reported.copies", { count: r.count })}
                {r.createdAt ? ` · ${relativeTime(r.createdAt)}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={sev[r.severity]}>
                {t(`inky.reported.severity.${r.severity}`, { defaultValue: r.severity })}
              </Badge>
              <Badge variant="outline" className={r.status === "open" ? "border-primary/40 text-primary" : "text-muted-foreground"}>
                {t(`inky.reported.status.${r.status}`, { defaultValue: r.status })}
              </Badge>
              {r.labels.map((l) => (
                <Badge key={l} variant="outline">
                  {t(`inky.reported.label.${l}`, { defaultValue: l })}
                </Badge>
              ))}
            </div>
          </div>
          {(r.reporters.length > 0 || r.comments.length > 0 || r.ticket || r.resolution) && (
            <div className="mt-3 space-y-1 text-sm text-muted-foreground">
              {r.reporters.length > 0 && <p>{t("inky.reported.by", { who: r.reporters.join(", ") })}</p>}
              {r.comments.map((c, i) => (
                <p key={i} className="border-l-2 border-primary/40 pl-3 italic">
                  {c}
                </p>
              ))}
              {r.resolution && <p>{t("inky.reported.resolution", { value: r.resolution })}</p>}
              {r.ticket && (
                <p>
                  {r.ticket.url ? (
                    <a className="inline-flex items-center gap-1 text-primary hover:underline" href={/^https?:\/\//i.test(r.ticket.url) ? r.ticket.url : undefined} target="_blank" rel="noreferrer noopener">
                      {t("inky.reported.ticket", { number: r.ticket.number })}
                      <ExternalLink className="size-3" />
                    </a>
                  ) : (
                    t("inky.reported.ticket", { number: r.ticket.number })
                  )}
                </p>
              )}
            </div>
          )}
        </article>
      ))}
      {next && (
        <div className="text-center">
          <Button variant="outline" size="sm" disabled={more.isPending} onClick={() => more.mutate()}>
            {more.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
            {t("inky.reported.more")}
          </Button>
        </div>
      )}
    </div>
  );
}

type Kind = "allow" | "block" | "vip";

function ListsTab({ team }: { team: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const canManage = can("inky.manage");
  const qc = useQueryClient();
  const err = useErr();
  const confirm = useConfirm();
  const [kind, setKind] = useState<Kind>("allow");
  const q = useQuery({ queryKey: ["inky", "lists", team], queryFn: () => api.get<Lists>(`/inky/teams/${encodeURIComponent(team)}/lists`), staleTime: 30_000, retry: false });
  const base = `/inky/teams/${encodeURIComponent(team)}`;
  const done = (msg: string) => () => {
    toast.success(msg);
    void qc.invalidateQueries({ queryKey: ["inky", "lists", team] });
  };
  const add = useMutation({ mutationFn: (p: { path: string; body: unknown }) => api.post(`${base}/${p.path}`, p.body), onSuccess: done(t("inky.lists.added")), onError: err });
  const del = useMutation({ mutationFn: (path: string) => api.del(`${base}/${path}`), onSuccess: done(t("inky.lists.removed")), onError: err });
  // form state
  const [addKind, setAddKind] = useState<"sender" | "domain" | "email" | "ip">("sender");
  const [value, setValue] = useState("");
  const [sub, setSub] = useState(false);
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [btype, setBtype] = useState("blocked_sender");
  useEffect(() => {
    setAddKind(kind === "block" ? "email" : "sender");
    setValue("");
  }, [kind]);
  if (q.isLoading) return <Skeleton className="h-80 rounded-2xl" />;
  if (q.isError) return <Problem code={errCode(q.error)} />;
  const data = q.data!;
  const counts = { allow: data.allow.length, block: data.block.length, vip: data.vips.length };
  const submit = () => {
    if (kind === "vip") add.mutate({ path: "vips", body: { firstName: first, lastName: last, email: value } }, { onSuccess: () => (setFirst(""), setLast(""), setValue("")) });
    else if (kind === "allow") add.mutate({ path: "allow", body: { kind: addKind, value, subdomains: sub } }, { onSuccess: () => setValue("") });
    else add.mutate({ path: "block", body: { kind: addKind, value, resultType: btype } }, { onSuccess: () => setValue("") });
  };
  const ask = async (label: string, path: string) => {
    if (await confirm({ title: t("inky.lists.removeAsk", { value: label }), destructive: true, confirmLabel: t("inky.lists.remove") })) del.mutate(path);
  };
  const rules = kind === "allow" ? data.allow : kind === "block" ? data.block : [];
  const title = { allow: t("inky.lists.allowHelp"), block: t("inky.lists.blockHelp"), vip: t("inky.lists.vipHelp") }[kind];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
          {(["allow", "block", "vip"] as const).map((k) => (
            <button key={k} onClick={() => setKind(k)} className={cn("flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors", kind === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              {k === "vip" ? <Star className="size-3.5" /> : k === "allow" ? <ShieldCheck className="size-3.5" /> : <ShieldAlert className="size-3.5" />}
              {t(`inky.lists.${k}`)}
              <span className="tabular-nums opacity-70">{counts[k]}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{title}</p>
      </div>
      {canManage ? (
        <form
          className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card/80 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) submit();
          }}
        >
          {kind === "vip" ? (
            <>
              <Input className="w-40" value={first} onChange={(e) => setFirst(e.target.value)} placeholder={t("inky.lists.firstName")} required />
              <Input className="w-40" value={last} onChange={(e) => setLast(e.target.value)} placeholder={t("inky.lists.lastName")} required />
              <Input className="w-64" type="email" value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("inky.lists.email")} required />
            </>
          ) : (
            <>
              <Select value={addKind} onValueChange={(v) => setAddKind(v as typeof addKind)}>
                <SelectTrigger className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {kind === "allow" ? (
                    <>
                      <SelectItem value="sender">{t("inky.lists.kindEmail")}</SelectItem>
                      <SelectItem value="domain">{t("inky.lists.kindDomain")}</SelectItem>
                    </>
                  ) : (
                    <>
                      <SelectItem value="email">{t("inky.lists.kindEmail")}</SelectItem>
                      <SelectItem value="domain">{t("inky.lists.kindDomain")}</SelectItem>
                      <SelectItem value="ip">{t("inky.lists.kindIp")}</SelectItem>
                    </>
                  )}
                </SelectContent>
              </Select>
              <Input className="w-72" value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("inky.lists.value")} required />
              {kind === "allow" && addKind === "domain" && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={sub} onCheckedChange={(v) => setSub(v === true)} />
                  {t("inky.lists.subdomains")}
                </label>
              )}
              {kind === "block" && (
                <Select value={btype} onValueChange={setBtype}>
                  <SelectTrigger className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {["blocked_sender", "spam_content", "phishing_content"].map((k) => (
                      <SelectItem key={k} value={k}>
                        {t(`inky.lists.type.${k}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </>
          )}
          <Button type="submit" disabled={add.isPending || !value.trim()}>
            {add.isPending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Plus className="mr-1 size-4" />}
            {kind === "vip" ? t("inky.lists.addVip") : kind === "allow" ? t("inky.lists.addAllow") : t("inky.lists.addBlock")}
          </Button>
        </form>
      ) : (
        <p className="rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground">{t("inky.lists.readOnly")}</p>
      )}
      {(kind === "vip" ? data.vips.length : rules.length) === 0 ? (
        <Empty text={t("inky.lists.empty")} />
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card/80">
          <ul className="divide-y">
            {kind === "vip"
              ? data.vips.map((v) => (
                  <li key={v.id} className="flex items-center gap-4 px-5 py-3">
                    <Star className="size-4 shrink-0 text-primary" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{v.name || v.email}</p>
                      <p className="truncate text-xs text-muted-foreground">{v.email}</p>
                    </div>
                    {canManage && (
                      <Button variant="ghost" size="icon" aria-label={t("inky.lists.remove")} onClick={() => void ask(v.email, `vips/${encodeURIComponent(v.id)}`)}>
                        <Trash2 className="size-4 text-muted-foreground" />
                      </Button>
                    )}
                  </li>
                ))
              : rules.map((r) => (
                  <li key={r.id} className={cn("flex items-center gap-4 px-5 py-3", !r.enabled && "opacity-60")}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-sm">{r.value || "*"}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                        <span>{r.type}</span>
                        {r.subdomains && <span>+ {t("inky.lists.subdomains").toLowerCase()}</span>}
                        {r.mailbox && <span>{t("inky.lists.mailbox", { mailbox: r.mailbox })}</span>}
                        {r.updatedAt && <span>{relativeTime(r.updatedAt)}</span>}
                      </p>
                    </div>
                    {r.inherited && <Badge variant="outline">{t("inky.lists.inherited")}</Badge>}
                    {!r.enabled && <Badge variant="outline">{t("inky.lists.disabled")}</Badge>}
                    {canManage && !r.inherited && (
                      <Button variant="ghost" size="icon" aria-label={t("inky.lists.remove")} onClick={() => void ask(r.value || "*", `${kind}/${encodeURIComponent(r.id)}`)}>
                        <Trash2 className="size-4 text-muted-foreground" />
                      </Button>
                    )}
                  </li>
                ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function UsageTab() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["inky", "usage"], queryFn: () => api.get<Usage>("/inky/usage"), staleTime: 5 * 60_000, retry: false });
  if (q.isLoading) return <Skeleton className="h-80 rounded-2xl" />;
  if (q.isError) return <Problem code={errCode(q.error)} />;
  const u = q.data!;
  const max = Math.max(1, ...u.teams.map((x) => x.mailboxes));
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile icon={Inbox} label={t("inky.usage.total")} value={nf(u.total)} sub={u.asOf ? t("inky.usage.asOf", { when: relativeTime(u.asOf) }) : undefined} />
        {u.trial && <Tile icon={AlertTriangle} label={t("inky.usage.trial")} value={u.trialEnd ?? "—"} tone="caution" />}
      </div>
      {u.teams.length === 0 ? (
        <Empty text={t("inky.usage.empty")} />
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card/80">
          <div className="flex justify-between border-b px-5 py-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            <span>{t("inky.usage.team")}</span>
            <span>{t("inky.usage.mailboxes")}</span>
          </div>
          <ul className="divide-y">
            {[...u.teams]
              .sort((a, b) => b.mailboxes - a.mailboxes || a.name.localeCompare(b.name))
              .map((x) => (
                <li key={x.id} className="flex items-center gap-4 px-5 py-3">
                  <span className="w-56 shrink-0 truncate font-medium">{x.name || x.id}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted/60">
                    <div className="h-full rounded-full bg-grad-gold" style={{ width: `${(x.mailboxes / max) * 100}%` }} />
                  </div>
                  <span className="w-10 text-right tabular-nums">{x.mailboxes}</span>
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Problem({ code }: { code: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-red-500/30 bg-red-500/5 px-5 py-4 text-sm text-red-300">
      <AlertTriangle className="size-4 shrink-0" />
      {t("inky.failed", { code })} {t(`inky.errors.${code}`, { defaultValue: "" })}
    </div>
  );
}
function Empty({ text }: { text: string }) {
  return <p className="rounded-2xl border border-dashed py-14 text-center text-sm text-muted-foreground">{text}</p>;
}

/** My IT tools › INKY: each client's email security. Own account first, any client from the picker. */
export function InkyPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["inky", "status"], queryFn: () => api.get<Status>("/inky/status") });
  const ready = status.data?.ready === true;
  const teams = useQuery({ queryKey: ["inky", "teams"], queryFn: () => api.get<Teams>("/inky/teams"), enabled: ready, staleTime: 5 * 60_000, retry: false });
  const linked = useQuery({ queryKey: ["inky", "ms", "linked"], queryFn: () => api.get<{ clients: { key: string; label: string }[] }>("/inky/ms/linked"), enabled: ready, staleTime: 5 * 60_000, retry: false });
  const extra = linked.data?.clients ?? [];
  const tabParam = params.get("tab") as TabKey | null;
  const msOnly = (params.get("team") ?? "").startsWith("client:");
  const tab: TabKey = msOnly ? "quarantine" : tabParam && TAB_KEYS.includes(tabParam) ? tabParam : "overview";
  const team = params.get("team") || teams.data?.own || teams.data?.teams.find((x) => x.kind === "team" && !x.disabled)?.id || "";
  const setParam = (k: string, v: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v) n.set(k, v);
        else n.delete(k);
        return n;
      },
      { replace: true },
    );
  const current = teams.data?.teams.find((x) => x.id === team);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <MailWarning className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-semibold">{t("inky.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("inky.subtitle")}</p>
        </div>
        {ready && teams.data && team && <TeamPicker teams={teams.data} extra={extra} value={team} onChange={(id) => setParam("team", id)} />}
        {ready && (
          <>
            <Button variant="outline" size="icon" aria-label={t("inky.refresh")} onClick={() => void qc.invalidateQueries({ queryKey: ["inky"] })}>
              <RefreshCw className="size-4" />
            </Button>
            <Button variant="outline" asChild>
              <a href={status.data?.region === "eu" ? "https://app.eu.inkyphishfence.com" : "https://app.inkyphishfence.com"} target="_blank" rel="noreferrer noopener">
                <ExternalLink className="mr-1 size-4" />
                {t("inky.open")}
              </a>
            </Button>
          </>
        )}
      </div>
      {status.isLoading || (ready && teams.isLoading) ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : !ready ? (
        <div className="rounded-2xl border border-dashed px-6 py-16 text-center">
          <MailWarning className="mx-auto mb-3 size-8 text-muted-foreground" />
          <p className="font-medium">{t("inky.notConfigured")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("inky.notConfiguredHint")}</p>
        </div>
      ) : teams.isError ? (
        <Problem code={errCode(teams.error)} />
      ) : !team ? (
        <Empty text={t("inky.noTeam")} />
      ) : (
        <>
          <Tabs value={tab} onValueChange={(v) => setParam("tab", v === "overview" ? null : v)}>
            <TabsList>
              {TAB_KEYS.filter((k) => !msOnly || k === "quarantine").map((k) => (
                <TabsTrigger key={k} value={k}>
                  {t(`inky.tabs.${k}`)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {current && tab !== "usage" && <p className="-mt-2 text-sm text-muted-foreground">{current.domains.slice(0, 4).join(" · ")}</p>}
          {tab === "overview" && <OverviewTab key={team} team={team} />}
          {tab === "messages" && <MessagesTab key={team} team={team} />}
          {tab === "quarantine" && <QuarantineTab key={team} team={team} region={status.data?.region ?? "us"} />}
          {tab === "reported" && <ReportedTab key={team} team={team} />}
          {tab === "lists" && <ListsTab key={team} team={team} />}
          {tab === "usage" && <UsageTab />}
        </>
      )}
    </div>
  );
}
