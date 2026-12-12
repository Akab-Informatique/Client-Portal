import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ReceiverPanel } from "./ReceiverPanel";
import { ThresholdsPanel } from "./ThresholdsPanel";
import { VehiclesPanel } from "./VehiclesPanel";
import { ZonesPanel } from "./ZonesPanel";

const PANELS = ["vehicles", "zones", "thresholds", "receiver"] as const;

/** Réglages (fleet.manage): vehicles and trackers, office zones, thresholds, receiver. The panel is in the address (`?panel=`). */
export function SettingsTab() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const raw = params.get("panel");
  const panel = (PANELS as readonly string[]).includes(raw ?? "") ? (raw as (typeof PANELS)[number]) : "vehicles";
  const go = (v: string) => {
    const next = new URLSearchParams(params);
    next.set("panel", v);
    setParams(next, { replace: true });
  };
  return (
    <Tabs value={panel} onValueChange={go} className="gap-4">
      <TabsList className="h-auto w-full flex-wrap justify-start">
        {PANELS.map((k) => (
          <TabsTrigger key={k} value={k}>
            {t(`fleet.set.tabs.${k}`)}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="vehicles">{panel === "vehicles" && <VehiclesPanel />}</TabsContent>
      <TabsContent value="zones">{panel === "zones" && <ZonesPanel />}</TabsContent>
      <TabsContent value="thresholds">{panel === "thresholds" && <ThresholdsPanel />}</TabsContent>
      <TabsContent value="receiver">{panel === "receiver" && <ReceiverPanel />}</TabsContent>
    </Tabs>
  );
}
