import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ItdrPage as ItdrV1 } from "@/pages/itdr/ItdrPage";
import { cn } from "@/lib/utils";
import { ItdrV2Page } from "./ItdrV2Page";

const KEY = "akab.itdr.version";
type Version = "1" | "2";

function stored(): Version {
  try {
    return localStorage.getItem(KEY) === "2" ? "2" : "1";
  } catch {
    return "1";
  }
}

/** /it/itdr: Jonathan's V1 (default) or the Petra-style V2, chosen by ?v=1|2, else the last choice on this computer */
export function ItdrSwitch() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const [saved, setSaved] = useState<Version>(stored);
  const q = sp.get("v");
  const version: Version = q === "1" || q === "2" ? q : saved;

  const pick = (v: Version) => {
    setSaved(v);
    try {
      localStorage.setItem(KEY, v);
    } catch {
      /* storage unavailable */
    }
    const n = new URLSearchParams(sp);
    n.set("v", v);
    setSp(n, { replace: true });
  };

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex justify-end">
        <div role="group" aria-label={t("itdr2.version.label")} className="inline-flex rounded-lg border bg-card/60 p-0.5 text-xs">
          {(["1", "2"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={version === v} onClick={() => pick(v)} className={cn("rounded-md px-3 py-1.5 transition-colors", version === v ? "bg-[color:var(--gold)] font-medium text-[#1a1204]" : "text-muted-foreground hover:text-foreground")}>
              {t(`itdr2.version.v${v}`)}
            </button>
          ))}
        </div>
      </div>
      {version === "2" ? <ItdrV2Page /> : <ItdrV1 />}
    </div>
  );
}

export { ItdrSwitch as ItdrPage };
