import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ExternalLink, Lightbulb, ListChecks, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { AiTextarea } from "@/components/AiPolish";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { pm, STATE_TONE, stateOf, taskLink, useMapMutation, type Automation, type Idea, type IdeaStatus, type LinkKind, type MapNode, type MapView, type Priority } from "./api";

const TABS = ["info", "ideas", "links", "flows"] as const;
type Tab = (typeof TABS)[number];
const PRIORITIES: Priority[] = ["low", "medium", "high", "critical"];
const STATUSES: IdeaStatus[] = ["idea", "planned", "doing", "done", "dropped"];
const LINK_KINDS: LinkKind[] = ["module", "sop", "kb", "task", "list", "workflow", "url"];

/** A text field that keeps its own draft and saves on blur. */
function Field({ label, value, onSave, disabled, multiline, ai }: { label: string; value: string; onSave: (v: string) => void; disabled: boolean; multiline?: boolean; ai?: boolean }) {
  const [v, setV] = useState(value);
  const focused = useRef(false);
  // follows an outside change (refetch) unless the person is typing in it
  useEffect(() => {
    if (!focused.current) setV(value);
  }, [value]);
  const commit = () => {
    focused.current = false;
    if (v !== value) onSave(v);
  };
  const focus = () => {
    focused.current = true;
  };
  const id = `pm-${label}`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        ai ? <AiTextarea id={id} value={v} rows={4} disabled={disabled} onChange={(e) => setV(e.target.value)} onFocus={focus} onBlur={commit} /> : <textarea id={id} value={v} rows={4} disabled={disabled} onChange={(e) => setV(e.target.value)} onFocus={focus} onBlur={commit} className="w-full rounded-md border bg-transparent px-3 py-2 text-sm" />
      ) : (
        <Input id={id} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} onFocus={focus} onBlur={commit} />
      )}
    </div>
  );
}

function InfoTab({ node, canEdit, save }: { node: MapNode; canEdit: boolean; save: (p: Record<string, unknown>) => void }) {
  const { t } = useTranslation();
  const leaf = node.kind === "process" || node.kind === "step";
  return (
    <div className="space-y-4">
      <Field label={t("processMap.panel.title")} value={node.title} disabled={!canEdit} onSave={(v) => v.trim() && save({ title: v.trim() })} />
      {leaf && (
        <div className="space-y-1.5">
          <Label>{t("processMap.panel.automation")}</Label>
          <div className="grid grid-cols-3 gap-2" role="group">
            {(["manual", "partial", "auto"] as const).map((a) => {
              const on = node.automation === a;
              return (
                <button
                  key={a}
                  type="button"
                  disabled={!canEdit}
                  aria-pressed={on}
                  onClick={() => save({ automation: on ? null : (a as Automation) })}
                  className={cn("flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs transition-colors disabled:opacity-60", on ? "border-transparent text-[#0a0a0b]" : "border-white/12 text-white/70 hover:border-white/30")}
                  style={on ? { background: STATE_TONE[a] } : undefined}
                >
                  <span className="size-2.5 rounded-full" style={{ background: on ? "#0a0a0b" : STATE_TONE[a] }} />
                  {t(`processMap.filters.${a}`)}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">{t("processMap.panel.automationHint")}</p>
        </div>
      )}
      <Field label={t("processMap.panel.description")} value={node.description} multiline ai disabled={!canEdit} onSave={(v) => save({ description: v })} />
      {leaf && (
        <>
          <Field label={t("processMap.panel.ownerRole")} value={node.ownerRole} disabled={!canEdit} onSave={(v) => save({ ownerRole: v })} />
          <Field label={t("processMap.panel.tools")} value={node.tools} disabled={!canEdit} onSave={(v) => save({ tools: v })} />
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("processMap.panel.trigger")} value={node.trigger} disabled={!canEdit} onSave={(v) => save({ trigger: v })} />
            <Field label={t("processMap.panel.output")} value={node.output} disabled={!canEdit} onSave={(v) => save({ output: v })} />
          </div>
          <Field label={t("processMap.panel.frequency")} value={node.frequency} disabled={!canEdit} onSave={(v) => save({ frequency: v })} />
        </>
      )}
    </div>
  );
}

function IdeaRow({ idea, canEdit }: { idea: Idea; canEdit: boolean }) {
  const { t } = useTranslation();
  const patch = useMapMutation(pm.patchIdea, t);
  const del = useMapMutation(pm.deleteIdea, t);
  const task = useMapMutation(pm.ideaTask, t, { onSuccess: () => toast.success(t("processMap.ideas.taskMade")) });
  const [title, setTitle] = useState(idea.title);
  const [gain, setGain] = useState(idea.gain ?? "");
  useEffect(() => setTitle(idea.title), [idea.title]);
  useEffect(() => setGain(idea.gain ?? ""), [idea.gain]);
  return (
    <li className="space-y-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <div className="flex items-start gap-2">
        <Input value={title} disabled={!canEdit} aria-label={t("processMap.panel.title")} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title !== idea.title && patch.mutate({ id: idea.id, title: title.trim() })} className="h-8" />
        {canEdit && (
          <Button size="icon-sm" variant="ghost" aria-label={t("processMap.ideas.remove")} onClick={() => del.mutate(idea.id)}>
            <Trash2 className="size-4" />
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Select value={idea.priority} disabled={!canEdit} onValueChange={(v) => patch.mutate({ id: idea.id, priority: v as Priority })}>
          <SelectTrigger className="h-8" aria-label={t("processMap.ideas.priorityLabel")}><SelectValue /></SelectTrigger>
          <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p}>{t(`processMap.ideas.priority.${p}`)}</SelectItem>)}</SelectContent>
        </Select>
        {idea.taskId ? (
          <div className="flex h-8 items-center rounded-md border border-white/10 px-3 text-sm text-white/70">{t(`processMap.ideas.status.${idea.statusShown}`)}</div>
        ) : (
          <Select value={idea.status} disabled={!canEdit} onValueChange={(v) => patch.mutate({ id: idea.id, status: v as IdeaStatus })}>
            <SelectTrigger className="h-8" aria-label={t("processMap.ideas.statusLabel")}><SelectValue /></SelectTrigger>
            <SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{t(`processMap.ideas.status.${s}`)}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </div>
      <Input value={gain} disabled={!canEdit} placeholder={t("processMap.ideas.gainPh")} aria-label={t("processMap.ideas.gain")} onChange={(e) => setGain(e.target.value)} onBlur={() => gain !== (idea.gain ?? "") && patch.mutate({ id: idea.id, gain: gain.trim() || null })} className="h-8" />
      <div className="flex items-center justify-between">
        {idea.taskId ? (
          idea.taskVisible ? (
            <Link to={taskLink(idea.taskId)} className="inline-flex items-center gap-1.5 text-sm font-medium text-[#ffce1a] hover:underline">
              <ListChecks className="size-4" />
              {t("processMap.ideas.openTask")}
            </Link>
          ) : (
            <span className="text-xs text-white/45">{t("processMap.ideas.taskHidden")}</span>
          )
        ) : (
          canEdit && (
            <Button size="sm" variant="outline" disabled={task.isPending} onClick={() => task.mutate(idea.id)}>
              <ListChecks />
              {t("processMap.ideas.makeTask")}
            </Button>
          )
        )}
      </div>
    </li>
  );
}

function IdeasTab({ node, canEdit }: { node: MapNode; canEdit: boolean }) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const add = useMapMutation(pm.createIdea, t, { onSuccess: () => setTitle("") });
  return (
    <div className="space-y-3">
      {canEdit && (
        <form onSubmit={(e) => { e.preventDefault(); if (title.trim()) add.mutate({ nodeId: node.id, title: title.trim() }); }} className="flex gap-2">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("processMap.ideas.addPh")} aria-label={t("processMap.ideas.add")} />
          <Button type="submit" size="icon" disabled={!title.trim() || add.isPending} aria-label={t("processMap.ideas.add")}><Plus /></Button>
        </form>
      )}
      {node.ideas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/15 p-5 text-center text-sm text-muted-foreground">{t("processMap.ideas.empty")}</p>
      ) : (
        <ul className="space-y-2.5">{node.ideas.map((i) => <IdeaRow key={i.id} idea={i} canEdit={canEdit} />)}</ul>
      )}
    </div>
  );
}

function LinksTab({ node, canEdit }: { node: MapNode; canEdit: boolean }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<LinkKind>("module");
  const [q, setQ] = useState("");
  const add = useMapMutation(pm.createLink, t, { onSuccess: () => setQ("") });
  const del = useMapMutation(pm.deleteLink, t);
  const search = useQuery({ queryKey: ["pm-targets", kind, q], queryFn: () => pm.targets(kind, q), enabled: canEdit && kind !== "url", staleTime: 30_000 });
  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
          <Select value={kind} onValueChange={(v) => { setKind(v as LinkKind); setQ(""); }}>
            <SelectTrigger aria-label={t("processMap.links.add")}><SelectValue /></SelectTrigger>
            <SelectContent>{LINK_KINDS.map((k) => <SelectItem key={k} value={k}>{t(`processMap.links.kind.${k}`)}</SelectItem>)}</SelectContent>
          </Select>
          {kind === "url" ? (
            <form onSubmit={(e) => { e.preventDefault(); if (q.trim()) add.mutate({ nodeId: node.id, kind, ref: q.trim() }); }} className="flex gap-2">
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("processMap.links.urlPh")} aria-label={t("processMap.links.kind.url")} />
              <Button type="submit" disabled={!q.trim() || add.isPending}>{t("processMap.links.add2")}</Button>
            </form>
          ) : (
            <>
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("processMap.links.search")} aria-label={t("processMap.links.search")} />
              <ul className="max-h-44 overflow-y-auto">
                {(search.data ?? []).map((r) => (
                  <li key={r.ref}>
                    <button type="button" onClick={() => add.mutate({ nodeId: node.id, kind, ref: r.ref })} className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-white/8">
                      <span className="truncate">{r.label}</span>
                      <Plus className="size-4 shrink-0 text-white/40" />
                    </button>
                  </li>
                ))}
                {search.data && search.data.length === 0 && <li className="px-2 py-2 text-sm text-muted-foreground">{t("processMap.links.noResult")}</li>}
              </ul>
            </>
          )}
        </div>
      )}
      {node.links.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/15 p-5 text-center text-sm text-muted-foreground">{t("processMap.links.empty")}</p>
      ) : (
        <ul className="space-y-1.5">
          {node.links.map((l) => (
            <li key={l.id} className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] text-white/45">{t(`processMap.links.kind.${l.kind}`)}</p>
                {l.kind === "url" ? (
                  <a href={l.ref} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-1 truncate text-sm text-[#ffce1a] hover:underline">
                    <span className="truncate">{l.label || l.ref}</span><ExternalLink className="size-3 shrink-0" />
                  </a>
                ) : l.kind === "task" ? (
                  <Link to={taskLink(l.ref)} className="block truncate text-sm text-[#ffce1a] hover:underline">{l.label || l.ref}</Link>
                ) : (
                  <p className={cn("truncate text-sm", l.missing && "text-white/40 line-through")}>{l.label || l.ref}</p>
                )}
              </div>
              {l.missing && <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[11px] text-red-300">{t("processMap.links.missing")}</span>}
              {canEdit && <Button size="icon-sm" variant="ghost" aria-label={t("processMap.links.remove")} onClick={() => del.mutate(l.id)}><Trash2 className="size-4" /></Button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FlowLabel({ id, label, canEdit }: { id: string; label: string; canEdit: boolean }) {
  const { t } = useTranslation();
  const patch = useMapMutation(pm.patchEdge, t);
  const [v, setV] = useState(label);
  useEffect(() => setV(label), [label]);
  return <Input value={v} disabled={!canEdit} placeholder={t("processMap.flow.label")} aria-label={t("processMap.flow.label")} onChange={(e) => setV(e.target.value)} onBlur={() => v !== label && patch.mutate({ id, label: v.trim() || null })} className="h-8" />;
}

function FlowsTab({ node, data, canEdit }: { node: MapNode; data: MapView; canEdit: boolean }) {
  const { t } = useTranslation();
  const [other, setOther] = useState("");
  const create = useMapMutation(pm.createEdge, t, { onSuccess: () => setOther("") });
  const del = useMapMutation(pm.deleteEdge, t);
  const titles = new Map(data.nodes.map((n) => [n.id, n.title]));
  const mine = data.edges.filter((e) => e.sourceId === node.id || e.targetId === node.id);
  return (
    <div className="space-y-3">
      {mine.length === 0 && <p className="rounded-xl border border-dashed border-white/15 p-5 text-center text-sm text-muted-foreground">{t("processMap.flow.none")}</p>}
      <ul className="space-y-2">
        {mine.map((e) => {
          const out = e.sourceId === node.id;
          return (
            <li key={e.id} className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="flex items-center gap-2 text-sm">
                <span className="text-xs text-white/45">{out ? t("processMap.flow.from") : t("processMap.flow.to")}</span>
                <ArrowRight className={cn("size-4 text-[#ffce1a]", !out && "rotate-180")} />
                <span className="min-w-0 flex-1 truncate font-medium">{titles.get(out ? e.targetId : e.sourceId)}</span>
                {canEdit && <Button size="icon-sm" variant="ghost" aria-label={t("processMap.flow.remove")} onClick={() => del.mutate(e.id)}><Trash2 className="size-4" /></Button>}
              </div>
              <FlowLabel id={e.id} label={e.label ?? ""} canEdit={canEdit} />
            </li>
          );
        })}
      </ul>
      {canEdit && (
        <div className="flex gap-2">
          <Select value={other} onValueChange={setOther}>
            <SelectTrigger className="min-w-0 flex-1" aria-label={t("processMap.flow.add")}><SelectValue placeholder={t("processMap.flow.add")} /></SelectTrigger>
            <SelectContent>{data.nodes.filter((n) => n.id !== node.id && n.kind !== "root").map((n) => <SelectItem key={n.id} value={n.id}>{n.title}</SelectItem>)}</SelectContent>
          </Select>
          <Button disabled={!other || create.isPending} onClick={() => create.mutate({ sourceId: node.id, targetId: other })}>{t("processMap.links.add2")}</Button>
        </div>
      )}
    </div>
  );
}

export function NodePanel({ node, data, canEdit, onClose, onDelete }: { node: MapNode; data: MapView; canEdit: boolean; onClose: () => void; onDelete: (n: MapNode) => void }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("info");
  const patch = useMapMutation(pm.patchNode, t);
  useEffect(() => setTab("info"), [node.id]);
  const state = stateOf(node.automation);
  const leaf = node.kind === "process" || node.kind === "step";
  return (
    <aside className="flex h-full w-full flex-col border-l border-white/10 bg-[#0d0d0f]" aria-label={node.title}>
      <header className="flex items-start gap-3 border-b border-white/10 px-5 py-4">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-xs text-white/50">
            {leaf && <span className="size-2 rounded-full" style={{ background: STATE_TONE[state] }} />}
            {t(`processMap.kind.${node.kind}`)}{leaf ? ` · ${t(`processMap.state.${state}`)}` : ""}
          </p>
          <h2 className="mt-1 break-words font-[Bricolage_Grotesque,sans-serif] text-xl font-semibold leading-tight">{node.title}</h2>
        </div>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label={t("processMap.panel.close")}><X className="size-4" /></Button>
      </header>
      <nav className="flex gap-1 border-b border-white/10 px-3 pt-2" role="tablist">
        {TABS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("relative rounded-t-md px-3 py-2 text-sm transition-colors", tab === k ? "text-white" : "text-white/50 hover:text-white/80")}>
            {t(`processMap.panel.tabs.${k}`)}
            {k === "ideas" && node.ideas.length > 0 && <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs tabular-nums text-[#ffce1a]"><Lightbulb className="size-3" />{node.ideas.length}</span>}
            {tab === k && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded bg-[#ffce1a]" />}
          </button>
        ))}
      </nav>
      <div className="flex-1 overflow-y-auto px-5 py-5">
        {!canEdit && <p className="mb-4 rounded-lg bg-white/5 px-3 py-2 text-xs text-white/60">{t("processMap.panel.readOnly")}</p>}
        {tab === "info" && <InfoTab node={node} canEdit={canEdit} save={(p) => patch.mutate({ id: node.id, ...p })} />}
        {tab === "ideas" && <IdeasTab node={node} canEdit={canEdit} />}
        {tab === "links" && <LinksTab node={node} canEdit={canEdit} />}
        {tab === "flows" && <FlowsTab node={node} data={data} canEdit={canEdit} />}
      </div>
      {canEdit && node.kind !== "root" && (
        <footer className="border-t border-white/10 px-5 py-3">
          <Button variant="ghost" size="sm" className="text-red-300 hover:text-red-200" onClick={() => onDelete(node)}>
            <Trash2 />
            {t("processMap.panel.delete")}
          </Button>
        </footer>
      )}
    </aside>
  );
}
