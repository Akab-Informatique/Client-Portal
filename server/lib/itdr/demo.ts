/**
 * ITDR demo tenant: a fictional small MSP tenant (akab-demo.onmicrosoft.com) with sample directory, sign-ins,
 * audit events, inbox rules, consents and Conditional Access policies. Deterministic: the same `now` always gives
 * the same data (a seeded pseudo-random function, no Math.random). Used when no real tenant is linked in development.
 */
import {
  CAPABILITIES,
  type AuditEvent,
  type CaPolicy,
  type Capability,
  type CapabilityState,
  type DirUser,
  type InboxRule,
  type OAuthGrant,
  type SignIn,
} from "../../../shared/itdr.ts";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MIN = 60_000;
const DOMAIN = "akab-demo.onmicrosoft.com";

/** Small seeded PRNG (mulberry32): same seed, same sequence */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** GUID-shaped stable id: `block` is 8 hex digits, `n` the sequence number */
function gid(block: string, n: number): string {
  return `${block}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}
const BLOCK = {
  user: "1a000000",
  signIn: "2b000000",
  audit: "3c000000",
  rule: "4d000000",
  grant: "5e000000",
  policy: "6f000000",
  app: "70000000",
} as const;

type Spec = {
  name: string;
  local: string;
  roles?: string[];
  guest?: boolean;
  enabled?: boolean;
  mfa?: boolean | null;
  methods?: string[];
  risk?: "medium" | "high";
  createdDays?: number;
  /** days since the last sign-in; null = never; undefined = taken from the sign-ins */
  lastDays?: number | null;
};

const SPECS: Spec[] = [
  { name: "Julie Tremblay", local: "jtremblay", roles: ["Global Administrator"], methods: ["Application Microsoft Authenticator", "Clé FIDO2"], createdDays: 900 },
  { name: "Marc-André Gagnon", local: "magagnon", roles: ["Exchange Administrator"], createdDays: 880 },
  { name: "Sophie Bélanger", local: "sbelanger", roles: ["User Administrator"], mfa: false, methods: ["Téléphone (SMS)"], createdDays: 760 },
  { name: "Karim Haddad", local: "khaddad", methods: ["Windows Hello Entreprise"] },
  { name: "Anne-Sophie Mercier", local: "asmercier" },
  { name: "Hugo Pelletier", local: "hpelletier" },
  { name: "Léa Gauthier", local: "lgauthier" },
  { name: "Mathieu Côté", local: "mcote" },
  { name: "Isabelle Ruel", local: "iruel" },
  { name: "Daniel Bergeron", local: "dbergeron" },
  { name: "Émilie Lavoie", local: "elavoie", risk: "medium" },
  { name: "Thomas Ménard", local: "tmenard", risk: "high" },
  { name: "Caroline Fortier", local: "cfortier" },
  { name: "Pascal Bédard", local: "pbedard" },
  { name: "Stéphanie Morin", local: "smorin" },
  { name: "Vincent Bouchard", local: "vbouchard" },
  { name: "Mélanie Savard", local: "msavard" },
  { name: "Guillaume Lefebvre", local: "glefebvre" },
  { name: "Josée Tanguay", local: "jtanguay" },
  { name: "Félix Cloutier", local: "fcloutier" },
  { name: "Éric Dubois", local: "edubois", enabled: false, lastDays: 180 },
  { name: "Nadia Chartier", local: "nchartier" },
  { name: "Olivier Piché", local: "opiche" },
  { name: "Audrey Nadeau", local: "anadeau" },
  { name: "Benoit Lapointe", local: "blapointe" },
  { name: "Véronique Dion", local: "vdion" },
  { name: "Samuel Goulet", local: "sgoulet" },
  { name: "Kevin Boudreau", local: "kboudreau" },
  { name: "Marie-Ève Poirier", local: "mepoirier" },
  { name: "Jean-Philippe Roy", local: "jproy" },
  { name: "Louis Hébert", local: "lhebert", lastDays: 118 },
  { name: "Chantal Pelletier", local: "cpelletier", lastDays: 131 },
  { name: "Robert Joly", local: "rjoly", lastDays: 162 },
  { name: "Denise Fortin", local: "dfortin", lastDays: 205 },
  { name: "Nicolas Thibault", local: "nthibault", roles: ["Helpdesk Administrator"], createdDays: 3, methods: ["Application Microsoft Authenticator"] },
  { name: "Sylvie Gendron", local: "sgendron" },
  { name: "Patrick Girard", local: "patrick.girard", guest: true, mfa: null, methods: [] },
  { name: "Nathalie Roy", local: "nathalie.roy", guest: true, mfa: null, methods: [] },
  { name: "Simon Ouellet", local: "simon.ouellet", guest: true, mfa: null, methods: [] },
  { name: "Mélodie Hamel", local: "mhamel" },
];

/** Index of the members used by the scenarios below (kept in one place) */
const IDX = {
  impossibleTravel: 15,
  newCountry: 16,
  legacyImap: 8,
  legacyEas: 9,
  legacyImap2: 22,
  forwardRule: 12,
  deleteRule: 13,
  harmlessRule: 4,
  sprayFirst: 5,
  sprayLast: 14,
  newAdmin: 34,
  privNoMfa: 2,
  consenter: 0,
  consentUser: 7,
} as const;

export type DemoData = {
  users: DirUser[];
  signIns: SignIn[];
  audit: AuditEvent[];
  rules: InboxRule[];
  grants: OAuthGrant[];
  policies: CaPolicy[];
  capabilities: Partial<Record<Capability, CapabilityState>>;
};

export function demoData(now: Date = new Date()): DemoData {
  const nowMs = now.getTime();
  const r = seeded(20261207);
  const iso = (ms: number) => new Date(ms).toISOString();
  const agoMs = (days: number) => nowMs - Math.round(days * DAY);

  // ---- users ----
  const users: DirUser[] = SPECS.map((s, i) => {
    const guest = !!s.guest;
    const upn = guest ? `${s.local}_partenaire.ca#EXT#@${DOMAIN}` : `${s.local}@${DOMAIN}`;
    const mfaRegistered = s.mfa !== undefined ? s.mfa : guest ? null : true;
    const methods = s.methods ?? (mfaRegistered ? ["Application Microsoft Authenticator"] : []);
    const risky = s.risk !== undefined;
    return {
      id: gid(BLOCK.user, i + 1),
      upn,
      name: s.name,
      enabled: s.enabled !== false,
      createdAt: iso(agoMs(s.createdDays ?? 300 + ((i * 37) % 200))),
      lastSignInAt: s.lastDays === undefined ? null : s.lastDays === null ? null : iso(agoMs(s.lastDays)),
      isGuest: guest,
      roles: s.roles ?? [],
      mfaRegistered,
      methods,
      riskLevel: s.risk ?? "none",
      riskState: risky ? "atRisk" : "none",
    };
  });
  const userOf = (i: number) => users[i];

  // ---- sign-in helpers ----
  const QC_PLACES = [
    { city: "Montréal", lat: 45.5017, lon: -73.5673, base: "198.51.100" },
    { city: "Laval", lat: 45.6066, lon: -73.7124, base: "198.51.101" },
    { city: "Québec", lat: 46.8139, lon: -71.208, base: "198.51.102" },
    { city: "Joliette", lat: 46.0253, lon: -73.4416, base: "198.51.103" },
  ];
  const DEVICES = [
    { device: "Windows 11 · Edge", client: "Browser", desktop: true },
    { device: "Windows 11 · Chrome", client: "Browser", desktop: true },
    { device: "Windows 10 · Outlook", client: "Mobile Apps and Desktop clients", desktop: true },
    { device: "macOS · Safari", client: "Browser", desktop: true },
    { device: "iOS · Outlook", client: "Mobile Apps and Desktop clients", desktop: false },
    { device: "Android · Chrome", client: "Browser", desktop: false },
  ];
  const APPS = ["Office 365 Exchange Online", "Microsoft Teams", "SharePoint Online", "Azure Portal", "Microsoft Office"];

  const signIns: SignIn[] = [];
  let seq = 0;
  const push = (d: Omit<SignIn, "id">) => {
    seq += 1;
    signIns.push({ id: gid(BLOCK.signIn, seq), ...d });
  };
  const homeOf = (ui: number) => QC_PLACES[[0, 0, 0, 0, 0, 1, 1, 2, 2, 3][ui % 10]];
  const ipIn = (base: string) => `${base}.${1 + Math.floor(r() * 250)}`;

  // ---- 1. background sign-ins (last 7 days) ----
  const pool = Array.from(SPECS.keys()).filter((i) => SPECS[i].enabled !== false && SPECS[i].lastDays === undefined);
  for (let k = 0; k < 581; k++) {
    const ui = pool[Math.floor(r() * pool.length)];
    const u = userOf(ui);
    const spec = SPECS[ui];
    const lo = Math.max(Date.parse(u.createdAt), nowMs - 7 * DAY);
    const at = lo + Math.floor(r() * (nowMs - lo));
    const place = r() < 0.8 ? homeOf(ui) : QC_PLACES[Math.floor(r() * QC_PLACES.length)];
    const dev = DEVICES[Math.floor(r() * DEVICES.length)];
    const ok = r() > 0.06;
    const x = r();
    const errorCode = ok ? 0 : x < 0.6 ? 50126 : x < 0.75 ? 50053 : 50074;
    const failure = ok ? "" : errorCode === 50126 ? "Mot de passe incorrect" : errorCode === 50053 ? "Compte verrouillé" : "Authentification multifacteur requise";
    const mfa = ok
      ? u.mfaRegistered === true
        ? r() < 0.92
        : u.mfaRegistered === false
          ? false
          : null
      : errorCode === 50074
        ? false
        : null;
    const risk = spec.risk && r() < 0.4 ? spec.risk : "none";
    push({
      at: iso(at),
      userId: u.id,
      upn: u.upn,
      app: APPS[Math.floor(r() * APPS.length)],
      ip: ipIn(place.base),
      country: "CA",
      city: place.city,
      lat: place.lat,
      lon: place.lon,
      ok,
      errorCode,
      failure,
      client: dev.client,
      mfa,
      riskLevel: risk,
      device: dev.device,
      compliant: dev.desktop ? r() < 0.85 : null,
    });
  }

  // ---- 2. legacy protocols (no MFA possible) ----
  const legacy: { ui: number; client: string; ok: boolean; agoH: number; device: string }[] = [
    { ui: IDX.legacyImap, client: "IMAP4", ok: true, agoH: 28, device: "Windows 10 · Thunderbird" },
    { ui: IDX.legacyImap, client: "IMAP4", ok: true, agoH: 82, device: "Windows 10 · Thunderbird" },
    { ui: IDX.legacyImap, client: "IMAP4", ok: false, agoH: 49, device: "Windows 10 · Thunderbird" },
    { ui: IDX.legacyEas, client: "Exchange ActiveSync", ok: true, agoH: 14, device: "iOS · Mail" },
    { ui: IDX.legacyEas, client: "Exchange ActiveSync", ok: true, agoH: 108, device: "Android · Mail" },
    { ui: IDX.legacyImap2, client: "IMAP4", ok: true, agoH: 125, device: "macOS · Mail" },
  ];
  for (const l of legacy) {
    const u = userOf(l.ui);
    const place = homeOf(l.ui);
    push({
      at: iso(nowMs - l.agoH * HOUR),
      userId: u.id,
      upn: u.upn,
      app: "Office 365 Exchange Online",
      ip: ipIn(place.base),
      country: "CA",
      city: place.city,
      lat: place.lat,
      lon: place.lon,
      ok: l.ok,
      errorCode: l.ok ? 0 : 50126,
      failure: l.ok ? "" : "Mot de passe incorrect",
      client: l.client,
      mfa: null,
      riskLevel: "none",
      device: l.device,
      compliant: null,
    });
  }

  // ---- 3. impossible travel: Montréal, then Lagos 40 minutes later, different addresses ----
  {
    const u = userOf(IDX.impossibleTravel);
    const t1 = nowMs - 2 * DAY - 3 * HOUR;
    push({
      at: iso(t1), userId: u.id, upn: u.upn, app: "Microsoft Teams", ip: "198.51.100.77", country: "CA", city: "Montréal",
      lat: 45.5017, lon: -73.5673, ok: true, errorCode: 0, failure: "", client: "Browser", mfa: true, riskLevel: "none",
      device: "Windows 11 · Edge", compliant: true,
    });
    push({
      at: iso(t1 + 40 * MIN), userId: u.id, upn: u.upn, app: "Office 365 Exchange Online", ip: "41.203.64.10", country: "NG", city: "Lagos",
      lat: 6.5244, lon: 3.3792, ok: true, errorCode: 0, failure: "", client: "Browser", mfa: true, riskLevel: "none",
      device: "Windows 11 · Chrome", compliant: false,
    });
  }

  // ---- 4. a first sign-in from a new country (France) ----
  {
    const u = userOf(IDX.newCountry);
    push({
      at: iso(nowMs - 1 * DAY - 5 * HOUR), userId: u.id, upn: u.upn, app: "SharePoint Online", ip: "90.63.12.4", country: "FR", city: "Paris",
      lat: 48.8566, lon: 2.3522, ok: true, errorCode: 0, failure: "", client: "Browser", mfa: true, riskLevel: "low",
      device: "Windows 11 · Edge", compliant: false,
    });
  }

  // ---- 5. password spray: one foreign address, ten accounts, 2.5 minutes apart ----
  for (let i = IDX.sprayFirst; i <= IDX.sprayLast; i++) {
    const u = userOf(i);
    push({
      at: iso(nowMs - 6 * HOUR + (i - IDX.sprayFirst) * 150 * 1000), userId: u.id, upn: u.upn, app: "Office 365 Exchange Online",
      ip: "45.155.205.233", country: "RO", city: "Bucarest", lat: 44.4268, lon: 26.1025, ok: false, errorCode: 50126,
      failure: "Mot de passe incorrect", client: "Browser", mfa: null, riskLevel: "none", device: "Linux · Firefox", compliant: null,
    });
  }

  signIns.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  // last sign-in of the active accounts: their most recent successful sign-in
  for (const u of users) {
    const spec = SPECS[users.indexOf(u)];
    if (spec.lastDays !== undefined) continue;
    const last = signIns.find((s) => s.userId === u.id && s.ok);
    u.lastSignInAt = last ? last.at : iso(nowMs - 2 * DAY);
  }

  // ---- audit events ----
  let aseq = 0;
  const ev = (d: Omit<AuditEvent, "id">): AuditEvent => {
    aseq += 1;
    return { id: gid(BLOCK.audit, aseq), ...d };
  };
  const admin = userOf(IDX.consenter);
  const audit: AuditEvent[] = [
    ev({
      at: iso(agoMs(5)), activity: "Add member to role", category: "RoleManagement", actor: admin.upn, target: userOf(IDX.privNoMfa).upn,
      targetType: "User", result: "success", detail: { role: "User Administrator" },
    }),
    ev({
      at: iso(agoMs(4)), activity: "Consent to application", category: "ApplicationManagement", actor: admin.upn, target: "Outil de synchronisation documents",
      targetType: "Application", result: "success", detail: { scopes: ["Mail.ReadWrite", "offline_access"], consentType: "AllPrincipals" },
    }),
    ev({
      at: iso(nowMs - 3 * DAY), activity: "Add user", category: "UserManagement", actor: admin.upn, target: userOf(IDX.newAdmin).upn,
      targetType: "User", result: "success", detail: { department: "Technique" },
    }),
    ev({
      at: iso(nowMs - 3 * DAY + 2 * HOUR), activity: "Add member to role", category: "RoleManagement", actor: admin.upn, target: userOf(IDX.newAdmin).upn,
      targetType: "User", result: "success", detail: { role: "Helpdesk Administrator" },
    }),
    ev({
      at: iso(nowMs - 1 * DAY), activity: "User registered security info", category: "UserManagement", actor: userOf(IDX.privNoMfa).upn,
      target: userOf(IDX.privNoMfa).upn, targetType: "User", result: "success", detail: { method: "Téléphone (SMS)", strong: false },
    }),
    ev({
      at: iso(nowMs - 22 * HOUR), activity: "Disable conditional access policy", category: "Policy", actor: admin.upn,
      target: "Bloquer l'authentification héritée", targetType: "Policy", result: "success", detail: { previousState: "enabled", state: "disabled" },
    }),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  // ---- inbox rules ----
  const rules: InboxRule[] = [
    {
      id: gid(BLOCK.rule, 1), userId: userOf(IDX.forwardRule).id, upn: userOf(IDX.forwardRule).upn, name: "Transfert auto", enabled: true,
      forwardTo: ["cfortier.perso@gmail.com"], redirectTo: [], deletes: false, markRead: false, moveTo: "",
    },
    {
      id: gid(BLOCK.rule, 2), userId: userOf(IDX.deleteRule).id, upn: userOf(IDX.deleteRule).upn, name: "Nettoyage", enabled: true,
      forwardTo: [], redirectTo: [], deletes: true, markRead: true, moveTo: "",
    },
    {
      id: gid(BLOCK.rule, 3), userId: userOf(IDX.harmlessRule).id, upn: userOf(IDX.harmlessRule).upn, name: "Infolettres vers Archives", enabled: true,
      forwardTo: [], redirectTo: [], deletes: false, markRead: false, moveTo: "Archives",
    },
  ];

  // ---- OAuth grants ----
  const grants: OAuthGrant[] = [
    {
      id: gid(BLOCK.grant, 1), app: "Outil de synchronisation documents", appId: gid(BLOCK.app, 1), user: "Tous les utilisateurs",
      scopes: ["Mail.ReadWrite", "offline_access", "User.Read"], consentType: "AllPrincipals", publisherVerified: false,
    },
    {
      id: gid(BLOCK.grant, 2), app: "Microsoft Teams", appId: gid(BLOCK.app, 2), user: userOf(3).upn,
      scopes: ["Chat.ReadWrite", "User.Read"], consentType: "Principal", publisherVerified: true,
    },
    {
      id: gid(BLOCK.grant, 3), app: "Calendly", appId: gid(BLOCK.app, 3), user: userOf(4).upn,
      scopes: ["Calendars.Read", "offline_access"], consentType: "Principal", publisherVerified: true,
    },
    {
      id: gid(BLOCK.grant, 4), app: "Planificateur de rapports", appId: gid(BLOCK.app, 4), user: userOf(IDX.consentUser).upn,
      scopes: ["Files.Read.All"], consentType: "Principal", publisherVerified: false,
    },
  ];

  // ---- Conditional Access ----
  const policies: CaPolicy[] = [
    { id: gid(BLOCK.policy, 1), name: "Exiger MFA pour tous les utilisateurs", state: "enabled", blocksLegacy: false, requiresMfa: true, appliesToAll: true },
    { id: gid(BLOCK.policy, 2), name: "Bloquer l'authentification héritée", state: "disabled", blocksLegacy: true, requiresMfa: false, appliesToAll: true },
    { id: gid(BLOCK.policy, 3), name: "Appareil conforme pour l'administration", state: "enabledForReportingButNotEnforced", blocksLegacy: false, requiresMfa: true, appliesToAll: false },
    { id: gid(BLOCK.policy, 4), name: "Connexions à risque élevé", state: "enabled", blocksLegacy: false, requiresMfa: true, appliesToAll: false },
  ];

  // ---- capabilities: everything readable ----
  const capabilities = Object.fromEntries(CAPABILITIES.map((c) => [c, { ok: true }])) as Partial<Record<Capability, CapabilityState>>;

  return { users, signIns, audit, rules, grants, policies, capabilities };
}
