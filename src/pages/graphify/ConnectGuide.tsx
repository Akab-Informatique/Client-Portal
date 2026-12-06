import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Check, Copy, Download, Plug, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { CLAUDE_MD_BLOCK, HOOK_JS, downloadInstaller, INSTALLER_NAME } from "./installerScript";

const RUN_CMD = `powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\\Downloads\\${INSTALLER_NAME}"`;
const NPM_CMD = "npm install -g @anthropic-ai/claude-code";
const GRAPHIFY_INSTALL = "uv tool install graphifyy";
const GRAPHIFY_RUN = "/graphify C:\\ObsidianAKAB";
const HOOK_SETTINGS = `"hooks": {
  "Stop": [
    { "hooks": [ { "type": "command", "command": "node \\"C:/Users/<toi>/.claude/hooks/obsidian-stop.js\\"", "timeout": 20, "statusMessage": "Vérification des notes Obsidian…" } ] }
  ]
}`;
const mcpCommand = (origin: string) => `claude mcp add --transport http akab-portail ${origin}/api/mcp --header "Authorization: Bearer <TA_CLÉ_akab_…>"`;
const desktopConfig = (origin: string) => `"mcpServers": {
  "akab-portail": {
    "command": "npx",
    "args": ["-y", "mcp-remote", "${origin}/api/mcp", "--header", "Authorization:\${AUTH_HEADER}"],
    "env": { "AUTH_HEADER": "Bearer <TA_CLÉ_akab_…>" }
  }
}`;

function CodeBlock({ code, tall }: { code: string; tall?: boolean }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setDone(true);
      toast.success(t("graphify.guide.copied"));
      setTimeout(() => setDone(false), 1800);
    } catch {
      toast.error("Clipboard");
    }
  };
  return (
    <div className="relative rounded-xl border bg-background/60">
      <Button type="button" size="sm" variant="secondary" className="absolute right-2 top-2" onClick={copy}>
        {done ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {t("graphify.guide.copy")}
      </Button>
      <pre className={`overflow-auto whitespace-pre-wrap break-all p-3 pr-28 font-mono text-xs leading-relaxed ${tall ? "max-h-64" : ""}`}>{code}</pre>
    </div>
  );
}

function Step({ n, title, optional, children }: { n: number; title: string; optional?: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section className="rounded-2xl border bg-card/60 p-4 sm:p-5">
      <div className="mb-3 flex items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{n}</span>
        <h3 className="text-base font-semibold">{title}</h3>
        {optional && <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{t("graphify.guide.optional")}</span>}
      </div>
      <div className="space-y-3 text-sm">{children}</div>
    </section>
  );
}

function Items({ list }: { list: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {list.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
}

function Warn({ title, list }: { title: string; list: string[] }) {
  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
      <p className="mb-1 flex items-center gap-2 font-medium text-amber-300">
        <TriangleAlert className="h-4 w-4" /> {title}
      </p>
      <Items list={list} />
    </div>
  );
}

/** "Connect my AI to HexaLink": automatic installer script first, then the full manual procedure as reference. */
export function ConnectGuide() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const origin = window.location.origin;
  const g = (k: string, o?: Record<string, unknown>) => t(`graphify.guide.${k}`, o);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Plug className="h-4 w-4" /> {g("button")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] w-[min(900px,calc(100vw-2rem))] max-w-none overflow-y-auto sm:max-w-none">
        <DialogHeader>
          <DialogTitle>{g("title")}</DialogTitle>
          <DialogDescription>{g("intro")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <section className="rounded-2xl border-2 border-primary/60 bg-primary/10 p-4 sm:p-5">
            <h3 className="text-lg font-bold">{g("auto.title")}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{g("auto.text")}</p>
            <Button className="mt-3" onClick={() => downloadInstaller(origin)}>
              <Download className="h-4 w-4" /> {g("auto.download")}
            </Button>
            <p className="mt-3 text-sm">{g("auto.run")}</p>
            <div className="mt-2">
              <CodeBlock code={RUN_CMD} />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{g("auto.left")}</p>
          </section>
          <p className="text-sm font-medium text-muted-foreground">{g("auto.manual")}</p>

          <Step n={1} title={g("s1.title")}>
            <Items list={[g("s1.a"), g("s1.b"), g("s1.c"), g("s1.d"), g("s1.e"), g("s1.f")]} />
            <Warn title={g("s1.warnTitle")} list={[g("s1.warn1"), g("s1.warn2"), g("s1.warn3")]} />
          </Step>

          <Step n={2} title={g("s2.title")}>
            <p>{g("s2.a")}</p>
            <CodeBlock code={NPM_CMD} />
            <p>{g("s2.b")}</p>
          </Step>

          <Step n={3} title={g("s3.title")}>
            <p>{g("s3.a")}</p>
            <CodeBlock code={CLAUDE_MD_BLOCK} tall />
          </Step>

          <Step n={4} title={g("s4.title")}>
            <p>{g("s4.intro")}</p>
            <p>{g("s4.a")}</p>
            <CodeBlock code={HOOK_JS} tall />
            <p>{g("s4.b")}</p>
            <CodeBlock code={HOOK_SETTINGS} />
            <p className="text-muted-foreground">{g("s4.how")}</p>
          </Step>

          <Step n={5} title={g("s5.title")}>
            <p>{g("s5.a")}</p>
            <p className="font-medium">{g("s5.code")}</p>
            <CodeBlock code={mcpCommand(origin)} />
            <p className="pt-1 font-medium">{g("s5.desktop")}</p>
            <Items list={[g("s5.d1"), g("s5.d2"), g("s5.d3")]} />
            <p>{g("s5.d4")}</p>
            <CodeBlock code={desktopConfig(origin)} />
            <p>{g("s5.d5")}</p>
            <Warn title={g("s1.warnTitle")} list={[g("s5.note1"), g("s5.note2")]} />
          </Step>

          <Step n={6} title={g("s6.title")} optional>
            <p>{g("s6.a")}</p>
            <p>{g("s6.b")}</p>
            <CodeBlock code={GRAPHIFY_INSTALL} />
            <p>{g("s6.c")}</p>
            <CodeBlock code={GRAPHIFY_RUN} />
            <p className="text-muted-foreground">{g("s6.warn")}</p>
          </Step>

          <Step n={7} title={g("s7.title")}>
            <Items list={[g("s7.a"), g("s7.b"), g("s7.c"), g("s7.d")]} />
          </Step>
        </div>
      </DialogContent>
    </Dialog>
  );
}
