/**
 * Single source of truth for modules and their granular rights.
 * Used by the API (enforcement) and the UI (sidebar, admin role editor).
 *
 * Adding a module: add an entry to MODULES with its permissions, then guard the
 * API routes with requirePermission("<key>") and give it a sidebar entry.
 */

export type Audience = "staff" | "client";

export type Localized = { fr: string; en: string };

export type PermissionDef = {
  key: string;
  label: Localized;
  description?: Localized;
};

export type ModuleDef = {
  key: string;
  audience: Audience;
  label: Localized;
  permissions: PermissionDef[];
};

export const MODULES = [
  {
    key: "dashboard",
    audience: "staff",
    label: { fr: "Tableau de bord", en: "Dashboard" },
    permissions: [
      { key: "dashboard.view", label: { fr: "Voir le tableau de bord", en: "View dashboard" } },
      {
        key: "dashboard.manage",
        label: { fr: "Gérer les tableaux de bord partagés", en: "Manage shared dashboards" },
        description: {
          fr: "Modifier tous les tableaux partagés (Akab, Sécurité, Clients, Finances…) et décider qui peut les voir ou les modifier",
          en: "Edit every shared dashboard (Akab, Security, Clients, Finance…) and decide who can view or edit them",
        },
      },
    ],
  },
  {
    key: "tickets",
    audience: "staff",
    label: { fr: "Billets", en: "Tickets" },
    permissions: [
      { key: "tickets.view", label: { fr: "Voir les billets", en: "View tickets" } },
      {
        key: "tickets.edit",
        label: { fr: "Créer et modifier des billets", en: "Create and edit tickets" },
        description: { fr: "Nouveau billet, notes, date de début", en: "New ticket, notes, start date" },
      },
      {
        key: "tickets.delete",
        label: { fr: "Supprimer des billets", en: "Delete tickets" },
        description: {
          fr: "Un billet supprimé disparaît du portail, de ses listes et de ses statistiques (avec ses notes, son temps et ses frais)",
          en: "A deleted ticket is gone from the portal, its lists and its statistics (with its notes, time and charges)",
        },
      },
      {
        key: "tickets.clients",
        label: { fr: "Créer des clients", en: "Create clients" },
        description: { fr: "Ajouter un nouveau client en créant un billet", en: "Add a new client while creating a ticket" },
      },
      {
        key: "tickets.plan",
        label: { fr: "Planifier et épingler les billets", en: "Plan and pin tickets" },
        description: {
          fr: "Épingler des billets à un technicien avec une directive et réserver du temps dans son calendrier",
          en: "Pin tickets to a technician with a direction and reserve time on their calendar",
        },
      },
      {
        key: "tickets.planSelf",
        label: { fr: "Planifier ses propres priorités et son calendrier", en: "Plan one's own priorities and calendar" },
        description: {
          fr: "Se donner des priorités du jour / de la semaine et réserver son propre temps",
          en: "Give oneself priorities of the day / week and reserve one's own time",
        },
      },
      {
        key: "tickets.o365",
        label: { fr: "Synchroniser son calendrier Microsoft 365", en: "Sync one's Microsoft 365 calendar" },
        description: {
          fr: "Voir ses événements Outlook dans le calendrier du portail et y envoyer le temps réservé et ses priorités",
          en: "See one's Outlook events in the portal calendar and send reserved time and priorities to it",
        },
      },
      {
        key: "tickets.selfManaged",
        label: { fr: "Voir et travailler les billets des clients autogérés", en: "See and work the tickets of self-managed clients" },
        description: {
          fr: "Les billets d'un client autogéré sont cachés à l'équipe tant que son technicien délégué n'a pas demandé de l'aide ; ce droit les montre (filtre « Clients autogérés ») et permet d'y intervenir",
          en: "A self-managed client's tickets are hidden from the team until its delegated technician asks for help; this right shows them (\"Self-managed clients\" filter) and lets one work them",
        },
      },
      {
        key: "tickets.ai",
        label: { fr: "Utiliser l'assistant IA", en: "Use the AI assistant" },
        description: {
          fr: "Analyse de billet, réponse suggérée, planification (le contenu des billets est envoyé au fournisseur d'IA)",
          en: "Ticket analysis, suggested reply, planning (ticket content is sent to the AI provider)",
        },
      },
    ],
  },
  {
    key: "crm",
    audience: "staff",
    label: { fr: "Clients", en: "Clients" },
    permissions: [
      { key: "crm.view", label: { fr: "Voir les clients", en: "View clients" }, description: { fr: "Fiches, contacts, contrats et billets des clients", en: "Client records, contacts, contracts and tickets" } },
      {
        key: "crm.edit",
        label: { fr: "Modifier les clients", en: "Edit clients" },
        description: { fr: "Nouveau client, coordonnées, compagnie mère, contacts", en: "New client, details, parent company, contacts" },
      },
      { key: "crm.billing", label: { fr: "Paramètres de facturation", en: "Invoice settings" }, description: { fr: "Courriel de facturation, modalités, taxes, taux", en: "Billing email, terms, taxes, rate" } },
      {
        key: "crm.layout",
        label: { fr: "Ordre des onglets d'un client", en: "Order of a client's tabs" },
        description: { fr: "Choisir l'ordre des onglets de la fiche client, le même pour tout le monde", en: "Choose the order of the client page's tabs, the same for everyone" },
      },
      {
        key: "crm.delete",
        label: { fr: "Supprimer des clients", en: "Delete clients" },
        description: { fr: "Supprimer un client sans facture ni billet, avec ses contacts, contrats et accès au portail", en: "Delete a client that has no invoice or ticket, with its contacts, contracts and portal access" },
      },
    ],
  },
  {
    key: "timesheets",
    audience: "staff",
    label: { fr: "Feuilles de temps et dépenses", en: "Timesheets and expenses" },
    permissions: [
      {
        key: "timesheets.use",
        label: { fr: "Remplir sa feuille de temps et ses dépenses", en: "Fill in one's timesheet and expenses" },
        description: { fr: "Le temps des billets s'y ajoute seul ; les autres heures et les dépenses s'entrent à la main", en: "Ticket time adds itself; other hours and expenses are entered by hand" },
      },
      {
        key: "timesheets.approve",
        label: { fr: "Approuver les feuilles de temps et dépenses", en: "Approve timesheets and expenses" },
        description: { fr: "Les heures par catégorie seulement (pas le détail) ; les dépenses avec leur reçu", en: "Hours per category only (not the details); expenses with their receipt" },
      },
      {
        key: "timesheets.manage",
        label: { fr: "Gérer les feuilles de temps de tous", en: "Manage everyone's timesheets" },
        description: { fr: "Voir et modifier la feuille de temps de n'importe quel membre de l'équipe, et la soumettre pour lui", en: "See and change any team member's timesheet, and submit it for them" },
      },
    ],
  },
  {
    key: "chat",
    audience: "staff",
    label: { fr: "Clavardage (Microsoft Teams)", en: "Chat (Microsoft Teams)" },
    permissions: [
      {
        key: "chat.use",
        label: { fr: "Clavarder avec les collègues (Teams)", en: "Chat with colleagues (Teams)" },
        description: { fr: "Voir et écrire dans ses propres conversations Microsoft Teams depuis le portail, avec son propre compte Microsoft seulement", en: "See and write in one's own Microsoft Teams chats from the portal, with one's own Microsoft account only" },
      },
    ],
  },
  {
    key: "assistant",
    audience: "staff",
    label: { fr: "Assistant du portail", en: "Portal assistant" },
    permissions: [
      {
        key: "assistant.use",
        label: { fr: "Poser des questions à l'assistant du portail", en: "Ask the portal assistant questions" },
        description: {
          fr: "Savoir comment faire une chose dans le portail et ce qu'il reste à faire pour soi ; il ne répond qu'avec ce que la personne peut voir (son texte est envoyé au fournisseur d'IA)",
          en: "Learn how to do something in the portal and what is left to do for oneself; it answers only with what the person can see (its text is sent to the AI provider)",
        },
      },
    ],
  },
  {
    key: "sops",
    audience: "staff",
    label: { fr: "Procédures (SOP)", en: "Procedures (SOP)" },
    permissions: [
      { key: "sops.view", label: { fr: "Voir les procédures", en: "See the procedures" }, description: { fr: "Lire les procédures publiées par l'équipe", en: "Read the procedures the team published" } },
      { key: "sops.edit", label: { fr: "Créer et modifier des procédures", en: "Create and edit procedures" }, description: { fr: "Enregistrer son écran pour faire un guide étape par étape, le modifier, le publier", en: "Record one's screen to make a step-by-step guide, edit it, publish it" } },
      { key: "sops.manage", label: { fr: "Gérer toutes les procédures", en: "Manage every procedure" }, description: { fr: "Voir les brouillons des autres, modifier et supprimer les procédures des autres", en: "See other people's drafts, edit and delete other people's procedures" } },
    ],
  },
  {
    key: "kb",
    audience: "staff",
    label: { fr: "Base de connaissances", en: "Knowledge base" },
    permissions: [
      { key: "kb.view", label: { fr: "Lire la base de connaissances", en: "Read the knowledge base" }, description: { fr: "Lire les articles publiés par l'équipe", en: "Read the articles the team published" } },
      { key: "kb.edit", label: { fr: "Écrire des articles", en: "Write articles" }, description: { fr: "Créer, modifier et publier ses propres articles", en: "Create, edit and publish one's own articles" } },
      { key: "kb.manage", label: { fr: "Gérer tous les articles", en: "Manage every article" }, description: { fr: "Voir les brouillons des autres, modifier et supprimer les articles des autres", en: "See other people's drafts, edit and delete other people's articles" } },
    ],
  },
  {
    key: "reports",
    audience: "staff",
    label: { fr: "Rapports", en: "Reports" },
    permissions: [
      { key: "reports.view", label: { fr: "Voir les rapports", en: "See reports" }, description: { fr: "Lire les rapports, leur historique et la liste de ce qui est planifié", en: "Read the reports, their history and the list of what is scheduled" } },
      { key: "reports.manage", label: { fr: "Gérer les rapports et leurs envois", en: "Manage reports and their deliveries" }, description: { fr: "Créer, modifier et supprimer des rapports et leurs planifications, lancer un rapport maintenant, l'envoyer par courriel, texto ou Teams", en: "Create, edit and delete reports and their schedules, run a report now, send it by email, text or Teams" } },
    ],
  },
  {
    key: "unifi",
    audience: "staff",
    label: { fr: "Console UniFi", en: "UniFi console" },
    permissions: [
      { key: "unifi.view", label: { fr: "Voir la console UniFi", en: "See the UniFi console" }, description: { fr: "Lire les consoles, sites et appareils UniFi (Ubiquiti), en lecture seule", en: "Read the UniFi (Ubiquiti) consoles, sites and devices, read only" } },
    ],
  },
  {
    key: "itdr",
    audience: "staff",
    label: { fr: "AKAB ITDR", en: "AKAB ITDR" },
    permissions: [
      { key: "itdr.view", label: { fr: "Voir AKAB ITDR", en: "See AKAB ITDR" }, description: { fr: "Lire les alertes, identités, connexions et la posture de sécurité des locataires Microsoft 365 surveillés (le nôtre et ceux des clients liés)", en: "Read the alerts, identities, sign-ins and security posture of the watched Microsoft 365 tenants (ours and the linked clients')" } },
      { key: "itdr.respond", label: { fr: "Répondre aux menaces (ITDR)", en: "Respond to threats (ITDR)" }, description: { fr: "Traiter les alertes et agir sur un compte : fermer les sessions, désactiver, réinitialiser le mot de passe, confirmer ou rejeter le risque, supprimer une règle de boîte", en: "Handle alerts and act on an account: revoke sessions, disable, reset the password, confirm or dismiss the risk, delete an inbox rule" } },
      { key: "itdr.manage", label: { fr: "Gérer les locataires ITDR", en: "Manage ITDR tenants" }, description: { fr: "Lier, tester, activer et retirer le locataire Microsoft 365 d'un client (inscription d'application et secret)", en: "Link, test, enable and remove a client's Microsoft 365 tenant (app registration and secret)" } },
    ],
  },
  {
    key: "graphify",
    audience: "staff",
    label: { fr: "HexaLink AI", en: "HexaLink AI" },
    permissions: [
      { key: "graphify.view", label: { fr: "Voir le graphe de connaissances", en: "See the knowledge graph" }, description: { fr: "Explorer le graphe du coffre Obsidian interne (nœuds, communautés, liens, rapport)", en: "Explore the internal Obsidian vault's graph (nodes, communities, links, report)" } },
      { key: "graphify.manage", label: { fr: "Importer le graphe de connaissances", en: "Upload the knowledge graph" }, description: { fr: "Importer, remplacer ou supprimer le graphe produit par graphify", en: "Upload, replace or delete the graph produced by graphify" } },
    ],
  },
  {
    key: "inky",
    audience: "staff",
    label: { fr: "INKY (sécurité courriel)", en: "INKY (email security)" },
    permissions: [
      { key: "inky.view", label: { fr: "Voir INKY", en: "See INKY" }, description: { fr: "Lire les menaces courriel, les messages, les signalements et les listes INKY de chaque client, en lecture seule", en: "Read each client's INKY email threats, messages, reports and lists, read only" } },
      { key: "inky.manage", label: { fr: "Gérer les listes INKY", en: "Manage INKY lists" }, description: { fr: "Ajouter ou retirer des expéditeurs autorisés, bloqués et des VIP chez un client", en: "Add or remove allowed senders, blocked senders and VIPs for a client" } },
      { key: "inky.release", label: { fr: "Libérer la quarantaine Microsoft 365", en: "Release from the Microsoft 365 quarantine" }, description: { fr: "Libérer les messages mis en quarantaine dans Microsoft 365 d'un client (chaque libération est journalisée)", en: "Release messages held in a client's Microsoft 365 quarantine (every release is logged)" } },
      { key: "inky.releaseAkab", label: { fr: "Libérer la quarantaine Microsoft 365 d'AKAB", en: "Release from AKAB's own Microsoft 365 quarantine" }, description: { fr: "Libérer ou supprimer des messages dans la quarantaine Microsoft 365 d'AKAB même (son propre locataire) ; sans ce droit, « Libérer la quarantaine » vaut pour les clients seulement", en: "Release or delete messages in AKAB's own Microsoft 365 quarantine (its own tenant); without this right, \"Release from the quarantine\" covers clients only" } },
      { key: "inky.quarantineAll", label: { fr: "Voir toute la quarantaine Microsoft 365", en: "See the whole Microsoft 365 quarantine" }, description: { fr: "Voir aussi les messages des adresses protégées (les propriétaires, par exemple) ; les autres ne les voient pas", en: "Also see the messages of protected addresses (the owners, say); everyone else does not" } },
      { key: "inky.purge", label: { fr: "Supprimer de la quarantaine Microsoft 365", en: "Delete from the Microsoft 365 quarantine" }, description: { fr: "Supprimer définitivement des messages de la quarantaine Microsoft 365 d'un client", en: "Permanently delete messages from a client's Microsoft 365 quarantine" } },
    ],
  },
  {
    key: "hexapulse",
    audience: "staff",
    label: { fr: "HexaPulse (RMM AKAB)", en: "HexaPulse (AKAB RMM)" },
    permissions: [
      { key: "hexapulse.view", label: { fr: "Voir HexaPulse", en: "See HexaPulse" }, description: { fr: "Voir les agents et appareils (HexaPulse et Datto RMM) de chaque client, en lecture seule", en: "See each client's agents and devices (HexaPulse and Datto RMM), read only" } },
      { key: "hexapulse.manage", label: { fr: "Ajouter des appareils HexaPulse", en: "Add HexaPulse devices" }, description: { fr: "Préparer l'installation de l'agent sur un poste (code d'inscription) et retirer un agent", en: "Prepare the agent install on a computer (enrolment code) and remove an agent" } },
    ],
  },
  {
    key: "uniview",
    audience: "staff",
    label: { fr: "Uniview (sauvegardes Datto)", en: "Uniview (Datto backups)" },
    permissions: [
      { key: "uniview.view", label: { fr: "Voir Uniview", en: "See Uniview" }, description: { fr: "Lire la santé des appareils de sauvegarde Datto et de leurs sauvegardes, en lecture seule", en: "Read the health of the Datto backup devices and their backups, read only" } },
    ],
  },
  {
    key: "phone",
    audience: "staff",
    label: { fr: "Téléphone (FreePBX)", en: "Phone (FreePBX)" },
    permissions: [
      { key: "phone.use", label: { fr: "Utiliser le téléphone du portail", en: "Use the portal phone" }, description: { fr: "Page VoIP : recevoir et passer des appels dans le navigateur avec sa propre extension FreePBX, voir la fiche du client qui appelle", en: "VoIP page: receive and make calls in the browser with one's own FreePBX extension, see the calling client's card" } },
      { key: "phone.manage", label: { fr: "Gérer la téléphonie (FreePBX)", en: "Manage telephony (FreePBX)" }, description: { fr: "Régler la connexion au FreePBX (adresse WSS, domaine SIP, STUN / TURN) et donner une extension à chaque technicien", en: "Set the FreePBX connection (WSS address, SIP domain, STUN / TURN) and give each technician an extension" } },
    ],
  },
  {
    key: "vault",
    audience: "staff",
    label: { fr: "Coffre-fort (Vault)", en: "Vault" },
    permissions: [
      { key: "vault.use", label: { fr: "Ouvrir le coffre-fort", en: "Open the vault" }, description: { fr: "Afficher vault.akab.ca dans le portail (la connexion se fait avec le compte Microsoft 365 de la personne)", en: "Show vault.akab.ca inside the portal (sign-in uses the person's own Microsoft 365 account)" } },
    ],
  },
  {
    key: "newsletter",
    audience: "staff",
    label: { fr: "Infolettre", en: "Newsletter" },
    permissions: [
      { key: "newsletter.view", label: { fr: "Voir la liste d'infolettre", en: "See the newsletter list" }, description: { fr: "Lire les abonnés (contacts des clients) et le lien de désinscription de chacun", en: "Read the subscribers (clients' contacts) and each one's unsubscribe link" } },
      { key: "newsletter.log", label: { fr: "Enregistrer les infolettres envoyées", en: "Record the newsletters sent" }, description: { fr: "Ajouter à l'historique chaque infolettre envoyée (sujet, contenu, destinataires)", en: "Add each newsletter sent to the history (subject, content, recipients)" } },
      { key: "newsletter.manage", label: { fr: "Gérer les désinscriptions", en: "Manage unsubscriptions" }, description: { fr: "Désinscrire ou réinscrire une adresse à la main", en: "Unsubscribe or resubscribe an address by hand" } },
    ],
  },
  {
    key: "hr",
    audience: "staff",
    label: { fr: "Ressources humaines", en: "Human resources" },
    permissions: [
      {
        key: "hr.manage",
        label: { fr: "RH : voir et gérer le dossier de tous les employés", en: "HR: see and manage every employee's file" },
        description: { fr: "La page RH et l'onglet RH de chaque employé : salaire horaire, banque d'heures, jours de maladie, vacances", en: "The HR page and every employee's HR tab: hourly wage, hours bank, sick days, vacation" },
      },
    ],
  },
  {
    key: "accounting",
    audience: "staff",
    label: { fr: "Factures, soumissions et approbation", en: "Invoices, quotes and approvals" },
    permissions: [
      { key: "accounting.view", label: { fr: "Voir la comptabilité", en: "View accounting" }, description: { fr: "Factures et soumissions", en: "Invoices and quotes" } },
      {
        key: "accounting.manage",
        label: { fr: "Gérer la facturation", en: "Manage invoicing" },
        description: { fr: "Enregistrer les paiements, approuver et publier (main-d'œuvre, frais, contrats, feuilles de temps, dépenses)", en: "Record payments, approve and post (labour, charges, contracts, timesheets, expenses)" },
      },
    ],
  },
  {
    key: "quotes",
    audience: "staff",
    label: { fr: "Soumissions", en: "Quotes" },
    permissions: [
      { key: "quotes.view", label: { fr: "Voir les soumissions", en: "View quotes" }, description: { fr: "Liste, détail et marges", en: "List, detail and margins" } },
      {
        key: "quotes.manage",
        label: { fr: "Gérer les soumissions", en: "Manage quotes" },
        description: { fr: "Créer, modifier, dupliquer, changer le statut et supprimer", en: "Create, edit, duplicate, change the status and delete" },
      },
    ],
  },
  {
    key: "opportunities",
    audience: "staff",
    label: { fr: "Ventes (pipeline)", en: "Sales (pipeline)" },
    permissions: [
      { key: "opportunities.view", label: { fr: "Voir les ventes", en: "View sales" }, description: { fr: "Tableau de bord, pipeline et liste des opportunités", en: "Dashboard, pipeline and list of opportunities" } },
      {
        key: "opportunities.edit",
        label: { fr: "Gérer les opportunités", en: "Manage opportunities" },
        description: { fr: "Ajouter, modifier, changer d'étape et supprimer", en: "Add, edit, move between stages and delete" },
      },
    ],
  },
  {
    key: "opps",
    audience: "staff",
    label: { fr: "Opportunités", en: "Opportunities" },
    permissions: [
      { key: "opps.view", label: { fr: "Voir les opportunités", en: "View opportunities" }, description: { fr: "Liste, détail et rapport des opportunités signalées", en: "List, detail and report of the flagged opportunities" } },
      { key: "opps.create", label: { fr: "Signaler une opportunité", en: "Flag an opportunity" }, description: { fr: "Signaler une opportunité à partir d'un client, ajouter des notes", en: "Flag an opportunity for a client, add notes" } },
      {
        key: "opps.manage",
        label: { fr: "Gérer les opportunités", en: "Manage opportunities" },
        description: { fr: "Prendre en charge, assigner, lier une soumission, un contrat, un frais ou un projet, fermer et rouvrir", en: "Take or assign, link a quote, contract, charge or project, close and reopen" },
      },
    ],
  },
  {
    key: "orders",
    audience: "staff",
    label: { fr: "Commandes", en: "Orders" },
    permissions: [
      { key: "orders.view", label: { fr: "Voir les commandes", en: "View orders" }, description: { fr: "Liste et détail des commandes d'équipement pour les clients", en: "List and detail of the equipment orders for clients" } },
      {
        key: "orders.edit",
        label: { fr: "Gérer les commandes", en: "Handle orders" },
        description: { fr: "Créer, passer, modifier, recevoir, imprimer les étiquettes et remettre au client", en: "Create, place, edit, receive, print labels and hand over to the client" },
      },
      {
        key: "orders.manage",
        label: { fr: "Annuler les commandes", en: "Cancel orders" },
        description: { fr: "Annuler une commande ou une ligne", en: "Cancel an order or a line" },
      },
    ],
  },
  {
    key: "fleet",
    audience: "staff",
    label: { fr: "Flotte", en: "Fleet" },
    permissions: [
      { key: "fleet.view", label: { fr: "Voir la flotte", en: "View the fleet" }, description: { fr: "Carte, historique, état des véhicules et alertes", en: "Map, history, vehicle state and alerts" } },
      { key: "fleet.manage", label: { fr: "Gérer la flotte", en: "Manage the fleet" }, description: { fr: "Véhicules, traceurs, zones, permis et réglages", en: "Vehicles, trackers, zones, permits and settings" } },
    ],
  },
  {
    key: "processMap",
    audience: "staff",
    label: { fr: "Carte des processus", en: "Process map" },
    permissions: [
      { key: "processMap.view", label: { fr: "Voir la carte des processus", en: "View the process map" }, description: { fr: "Lire la carte (aussi par le MCP)", en: "Read the map (also through MCP)" } },
      { key: "processMap.edit", label: { fr: "Modifier la carte des processus", en: "Edit the process map" }, description: { fr: "Processus, étapes, flèches, idées et liens", en: "Processes, steps, arrows, ideas and links" } },
    ],
  },
  {
    key: "messages",
    audience: "staff",
    label: { fr: "Babillard", en: "Message board" },
    permissions: [
      { key: "messages.view", label: { fr: "Voir les messages", en: "View messages" } },
      {
        key: "messages.post",
        label: { fr: "Publier des messages", en: "Post messages" },
        description: { fr: "Envoyer à tous les clients ou à une sélection", en: "Send to all clients or a selection" },
      },
      { key: "messages.pin", label: { fr: "Épingler des messages", en: "Pin messages" } },
      {
        key: "messages.email",
        label: { fr: "Envoyer une copie par courriel", en: "Send an email copy" },
        description: {
          fr: "Aux usagers clients ayant activé les notifications",
          en: "To client users who enabled notifications",
        },
      },
      {
        key: "messages.manage",
        label: { fr: "Modifier / supprimer tous les messages", en: "Edit / delete any message" },
      },
    ],
  },
  {
    key: "sms",
    audience: "staff",
    label: { fr: "Textos (SMS)", en: "Text messages (SMS)" },
    permissions: [
      {
        key: "sms.view",
        label: { fr: "Voir et répondre aux textos", en: "View and answer text messages" },
        description: {
          fr: "Conversations par texto avec les clients (numéro VoIP.ms), et envoi de textos depuis un billet",
          en: "Text conversations with clients (VoIP.ms number), and texts sent from a ticket",
        },
      },
    ],
  },
  {
    key: "outlook",
    audience: "staff",
    label: { fr: "Outlook (courriels)", en: "Outlook (email)" },
    permissions: [
      {
        key: "outlook.view",
        label: { fr: "Utiliser Outlook", en: "Use Outlook" },
        description: {
          fr: "Lier sa propre boîte Microsoft 365 d'AKAB, lire et classer ses courriels",
          en: "Link one's own AKAB Microsoft 365 mailbox, read and organise email",
        },
      },
      {
        key: "outlook.send",
        label: { fr: "Envoyer des courriels", en: "Send email" },
        description: {
          fr: "Répondre, transférer et écrire depuis ses boîtes liées",
          en: "Reply, forward and write from one's linked mailboxes",
        },
      },
      {
        key: "outlook.anyMailbox",
        label: { fr: "Lier d'autres boîtes AKAB", en: "Link other AKAB mailboxes" },
        description: {
          fr: "Boîtes partagées ou d'autres personnes (support@, facturation@…) — donne accès à leurs courriels",
          en: "Shared mailboxes or other people's (support@, billing@…) — gives access to their email",
        },
      },
    ],
  },
  {
    key: "store",
    audience: "staff",
    label: { fr: "Inventaire", en: "Inventory" },
    permissions: [
      {
        key: "store.view",
        label: { fr: "Voir l'inventaire", en: "View the inventory" },
        description: { fr: "Produits, prix, stock par emplacement et historique", en: "Products, prices, stock per location and history" },
      },
      {
        key: "store.manage",
        label: { fr: "Gérer l'inventaire", en: "Manage the inventory" },
        description: {
          fr: "Créer et modifier les produits et emplacements, recevoir et ajuster le stock",
          en: "Create and edit products and locations, receive and adjust stock",
        },
      },
    ],
  },
  {
    key: "services",
    audience: "staff",
    label: { fr: "Services", en: "Services" },
    permissions: [
      {
        key: "services.view",
        label: { fr: "Voir les services", en: "View the services" },
        description: { fr: "La liste des services vendus, avec leurs prix", en: "The list of services sold, with their prices" },
      },
      {
        key: "services.manage",
        label: { fr: "Gérer les services", en: "Manage the services" },
        description: { fr: "Créer, modifier et supprimer les services", en: "Create, edit and delete services" },
      },
    ],
  },
  {
    key: "pipeline",
    audience: "staff",
    label: { fr: "Opérations", en: "Operations" },
    permissions: [
      {
        key: "pipeline.view",
        label: { fr: "Voir Opérations", en: "See Operations" },
        description: { fr: "Sa journée planifiée et la liste de tâches de l'équipe; le texto du matin", en: "Their planned day and the team's to-do list; the morning text" },
      },
      {
        key: "pipeline.edit",
        label: { fr: "Créer et modifier des tâches", en: "Create and edit tasks" },
        description: { fr: "Ajouter, assigner, commenter et terminer des tâches; replanifier sa journée", en: "Add, assign, comment on and complete tasks; plan their day again" },
      },
      {
        key: "pipeline.manage",
        label: { fr: "Gérer Opérations", en: "Manage Operations" },
        description: { fr: "Heure du plan du matin et des textos, voir la journée des autres, supprimer les tâches des autres", en: "Time of the morning plan and texts, see other people's day, delete other people's tasks" },
      },
    ],
  },
  {
    key: "projects",
    audience: "staff",
    label: { fr: "Projets", en: "Projects" },
    permissions: [
      {
        key: "projects.view",
        label: { fr: "Voir les projets", en: "See the projects" },
        description: { fr: "La liste des projets, leurs jalons, leurs tâches, le temps et les notes", en: "The list of projects, their milestones, tasks, time and notes" },
      },
      {
        key: "projects.edit",
        label: { fr: "Créer et modifier des projets", en: "Create and edit projects" },
        description: { fr: "Créer un projet, ses jalons et ses tâches, écrire des notes et inscrire son temps", en: "Make a project, its milestones and tasks, write notes and log time" },
      },
      {
        key: "projects.manage",
        label: { fr: "Gérer les projets", en: "Manage the projects" },
        description: { fr: "Supprimer un projet, retirer le temps ou les notes des autres", en: "Delete a project, remove other people's time or notes" },
      },
    ],
  },
  {
    key: "proj",
    audience: "staff",
    label: { fr: "Projets (nouveau format)", en: "Projects (new format)" },
    permissions: [
      {
        key: "proj.view",
        label: { fr: "Voir les projets", en: "See the projects" },
        description: { fr: "Les projets dans la liste des billets : tâches, notes, temps et calendrier", en: "The projects in the tickets list: tasks, notes, time and calendar" },
      },
      {
        key: "proj.edit",
        label: { fr: "Créer et modifier des projets", en: "Create and edit projects" },
        description: { fr: "Créer un projet, ses tâches, écrire des notes et inscrire son temps", en: "Make a project and its tasks, write notes and log time" },
      },
      {
        key: "proj.manage",
        label: { fr: "Gérer les projets", en: "Manage the projects" },
        description: { fr: "Supprimer un projet, retirer les notes ou le temps des autres", en: "Delete a project, remove other people's notes or time" },
      },
    ],
  },
  {
    key: "breakroom",
    audience: "staff",
    label: { fr: "Pause café", en: "Coffee break" },
    permissions: [
      {
        key: "breakroom.use",
        label: { fr: "Accéder à la pause café", en: "Use the coffee break" },
        description: { fr: "Jouer aux échecs avec un collègue en ligne, regarder les vidéos d'Orbi (30 minutes par jour)", en: "Play chess with an online colleague, watch Orbi's videos (30 minutes a day)" },
      },
    ],
  },
  {
    key: "meetings",
    audience: "staff",
    label: { fr: "Rencontre hebdomadaire", en: "Weekly meeting" },
    permissions: [
      {
        key: "meetings.view",
        label: { fr: "Voir le tableau de bord de la rencontre hebdomadaire", en: "View the weekly meeting dashboard" },
      },
      {
        key: "meetings.manage",
        label: { fr: "Gérer la rencontre hebdomadaire", en: "Manage the weekly meeting" },
        description: {
          fr: "Points à discuter, événements et absences de la semaine, files comptées par les jauges, résumé de la semaine. Les projets en cours viennent du module Projets et se changent là.",
          en: "Points to discuss, the week's events and absences, the queues the gauges count, the week's summary. The projects in progress come from the Projects module and are changed there.",
        },
      },
    ],
  },
  {
    key: "clientview",
    audience: "staff",
    label: { fr: "Vue client", en: "Client view" },
    permissions: [
      {
        key: "clientview.use",
        label: { fr: "Voir le portail comme un client", en: "View the portal as a client" },
        description: {
          fr: "Basculer vers la vue d'un client choisi (lecture seule)",
          en: "Switch to a chosen client's view (read only)",
        },
      },
    ],
  },
  {
    key: "tv",
    audience: "staff",
    label: { fr: "Dashboard TV", en: "Dashboard TV" },
    permissions: [
      {
        key: "tv.view",
        label: { fr: "Voir le Dashboard TV", en: "View the TV dashboard" },
        description: { fr: "Voir l'état des robots (au repos, au travail, besoin d'aide)", en: "See the bots' status (idle, working, needs help)" },
      },
      {
        key: "tv.manage",
        label: { fr: "Gérer le Dashboard TV", en: "Manage the TV dashboard" },
        description: {
          fr: "Ajouter, renommer et retirer des robots, leurs liens de rapport et la clé d'affichage de la télé",
          en: "Add, rename and remove bots, their report links and the TV display key",
        },
      },
    ],
  },
  {
    key: "admin",
    audience: "staff",
    label: { fr: "Paramètres admin", en: "Admin settings" },
    permissions: [
      { key: "admin.staff", label: { fr: "Gérer les techniciens", en: "Manage technicians" } },
      {
        key: "admin.clients",
        label: { fr: "Gérer les clients et leurs usagers", en: "Manage clients and their users" },
      },
      {
        key: "admin.billing",
        label: { fr: "Configurer la facturation", en: "Configure invoicing" },
        description: {
          fr: "Numérotation, taxes, modèle de facture, plan comptable (QuickBooks et Stripe : administrateurs principaux)",
          en: "Numbering, taxes, invoice template, chart of accounts (QuickBooks and Stripe: master administrators)",
        },
      },
      {
        key: "admin.roles",
        label: { fr: "Gérer les rôles et les accès", en: "Manage roles and access" },
      },
      {
        key: "admin.email",
        label: { fr: "Gérer les courriels (SMTP et modèles)", en: "Manage email (SMTP and templates)" },
        description: {
          fr: "Configurer le serveur d'envoi et modifier les modèles de courriels",
          en: "Configure the outgoing mail server and edit the email templates",
        },
      },
      {
        key: "admin.o365",
        label: { fr: "Gérer les calendriers Microsoft 365 de tous", en: "Manage everyone's Microsoft 365 calendars" },
        description: {
          fr: "Choisir les calendriers affichés dans la planification de chaque technicien et ce qu'ils montrent (l'accès organisation lit toute boîte d'AKAB)",
          en: "Choose the calendars shown in each technician's planning and what they show (the organisation access reads any AKAB mailbox)",
        },
      },
      {
        key: "admin.tickets",
        label: { fr: "Configurer les billets", en: "Configure tickets" },
        description: {
          fr: "Choisir les sources des billets (téléphone, texto, courriel…), nommer et ordonner les statuts",
          en: "Choose where tickets come from (phone, text, email…), name and order the statuses",
        },
      },
      {
        key: "admin.classes",
        label: { fr: "Gérer les classifications de clients", en: "Manage client classifications" },
        description: {
          fr: "Créer, renommer, colorer, ordonner et supprimer les classifications (Dépannage, MSP, Bronze, Argent, Or…)",
          en: "Create, rename, colour, order and delete the client classifications (Break & fix, MSP, Bronze, Silver, Gold…)",
        },
      },
      {
        key: "admin.queues",
        label: { fr: "Gérer les files d'attente", en: "Manage ticket queues" },
        description: {
          fr: "Créer, renommer, ordonner et supprimer les files d'attente des billets (Support, Alertes, Projets…)",
          en: "Create, rename, order and delete the ticket queues (Support, Alerts, Projects…)",
        },
      },
      {
        key: "admin.workflows",
        label: { fr: "Gérer les flux de travail", en: "Manage workflows" },
        description: {
          fr: "Activer ou désactiver les flux de travail automatiques (ex. réponse automatique à un nouveau billet)",
          en: "Turn the automatic workflows on or off (e.g. automatic reply to a new ticket)",
        },
      },
      {
        key: "admin.integrations",
        label: { fr: "Gérer les intégrations", en: "Manage integrations" },
        description: {
          fr: "Configurer Microsoft 365, Claude, VoIP.ms, Stripe et le RMM",
          en: "Configure Microsoft 365, Claude, VoIP.ms, Stripe and the RMM",
        },
      },
    ],
  },
  {
    key: "board",
    audience: "client",
    label: { fr: "Babillard", en: "Message board" },
    permissions: [
      { key: "board.view", label: { fr: "Recevoir les messages d'AKAB", en: "Receive AKAB messages" } },
      {
        key: "board.ticket",
        label: { fr: "Poser une question sur un message", en: "Ask a question about a message" },
        description: {
          fr: "Ouvrir un billet de support depuis un message du babillard",
          en: "Open a support ticket from a message board post",
        },
      },
    ],
  },
  // Client portal › Operations
  {
    key: "clientTickets",
    audience: "client",
    label: { fr: "Billets", en: "Tickets" },
    permissions: [
      { key: "clientTickets.view", label: { fr: "Voir ses billets", en: "See one's tickets" }, description: { fr: "Les billets où la personne est le contact", en: "Tickets where the person is the contact" } },
      {
        key: "clientTickets.all",
        label: { fr: "Voir tous les billets de l'entreprise", en: "See all the company's tickets" },
        description: { fr: "Barre de filtres : les billets de tous les usagers de l'entreprise", en: "Filter bar: the tickets of every user of the company" },
      },
      {
        key: "clientTickets.comment",
        label: { fr: "Répondre dans un billet", en: "Reply in a ticket" },
        description: { fr: "Commentaires de suivi, réponses aux questions du technicien", en: "Follow-up comments, answers to the technician's questions" },
      },
      { key: "clientTickets.attach", label: { fr: "Joindre des documents", en: "Attach documents" } },
      {
        key: "clientTickets.edit",
        label: { fr: "Grille de billets : modifier et créer", en: "Ticket grid: edit and create" },
        description: { fr: "Pour une entreprise à interface de billets personnalisée : changer le nom, la priorité et le statut d'un billet directement dans la liste, et en créer", en: "For a company with the custom ticket interface: change a ticket's name, priority and status right in the list, and create tickets" },
      },
      {
        key: "clientTickets.children",
        label: { fr: "Grille de billets : voir les entreprises enfants", en: "Ticket grid: see child companies" },
        description: { fr: "Voir les billets des entreprises enfants de la sienne et en créer pour elles", en: "See the tickets of the company's child companies and create tickets for them" },
      },
      {
        key: "clientTickets.merge",
        label: { fr: "Grille de billets : fusionner des billets", en: "Ticket grid: merge tickets" },
        description: { fr: "Fusionner un billet dans un autre billet ouvert de la même entreprise ou d'une entreprise parente ou enfant", en: "Merge a ticket into another open ticket of the same company or of a parent or child company" },
      },
      {
        key: "clientTickets.delegate",
        label: { fr: "Technicien délégué : gérer les billets de l'entreprise", en: "Delegated technician: manage the company's tickets" },
        description: {
          fr: "Pour une entreprise autogérée : créer, répondre, noter et fermer ses billets, et demander l'aide d'AKAB. Ne saisit jamais de temps ni de frais",
          en: "For a self-managed company: create, reply, note and close its tickets, and ask AKAB for help. Never logs time or charges",
        },
      },
      {
        key: "clientTickets.escalate",
        label: { fr: "Demander une escalade de priorité", en: "Ask for a priority escalation" },
        description: { fr: "L'équipe AKAB reçoit la demande et décide", en: "The AKAB team receives the request and decides" },
      },
    ],
  },
  {
    key: "clientDevices",
    audience: "client",
    label: { fr: "Appareils", en: "Devices" },
    permissions: [{ key: "clientDevices.view", label: { fr: "Voir les appareils de l'entreprise", en: "See the company's devices" } }],
  },
  {
    key: "clientDocs",
    audience: "client",
    label: { fr: "Documentation", en: "Documentation" },
    permissions: [{ key: "clientDocs.view", label: { fr: "Voir la documentation de l'entreprise", en: "See the company's documentation" } }],
  },
  // Client portal › Accounting
  {
    key: "clientInvoices",
    audience: "client",
    label: { fr: "Factures", en: "Invoices" },
    permissions: [{ key: "clientInvoices.view", label: { fr: "Voir les factures de l'entreprise", en: "See the company's invoices" } }],
  },
  {
    key: "clientVault",
    audience: "client",
    label: { fr: "Coffre-fort (Vault)", en: "Vault" },
    permissions: [{ key: "clientVault.use", label: { fr: "Ouvrir le coffre-fort", en: "Open the vault" }, description: { fr: "Afficher vault.akab.ca dans le portail ; la personne s'y connecte avec son propre compte Vault", en: "Show vault.akab.ca inside the portal; the person signs in with their own Vault account" } }],
  },
  {
    key: "clientContracts",
    audience: "client",
    label: { fr: "Contrats", en: "Contracts" },
    permissions: [
      { key: "clientContracts.view", label: { fr: "Voir les contrats de l'entreprise", en: "See the company's contracts" } },
      {
        key: "clientContracts.autopay",
        label: { fr: "Gérer le paiement automatique par carte", en: "Manage automatic card payment" },
        description: { fr: "Activer, remplacer la carte ou retirer le paiement automatique des contrats", en: "Turn on, replace the card or turn off the contracts' automatic payment" },
      },
    ],
  },
  {
    key: "clientIntegrations",
    audience: "client",
    label: { fr: "Intégrations", en: "Integrations" },
    permissions: [
      { key: "clientIntegrations.view", label: { fr: "Voir les intégrations de l'entreprise", en: "See the company's integrations" }, description: { fr: "Les intégrations rendues disponibles à l'entreprise (Google, Monday…) et ce qu'elles affichent", en: "The integrations made available to the company (Google, Monday…) and what they show" } },
      { key: "clientIntegrations.manage", label: { fr: "Brancher et gérer les intégrations", en: "Connect and manage integrations" }, description: { fr: "Entrer les identifiants de l'entreprise, tester, activer ou débrancher une intégration", en: "Enter the company's own credentials, test, turn on or disconnect an integration" } },
      { key: "clientIntegrations.monday", label: { fr: "Intégration Monday", en: "Monday integration" }, description: { fr: "Voir et utiliser la carte Monday (avec les droits « Voir » et « Brancher et gérer » ci-dessus)", en: "See and use the Monday card (together with the See and Connect and manage rights above)" } },
      { key: "clientIntegrations.google", label: { fr: "Intégration Google Workspace", en: "Google Workspace integration" }, description: { fr: "Voir et utiliser la carte Google Workspace (avec les droits « Voir » et « Brancher et gérer » ci-dessus)", en: "See and use the Google Workspace card (together with the See and Connect and manage rights above)" } },
      { key: "clientIntegrations.microsoft365", label: { fr: "Intégration Microsoft 365", en: "Microsoft 365 integration" }, description: { fr: "Voir et utiliser la carte Microsoft 365 (avec les droits « Voir » et « Brancher et gérer » ci-dessus)", en: "See and use the Microsoft 365 card (together with the See and Connect and manage rights above)" } },
      { key: "clientIntegrations.cloudflare", label: { fr: "Intégration Cloudflare", en: "Cloudflare integration" }, description: { fr: "Voir et utiliser la carte Cloudflare (avec les droits « Voir » et « Brancher et gérer » ci-dessus)", en: "See and use the Cloudflare card (together with the See and Connect and manage rights above)" } },
      { key: "clientIntegrations.godaddy", label: { fr: "Intégration GoDaddy", en: "GoDaddy integration" }, description: { fr: "Voir et utiliser la carte GoDaddy (avec les droits « Voir » et « Brancher et gérer » ci-dessus)", en: "See and use the GoDaddy card (together with the See and Connect and manage rights above)" } },
      { key: "clientIntegrations.namecheap", label: { fr: "Intégration Namecheap", en: "Namecheap integration" }, description: { fr: "Voir et utiliser la carte Namecheap (avec les droits « Voir » et « Brancher et gérer » ci-dessus)", en: "See and use the Namecheap card (together with the See and Connect and manage rights above)" } },
    ],
  },
  // Client portal › Google Workspace: every right is granular and given by hand (never in the default group)
  {
    key: "clientGoogle",
    audience: "client",
    label: { fr: "Google Workspace", en: "Google Workspace" },
    permissions: [
      { key: "clientGoogle.view", label: { fr: "Voir Google Workspace", en: "See Google Workspace" }, description: { fr: "Voir la section, la liste des utilisateurs et des groupes (lecture seule)", en: "See the section, the user and group lists (read only)" } },
      { key: "clientGoogle.licenses", label: { fr: "Voir les licences", en: "See licenses" }, description: { fr: "Voir combien de licences sont attribuées par produit", en: "See how many licenses are assigned per product" } },
      { key: "clientGoogle.manageUsers", label: { fr: "Gérer les utilisateurs", en: "Manage users" }, description: { fr: "Créer un utilisateur, modifier ses informations, réinitialiser le mot de passe, la sécurité (déconnexion, double authentification), suspendre ou réactiver un compte", en: "Create a user, edit their information, reset the password, security (sign-out, two-step verification), suspend or reactivate an account" } },
      { key: "clientGoogle.manageGroups", label: { fr: "Gérer les groupes et listes de distribution", en: "Manage groups and distribution lists" }, description: { fr: "Créer ou supprimer un groupe, ajouter ou retirer des membres", en: "Create or delete a group, add or remove members" } },
      { key: "clientGoogle.drive", label: { fr: "Voir les disques partagés", en: "See shared drives" }, description: { fr: "Voir les disques partagés Google Drive de l'organisation", en: "See the organization's shared Google Drives" } },
      { key: "clientGoogle.manageDrives", label: { fr: "Gérer les disques partagés", en: "Manage shared drives" }, description: { fr: "Créer un disque partagé, le renommer, ajouter ou retirer des membres et changer leur accès", en: "Create a shared drive, rename it, add or remove members and change their access" } },
    ],
  },
  // Client portal › Gestion O365: every right is granular and given by hand (never in the default group)
  {
    key: "clientO365",
    audience: "client",
    label: { fr: "Gestion O365", en: "Microsoft 365 management" },
    permissions: [
      { key: "clientO365.view", label: { fr: "Voir les utilisateurs Microsoft 365", en: "See Microsoft 365 users" }, description: { fr: "Voir la section et la liste des utilisateurs actifs avec licence (lecture seule)", en: "See the section and the list of active licensed users (read only)" } },
      { key: "clientO365.licenses", label: { fr: "Voir les licences (abonnements)", en: "See licenses (subscriptions)" }, description: { fr: "Voir les abonnements payants : achetées, attribuées, disponibles (sans les licences gratuites)", en: "See the paid subscriptions: purchased, assigned, available (free licenses left out)" } },
      { key: "clientO365.manageUsers", label: { fr: "Créer des utilisateurs", en: "Create users" }, description: { fr: "Créer un utilisateur Microsoft 365 avec un mot de passe temporaire", en: "Create a Microsoft 365 user with a temporary password" } },
      { key: "clientO365.deleteUsers", label: { fr: "Supprimer des utilisateurs", en: "Delete users" }, description: { fr: "Supprimer un utilisateur Microsoft 365 (récupérable 30 jours dans Microsoft)", en: "Delete a Microsoft 365 user (recoverable for 30 days in Microsoft)" } },
      { key: "clientO365.resetPasswords", label: { fr: "Réinitialiser les mots de passe", en: "Reset passwords" }, description: { fr: "Donner un nouveau mot de passe temporaire à un utilisateur Microsoft 365 (changé à sa prochaine connexion)", en: "Give a Microsoft 365 user a new temporary password (changed at next sign-in)" } },
      { key: "clientO365.resetMfa", label: { fr: "Réinitialiser l'authentification multifacteur", en: "Reset multifactor authentication" }, description: { fr: "Retirer les méthodes de seconde étape d'un utilisateur pour qu'il les enregistre de nouveau, et le déconnecter", en: "Remove a user's second-step methods so they register again, and sign them out" } },
      { key: "clientO365.manageLicenses", label: { fr: "Attribuer et retirer des licences", en: "Assign and remove licenses" }, description: { fr: "Donner une licence à un utilisateur ou la lui retirer (aussi à la création d'un utilisateur)", en: "Give a user a license or take it back (also when creating a user)" } },
    ],
  },
  {
    key: "clientQuarantine",
    audience: "client",
    label: { fr: "Quarantaine courriel", en: "Email quarantine" },
    permissions: [
      { key: "clientQuarantine.view", label: { fr: "Voir sa quarantaine courriel", en: "See their email quarantine" }, description: { fr: "Voir les messages que Microsoft 365 a mis en quarantaine à son adresse (lecture seule)", en: "See the messages Microsoft 365 held in quarantine for their address (read only)" } },
      { key: "clientQuarantine.all", label: { fr: "Voir la quarantaine de toute l'entreprise", en: "See the whole company's quarantine" }, description: { fr: "Voir les messages en quarantaine de tous les utilisateurs de l'entreprise, pas seulement les siens", en: "See the quarantined messages of every user in the company, not only their own" } },
      { key: "clientQuarantine.release", label: { fr: "Libérer des messages", en: "Release messages" }, description: { fr: "Libérer un pourriel ou un message en masse ; l'hameçonnage et les logiciels malveillants deviennent une demande à AKAB", en: "Release spam or bulk mail; phishing and malware become a request to AKAB" } },
    ],
  },
  {
    key: "clientProjects",
    audience: "client",
    label: { fr: "Projets", en: "Projects" },
    permissions: [
      { key: "clientProjects.view", label: { fr: "Voir les projets de l'entreprise", en: "See the company's projects" }, description: { fr: "L'avancement et les notes publiques des projets menés pour l'entreprise", en: "Progress and public notes of the projects run for the company" } },
      { key: "clientProjects.comment", label: { fr: "Écrire des notes publiques sur un projet", en: "Write public notes on a project" } },
    ],
  },
  {
    key: "clientQuotes",
    audience: "client",
    label: { fr: "Soumissions", en: "Quotes" },
    permissions: [{ key: "clientQuotes.view", label: { fr: "Voir les soumissions de l'entreprise", en: "See the company's quotes" } }],
  },
  // Client portal › Admin settings (name menu, not the sidebar)
  {
    key: "clientAdmin",
    audience: "client",
    label: { fr: "Paramètres admin", en: "Admin settings" },
    permissions: [
      { key: "clientAdmin.company", label: { fr: "Voir les informations de l'entreprise", en: "See the company information" } },
      { key: "clientAdmin.users", label: { fr: "Voir la liste des usagers de l'entreprise", en: "See the company's user list" } },
      { key: "clientAdmin.manageUsers", label: { fr: "Gérer les usagers et en ajouter", en: "Manage users and add new ones" }, description: { fr: "Ajouter un usager au portail de l'entreprise (avec le groupe par défaut), modifier ses coordonnées, le désactiver ou le réactiver", en: "Add a user to the company's portal (with the default group), edit their details, turn them off or on" } },
    ],
  },
] as const satisfies readonly ModuleDef[];

export type PermissionKey = (typeof MODULES)[number]["permissions"][number]["key"];
export type ModuleKey = (typeof MODULES)[number]["key"];

/**
 * How rights are shown in Roles and access: the sidebar's sections, each
 * with its pages (modules). A whole section can be given at once, or page by
 * page, or right by right. Every module appears exactly once (tested).
 */
export const ACCESS_LAYOUT: { key: string; audience: Audience; label: Localized; modules: ModuleKey[] }[] = [
  { key: "team", audience: "staff", label: { fr: "Équipe", en: "Team" }, modules: ["dashboard", "meetings", "breakroom", "tv"] },
  { key: "tools", audience: "staff", label: { fr: "Utilitaires", en: "Utilities" }, modules: ["outlook", "timesheets", "chat", "sops", "kb", "assistant"] },
  { key: "ittools", audience: "staff", label: { fr: "Consoles TI", en: "IT consoles" }, modules: ["itdr", "hexapulse", "unifi", "uniview", "inky", "vault"] },
  { key: "ai", audience: "staff", label: { fr: "IA", en: "AI" }, modules: ["graphify"] },
  { key: "command", audience: "staff", label: { fr: "Centre de commande", en: "Command center" }, modules: ["messages", "tickets", "pipeline", "projects", "proj", "sms", "phone", "fleet"] },
  { key: "management", audience: "staff", label: { fr: "Gestion", en: "Management" }, modules: ["crm", "clientview", "store", "orders", "services", "reports", "hr", "processMap"] },
  { key: "sales", audience: "staff", label: { fr: "Vente", en: "Sales" }, modules: ["opps", "opportunities", "quotes"] },
  { key: "marketing", audience: "staff", label: { fr: "Marketing", en: "Marketing" }, modules: ["newsletter"] },
  { key: "accounting", audience: "staff", label: { fr: "Comptabilité", en: "Accounting" }, modules: ["accounting"] },
  { key: "admin", audience: "staff", label: { fr: "Paramètres admin", en: "Admin settings" }, modules: ["admin"] },
  { key: "clientBoard", audience: "client", label: { fr: "Babillard", en: "Message board" }, modules: ["board"] },
  { key: "clientOperations", audience: "client", label: { fr: "Opérations", en: "Operations" }, modules: ["clientTickets", "clientProjects", "clientDevices", "clientDocs", "clientVault", "clientGoogle", "clientO365", "clientQuarantine"] },
  { key: "clientAccounting", audience: "client", label: { fr: "Comptabilité", en: "Accounting" }, modules: ["clientInvoices", "clientContracts", "clientQuotes"] },
  { key: "clientSettings", audience: "client", label: { fr: "Paramètres admin", en: "Admin settings" }, modules: ["clientAdmin", "clientIntegrations"] },
];

export const ALL_PERMISSIONS: readonly PermissionKey[] = MODULES.flatMap((m) =>
  m.permissions.map((p) => p.key as PermissionKey),
);

export function permissionsFor(audience: Audience): PermissionKey[] {
  return MODULES.filter((m) => m.audience === audience).flatMap((m) =>
    m.permissions.map((p) => p.key as PermissionKey),
  );
}

export function isPermissionKey(v: unknown): v is PermissionKey {
  return typeof v === "string" && (ALL_PERMISSIONS as readonly string[]).includes(v);
}

export const ADMIN_PERMISSIONS = ["admin.staff", "admin.clients", "admin.billing", "admin.roles", "admin.integrations", "admin.email", "admin.o365", "admin.workflows", "admin.queues", "admin.classes", "admin.tickets"] as const satisfies readonly PermissionKey[];

/** The master administrator role: every right, locked; only its holders give it or act on its holders. */
export const MASTER_ROLE = "administrator";

/**
 * Rights kept for master administrators: whoever holds them can take over
 * the portal (roles and rights, secrets of the integrations and mail server,
 * anyone's mailbox or calendar).
 */
export const MASTER_ONLY: readonly PermissionKey[] = ["admin.roles", "admin.integrations", "admin.email", "admin.o365", "outlook.anyMailbox", "admin.staff", "admin.clients", "clientview.use", "itdr.manage", "fleet.view", "fleet.manage", "processMap.view", "processMap.edit"];

/** Predefined roles, created on first start. System roles cannot be deleted. */
export const SYSTEM_ROLES: Array<{
  slug: string;
  audience: Audience;
  name: Localized;
  description: Localized;
  permissions: PermissionKey[];
  locked: boolean;
}> = [
  {
    slug: MASTER_ROLE,
    audience: "staff",
    name: { fr: "Administrateur principal", en: "Master administrator" },
    description: { fr: "Tous les droits, sans exception : rôles, intégrations, connexions Microsoft 365", en: "Every right, no exception: roles, integrations, Microsoft 365 connections" },
    permissions: permissionsFor("staff"),
    locked: true,
  },
  {
    slug: "global-admin",
    audience: "staff",
    name: { fr: "Administrateur global", en: "Global administrator" },
    description: {
      fr: "Gère les techniciens, les clients et leurs usagers, et tout le travail ; pas les rôles, les intégrations ni les calendriers des autres",
      en: "Manages technicians, clients and their users, and all the work; not roles, integrations or other people's calendars",
    },
    permissions: permissionsFor("staff").filter((p) => !MASTER_ONLY.includes(p)),
    locked: false,
  },
  {
    slug: "technician",
    audience: "staff",
    name: { fr: "Technicien", en: "Technician" },
    description: { fr: "Gère ses billets et ses clients", en: "Manages their tickets and clients" },
    permissions: [
      "dashboard.view",
      "tv.view",
      "itdr.view",
      "hexapulse.view",
      "unifi.view",
      "uniview.view",
      "inky.view",
      "inky.release",
      "graphify.view",
      "phone.use",
      "vault.use",
      "tickets.view",
      "tickets.edit",
      "tickets.selfManaged",
      "tickets.planSelf",
      "assistant.use",
      "crm.view",
      "timesheets.use",
      "pipeline.view",
      "pipeline.edit",
      "proj.view",
      "proj.edit",
      "breakroom.use",
      "sms.view",
      "outlook.view",
      "outlook.send",
      "chat.use",
      "sops.view",
      "sops.edit",
      "kb.view",
      "kb.edit",
      "messages.view",
      "messages.post",
      "messages.pin",
      "messages.email",
      "opps.view",
      "opps.create",
      "orders.view",
      "orders.edit",
    ],
    locked: false,
  },
  {
    slug: "viewer",
    audience: "staff",
    name: { fr: "Lecture seule", en: "Read only" },
    description: { fr: "Consultation sans modification", en: "View without changes" },
    permissions: ["dashboard.view", "messages.view"],
    locked: false,
  },
  {
    slug: "client-admin",
    audience: "client",
    name: { fr: "Administrateur client", en: "Client administrator" },
    description: { fr: "Responsable chez le client : tout le portail client", en: "Person in charge at the client: the whole client portal" },
    permissions: permissionsFor("client").filter((k) => k !== "clientTickets.delegate" && !k.startsWith("clientProjects.")),
    locked: false,
  },
  {
    slug: "client-accounting",
    audience: "client",
    name: { fr: "Comptabilité client", en: "Client accounting" },
    description: { fr: "Babillard, factures et soumissions", en: "Message board, invoices and quotes" },
    // the main and billing contacts get this role: their company's invoices, contracts and every ticket of the company
    permissions: ["board.view", "board.ticket", "clientTickets.view", "clientTickets.all", "clientTickets.comment", "clientTickets.attach", "clientTickets.escalate", "clientInvoices.view", "clientContracts.view", "clientContracts.autopay", "clientQuotes.view", "clientVault.use"],
    locked: false,
  },
  {
    slug: "client-tickets-admin",
    audience: "client",
    name: { fr: "Admin des billets client", en: "Client tickets admin" },
    description: {
      fr: "Babillard et tous les billets de l'entreprise (filtres par usager), sans les paramètres admin du portail",
      en: "Message board and every ticket of the company (filters by user), without the portal's admin settings",
    },
    permissions: ["board.view", "board.ticket", "clientTickets.view", "clientTickets.all", "clientTickets.comment", "clientTickets.attach", "clientTickets.escalate", "clientVault.use"],
    locked: false,
  },
  {
    slug: "client-delegate",
    audience: "client",
    name: { fr: "Technicien délégué", en: "Delegated technician" },
    description: { fr: "Gère les billets de l'entreprise (entreprise autogérée) : créer, répondre, noter, fermer, demander l'aide d'AKAB", en: "Manages the company's tickets (self-managed company): create, reply, note, close, ask AKAB for help" },
    permissions: ["board.view", "clientTickets.view", "clientTickets.all", "clientTickets.comment", "clientTickets.attach", "clientTickets.delegate", "clientTickets.edit", "clientTickets.children", "clientTickets.merge", "clientVault.use", "clientO365.view", "clientO365.licenses", "clientO365.manageUsers", "clientO365.deleteUsers", "clientO365.manageLicenses", "clientO365.resetPasswords", "clientO365.resetMfa"],
    locked: false,
  },
  {
    slug: "client-tech",
    audience: "client",
    name: { fr: "Technique client", en: "Client technical" },
    description: { fr: "Babillard, billets, appareils et documentation", en: "Message board, tickets, devices and documentation" },
    permissions: ["board.view", "board.ticket", "clientTickets.view", "clientTickets.comment", "clientTickets.attach", "clientTickets.escalate", "clientTickets.all", "clientDevices.view", "clientDocs.view", "clientVault.use"],
    locked: false,
  },
  {
    slug: "client-config",
    audience: "client",
    name: { fr: "Configuration admin", en: "Admin configuration" },
    description: { fr: "Paramètres admin du portail : informations de l'entreprise et liste des usagers", en: "Portal admin settings: company information and user list" },
    permissions: ["board.view", "board.ticket", "clientTickets.view", "clientTickets.comment", "clientTickets.attach", "clientTickets.escalate", "clientAdmin.company", "clientAdmin.users", "clientVault.use"],
    locked: false,
  },
  {
    slug: "client-user",
    audience: "client",
    name: { fr: "Usager client", en: "Client user" },
    description: { fr: "Employé du client : le babillard et ses billets", en: "Client employee: the message board and their tickets" },
    permissions: ["board.view", "board.ticket", "clientTickets.view", "clientTickets.comment", "clientTickets.attach", "clientTickets.escalate", "clientVault.use"],
    locked: false,
  },
];

export type Override = { key: PermissionKey; effect: "allow" | "deny" };

/** Role rights + direct grants − direct denials, limited to the user's audience. */
export function effectivePermissions(
  audience: Audience,
  rolePermissions: readonly string[],
  overrides: readonly Override[],
): PermissionKey[] {
  const allowed = new Set(permissionsFor(audience));
  const out = new Set<PermissionKey>();
  for (const p of rolePermissions) if (isPermissionKey(p) && allowed.has(p)) out.add(p);
  for (const o of overrides) {
    if (!allowed.has(o.key)) continue;
    if (o.effect === "allow") out.add(o.key);
    else out.delete(o.key);
  }
  return [...out].sort();
}

export function isAdmin(perms: readonly string[]): boolean {
  return ADMIN_PERMISSIONS.some((p) => perms.includes(p));
}
