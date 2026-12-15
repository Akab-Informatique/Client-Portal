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

const ITEM = `id name created_at updated_at url creator { email } group { id title } column_values { id type text value column { title } }`;
type RawItem = { creator?: { email?: string | null } | null; created_at?: string; group?: { id: string; title: string } | null; id: string; name: string; updated_at: string; url?: string; column_values: { id: string; type: string; text: string | null; value: string | null; column?: { title?: string } }[] };

const shape = (boardId: string, r: RawItem): MondayItem => ({
  id: String(r.id),
  boardId,
  name: r.name,
  updatedAt: r.updated_at,
  createdAt: r.created_at ?? "",
  creatorEmail: r.creator?.email ?? null,
  url: r.url ?? null,
  group: r.group ? { id: String(r.group.id), title: String(r.group.title) } : null,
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

/** The active boards of the account (id and name) */
export async function listBoards(token: string): Promise<{ id: string; name: string }[]> {
  const out: { id: string; name: string }[] = [];
  for (let page = 1; page <= 5; page++) {
    const r = await mondayCall<{ boards: { id: string; name: string; state: string }[] }>(token, `query($p:Int!){ boards(limit:100, page:$p, state:active, order_by:used_at){ id name state } }`, { p: page });
    const list = r.boards ?? [];
    out.push(...list.map((b) => ({ id: String(b.id), name: String(b.name) })));
    if (list.length < 100) break;
  }
  return out;
}

/** The labels of every status / dropdown column of a board, by column id */
export async function columnLabels(token: string, boardId: string): Promise<Record<string, string[]>> {
  const r = await mondayCall<{ boards: { columns: { id: string; type: string; settings_str: string | null }[] }[] }>(token, `query($ids:[ID!]){ boards(ids:$ids){ columns { id type settings_str } } }`, { ids: [boardId] });
  const out: Record<string, string[]> = {};
  for (const c of r.boards?.[0]?.columns ?? []) {
    if (c.type !== "status" && c.type !== "dropdown") continue;
    try {
      const s = JSON.parse(c.settings_str ?? "{}") as { labels?: Record<string, string> | { id: number; name: string }[] };
      const l = s.labels;
      out[c.id] = (Array.isArray(l) ? l.map((x) => x.name) : Object.values(l ?? {})).filter(Boolean);
    } catch {
      /* no labels */
    }
  }
  return out;
}

/** Every item of a board (`max` at most, 500 by default), page by page. */
export async function boardItems(token: string, boardId: string, max = 500): Promise<MondayItem[]> {
  const out: MondayItem[] = [];
  const first = await mondayCall<{ boards: { items_page: { cursor: string | null; items: RawItem[] } }[] }>(token, `query($ids:[ID!]){ boards(ids:$ids){ items_page(limit:100){ cursor items{ ${ITEM} } } } }`, { ids: [boardId] });
  let page = first.boards?.[0]?.items_page;
  while (page) {
    out.push(...page.items.map((r) => shape(boardId, r)));
    if (!page.cursor || out.length >= max) break;
    const next = await mondayCall<{ next_items_page: { cursor: string | null; items: RawItem[] } }>(token, `query($c:String!){ next_items_page(limit:100, cursor:$c){ cursor items{ ${ITEM} } } }`, { c: page.cursor });
    page = next.next_items_page;
  }
  return out;
}

export async function itemUpdatedAt(token: string, itemId: string): Promise<string> {
  const r = await mondayCall<{ items: { updated_at: string }[] }>(token, `query($ids:[ID!]){ items(ids:$ids){ updated_at } }`, { ids: [itemId] });
  return r.items?.[0]?.updated_at ?? "";
}

/** The groups of a board (a board often uses them as its statuses: Nouvelle requête, En cours…) */
export async function boardGroups(token: string, boardId: string): Promise<{ id: string; title: string }[]> {
  const r = await mondayCall<{ boards: { groups: { id: string; title: string }[] }[] }>(token, `query($ids:[ID!]){ boards(ids:$ids){ groups { id title } } }`, { ids: [boardId] });
  return (r.boards?.[0]?.groups ?? []).map((g) => ({ id: String(g.id), title: String(g.title) }));
}

export async function moveToGroup(token: string, itemId: string, groupId: string): Promise<void> {
  await mondayCall(token, `mutation($i:ID!,$g:String!){ move_item_to_group(item_id:$i, group_id:$g){ id } }`, { i: itemId, g: groupId });
}

export async function changeColumns(token: string, boardId: string, itemId: string, values: Record<string, unknown>): Promise<void> {
  await mondayCall(token, `mutation($b:ID!,$i:ID!,$v:JSON!){ change_multiple_column_values(board_id:$b, item_id:$i, column_values:$v){ id } }`, { b: boardId, i: itemId, v: JSON.stringify(values) });
}

export async function addUpdate(token: string, itemId: string, body: string): Promise<string> {
  const r = await mondayCall<{ create_update: { id: string } }>(token, `mutation($i:ID!,$b:String!){ create_update(item_id:$i, body:$b){ id } }`, { i: itemId, b: body.slice(0, 4000) });
  return String(r.create_update?.id ?? "");
}

/** The columns of a board with their title, type and (status / dropdown) labels: to build a new item */
export async function boardColumns(token: string, boardId: string): Promise<{ id: string; title: string; type: string; labels: string[] }[]> {
  const r = await mondayCall<{ boards: { columns: { id: string; title: string; type: string; settings_str: string | null }[] }[] }>(token, `query($ids:[ID!]){ boards(ids:$ids){ columns { id title type settings_str } } }`, { ids: [boardId] });
  return (r.boards?.[0]?.columns ?? []).map((c) => {
    let labels: string[] = [];
    if (c.type === "status" || c.type === "dropdown") {
      try {
        const l = (JSON.parse(c.settings_str ?? "{}") as { labels?: Record<string, string> | { id: number; name: string }[] }).labels;
        labels = (Array.isArray(l) ? l.map((x) => x.name) : Object.values(l ?? {})).filter(Boolean);
      } catch {
        /* none */
      }
    }
    return { id: c.id, title: c.title, type: c.type, labels };
  });
}

/** A new item on a board (in a group when given); returns its id. `create_labels_if_missing` is off: a label the board does not have is refused, never invented. */
export async function createItem(token: string, boardId: string, name: string, columnValues: Record<string, unknown>, groupId?: string): Promise<string> {
  const r = await mondayCall<{ create_item: { id: string } }>(
    token,
    `mutation($b:ID!,$g:String,$n:String!,$v:JSON){ create_item(board_id:$b, group_id:$g, item_name:$n, column_values:$v){ id } }`,
    { b: boardId, g: groupId ?? null, n: name.slice(0, 255), v: JSON.stringify(columnValues) },
  );
  return String(r.create_item.id);
}

/** The updates (comments) of a Monday item, oldest first */
export async function itemUpdates(token: string, itemId: string): Promise<{ id: string; text: string; author: string; createdAt: string }[]> {
  const r = await mondayCall<{ items: { updates: { id: string; text_body: string | null; created_at: string; creator: { name: string } | null }[] }[] }>(token, `query($ids:[ID!]){ items(ids:$ids){ updates(limit:50){ id text_body created_at creator{ name } } } }`, { ids: [itemId] });
  return (r.items?.[0]?.updates ?? [])
    .map((u) => ({ id: String(u.id), text: (u.text_body ?? "").trim(), author: u.creator?.name ?? "Monday", createdAt: u.created_at }))
    .sort((x, y) => x.createdAt.localeCompare(y.createdAt));
}
