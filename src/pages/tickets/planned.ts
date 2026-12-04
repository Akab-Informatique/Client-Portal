import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";

/** A planned ticket (Opérations › Planifiés): written now, a real ticket only on its day. */
export type PlannedItem = {
  id: string;
  showOn: string;
  status: "pending" | "released" | "canceled";
  title: string;
  description: string;
  companyId: number;
  companyName: string;
  contactId: string | null;
  contactName: string;
  priority: string;
  queue: string;
  source: string;
  assigneeId: string | null;
  assigneeName: string | null;
  contractId: string | null;
  term: "short" | "long";
  dueOn: string;
  checklist: { text: string; dependsOn?: number | null }[];
  ticketId: number | null;
  ticketNumber: string | null;
  releasedAt: string | null;
  error: string | null;
  createdAt: string;
};

export type PlannedList = { items: PlannedItem[]; counts: { pending: number; released: number; canceled: number } };

/** How many planned tickets are waiting (the tab's badge) */
export function usePlannedCount() {
  const can = useCan();
  return useQuery({ queryKey: ["planned-tickets", "count"], queryFn: () => api.get<{ pending: number }>("/planned-tickets/count"), enabled: can("tickets.view"), staleTime: 60_000, refetchInterval: 5 * 60_000 });
}
