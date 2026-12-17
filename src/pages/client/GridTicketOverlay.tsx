import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, Download, ExternalLink, FileText, GitMerge, LifeBuoy, Link2, Mail, MessageSquare, Paperclip, Pause, Play, RotateCcw, Send, Timer, Upload, User, X } from "lucide-react";
import { hm, parseHm } from "@shared/duration";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useDraft } from "@/lib/useDraft";
import { cn } from "@/lib/utils";
import { ChoiceSelect, useGridError, type Choice } from "./gridShared";
import { GridMergeDialog } from "./GridMerge";
import { EscalateDialog } from "./EscalateDialog";

type FileRow = { id: string; name: string; size: number; at: string; author: string; source: string | null; picture: boolean };
type Detail = {
  id: number;
  number: string;
  title: string;
  description: string;
  companyName: string;
  source: "portal" | "monday";
  contact: string | null;
  contactEmail: string | null;
  otherContacts: { name: string; email: string }[];
  priority: Choice;
  status: Choice;
  synced: boolean;
  mondayUrl: string | null;
  escalated: boolean;
  createdAt: string;
  updatedAt: string;
  dueAt: string | null;
  attachments: FileRow[];
  activity: { id: string; author: string; at: string; text: string; work: boolean; workedMinutes: number | null }[];
};
type ReplyAnswer = { ok: boolean; emailed: boolean; to: string[]; failed: string[]; noContactEmail: boolean };

const MAX_FILE = 5 * 1024 * 1024;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const when = (iso: string | null, lang: string) => (iso ? new Date(iso).toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" }) : "—");
const dayOf = (iso: string | null, lang: string) => (iso ? new Date(iso).toLocaleDateString(lang, { dateStyle: "medium" }) : "—");
const clock = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
const size = (n: number) => (n < 1024 ? `${n} o` : n < 1024 * 1024 ? `${Math.round(n / 1024)} Ko` : `${(n / 1024 / 1024).toFixed(1)} Mo`);

function fileToBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

/** The time spent on the ticket: starts when the ticket opens, pauses, resets (only in this window, never billed by AKAB) */
function useTicketTimer(id: number | null) {
  const [base, setBase] = useState(0);
  const [since, setSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    setBase(0);
    setSince(id == null ? null : Date.now());
  }, [id]);
  useEffect(() => {
    if (since == null) return;
    const h = window.setInterval(() => tick((x) => x + 1), 1000);
    return () => window.clearInterval(h);
  }, [since]);
  const seconds = base + (since != null ? Math.floor((Date.now() - since) / 1000) : 0);
  return {
    seconds,
    running: since != null,
    pause: () => {
      setBase(seconds);
      setSince(null);
    },
    resume: () => setSince(Date.now()),
    reset: () => {
      setBase(0);
      setSince(Date.now());
    },
  };
}

/**
 * A ticket of the client grid (Icodev and its companies), opened over the list as a large page. Kept simple: what the
 * ticket is, its conversation and its files. A timer counts while it is open; a reply can go by email to the requester and
 * other addresses; « Escalader à AKAB » hands it to AKAB. Only what was said to the client is ever shown here.
 */
export function GridTicketOverlay({
  id,
  onClose,
  canEdit,
  canComment,
  canMerge = false,
  onOpen,
  priorities,
  statuses,
  onChanged,
}: {
  id: number | null;
  onClose: () => void;
  canEdit: boolean;
  canComment: boolean;
  canMerge?: boolean;
  /** Open another ticket (after a merge, the one this ticket went into) */
  onOpen?: (id: number) => void;
  priorities: Choice[];
  statuses: Choice[];
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const fail = useGridError();
  const key = ["grid", "ticket", id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Detail>(`/portal/grid/tickets/${id}`), enabled: id != null, refetchInterval: 15_000 });
  const timer = useTicketTimer(id);
  const [tab, setTab] = useState<"conversation" | "files">("conversation");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [text, setText, clearText] = useDraft(id != null ? `grid-ticket:${id}:reply` : null);
  const [time, setTime] = useState<string | null>(null); // null = follows the timer
  const [toContact, setToContact] = useState(true);
  const [others, setOthers] = useState<string[]>([]);
  const [otherText, setOtherText] = useState("");
  const [replyFiles, setReplyFiles] = useState<{ id: string; name: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const replyFileInput = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    onChanged();
  };

  useEffect(() => {
    setTab("conversation");
    setTime(null);
    setToContact(true);
    setOthers([]);
    setOtherText("");
    setReplyFiles([]);
  }, [id]);
  useEffect(() => {
    if (id == null) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [id, onClose]);
  useEffect(() => {
    if (tab === "conversation") endRef.current?.scrollIntoView({ block: "end" });
  }, [q.data?.activity.length, tab]);

  const edit = useMutation({
    mutationFn: (patch: Record<string, string>) => api.patch(`/portal/grid/tickets/${id}`, patch),
    onSuccess: () => {
      toast.success(t("clientGrid.saved"));
      refresh();
    },
    onError: (e) => {
      fail(e);
      refresh();
    },
  });
  // « Escalader » opens the form (problem, priority, how to reach the person); a note written first becomes its description
  const [escOpen, setEscOpen] = useState(false);
  const [escText, setEscText] = useState<string | undefined>(undefined);
  const upload = async (files: File[]): Promise<{ id: string; name: string }[]> => {
    const done: { id: string; name: string }[] = [];
    for (const f of files) {
      if (f.size > MAX_FILE) {
        toast.error(t("clientGrid.files.tooBig", { name: f.name }));
        continue;
      }
      try {
        const r = await api.post<{ id: string | null }>(`/portal/grid/tickets/${id}/attachments`, { name: f.name, contentType: f.type || "application/octet-stream", data: await fileToBase64(f) });
        if (r.id) done.push({ id: r.id, name: f.name });
      } catch (e) {
        fail(e);
      }
    }
    if (done.length) refresh();
    return done;
  };
  const addFiles = useMutation({
    mutationFn: upload,
    onSuccess: (r) => r.length && toast.success(t("clientGrid.files.added")),
  });

  const d = q.data;
  const contactEmail = d?.contactEmail ?? null;
  const workedText = time ?? hm(timer.seconds / 3600);
  const workedHours = parseHm(workedText);
  const reply = useMutation({
    mutationFn: () =>
      api.post<ReplyAnswer>(`/portal/grid/tickets/${id}/comments`, {
        text,
        workedMinutes: workedHours != null ? Math.round(workedHours * 60) : undefined,
        email: toContact && Boolean(contactEmail),
        others,
        attachmentIds: replyFiles.map((f) => f.id),
      }),
    onSuccess: (r) => {
      clearText();
      setTime(null);
      setReplyFiles([]);
      setOthers([]);
      timer.reset();
      if (r.to.length) toast.success(t("clientGrid.replyBox.emailedTo", { to: r.to.join(", ") }));
      else toast.success(t("clientGrid.overlay.sent"));
      if (r.failed.length) toast.error(t("clientGrid.replyBox.emailFailed", { to: r.failed.join(", ") }));
      refresh();
    },
    onError: fail,
  });
  // a note for AKAB: straight away when AKAB has the ticket; otherwise ask whether to escalate it first (the note is the follow-up)
  const toAkab = useMutation({
    mutationFn: (escalate: boolean) => api.post<{ escalated: boolean }>(`/portal/grid/tickets/${id}/note-to-akab`, { text, escalate }),
    onSuccess: (r) => {
      clearText();
      toast.success(t(r.escalated ? "clientGrid.noteAkab.escalatedDone" : "clientGrid.noteAkab.sent"));
      refresh();
    },
    onError: fail,
  });
  const sendToAkab = () => {
    if (!text.trim()) return;
    if (d?.escalated) toAkab.mutate(false);
    else if (window.confirm(t("clientGrid.noteAkab.warning"))) {
      setEscText(text);
      setEscOpen(true);
    }
  };
  const addOther = (v: string) => {
    const e = v.trim().toLowerCase();
    if (!e) return;
    if (!EMAIL.test(e)) {
      toast.error(t("clientGrid.replyBox.badEmail"));
      return;
    }
    setOthers((o) => (o.includes(e) || o.length >= 10 ? o : [...o, e]));
    setOtherText("");
  };

  if (id == null) return null;
  const closed = d?.status.kind === "complete";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={d ? `${d.number} ${d.title}` : t("clientGrid.title")} className="flex w-full max-w-[1500px] flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl">
        {/* header */}
        <div className="flex flex-wrap items-start gap-3 border-b px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-xs text-amber-300">{d?.number ?? "…"}</span>
              {d && <span className={cn("rounded-full border px-2 py-0.5 text-xs", d.source === "monday" ? "border-fuchsia-500/40 text-fuchsia-400" : "border-primary/40 text-primary")}>{t(`clientGrid.source.${d.source}`)}</span>}
            </div>
            <h2 className="mt-1.5 font-display text-xl font-semibold leading-tight sm:text-2xl">{d?.title ?? ""}</h2>
          </div>
          {/* the timer, running since the ticket opened */}
          <div className="flex items-center gap-1 rounded-full border px-3 py-1.5" title={t("clientGrid.timer.label")}>
            <Timer className={cn("size-4", timer.running ? "text-primary" : "text-muted-foreground")} />
            <span className={cn("min-w-[4.5rem] font-mono text-sm tabular-nums", !timer.running && "text-amber-400")}>{clock(timer.seconds)}</span>
            <button type="button" className="rounded-full p-1 text-muted-foreground hover:text-foreground" aria-label={timer.running ? t("clientGrid.timer.pause") : t("clientGrid.timer.resume")} title={timer.running ? t("clientGrid.timer.pause") : t("clientGrid.timer.resume")} onClick={timer.running ? timer.pause : timer.resume}>
              {timer.running ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            </button>
            <button type="button" className="rounded-full p-1 text-muted-foreground hover:text-foreground" aria-label={t("clientGrid.timer.reset")} title={t("clientGrid.timer.reset")} onClick={timer.reset}>
              <RotateCcw className="size-3.5" />
            </button>
          </div>
          {d &&
            (d.escalated ? (
              <span className="inline-flex h-9 items-center gap-1.5 rounded-full border border-primary/60 bg-primary/15 px-3 text-sm font-medium text-primary">
                <LifeBuoy className="size-4" /> {t("clientGrid.escalatedBadge")}
              </span>
            ) : canEdit && !closed ? (
              <Button variant="outline" onClick={() => { setEscText(undefined); setEscOpen(true); }}>
                <LifeBuoy className="mr-1.5 size-4" /> {t("clientGrid.escalateNow")}
              </Button>
            ) : null)}
          {d && canMerge && !closed && (
            <Button variant="outline" onClick={() => setMergeOpen(true)}>
              <GitMerge className="mr-1.5 size-4" /> {t("clientGrid.merge.button")}
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label={t("clientGrid.overlay.close")} onClick={onClose}>
            <X className="size-5" />
          </Button>
        </div>

        {/* what the ticket is */}
        {d && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b bg-muted/20 px-5 py-2.5 text-sm">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Building2 className="size-4" /> <span className="text-foreground">{d.companyName}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <User className="size-4" /> <span className="text-foreground">{d.contact ?? t("clientGrid.noContact")}</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{t("clientGrid.cols.priority")}</span>
              <ChoiceSelect value={d.priority} options={priorities} disabled={!canEdit || d.status.key === "escalated"} onPick={(k) => edit.mutate({ priority: k })} />
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{t("clientGrid.cols.status")}</span>
              <ChoiceSelect value={d.status} options={statuses} disabled={!canEdit} onPick={(k) => edit.mutate({ status: k })} />
            </span>
            <span className={cn("inline-flex items-center gap-1.5 text-xs", d.synced ? "text-emerald-400" : "text-muted-foreground")}>
              <Link2 className="size-3.5" /> {d.synced ? t("clientGrid.synced") : t("clientGrid.notSynced")}
            </span>
          </div>
        )}

        {/* body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-h-0 flex-col">
            {/* tabs */}
            <div className="flex gap-1 border-b px-5 pt-2">
              {(
                [
                  ["conversation", MessageSquare, t("clientGrid.tabs2.conversation"), d?.activity.length ?? 0],
                  ["files", Paperclip, t("clientGrid.tabs2.files"), d?.attachments.length ?? 0],
                ] as const
              ).map(([k, Icon, label, n]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTab(k)}
                  className={cn("-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm", tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
                >
                  <Icon className="size-4" /> {label}
                  {n > 0 && <span className="rounded-full bg-muted px-1.5 text-[10px]">{n}</span>}
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
              {q.isLoading && <p className="text-sm text-muted-foreground">…</p>}
              {d && tab === "conversation" && (
                <>
                  <section>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("clientGrid.overlay.description")}</h3>
                    <div className="whitespace-pre-wrap break-words rounded-xl border bg-muted/10 p-4 text-sm leading-relaxed">{d.description.trim() || <span className="text-muted-foreground">{t("clientGrid.overlay.noDescription")}</span>}</div>
                  </section>
                  <section>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("clientGrid.overlay.conversation")}</h3>
                    {d.activity.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{t("clientGrid.overlay.empty")}</p>
                    ) : (
                      <ol className="space-y-3">
                        {d.activity.map((n) => (
                          <li key={n.id} className={cn("rounded-xl border p-3.5", n.work ? "border-sky-500/30 bg-sky-500/5" : "bg-muted/10")}>
                            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <span className="font-medium text-foreground">{n.author}</span>
                              {n.work && <span className="rounded-full border border-sky-500/40 px-1.5 text-sky-400">{t("clientGrid.overlay.work")}</span>}
                              {n.workedMinutes != null && (
                                <span className="inline-flex items-center gap-1 rounded-full border px-1.5">
                                  <Timer className="size-3" /> {hm(n.workedMinutes / 60)}
                                </span>
                              )}
                              <span>{when(n.at, i18n.language)}</span>
                            </div>
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{n.text}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                    <div ref={endRef} />
                  </section>
                </>
              )}
              {d && tab === "files" && (
                <section
                  onDragOver={(e) => {
                    if (!canComment) return;
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    if (canComment && e.dataTransfer.files.length) addFiles.mutate([...e.dataTransfer.files]);
                  }}
                  className={cn("min-h-[12rem] rounded-xl border border-dashed p-4", dragging && "border-primary bg-primary/5")}
                >
                  {canComment && (
                    <div className="mb-4 flex flex-wrap items-center gap-3">
                      <Button variant="outline" disabled={addFiles.isPending} onClick={() => fileInput.current?.click()}>
                        <Upload className="mr-1.5 size-4" /> {t("clientGrid.files.add")}
                      </Button>
                      <span className="text-xs text-muted-foreground">{t("clientGrid.files.drop")}</span>
                      <input
                        ref={fileInput}
                        type="file"
                        multiple
                        hidden
                        onChange={(e) => {
                          if (e.target.files?.length) addFiles.mutate([...e.target.files]);
                          e.target.value = "";
                        }}
                      />
                    </div>
                  )}
                  {d.attachments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("clientGrid.files.none")}</p>
                  ) : (
                    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {d.attachments.map((f) => (
                        <li key={f.id} className="flex items-center gap-3 rounded-xl border bg-muted/10 p-3">
                          {f.picture ? (
                            <a href={`/api/portal/grid/tickets/${d.id}/files/${f.id}?inline=1`} target="_blank" rel="noreferrer" className="shrink-0">
                              <img src={`/api/portal/grid/tickets/${d.id}/files/${f.id}?inline=1`} alt="" className="size-12 rounded-md object-cover" />
                            </a>
                          ) : (
                            <FileText className="size-10 shrink-0 text-muted-foreground" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium" title={f.name}>
                              {f.name}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {[f.source ? t(`clientGrid.files.from.${f.source}`, { defaultValue: "" }) : "", f.author, size(f.size), dayOf(f.at, i18n.language)].filter(Boolean).join(" · ")}
                            </p>
                          </div>
                          <a href={`/api/portal/grid/tickets/${d.id}/files/${f.id}`} className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:text-primary" aria-label={f.name}>
                            <Download className="size-4" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>

            {/* the reply: time worked, email to the requester and others, files */}
            {d && canComment && tab === "conversation" && (
              <form
                className="space-y-2 border-t px-5 py-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (text.trim()) reply.mutate();
                }}
              >
                <Textarea
                  rows={3}
                  value={text}
                  maxLength={6000}
                  placeholder={t("clientGrid.overlay.reply")}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && text.trim()) reply.mutate();
                  }}
                />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                  {contactEmail ? (
                    <label className="inline-flex items-center gap-2">
                      <Switch checked={toContact} onCheckedChange={setToContact} />
                      <Mail className="size-3.5 text-muted-foreground" />
                      {t("clientGrid.replyBox.emailContact", { name: d.contact ?? "", email: contactEmail })}
                    </label>
                  ) : (
                    <span className="text-muted-foreground">{t("clientGrid.replyBox.noContactEmail")}</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">{t("clientGrid.replyBox.others")} :</span>
                  {d.otherContacts.slice(0, 8).map((c) => {
                    const on = others.includes(c.email.toLowerCase());
                    return (
                      <button
                        key={c.email}
                        type="button"
                        title={c.email}
                        onClick={() => setOthers((o) => (on ? o.filter((x) => x !== c.email.toLowerCase()) : o.length >= 10 ? o : [...o, c.email.toLowerCase()]))}
                        className={cn("rounded-full border px-2 py-0.5", on ? "border-primary/60 bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground")}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                  {others
                    .filter((e) => !d.otherContacts.some((c) => c.email.toLowerCase() === e))
                    .map((e) => (
                      <span key={e} className="inline-flex items-center gap-1 rounded-full border border-primary/60 bg-primary/15 px-2 py-0.5 text-primary">
                        {e}
                        <button type="button" aria-label="×" onClick={() => setOthers((o) => o.filter((x) => x !== e))}>
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                  <Input
                    value={otherText}
                    onChange={(e) => setOtherText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === "," || e.key === ";") {
                        e.preventDefault();
                        addOther(otherText);
                      }
                    }}
                    onBlur={() => otherText.trim() && addOther(otherText)}
                    placeholder={t("clientGrid.replyBox.othersPlaceholder")}
                    className="h-7 w-60 text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" title={t("clientGrid.replyBox.timeHint")}>
                    <Timer className="size-3.5" /> {t("clientGrid.replyBox.time")}
                    <Input value={workedText} onChange={(e) => setTime(e.target.value)} className={cn("h-8 w-20 text-center font-mono", workedHours == null && "border-red-500/60")} />
                  </label>
                  <Button type="button" variant="outline" size="sm" onClick={() => replyFileInput.current?.click()}>
                    <Paperclip className="mr-1.5 size-3.5" /> {t("clientGrid.replyBox.attach")}
                  </Button>
                  <input
                    ref={replyFileInput}
                    type="file"
                    multiple
                    hidden
                    onChange={async (e) => {
                      const list = [...(e.target.files ?? [])];
                      e.target.value = "";
                      if (list.length) {
                        const up = await upload(list);
                        setReplyFiles((r) => [...r, ...up]);
                      }
                    }}
                  />
                  {replyFiles.map((f) => (
                    <span key={f.id} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs">
                      <Paperclip className="size-3" /> {f.name}
                      <button type="button" aria-label="×" onClick={() => setReplyFiles((r) => r.filter((x) => x.id !== f.id))}>
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                  {!closed && (
                    <Button type="button" variant="outline" className="ml-auto" disabled={!text.trim() || toAkab.isPending} title={t("clientGrid.noteAkab.hint")} onClick={sendToAkab}>
                      <LifeBuoy className="mr-1.5 size-4" /> {t("clientGrid.noteAkab.button")}
                    </Button>
                  )}
                  <Button type="submit" className={closed ? "ml-auto" : ""} disabled={!text.trim() || reply.isPending || workedHours == null}>
                    <Send className="mr-1.5 size-4" /> {t("clientGrid.overlay.send")}
                  </Button>
                </div>
              </form>
            )}
          </div>
          {d && (
            <aside className="space-y-3 border-t px-5 py-5 text-sm lg:border-l lg:border-t-0">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("clientGrid.overlay.details")}</h3>
              <dl className="space-y-2">
                {[
                  [t("clientGrid.overlay.created"), when(d.createdAt, i18n.language)],
                  [t("clientGrid.overlay.updated"), when(d.updatedAt, i18n.language)],
                  [t("clientGrid.overlay.due"), dayOf(d.dueAt, i18n.language)],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="text-right">{v}</dd>
                  </div>
                ))}
              </dl>
              {d.mondayUrl && (
                <a href={d.mondayUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-emerald-400 hover:underline">
                  <ExternalLink className="size-3.5" /> {t("clientGrid.overlay.openMonday")}
                </a>
              )}
            </aside>
          )}
        </div>
      </div>
      {d && (
        <EscalateDialog
          ticketId={d.id}
          open={escOpen}
          onOpenChange={setEscOpen}
          priorities={priorities}
          initialDescription={escText}
          onDone={() => {
            if (escText) clearText();
            refresh();
          }}
        />
      )}
      {d && canMerge && (
        <GridMergeDialog
          ticketId={d.id}
          number={d.number}
          open={mergeOpen}
          onOpenChange={setMergeOpen}
          onMerged={(intoId) => {
            refresh();
            onOpen?.(intoId);
          }}
        />
      )}
    </div>,
    document.body,
  );
}
