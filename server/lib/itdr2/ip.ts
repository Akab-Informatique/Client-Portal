import type { IpTag } from "../../../shared/itdr2.ts";

/**
 * IP classifier for ITDR V2. PURE, no outside service: a small, honest list of well-known prefixes.
 * It tags what it is sure about (Microsoft, a few big hosting providers) and says nothing otherwise (tag null, isp "").
 */

type Range = { cidr: string; isp: string };

const MICROSOFT: Range[] = [
  { cidr: "13.64.0.0/11", isp: "Microsoft" },
  { cidr: "20.0.0.0/8", isp: "Microsoft" },
  { cidr: "40.74.0.0/15", isp: "Microsoft" },
  { cidr: "40.96.0.0/12", isp: "Microsoft" },
  { cidr: "52.96.0.0/12", isp: "Microsoft" },
  { cidr: "2603:1000::/24", isp: "Microsoft" },
  { cidr: "2a01:111::/32", isp: "Microsoft" },
];

/** Big hosting providers (prefixes kept short on purpose: a wrong tag is worse than none) */
const HOSTING: Range[] = [
  { cidr: "159.65.0.0/16", isp: "DigitalOcean" },
  { cidr: "138.197.0.0/16", isp: "DigitalOcean" },
  { cidr: "167.99.0.0/16", isp: "DigitalOcean" },
  { cidr: "95.216.0.0/16", isp: "Hetzner" },
  { cidr: "78.46.0.0/15", isp: "Hetzner" },
  { cidr: "51.68.0.0/16", isp: "OVH" },
  { cidr: "172.104.0.0/15", isp: "Linode" },
  { cidr: "45.32.0.0/16", isp: "Vultr" },
];

export function parseV4(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!m) return null;
  let n = 0;
  for (let i = 1; i <= 4; i++) {
    const p = Number(m[i]);
    if (p > 255) return null;
    n = n * 256 + p;
  }
  return n;
}

/** IPv6 as 8 groups of 16 bits, or null */
export function parseV6(ip: string): number[] | null {
  const s = ip.trim().toLowerCase();
  if (!s.includes(":") || /[^0-9a-f:]/.test(s)) return null;
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const toGroups = (x: string) => (x === "" ? [] : x.split(":"));
  const head = toGroups(halves[0]);
  const tail = halves.length === 2 ? toGroups(halves[1]) : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const fill = 8 - head.length - tail.length;
  if (fill < 0 || (halves.length === 2 && fill < 1)) return null;
  const all = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  if (all.length !== 8) return null;
  const out = all.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? Number.parseInt(g, 16) : NaN));
  return out.some(Number.isNaN) ? null : out;
}

export function inCidr(ip: string, cidr: string): boolean {
  const [base, bitsRaw] = cidr.split("/");
  const bits = Number(bitsRaw);
  const a4 = parseV4(ip);
  const b4 = parseV4(base);
  if (a4 !== null && b4 !== null) {
    if (bits === 0) return true;
    const shift = 32 - bits;
    return Math.floor(a4 / 2 ** shift) === Math.floor(b4 / 2 ** shift);
  }
  const a6 = parseV6(ip);
  const b6 = parseV6(base);
  if (a6 && b6) {
    let left = bits;
    for (let i = 0; i < 8 && left > 0; i++) {
      const take = Math.min(16, left);
      const shift = 16 - take;
      if (a6[i] >> shift !== b6[i] >> shift) return false;
      left -= take;
    }
    return true;
  }
  return false;
}

export type IpInfo = { tag: IpTag | null; isp: string };

export type IpExtras = {
  /** IPs most of the tenant's users sign in from (see companyIps) */
  company?: ReadonlySet<string>;
  /** IPs known as proxy / VPN exits (none shipped: the caller may pass its own) */
  proxy?: ReadonlySet<string>;
  /** IPs known as mobile carriers */
  mobile?: ReadonlySet<string>;
};

/** Order: company (the tenant's own offices), Microsoft, hosting, then the caller's proxy / mobile lists */
export function classify(ip: string, extras: IpExtras = {}): IpInfo {
  const v = (ip ?? "").trim();
  if (!v) return { tag: null, isp: "" };
  if (extras.company?.has(v)) return { tag: "company", isp: "" };
  for (const r of MICROSOFT) if (inCidr(v, r.cidr)) return { tag: "microsoft", isp: r.isp };
  for (const r of HOSTING) if (inCidr(v, r.cidr)) return { tag: "datacenter", isp: r.isp };
  if (extras.proxy?.has(v)) return { tag: "proxy", isp: "" };
  if (extras.mobile?.has(v)) return { tag: "mobile", isp: "" };
  return { tag: null, isp: "" };
}

/**
 * "company" IPs: an address that at least `ratio` (40 %) of the tenant's distinct users signed in from successfully.
 * `minUsers` (default 3) keeps a tenant with one or two users from calling everything "company".
 */
export function companyIps(rows: { ip: string; userId: string; ok: boolean }[], ratio = 0.4, minUsers = 3): Set<string> {
  const all = new Set<string>();
  const perIp = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.ok || !r.ip || !r.userId) continue;
    all.add(r.userId);
    const s = perIp.get(r.ip) ?? new Set<string>();
    s.add(r.userId);
    perIp.set(r.ip, s);
  }
  const out = new Set<string>();
  if (all.size < minUsers) return out;
  for (const [ip, users] of perIp) if (users.size / all.size >= ratio) out.add(ip);
  return out;
}
