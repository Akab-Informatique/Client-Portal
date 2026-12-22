import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import fr from "./fr";
import en from "./en";
import * as unifiTexts from "./unifi";
import * as oauthTexts from "./oauth";
import * as itdrTexts from "./itdr";
import * as itdrAlertTexts from "./itdrAlerts";
import * as itdrIdentityTexts from "./itdrIdentity";
import * as itdrRetroTexts from "./itdrRetro";
import * as hexapulseTexts from "./hexapulse";
import * as vendorInvoiceTexts from "./vendorInvoice";
import * as univiewTexts from "./uniview";
import * as graphifyTexts from "./graphify";
import * as hexalinkGuideTexts from "./hexalinkGuide";
import * as inkyTexts from "./inky";
import * as fleetTexts from "./fleet";
import * as inkyMsTexts from "./inkyMs";
import * as itdr2Texts from "./itdr2";
import * as phoneTexts from "./phone";
import * as clientGridTexts from "./clientGrid";
import * as clientIntegrationsTexts from "./clientIntegrations";
import * as clientGoogleTexts from "./clientGoogle";
import * as clientO365Texts from "./clientO365";
import * as vaultTexts from "./vault";
import * as equipLabelTexts from "./equipLabel";
import * as nocTexts from "./noc";
import * as projMgmtTexts from "./projMgmt";
import * as smStaff from "./selfManaged.staff";
import * as smClient from "./selfManaged.client";
import * as smDelegate from "./selfManaged.delegate";
import * as listTexts from "./lists";
import * as clientEmailTexts from "./clientEmail";
import * as todoTexts from "./todo";
import * as assistantTexts from "./assistant";
import * as reportTexts from "./reports";
import * as projTexts from "./proj";
import * as projListTexts from "./projList";
import * as projTicketTexts from "./projToTicket";
import * as projWorkTexts from "./projWork";
import * as projDeliverTexts from "./projDeliver";
import * as projBillTexts from "./projBill";
import * as watchTexts from "./watch";
import * as devicesTexts from "./devicesPage";
import * as termTexts from "./term";
import * as oppsTexts from "./opps";
import * as ordersTexts from "./orders";
import * as processMapTexts from "./processMap";
import * as storeCodesTexts from "./storeCodes";
import * as billTimingTexts from "./billTiming";
import * as billAheadTexts from "./billAhead";
import * as stmtAutoTexts from "./stmtAuto";
import * as plannedTexts from "./planned";
import * as hourBankTexts from "./hourBank";
import * as quoteTicketTexts from "./quoteTicket";
import * as invChangeTexts from "./invChange";
import * as cashFlowTexts from "./cashFlow";
import * as cashActualsTexts from "./cashActuals";
import * as cashBriefTexts from "./cashBrief";
import * as costCheckTexts from "./costCheck";
import * as launcherTexts from "./launcher";
import * as itdrSettingsTexts from "./itdrSettings";
import * as itdrActionTexts from "./itdrAction";
import * as teamsWarnTexts from "./teamsWarnings";

export type Locale = "fr" | "en";

const KEY = "akab.locale";

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "fr" || saved === "en") return saved;
  } catch {
    /* storage unavailable */
  }
  // French by default (like akab.ca); users switch with the FR/EN toggle.
  return "fr";
}

void i18n.use(initReactI18next).init({
  resources: { fr: { translation: fr }, en: { translation: en } },
  lng: initialLocale(),
  fallbackLng: "fr",
  interpolation: { escapeValue: false },
  returnNull: false,
});

/** The page language and the browser tab title follow the portal language. */
const TITLE: Record<Locale, string> = { fr: "Portail Akab", en: "Akab Portal" };
function applyLocale(lng: string) {
  const l: Locale = lng === "en" ? "en" : "fr";
  document.documentElement.lang = l;
  document.title = TITLE[l];
}
// the self-managed clients feature keeps its texts in their own files
for (const lng of ["fr", "en"] as const) for (const m of [clientGridTexts, oauthTexts, smStaff, smClient, smDelegate, listTexts, todoTexts, clientEmailTexts, reportTexts, assistantTexts, projTexts, projListTexts, projTicketTexts, projWorkTexts, projDeliverTexts, projBillTexts, projMgmtTexts, watchTexts, devicesTexts, termTexts, oppsTexts, ordersTexts, processMapTexts, storeCodesTexts, billTimingTexts, billAheadTexts, stmtAutoTexts, plannedTexts, hourBankTexts, quoteTicketTexts, invChangeTexts, cashFlowTexts, cashActualsTexts, cashBriefTexts, costCheckTexts, launcherTexts, itdrSettingsTexts, itdrActionTexts, teamsWarnTexts, unifiTexts, hexapulseTexts, itdr2Texts, itdrTexts, itdrAlertTexts, itdrIdentityTexts, itdrRetroTexts, vendorInvoiceTexts, univiewTexts, graphifyTexts, hexalinkGuideTexts, inkyTexts, fleetTexts, inkyMsTexts, phoneTexts, clientIntegrationsTexts, clientGoogleTexts, clientO365Texts, nocTexts, vaultTexts, equipLabelTexts]) i18n.addResourceBundle(lng, "translation", m[lng], true, false);

applyLocale(i18n.language);
i18n.on("languageChanged", applyLocale);

export function setLocale(l: Locale) {
  void i18n.changeLanguage(l);
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* ignore */
  }
}

export function currentLocale(): Locale {
  return i18n.language === "en" ? "en" : "fr";
}

export default i18n;
