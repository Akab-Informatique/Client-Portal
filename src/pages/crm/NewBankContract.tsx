import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { PiggyBank } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { NewContractDialog } from "./ContractDialog";
import type { CrmDetail } from "./shared";

const field = "h-9 w-full rounded-md border bg-transparent px-2 text-sm outline-none focus:ring-2 focus:ring-[color:var(--gold)]/40";

/**
 * The "Banque d'heures" button: opens the usual new-contract window with the Banque d'heures type already picked (hours per
 * month, price of an hour, what happens to unused hours). With no client given it first asks which one.
 */
export function NewBankContractButton({ clientId, size = "sm", className, onDone }: { clientId?: string; size?: "sm" | "default"; className?: string; onDone?: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState("");
  const client = clientId ?? picked;
  const clients = useQuery({ queryKey: ["billables", "quick-clients"], queryFn: () => api.get<{ id: string; name: string }[]>("/billables/quick-clients"), enabled: open && !clientId });
  const detail = useQuery({ queryKey: ["crm", "client", client], queryFn: () => api.get<CrmDetail>(`/crm/clients/${client}`), enabled: open && Boolean(client) });
  const close = () => {
    setOpen(false);
    setPicked("");
    onDone?.();
  };
  return (
    <>
      <Button type="button" size={size} variant="outline" className={className} onClick={() => setOpen(true)}>
        <PiggyBank className="size-3.5" /> {t("hourBank.sell.button")}
      </Button>
      {open && !client && (
        <Dialog open onOpenChange={(o) => !o && close()}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <PiggyBank className="size-4 text-primary" /> {t("hourBank.sell.client")}
              </DialogTitle>
            </DialogHeader>
            <select className={field} value="" onChange={(e) => setPicked(e.target.value)} autoFocus>
              <option value="">{t("hourBank.sell.pickClient")}</option>
              {(clients.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </DialogContent>
        </Dialog>
      )}
      {open && detail.data && <NewContractDialog client={detail.data} preset="banked" onClose={close} />}
    </>
  );
}
