import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { usePhone } from "@/lib/phone/context";

/** A phone number that calls from the portal's softphone when it is online, and falls back to a plain tel: link otherwise */
export function CallLink({ number, className, children }: { number: string; className?: string; children?: ReactNode }) {
  const { t } = useTranslation();
  const phone = usePhone();
  const online = phone.ready && phone.snapshot.status === "registered";
  const busy = Boolean(phone.snapshot.call && phone.snapshot.call.state !== "ended");
  if (!online || busy) {
    return (
      <a href={`tel:${number}`} className={className}>
        {children ?? number}
      </a>
    );
  }
  return (
    <a
      href={`tel:${number}`}
      className={className}
      title={t("phone.call.callNumber", { number })}
      onClick={(e) => {
        e.preventDefault();
        phone.dial(number).catch((err) => toast.error(t(`phone.errors.${err instanceof Error ? err.message : "generic"}`, { defaultValue: t("phone.errors.generic") })));
      }}
    >
      {children ?? number}
    </a>
  );
}
