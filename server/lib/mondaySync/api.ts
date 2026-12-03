import type { MondayItem } from "./types.ts";

const API = "https://api.monday.com/v2";

/** One GraphQL call to Monday with the client's own token. Fixed host, no redirect, 20 s. */
export async function mondayCall<T = Record<string, any>>(token: string, query: string, variables?: Record<string, unknown>): Promise<T> {
  const res = await fetch(API, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json", authorization: token, "API-Version": "2024-10" },
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403) throw new Error("unauthorized");
  if (res.status === 429) throw new Error("rate_limited");
  if (!res.ok) throw new Error(`http_${res.status}`);
  const j = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (j.errors?.length) throw new Error(j.errors[0]!.message.slice(0, 200));
  return j.data as T;
}

const ITEM = `id name updated_at url column_values { id type text value column { title } }`;
type RawItem = { id: string; name: string; updated_at: string; url?: string; column_values: { id: string; type: string; text: string | null; value: string | null; column?: { title?: string } }[] };

const shape = (boardId: string, r: RawItem): MondayItem => ({
  id: String(r.id),
  boardId,
  name: r.name,
  updatedAt: r.updated_at,
  url: r.url ?? null,
  columns: Object.fromEntries(
    r.column_values.map((c) => {
      let value: unknown = null;
      try {
        value = c.value ? JSON.parse(c.value) : null;
      } catch {
        value = c.value;
      }
      return [c.id, { title: c.column?.title ?? c.id, type: c.type, text: c.text, value }];
    }),
  ),
});

/** Every item of a board (500 at most), page by page. */
export async function boardItems(token: string, boardId: string): Promise<MondayItem[]> {
  const out: MondayItem[] = [];
  const first = await mondayCall<{ boards: { items_page: { cursor: string | null; items: RawItem[] } }[] }>(token, `query($ids:[ID!]){ boards(ids:$ids){ items_page(limit:100){ cursor items{ ${ITEM} } } } }`, { ids: [boardId] });
  let page = first.boards?.[0]?.items_page;
  while (page) {
    out.push(...page.items.map((r) => shape(boardId, r)));
    if (!page.cursor || out.length >= 500) break;
    const next = await mondayCall<{ next_items_page: { cursor: string | null; items: RawItem[] } }>(token, `query($c:String!){ next_items_page(limit:100, cursor:$c){ cursor items{ ${ITEM} } } }`, { c: page.cursor });
    page = next.next_items_page;
  }
  return out;
}

export async function itemUpdatedAt(token: string, itemId: string): Promise<string> {
  const r = await mondayCall<{ items: { updated_at: string }[] }>(token, `query($ids:[ID!]){ items(ids:$ids){ updated_at } }`, { ids: [itemId] });
  return r.items?.[0]?.updated_at ?? "";
}

export async function changeColumns(token: string, boardId: string, itemId: string, values: Record<string, unknown>): Promise<void> {
  await mondayCall(token, `mutation($b:ID!,$i:ID!,$v:JSON!){ change_multiple_column_values(board_id:$b, item_id:$i, column_values:$v){ id } }`, { b: boardId, i: itemId, v: JSON.stringify(values) });
}

export async function addUpdate(token: string, itemId: string, body: string): Promise<void> {
  await mondayCall(token, `mutation($i:ID!,$b:String!){ create_update(item_id:$i, body:$b){ id } }`, { i: itemId, b: body.slice(0, 4000) });
}
