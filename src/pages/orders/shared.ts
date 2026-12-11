import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";

export type OrderStatus = "draft" | "ordered" | "partial" | "received" | "canceled";
export type OrderCard = {
  id: string;
  number: string;
  status: OrderStatus;
  client: { id: string; name: string };
  ticket: { id: number; number: string | null; title: string | null; assignee: string | null };
  vendor: string;
  vendorRef: string;
  tracking: string;
  orderedOn: string | null;
  expectedOn: string | null;
  summary: { items: number; received: number; remaining: number };
  lines: { id: string; name: string; sku: string | null; quantity: number; receivedQty: number }[];
  createdAt: string;
};
export type OrderList = { counts: { open: number; draft: number; received: number; canceled: number }; orders: OrderCard[] };
export type OrderUnit = { id: string; serial: string | null; receivedAt: string; receivedBy: string | null; handedOverAt: string | null; labelPrintedAt: string | null };
export type OrderLine = {
  id: string;
  storeProductId: string | null;
  sku: string | null;
  name: string;
  description: string;
  quantity: number;
  unitCostCents: number;
  unitPriceCents: number;
  billable: boolean;
  receivedQty: number;
  remaining: number;
  canceled: boolean;
  charge: { id: string; billing: string; locked: boolean } | null;
  units: OrderUnit[];
};
export type OrderDetail = {
  id: string;
  number: string;
  status: OrderStatus;
  client: { id: string; name: string };
  ticket: { id: number; number: string | null; title: string | null; assignee: string | null; completed: boolean };
  vendorId: string | null;
  vendor: string;
  vendorRef: string;
  orderedOn: string | null;
  expectedOn: string | null;
  tracking: string;
  notes: string;
  createdBy: string | null;
  summary: { items: number; received: number; remaining: number };
  lines: OrderLine[];
  warnings?: { code: string; lineId: string; name: string }[];
};

export type StatusFilter = "open" | "draft" | "received" | "canceled" | "all";

export function useDebounced(value: string, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function useOrderList(q: string, status: StatusFilter) {
  return useQuery({
    queryKey: ["orders", "list", q, status],
    queryFn: () => api.get<OrderList>(`/orders?status=${status}&q=${encodeURIComponent(q)}`),
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
  });
}
export function useOrder(id: string | null) {
  return useQuery({ queryKey: ["orders", "one", id], queryFn: () => api.get<OrderDetail>(`/orders/${id}`), enabled: Boolean(id), refetchInterval: 20_000 });
}
export function useOrdersRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["orders"] });
}

export function orderError(e: unknown, t: (k: string) => string): string {
  if (e instanceof ApiError) {
    const key = `orders.errors.${e.code}`;
    const text = t(key);
    if (text !== key) return e.fields?.length ? `${text} (${e.fields.map((f) => f.message).join(", ")})` : text;
  }
  return t("orders.errors.generic");
}

export const centsOf = (s: string) => Math.max(0, Math.round((Number(s.replace(",", ".")) || 0) * 100));
export const dollars = (c: number) => (c / 100).toFixed(2);
