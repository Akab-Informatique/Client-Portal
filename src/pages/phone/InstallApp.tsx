import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

type Prompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/** Install the portal as an app (PWA): its own window, so the phone stays up and rings in the background */
export function InstallApp() {
  const { t } = useTranslation();
  const [ev, setEv] = useState<Prompt | null>(null);
  const [installed, setInstalled] = useState(() => window.matchMedia("(display-mode: standalone)").matches);
  useEffect(() => {
    // a registered service worker is part of what makes the portal installable
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    const on = (e: Event) => {
      e.preventDefault();
      setEv(e as Prompt);
    };
    const done = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", on);
    window.addEventListener("appinstalled", done);
    return () => {
      window.removeEventListener("beforeinstallprompt", on);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  return (
    <div className="mx-auto max-w-md rounded-xl border bg-muted/20 p-4 text-sm">
      <p className="font-medium">{t("phone.install.title")}</p>
      <p className="mt-1 text-muted-foreground">{installed ? t("phone.install.done") : t("phone.install.text")}</p>
      {!installed &&
        (ev ? (
          <Button className="mt-3" size="sm" onClick={() => void ev.prompt().then(() => setEv(null))}>
            <Download className="mr-1.5 size-4" /> {t("phone.install.button")}
          </Button>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">{t("phone.install.manual")}</p>
        ))}
    </div>
  );
}
