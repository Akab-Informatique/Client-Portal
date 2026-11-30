/** Texts of the Project management page (src/pages/proj/ProjectManagementPage.tsx). Keys under `projMgmt`. */
export const fr = {
  projMgmt: {
    title: "Gestion de projet",
    subtitle: "Tous les projets, quel que soit le responsable ou le client.",
    search: "Chercher un projet, un client, un responsable…",
    newProject: "Nouveau projet",
    view: { open: "Ouverts", delivered: "Livrés", done: "Complétés" },
    cols: { project: "Projet", client: "Client", status: "Statut", lead: "Responsable", due: "Échéance", hours: "Heures", progress: "Avancement", billing: "Facturation" },
    billFilter: "Facturation :",
    bill: { all: "Tous", none: "Non envoyés", pending: "À approuver", approved: "Approuvés", posted: "Facturés", noneBadge: "Non envoyé", pendingBadge: "À approuver", approvedBadge: "Approuvé", postedBadge: "Facturé", postedNumber: "Facturé n° {{number}}" },
    empty: { open: "Aucun projet ouvert.", delivered: "Aucun projet livré.", done: "Aucun projet complété." },
    none: "—",
    closedBanner: "Projet complété. S'il n'est pas encore dans Approbation, envoie-le pour le facturer.",
    error: "Impossible de charger les projets.",
  },
  nav: { projManagement: "Gestion de projet" },
};
export const en = {
  projMgmt: {
    title: "Project management",
    subtitle: "Every project, whoever leads it or whichever client it is for.",
    search: "Search a project, a client, a lead…",
    newProject: "New project",
    view: { open: "Open", delivered: "Delivered", done: "Complete" },
    cols: { project: "Project", client: "Client", status: "Status", lead: "Lead", due: "Due", hours: "Hours", progress: "Progress", billing: "Billing" },
    billFilter: "Billing:",
    bill: { all: "All", none: "Not sent", pending: "To approve", approved: "Approved", posted: "Invoiced", noneBadge: "Not sent", pendingBadge: "To approve", approvedBadge: "Approved", postedBadge: "Invoiced", postedNumber: "Invoiced #{{number}}" },
    empty: { open: "No open projects.", delivered: "No delivered projects.", done: "No complete projects." },
    none: "—",
    closedBanner: "Project complete. If it is not in Approbation yet, send it to bill it.",
    error: "Could not load the projects.",
  },
  nav: { projManagement: "Project management" },
};
