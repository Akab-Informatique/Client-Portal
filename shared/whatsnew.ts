/**
 * "What's new": one entry per revision put on the server, newest first. The first entry is the latest: it opens by itself at
 * sign-in for whoever has not read it, then never again until a newer one is added here. ADD AN ENTRY WITH EACH PUSH
 * (an id that was already used is never reused: it is what a person's "read" mark points at).
 */
export type WhatsNewSection = { fr: string; en: string; items: { fr: string; en: string }[] };
export type WhatsNewEntry = { id: string; date: string; sections: WhatsNewSection[] };

export const WHATS_NEW: WhatsNewEntry[] = [
  {
    id: "2027-01-01.hexalink-installer-menu",
    date: "2027-01-01",
    sections: [{ fr: "HexaLink AI", en: "HexaLink AI", items: [
      { fr: "Le script d'installation demande maintenant où créer le coffre Obsidian (il n'est plus obligatoirement sur C:\\), ou utilise un coffre existant.", en: "The setup script now asks where to create the Obsidian vault (it no longer has to be on C:\\)." },
      { fr: "Au démarrage, un menu : effacer l'ancienne configuration, faire l'installation ou quitter. L'effacement montre ce qui est présent, confirme le coffre et chaque programme à part, puis vérifie ce qui reste. Télécharge le script de nouveau.", en: "On start, a menu: clear the old configuration, set up, or quit. Clearing shows what is there, confirms the vault and each program separately, then checks what is left. Download the script again." },
    ] }],
  },
  {
    id: "2026-12-28.workday-shifts",
    date: "2026-12-28",
    sections: [{ fr: "Feuille de temps", en: "Timesheet", items: [
      { fr: "On peut entrer plusieurs plages de travail dans la même journée, par exemple 8 h à 12 h puis 12 h 30 à 14 h. La pause entre deux plages compte comme dîner. Le bouton « Ajouter et entrer une autre plage » garde la fenêtre ouverte.", en: "You can enter several stretches of work in the same day, for example 8:00 to 12:00 then 12:30 to 14:00. The break between two stretches counts as lunch. The “Add and enter another stretch” button keeps the window open." },
    ] }],
  },
  {
    id: "2026-12-28.bank-all-hours",
    date: "2026-12-28",
    sections: [{ fr: "Banque d'heures", en: "Hours bank", items: [
      { fr: "Dans le dossier RH, on peut cocher « Banquer toutes ses heures » pour une personne qu'on ne paie pas pour l'instant : chaque journée de travail va au complet dans sa banque d'heures, même sans taux horaire.", en: "In the HR file, you can turn on “Bank all their hours” for someone not paid for now: every work day goes into their hours bank in full, even with no hourly rate." },
      { fr: "La banque est maintenant comptée en heures (avec sa valeur en $ quand il y a un taux), on peut ajouter ou retirer des heures à la main pour une semaine, et « Compte par semaine » montre le solde.", en: "The bank is now counted in hours (with its value in $ when there is a rate), hours can be added or removed by hand for a week, and “Account by week” shows the balance." },
    ] }],
  },
  {
    id: "2026-12-28.projects-hidden",
    date: "2026-12-28",
    sections: [{ fr: "Opérations", en: "Operations", items: [
      { fr: "Les projets sont devenus des billets longue durée : l'onglet « Projets » et les boutons « Projets » de la page Billets ne s'affichent plus. Cherchez l'ancien numéro (P-1006, par exemple) pour trouver le billet.", en: "Projects are now long-term tickets: the “Projects” tab and the “Projects” buttons on the Tickets page no longer show. Search the old number (P-1006, for example) to find the ticket." },
    ] }],
  },
  {
    id: "2026-12-22.bill-ahead",
    date: "2026-12-22",
    sections: [{ fr: "Facturer d'avance", en: "Bill ahead", items: [
      { fr: "On peut facturer un mois à venir tout de suite (janvier en décembre). Le bouton « Facturer d'avance » est dans l'onglet Contrats du client, dans Éléments à facturer et dans Approbation. On choisit le mois et les contrats, puis on fait la facture comme d'habitude. Le mois ne sortira pas une deuxième fois.", en: "You can invoice a coming month right away (January in December). The “Bill ahead” button is on the client's Contracts tab, in Items to invoice and in Approvals. Pick the month and the contracts, then make the invoice as usual. The month will not come out a second time." },
      { fr: "Attention : un contrat payé par carte est débité dès que ses lignes sont approuvées. Une banque d'heures qui se remplit ne peut pas être facturée d'avance.", en: "Careful: a contract paid by card is charged as soon as its lines are approved. An hours bank that tops up cannot be billed ahead." },
    ] }],
  },
  {
    id: "2026-12-18.time-entry-edit-delete",
    date: "2026-12-18",
    sections: [{ fr: "Temps sur un billet", en: "Ticket time", items: [
      { fr: "Le technicien qui a fait une entrée de temps peut la supprimer tant qu'elle n'est pas facturée (approuvée ou sur une facture). Le temps disparaît aussi de sa feuille de temps et le travail à facturer en attente est retiré.", en: "The technician who made a time entry can delete it as long as it is not billed (approved or on an invoice). It also leaves their timesheet and the work to bill still waiting is removed." },
      { fr: "En modifiant une entrée de temps, on peut maintenant changer tous les réglages : contrat, type de travail, jour travaillé, heures, heures facturées, facturable, notes, et le choix de la banque d'heures si elle est dépassée.", en: "When changing a time entry you can now change every setting: contract, type of work, day worked, hours, billed hours, billable, notes, and the hours-bank choice when it is exceeded." },
    ] }],
  },
  {
    id: "2026-12-18.bank-contract-button",
    date: "2026-12-18",
    sections: [{ fr: "Contrats", en: "Contracts", items: [
      { fr: "Les boutons « Banque d'heures » (onglet Contrats du client, billet, Éléments à facturer) ouvrent la création d'un contrat de type Banque d'heures (heures par mois, prix de l'heure, report des heures non utilisées). Les banques prépayées déjà vendues continuent de fonctionner et de se facturer.", en: "The “Hours bank” buttons (client Contracts tab, ticket, Items to invoice) open the creation of a Hours bank contract (hours per month, price per hour, what happens to unused hours). Prepaid banks already sold keep working and billing." },
    ] }],
  },
  {
    id: "2026-12-18.compact-list-clean",
    date: "2026-12-18",
    sections: [{ fr: "Billets", en: "Tickets", items: [
      { fr: "Liste compacte des billets (Ma journée et vue Compact) : les longs titres sont coupés avec « … » dans leur colonne et ne chevauchent plus le client ni la priorité.", en: "Compact ticket list (My day and the Compact view): long titles are cut with “…” inside their column and no longer overlap the client or priority." },
    ] }],
  },
  {
    id: "2026-12-16.escalation-form",
    date: "2026-12-16",
    sections: [{ fr: "Escalade à AKAB (Icodev et ses filiales)", en: "Escalation to AKAB (Icodev and its companies)", items: [
      { fr: "« Escalader » ouvre maintenant un formulaire : le problème (obligatoire), la priorité, et le courriel et le téléphone de la personne à joindre. AKAB reçoit le billet marqué « Demande attention », avec ces informations dans une note et un récapitulatif de ce qui a été fait (visible seulement par nous).", en: "« Escalate » now opens a form: the problem (required), the priority, and the email and phone of the person to reach. AKAB gets the ticket marked « Needs attention », with that information in a note and a recap of what was done (visible to us only)." },
      { fr: "Tant que le billet est escaladé, le client voit seulement « Escaladé à AKAB » comme statut et ne peut plus changer le statut ni la priorité que nous voyons.", en: "While the ticket is escalated, the client only sees « Escalated to AKAB » as its status and can no longer change the status or priority we see." },
    ] }],
  },
  {
    id: "2026-12-16.rich-notes",
    date: "2026-12-16",
    sections: [{ fr: "Billets", en: "Tickets", items: [
      { fr: "Réponses et notes de billet en texte enrichi : police, taille, gras, italique, souligné, couleur (palette ou couleur libre), listes à puces ou numérotées, lien. Un courriel au client garde la mise en forme; le portail client voit le texte simple.", en: "Ticket replies and notes in rich text: font, size, bold, italic, underline, color (palette or any color), bullet or numbered lists, link. An email to the client keeps the formatting; the client portal sees the plain text." },
    ] }],
  },
  {
    id: "2026-12-16.o365-board",
    date: "2026-12-16",
    sections: [{ fr: "Gestion O365", en: "Gestion O365", items: [
      { fr: "Liste des utilisateurs : colonnes nommées (Utilisateur, Licence, Échéance, Compte créé le, Actions). La date affichée est la création du compte, pas la dernière connexion.", en: "Users list: named columns (User, License, Expiry, Account created, Actions). The date shown is when the account was created, not the last sign-in." },
      { fr: "Onglet Licences : un tableau de cartes (utilisés / disponibles, état, renouvellement ou fin). Un clic montre qui a la licence : on peut la retirer à quelqu'un, la donner à un utilisateur ou créer un utilisateur avec cette licence.", en: "Licenses tab: a board of cards (used / available, status, renewal or end). Click one to see who holds it: remove it from someone, give it to a user, or create a user with that license." },
    ] }],
  },
  {
    id: "2026-12-16.o365-resets",
    date: "2026-12-16",
    sections: [{ fr: "Portail client (Icodev et ses filiales)", en: "Client portal (Icodev and its companies)", items: [
      { fr: "Gestion O365 : réinitialiser le mot de passe (nouveau mot de passe temporaire) ou l'authentification multifacteur d'un utilisateur, avec deux nouveaux droits. Le technicien délégué peut aussi créer et supprimer des utilisateurs (une licence doit être disponible pour en attribuer une).", en: "Gestion O365: reset a user's password (new temporary password) or multifactor authentication, with two new rights. The delegated technician can also create and delete users (a license must be left to assign one)." },
      { fr: "Gestion O365 : les licences montrent leur date de renouvellement ou de fin (liste des utilisateurs et onglet Licences). Un clic sur une licence montre ses abonnements et qui l'a; un clic sur un utilisateur ouvre sa fiche (modifier, licences, mot de passe, MFA, supprimer). Microsoft ne dit pas si un abonnement se renouvelle automatiquement : la date est la prochaine échéance.", en: "Gestion O365: licenses show their renewal or end date (users list and Licenses tab). Click a license for its subscriptions and who holds it; click a user to open their record (edit, licenses, password, MFA, delete). Microsoft does not say whether a subscription renews by itself: the date is the next lifecycle event." },
      { fr: "Billets : le client peut « Envoyer une note à AKAB » dans un billet. Si le billet n'est pas escaladé (jamais, ou renvoyé au client), un avertissement propose de l'escalader avec la note en suivi.", en: "Tickets: the client can « Send a note to AKAB » in a ticket. If the ticket is not escalated (never, or sent back), a warning offers to escalate it with the note as the follow-up." },
    ] }],
  },
  {
    id: "2026-12-16.merge-family",
    date: "2026-12-16",
    sections: [{ fr: "Fusion de billets", en: "Merging tickets", items: [
      { fr: "On peut maintenant fusionner un billet d'une entreprise parente avec celui d'une entreprise enfant (et l'inverse); le travail non encore facturé suit l'entreprise du billet de destination.", en: "A parent company's ticket can now be merged with a child company's (and the other way round); work not yet invoiced follows the destination ticket's company." },
      { fr: "Le client (Icodev et ses filiales) peut fusionner ses billets dans la grille : bouton « Fusionner » dans le billet ouvert (nouveau droit « Grille de billets : fusionner des billets »).", en: "Clients (Icodev and its companies) can merge their tickets in the grid: « Merge » button in the opened ticket (new right « Ticket grid: merge tickets »)." },
    ] }],
  },
  {
    id: "2026-12-16.resend-to-akab",
    date: "2026-12-16",
    sections: [{ fr: "Clients autogérés (Icodev et ses filiales)", en: "Self-managed clients (Icodev and its companies)", items: [
      { fr: "Quand AKAB renvoie un billet au client, le client peut le ré-escalader à AKAB si besoin (le bouton « Escalader » revient, la colonne AKAB se vide).", en: "When AKAB sends a ticket back to the client, the client can escalate it to AKAB again if needed (the « Escalate » button comes back, the AKAB column is cleared)." },
      { fr: "Les billets d'un client autogéré restent absents de nos listes, mais on les voit tous dans la fiche du client › onglet Billets (avec « Chez le client » / « Chez AKAB »), pour les techniciens qui ont le droit « clients autogérés ».", en: "A self-managed client's tickets stay out of our lists, but we see them all in the client page › Tickets tab (marked « With the client » / « With AKAB »), for technicians with the self-managed clients right." },
    ] }],
  },
  {
    id: "2026-12-15.voicemail-tickets",
    date: "2026-12-15",
    sections: [{ fr: "Boîte support@", en: "support@ mailbox", items: [
      { fr: "Courriel « Billet reçu » : la phrase « Pour toute question, mentionnez le numéro … » est retirée du modèle par défaut (un modèle modifié à la main la garde : « Rétablir » prend le nouveau texte).", en: "« Ticket received » email: the sentence « For any question, mention number … » is removed from the default template (a template edited by hand keeps it: « Restore » takes the new text)." },
      { fr: "Un avis de message vocal du système téléphonique (même envoyé d'une adresse « noreply ») ouvre maintenant un billet « Message vocal — 450-760-2855 », pour le contact qui a ce numéro, sinon l'entreprise dont c'est la ligne principale, sinon AKAB (à corriger). Le fichier audio est joint au billet.", en: "A voicemail notice from the phone system (even sent from a « noreply » address) now opens a ticket « Message vocal — 450-760-2855 », for the contact with that number, else the company whose main line it is, else AKAB (to correct). The audio file is attached to the ticket." },
    ] }],
  },
  {
    id: "2026-12-14.client-email-templates",
    date: "2026-12-14",
    sections: [{ fr: "Courriels aux contacts d'un client", en: "Emails to a client's contacts", items: [
      { fr: "Fiche client › Info › Courriels aux contacts : une entreprise peut avoir ses propres modèles (« Modèles personnalisés »), modifiés avec le même éditeur qu'Admin › Courriels. Ses entreprises enfants les suivent, sauf si elles en ont un à elles ou choisissent les modèles généraux.", en: "Client page › Info › Emails to contacts: a company can have its own templates (« Custom templates »), edited with the same editor as Admin › Email. Its child companies follow them, unless they have their own or choose the general templates." },
      { fr: "Même carte : l'accusé de réception d'un nouveau billet peut être désactivé pour une entreprise (et ses enfants), par exemple un client qui a son propre service TI.", en: "Same card: the new-ticket acknowledgement can be turned off for a company (and its children), for example a client with its own IT team." },
    ] }],
  },
  {
    id: "2026-12-14.client-grid-ticket",
    date: "2026-12-14",
    sections: [{ fr: "Billet ouvert (Icodev et ses filiales)", en: "Opened ticket (Icodev and its companies)", items: [
      { fr: "Un minuteur part à l'ouverture du billet (pause, remise à zéro); son temps va avec la réponse, comme note seulement (jamais facturé par AKAB).", en: "A timer starts when the ticket opens (pause, reset); its time goes with the reply, as a note only (never billed by AKAB)." },
      { fr: "Une réponse peut partir par courriel au demandeur et à d'autres personnes (contacts de l'entreprise en un clic, ou une adresse tapée), avec des fichiers joints; la réponse du client revient dans le billet.", en: "A reply can be emailed to the requester and other people (company contacts in one click, or a typed address), with files attached; the client's answer comes back on the ticket." },
      { fr: "Bouton « Escalader à AKAB » dans le billet. Pour une entreprise en autogestion, AKAB ne voit le billet qu'une fois escaladé (ou en le cherchant exprès).", en: "« Escalate to AKAB » button in the ticket. For a self-managed company, AKAB only sees the ticket once escalated (or by looking for it on purpose)." },
      { fr: "Onglet Pièces jointes : voir, télécharger et ajouter des fichiers (les fichiers internes d'AKAB n'y sont jamais).", en: "Attachments tab: see, download and add files (AKAB's internal files never show there)." },
    ] }],
  },
  {
    id: "2026-12-14.client-grid-overlay",
    date: "2026-12-14",
    sections: [{ fr: "Billets du portail client (Icodev et ses filiales)", en: "Client portal tickets (Icodev and its companies)", items: [
      { fr: "La liste montre le N°, le nom, l'entreprise, la source (Monday ou Portail), le demandeur, la priorité, le statut et la synchro.", en: "The list shows the number, name, company, source (Monday or Portal), requester, priority, status and sync." },
      { fr: "Un clic sur un billet l'ouvre en grand par-dessus la liste (description, conversation, réponse, priorité et statut); Échap ou la croix le ferme. Le crayon renomme un billet.", en: "Clicking a ticket opens it large over the list (description, conversation, reply, priority and status); Escape or the cross closes it. The pencil renames a ticket." },
      { fr: "« Escalader » devient une bouée : demander l'aide d'AKAB, dans la liste et dans le billet; dorée quand AKAB s'en occupe.", en: "« Escalate » is now a lifebuoy: ask AKAB for help, in the list and inside the ticket; gold when AKAB is on it." },
      { fr: "Un billet Monday prend comme contact la personne qui a fait la demande (le contact de l'entreprise avec ce courriel).", en: "A Monday ticket takes the person who asked as its contact (the company contact with that email)." },
    ] }],
  },
  {
    id: "2026-12-14.monday-company",
    date: "2026-12-14",
    sections: [{ fr: "Monday → portail", en: "Monday → portal", items: [
      { fr: "Un billet Monday va à la bonne entreprise : celle nommée sur l'élément, sinon celle du domaine courriel de la personne qui demande (@icodev.co = Corporation Icodev, @loca6.com = Gestion immobilières Locas6, @deva6.com = Développement Deva6, ou l'entreprise dont les contacts utilisent ce domaine), sinon la maison mère.", en: "A Monday ticket goes to the right company: the one named on the item, else the one of the requester's email domain (@icodev.co = Corporation Icodev, @loca6.com = Locas6, @deva6.com = Deva6, or the company whose contacts use that domain), else the parent." },
      { fr: "Un billet déjà créé et resté sur la maison mère est déplacé une fois vers la bonne entreprise; un billet qu'un technicien a mis sur une filiale n'est jamais touché.", en: "A ticket already made and left on the parent is moved once to the right company; a ticket a technician put on a child company is never touched." },
    ] }],
  },
  {
    id: "2026-12-14.monday-priority",
    date: "2026-12-14",
    sections: [{ fr: "Monday → portail", en: "Monday → portal", items: [
      { fr: "Correction : les éléments Monday échouaient avec « invalid_value » et aucun billet n'arrivait, parce que la priorité était envoyée sous un nom (« medium ») que la liste des priorités du portail ne garde pas. La synchro prend maintenant la priorité du portail du même genre (critique, haute, moyenne, basse).", en: "Fix: Monday items failed with « invalid_value » and no ticket came in, because the priority was sent under a name (« medium ») the portal's priority list does not keep. The sync now uses the portal priority of the same kind (critical, high, medium, low)." },
    ] }],
  },
  {
    id: "2026-12-14.grid5",
    date: "2026-12-14",
    sections: [{ fr: "Monday → portail", en: "Monday → portal", items: [
      { fr: "Les éléments Monday encore ouverts viennent toujours dans le portail, même plus vieux que le jour de départ; seuls les éléments fermés plus anciens restent dans Monday (compte affiché sous les compteurs).", en: "Monday items still open always come into the portal, even older than the start day; only older closed items stay on Monday (count shown under the counters)." },
      { fr: "Un billet Monday rangé sous une entreprise enfant inconnue du portail est créé sous la maison mère au lieu d'échouer.", en: "A Monday ticket filed under a child company the portal does not know is created under the parent instead of failing." },
    ] }],
  },
  {
    id: "2026-12-14.grid3",
    date: "2026-12-14",
    sections: [
      {
        fr: "Monday : notes et carte de synchronisation",
        en: "Monday: notes and sync map",
        items: [
          { fr: "Les notes publiques d'un billet lié partent vers Monday comme mises à jour, et les mises à jour de Monday arrivent comme notes publiques (« (Monday) »). Les notes internes ne quittent jamais le portail; ce qui existait avant le lien n'est pas copié.", en: "Public notes on a linked ticket go to Monday as updates, and Monday updates arrive as public notes (« (Monday) »). Internal notes never leave the portal; what existed before the link is not copied." },
          { fr: "Nouveau bouton « Que synchronise-t-on ? » dans la carte Monday : chaque ligne, son sens (deux sens, à la création seulement, jamais) et le nombre de notes transmises.", en: "New « What is synced? » button in the Monday card: every line, its direction (both ways, at creation only, never) and how many notes travelled." },
        ],
      },
    ],
  },
  {
    id: "2026-12-14.grid2",
    date: "2026-12-14",
    sections: [
      {
        fr: "Synchronisation Monday",
        en: "Monday sync",
        items: [{ fr: "Quand des éléments Monday échouent, la première erreur s'affiche sous les compteurs de la synchro (Admin › Intégrations clients).", en: "When Monday items fail, the first error is shown under the sync counts (Admin › Client integrations)." }],
      },
    ],
  },
  {
    id: "2026-12-14.grid1",
    date: "2026-12-14",
    sections: [
      {
        fr: "Interface de billets personnalisée (Icodev)",
        en: "Custom ticket interface (Icodev)",
        items: [
          { fr: "Fiche client › Portail client : un réglage « Interface de billets personnalisée » (hérité par les entreprises enfants, qui ne peuvent pas le désactiver).", en: "Client page › Client portal: a « Custom ticket interface » setting (inherited by child companies, which cannot turn it off)." },
          { fr: "Les usagers de ces entreprises voient une liste : nom, source (Portail ou Monday), priorité, statut, synchro Monday et « escaladé à AKAB ». Le nom, la priorité et le statut se modifient directement dans la liste.", en: "Those companies' users see a list: name, source (Portal or Monday), priority, status, Monday sync and « escalated to AKAB ». Name, priority and status are edited right in the list." },
          { fr: "Recherche en haut, billets ouverts par défaut, bouton Nouveau billet (nom, description, contact). Chacun voit ses billets; les droits « voir tous » et « voir les entreprises enfants » élargissent la liste.", en: "Search on top, open tickets by default, a New ticket button (name, description, contact). Everyone sees their own tickets; the « see all » and « see child companies » rights widen the list." },
          { fr: "Admin › Intégrations clients › Monday : un jour de départ. À partir de ce jour, les billets du portail deviennent des éléments Monday et les éléments Monday deviennent des billets.", en: "Admin › Client integrations › Monday: a start day. From that day, portal tickets become Monday items and Monday items become tickets." },
        ],
      },
    ],
  },
  {
    id: "2026-12-14.projects-to-tickets",
    date: "2026-12-14",
    sections: [
      {
        fr: "Les projets deviennent des billets longue durée",
        en: "Projects become long-term tickets",
        items: [
          { fr: "On ne crée plus de projets : on fait un billet longue durée avec sa liste de points. Les boutons « Nouveau projet » et « Transformer en projet » sont retirés.", en: "Projects are no longer made: use a long-term ticket with its checklist. The \"New project\" and \"Turn into a project\" buttons are gone." },
          { fr: "Une soumission acceptée devient un billet longue durée : ses lignes deviennent les points, ses produits des frais, et ses heures vendues une banque d'heures liée au billet, facturée une seule fois moins le dépôt.", en: "An accepted quote becomes a long-term ticket: its lines become the checklist, its products charges, and its hours sold an hours bank tied to the ticket, invoiced once less the deposit." },
          { fr: "« Vendre une banque d'heures » directement dans la fenêtre du billet : seul le temps de ce billet est pris dans la banque, le temps des autres billets du client reste facturé à l'heure.", en: "\"Sell an hours bank\" right from the ticket window: only that ticket's time is drawn from the bank, time on the client's other tickets is still billed by the hour." },
          { fr: "Les projets existants seront transférés en billets (notes, tâches, fichiers, frais et heures inclus, rien facturé deux fois) depuis Admin › Facturation, après un essai à blanc.", en: "Existing projects will be moved into tickets (notes, tasks, files, charges and hours included, nothing billed twice) from Admin › Invoicing, after a dry run." },
        ],
      },
    ],
  },
  {
    id: "2026-12-14.process-map-readable",
    date: "2026-12-14",
    sections: [
      {
        fr: "Carte des processus lisible",
        en: "Readable process map",
        items: [
          { fr: "Disposition automatique : chaque département est un cadre avec ses processus dedans, sans les lignes parent-enfant.", en: "Automatic layout: each department is a frame with its processes inside, without parent-child lines." },
          { fr: "Les étapes sont repliées dans leur processus (« n étapes »), et les flèches se limitent à la sélection par défaut.", en: "Steps are folded into their process (\"n steps\"), and arrows show only the selection by default." },
        ],
      },
    ],
  },
  {
    id: "2026-12-14.order-line-cost",
    date: "2026-12-14",
    sections: [
      {
        fr: "Commandes",
        en: "Orders",
        items: [
          { fr: "Changer seulement le prix d'une ligne de commande ne remet plus son coût à 0 $ ni son choix « facturable ».", en: "Changing only the price of an order line no longer resets its cost to $0 or its billable choice." },
        ],
      },
    ],
  },
  {
    id: "2026-12-14.ph1",
    date: "2026-12-14",
    sections: [
      {
        fr: "Téléphone (VoIP)",
        en: "Phone (VoIP)",
        items: [
          { fr: "Nouvel onglet Historique : chaque appel entrant ou sortant est gardé avec le client trouvé par le numéro, la durée et le billet créé à partir de l'appel.", en: "New History tab: every incoming or outgoing call is kept with the client found by the number, the duration and the ticket made from the call." },
          { fr: "Pendant un appel : mise en attente / reprise et transfert vers un poste ou un numéro.", en: "During a call: hold / resume and transfer to an extension or a number." },
          { fr: "Les numéros de la fiche d'un client et de ses contacts appellent directement avec le téléphone du portail.", en: "The numbers on a client page and its contacts call straight from the portal phone." },
          { fr: "Le portail s'installe comme une application (bouton dans l'onglet Téléphone) et un appel entrant affiche une notification quand l'onglet est caché.", en: "The portal installs as an app (button in the Phone tab) and an incoming call shows a notification when the tab is hidden." },
        ],
      },
    ],
  },
  {
    id: "2026-12-11.cal1",
    date: "2026-12-11",
    sections: [
      {
        fr: "Calendrier d'Opérations",
        en: "Operations calendar",
        items: [
          { fr: "Le calendrier ouvert montre la semaine en haut, le mois en dessous (un point de couleur par technicien) et la liste du jour choisi sous le mois.", en: "The opened calendar shows the week on top, the month below it (a colored dot per technician) and the list of the chosen day under the month." },
          { fr: "Chaque temps réservé dit s'il est au bureau ou sur la route (icône). Chaque technicien garde sa couleur.", en: "Each reserved time says whether it is at the office or on the road (icon). Each technician keeps their color." },
          { fr: "Le temps réservé est aussi ajouté à l'agenda Microsoft 365 de support@akab.ca (case à cocher par réservation) en plus de l'agenda personnel du technicien, qui voit alors son temps pris.", en: "Reserved time is also added to the support@akab.ca Microsoft 365 calendar (a checkbox per booking) on top of the technician's own calendar, so their time is taken." },
        ],
      },
    ],
  },
  {
    id: "2026-12-14.statement-number",
    date: "2026-12-14",
    sections: [
      {
        fr: "États de compte",
        en: "Account statements",
        items: [
          { fr: "Dans le courriel d'état de compte, le numéro de facture et le solde sont maintenant séparés et étiquetés (« Facture N° … » à gauche, « Solde » à droite), pour qu'on ne les confonde plus.", en: "In the account statement email, the invoice number and the balance are now apart and labelled (\"Invoice No. …\" on the left, \"Balance\" on the right), so they are no longer mixed up." },
        ],
      },
    ],
  },
  {
    id: "2026-12-13.process-map",
    date: "2026-12-13",
    sections: [
      {
        fr: "Carte des processus",
        en: "Process map",
        items: [
          { fr: "Nouvelle Carte des processus (Gestion) : AKAB, ses branches, processus et étapes sur une carte libre ou en arbre, avec flèches de flux, état d'automatisation, idées et liens. Réservée aux administrateurs principaux.", en: "New Process map (Management): AKAB, its branches, processes and steps on a free-form map or a tree, with flow arrows, automation state, ideas and links. Reserved for master administrators." },
          { fr: "Une idée d'automatisation peut devenir une tâche dans la liste Automatisation ; son statut suit la tâche.", en: "An automation idea can become a task on the Automatisation list; its status follows the task." },
          { fr: "Claude peut lire et écrire la carte par le serveur MCP du portail.", en: "Claude can read and write the map through the portal's MCP server." },
        ],
      },
    ],
  },
  {
    id: "2026-12-13.todo-panel",
    date: "2026-12-13",
    sections: [
      {
        fr: "To do",
        en: "To do",
        items: [
          { fr: "Le panneau To do (icône à droite de l'écran) est refait : écrivez une tâche et appuyez sur Entrée, cochez le rond pour la terminer (avec Annuler), ajoutez une date ou une étoile en un clic.", en: "The To do panel (icon at the right edge) is redone: type a task and press Enter, tick the circle to finish it (with Undo), add a date or a star in one click." },
          { fr: "Les tâches sont classées En retard, Aujourd'hui, À venir et Sans date ; vos listes sont des boutons en haut, créées, renommées ou supprimées sur place (les tâches d'une liste supprimée restent). Tout reste privé.", en: "Tasks are sorted Late, Today, Coming up and No date; your lists are buttons at the top, made, renamed or deleted in place (a deleted list's tasks are kept). Everything stays private." },
        ],
      },
    ],
  },
  {
    id: "2026-12-12.fleet",
    date: "2026-12-12",
    sections: [
      {
        fr: "Flotte",
        en: "Fleet",
        items: [
          { fr: "Nouvelle section Flotte (suivi des véhicules), réservée aux administrateurs principaux.", en: "New Fleet section (vehicle tracking), reserved for master administrators." },
        ],
      },
    ],
  },
  {
    id: "2026-12-12.inventory-photos-codes",
    date: "2026-12-12",
    sections: [
      {
        fr: "Inventaire",
        en: "Inventory",
        items: [
          { fr: "Chaque produit a un numéro court (#1042) et des photos : sur le téléphone, « Prendre une photo » ouvre l'appareil photo. Les étiquettes portent maintenant un code-barres (P1042) que la douchette lit.", en: "Every product has a short number (#1042) and photos: on a phone, \"Take a photo\" opens the camera. Labels now carry a barcode (P1042) that a handheld scanner reads." },
          { fr: "Dans les frais d'un billet, le champ « Numéro ou code-barres » ajoute un produit en tapant 1042 ou en scannant P1042 (scanner deux fois = quantité +1).", en: "In a ticket's charges, the \"Number or barcode\" field adds a product when you type 1042 or scan P1042 (scanning twice adds 1 to the quantity)." },
        ],
      },
    ],
  },
  {
    id: "2026-12-11.mcp-oauth",
    date: "2026-12-11",
    sections: [
      {
        fr: "Intégrations",
        en: "Integrations",
        items: [
          { fr: "Connecter Claude sans clé : dans Claude (web, bureau ou mobile) › Paramètres › Connecteurs › Ajouter un connecteur personnalisé, nom « AKAB Portail », adresse https://portail.akab.ca/api/mcp, puis connectez-vous au portail et cliquez Autoriser. Chaque employé se connecte avec son propre compte (lecture seule par défaut). Vos connexions se gèrent dans Mon profil › Applications connectées.", en: "Connect Claude without a key: in Claude (web, desktop or mobile) › Settings › Connectors › Add custom connector, name \"AKAB Portail\", address https://portail.akab.ca/api/mcp, then sign in to the portal and click Allow. Each employee connects with their own account (read only by default). Manage your connections in My profile › Connected applications." },
        ],
      },
    ],
  },
  {
    id: "2026-12-11.api-key-owner",
    date: "2026-12-11",
    sections: [
      {
        fr: "Intégrations",
        en: "Integrations",
        items: [
          { fr: "Clés d'API : chaque employé peut avoir sa propre clé. Un administrateur principal la crée « pour » l'employé (Admin › Clés d'API › Pour) : elle agit comme lui, avec ses droits à lui, et son nom apparaît dans le journal d'activité. La clé cesse de fonctionner si son compte est désactivé.", en: "API keys: every employee can have their own key. A master administrator makes it \"for\" the employee (Admin › API keys › For): it acts as them, with their own rights, and their name shows in the activity log. The key stops working if their account is turned off." },
        ],
      },
    ],
  },
  {
    id: "2026-12-11.statements-auto",
    date: "2026-12-11",
    sections: [
      {
        fr: "Comptabilité",
        en: "Accounting",
        items: [
          { fr: "États de compte automatiques : à activer dans Admin › Facturation › Courriels. Chaque client avec un solde impayé reçoit son état de compte les jours du mois choisis (le 2 et le 15 par défaut). Désactivé tant que vous ne l'activez pas.", en: "Automatic account statements: turn them on in Admin › Invoicing › Emails. Every client with an unpaid balance gets a statement on the chosen days of the month (the 2nd and the 15th by default). Off until you turn it on." },
        ],
      },
    ],
  },
  {
    id: "2026-12-11.statement-pay",
    date: "2026-12-11",
    sections: [
      {
        fr: "Comptabilité",
        en: "Accounting",
        items: [
          { fr: "Le relevé de compte envoyé au client présente maintenant chaque facture impayée dans un bloc avec un bouton « Payer la facture » (Stripe) et toutes les factures impayées en pièces jointes PDF (20 au maximum). Il invite aussi le client à consulter son compte dans le portail client. Vous pouvez aussi envoyer un test à une autre adresse depuis la fenêtre du relevé.", en: "The account statement emailed to a client now shows each unpaid invoice in its own block with a Stripe “Pay invoice” button and every unpaid invoice attached as a PDF (20 at most). It also invites the client to the client portal. You can also send a test to another address from the statement window." },
        ],
      },
    ],
  },
  {
    id: "2026-12-11.contract-desc",
    date: "2026-12-11",
    sections: [
      {
        fr: "Contrats",
        en: "Contracts",
        items: [
          { fr: "Un contrat peut maintenant avoir une description libre (domaines, date de renouvellement, fournisseur…), visible dans la liste des contrats. Suivi interne seulement : jamais sur les factures ni le portail client.", en: "A contract can now have a free-text description (domains, renewal date, vendor…), shown in the contracts list. Internal follow-up only: never on invoices or the client portal." },
        ],
      },
    ],
  },
  {
    id: "2026-12-11.serials",
    date: "2026-12-11",
    sections: [
      {
        fr: "Inventaire",
        en: "Inventory",
        items: [
          { fr: "Un numéro de série utilisé sur un billet peut être remis en stock (à l'emplacement de votre choix) ou passé à un autre billet, depuis l'onglet Numéros de série de l'historique du produit.", en: "A serial number used on a ticket can be put back in stock (at the location you choose) or moved to another ticket, from the Serial numbers tab of the product history." },
        ],
      },
    ],
  },
  {
    id: "2026-12-11.orders",
    date: "2026-12-11",
    sections: [
      {
        fr: "Gestion › Commandes",
        en: "Management › Orders",
        items: [
          { fr: "Suivez l'équipement commandé pour les clients : chaque commande (C-1001…) est liée à un billet. Une fois passée, chaque ligne devient un frais du billet, qui va dans Approbation.", en: "Track equipment ordered for clients: each order (C-1001…) is tied to a ticket. Once placed, each line becomes a charge of the ticket, which goes to Approbation." },
          { fr: "Réception : une grande recherche (compatible avec un lecteur de code-barres), la réception partielle et les numéros de série. L'équipement entre dans l'inventaire (emplacement « Réservé clients ») et une note interne est ajoutée au billet, sans courriel.", en: "Receiving: a big search (barcode scanner friendly), partial receipts and serial numbers. The equipment goes into the inventory (location \"Réservé clients\") and the ticket gets an internal note, with no email." },
          { fr: "Étiquettes avec le client, le billet, la commande, le n° de série et un code QR qui ouvre la commande.", en: "Labels with the client, ticket, order, serial number and a QR code that opens the order." },
        ],
      },
      {
        fr: "Claude (MCP)",
        en: "Claude (MCP)",
        items: [
          { fr: "Claude peut maintenant utiliser toutes les fonctions du portail permises à sa clé d'API, et ajouter des produits à l'inventaire.", en: "Claude can now use every portal feature its API key allows, and add products to the inventory." },
        ],
      },
    ],
  },
  {
    id: "2026-12-08.itdr2",
    date: "2026-12-08",
    sections: [
      {
        fr: "AKAB ITDR — V2 (aperçu)",
        en: "AKAB ITDR — V2 (preview)",
        items: [
          { fr: "Un bouton V1 · V2 en haut de la page AKAB ITDR. La V2 reprend la façon de travailler de Petra : incidents regroupés par compte avec des étiquettes, page d'incident (résumé, impact, actions de remédiation en 6 étapes, chronologie avec les adresses IP), rapports des attaques ratées, posture avec une note de A à F.", en: "A V1 · V2 switch at the top of AKAB ITDR. V2 works like Petra: incidents grouped by account with tags, an incident page (summary, impact, 6 remediation steps, timeline with IP addresses), failed-attack reports, posture graded A to F." },
          { fr: "La V1 reste la version par défaut ; votre choix est gardé sur cet ordinateur.", en: "V1 stays the default; your choice is kept on this computer." },
        ],
      },
    ],
  },
  {
    id: "2026-12-07.hp2",
    date: "2026-12-07",
    sections: [
      {
        fr: "HexaPulse",
        en: "HexaPulse",
        items: [
          { fr: "Une clé de déploiement par client pour installer l'agent sur plusieurs postes d'un coup (chaque poste reçoit son propre jeton ; la clé est révocable, avec limite et expiration).", en: "One deployment key per client to install the agent on many computers at once (each computer gets its own token; the key can be revoked, limited and expired)." },
          { fr: "Un poste peut être déplacé vers un autre client, et un ajout d'appareil (« Ajouter un appareil ») prépare l'installation avec un code à usage unique.", en: "A computer can be moved to another client, and \"Add a device\" prepares the install with a one-time code." },
        ],
      },
    ],
  },
  {
    id: "2026-12-07.1",
    date: "2026-12-07",
    sections: [
      {
        fr: "Mes outils TI",
        en: "My IT tools",
        items: [
          { fr: "Nouvelle page HexaPulse (le RMM d'AKAB) : choisissez un client et voyez ses appareils, avec une pastille D (Datto RMM) et H (agent HexaPulse) pour savoir d'où vient chaque donnée. L'agent HexaPulse sera ajouté ensuite.", en: "New HexaPulse page (AKAB's own RMM): pick a client and see its devices, with a D (Datto RMM) and H (HexaPulse agent) badge showing where each piece of data comes from. The HexaPulse agent comes next." },
        ],
      },
    ],
  },
  {
    id: "2026-12-07.itdr5",
    date: "2026-12-07",
    sections: [
      {
        fr: "AKAB ITDR",
        en: "AKAB ITDR",
        items: [
          {
            fr: "Mode aperçu (activé par défaut) dans Réglages : les alertes s'affichent seulement dans la page ITDR, sans billet, fenêtre, cloche, courriel, texto, Teams ni action automatique. À désactiver quand les détections vous conviennent.",
            en: "Preview mode (on by default) in Settings: alerts only show in the ITDR page, with no ticket, pop-up, bell, email, text, Teams or automatic action. Switch it off once you are happy with the detections.",
          },
          {
            fr: "Correction : les réglages ITDR s'enregistrent de nouveau (erreur de validation des règles de playbook).",
            en: "Fix: ITDR settings save again (a validation error on the playbook rules).",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-07.itdr4",
    date: "2026-12-07",
    sections: [
      {
        fr: "AKAB ITDR",
        en: "AKAB ITDR",
        items: [
          {
            fr: "Les données indisponibles disent maintenant pourquoi : permission manquante (avec les noms à ajouter), licence Microsoft manquante, connexion refusée, Microsoft qui ne répond pas, ou pas encore lu.",
            en: "Unavailable data now says why: missing permission (with the names to add), missing Microsoft licence, sign-in refused, Microsoft not answering, or not read yet.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-07.itdr3",
    date: "2026-12-07",
    sections: [
      {
        fr: "AKAB ITDR",
        en: "AKAB ITDR",
        items: [
          {
            fr: "Teams : une seule carte par alerte critique (gravité réglable), avec les boutons Pris connaissance, Je m'en occupe, Assigner et Ouvrir le billet ; une ligne quand quelqu'un la prend. L'assignation avertit tout de suite le technicien (cloche, courriel, texto, message Teams).",
            en: "Teams: one card per critical alert (severity adjustable), with Acknowledge, I'm on it, Assign and Open ticket buttons; one line when somebody takes it. Assigning notifies the technician right away (bell, email, text, Teams message).",
          },
          {
            fr: "Avertissement Teams (un seul message regroupé) pour les billets neufs sans suite depuis plus de 3 heures ouvrables, une seule fois par billet (Admin › Billets).",
            en: "Teams warning (one grouped message) for new tickets untouched for more than 3 business hours, once per ticket (Admin › Tickets).",
          },
          {
            fr: "Nouveaux onglets ITDR : Analyse (les comptes suspects en ce moment) et Rétro-analyse (relire 1 à 30 jours de journaux et d'audit pour voir ce que la collecte aurait manqué, avec création d'alertes).",
            en: "New ITDR tabs: Analysis (which accounts look suspicious right now) and Retro-scan (re-read 1 to 30 days of logs and audit to see what live collection missed, with alert creation).",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-07.itdr2",
    date: "2026-12-07",
    sections: [
      {
        fr: "AKAB ITDR",
        en: "AKAB ITDR",
        items: [
          {
            fr: "Une alerte de sécurité critique ou élevée crée un billet dans la file Alertes et une fenêtre rouge s'affiche chez tous les techniciens : « Pris connaissance » (le billet note qui est au courant). Un administrateur peut l'assigner : le technicien reçoit une fenêtre d'urgence et « Je prends en charge » le met comme technicien du billet. Le technicien qui doit la recevoir se règle dans le dossier RH.",
            en: "A critical or high security alert makes a ticket in the Alerts queue and a red pop-up shows on every technician's screen: \"Acknowledge\" (the ticket notes who knows). An administrator can assign it: the technician gets an urgent pop-up and \"I take it\" makes them the ticket's technician. Who gets the pop-up is set in the HR file.",
          },
          {
            fr: "Nouvel onglet Réglages : canaux d'alerte, confinement automatique (mode Surveiller d'abord, puis Agir : fermer les sessions, supprimer une règle de boîte…), journal des actions, et retrait des courriels envoyés par un compte compromis dans les boîtes du locataire (à activer, permission Mail.ReadWrite).",
            en: "New Settings tab: alert channels, automatic containment (Watch mode first, then Act: revoke sessions, delete an inbox rule…), the action log, and removal of the emails a compromised account sent from the tenant's mailboxes (opt-in, Mail.ReadWrite permission).",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-07.itdr",
    date: "2026-12-07",
    sections: [
      {
        fr: "Consoles TI",
        en: "IT consoles",
        items: [
          {
            fr: "Nouvelle console AKAB ITDR : surveillance des identités Microsoft 365 (connexions, MFA, règles de boîte, consentements d'applications, politiques d'accès conditionnel) avec alertes, score de posture et actions de réponse (fermer les sessions, désactiver, réinitialiser). Notre locataire d'abord, puis ceux des clients que l'on peut lier et choisir.",
            en: "New AKAB ITDR console: Microsoft 365 identity monitoring (sign-ins, MFA, inbox rules, app consents, Conditional Access) with alerts, a posture score and response actions (revoke sessions, disable, reset). Our tenant first, then the clients' tenants, which can be linked and picked.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-06.cf5",
    date: "2026-12-06",
    sections: [
      {
        fr: "Suivi du cash flow : En bref",
        en: "Cash flow tracking: At a glance",
        items: [
          { fr: "Nouvel onglet « En bref », ouvert par défaut : on s'enfonce, on se maintient ou on remonte (moyenne des 3 derniers mois), l'argent en banque, les dettes carte et marge, ce qu'il reste à vendre ce mois-ci, un graphique des 6 derniers mois et un coup d'oeil sur les 12 prochains.", en: "New \"At a glance\" tab, opened by default: sinking, holding or climbing (average of the last 3 months), cash in the bank, card and line debt, what is left to sell this month, a 6-month chart and a look at the next 12 months." },
        ],
      },
    ],
  },
  {
    id: "2026-12-06.cf4",
    date: "2026-12-06",
    sections: [
      {
        fr: "Suivi du cash flow : seuil de rentabilité",
        en: "Cash flow tracking: break-even",
        items: [
          { fr: "Nouvelle carte en haut de la Vue d'ensemble : les dépenses du mois, l'argent sûr des contrats (mensuels + annuels ÷ 12), ce qu'il reste à vendre en temps ou en projets pour arriver (en $ et en heures) et la moyenne vendue d'habitude ; un tableau des 12 mois et les contrats par client.", en: "New card at the top of the overview: the month's expenses, the sure money of contracts (monthly + yearly ÷ 12), what is left to sell in time or projects to break even (in $ and hours) and the usual sales average; a 12-month table and contracts by client." },
          { fr: "La prévision suppose qu'un contrat actif non arrêté se renouvelle, compte les charges de contrats déjà dans Approbation mais pas encore facturées, ajoute la moyenne des ventes hors contrat, calcule ses moyennes sur 12 mois et ne compte plus la paie deux fois.", en: "The forecast assumes an active contract not stopped renews, counts contract charges already in Approbation but not invoiced yet, adds the average of non-contract sales, uses 12-month averages and no longer counts payroll twice." },
          { fr: "Correction : désactiver un paiement récurrent ne change plus sa fréquence.", en: "Fix: turning a recurring payment off no longer changes its frequency." },
        ],
      },
    ],
  },
  {
    id: "2026-12-06.cf3",
    date: "2026-12-06",
    sections: [
      {
        fr: "Suivi du cash flow",
        en: "Cash flow tracking",
        items: [
          { fr: "Le verdict tient compte du crédit disponible : si le compte passe sous 0 mais que la carte et la marge le couvrent, c'est en orange (couvert), plus en rouge. Le rouge reste seulement quand même le crédit ne suffit pas.", en: "The verdict counts the credit available: when the account would go below 0 but the card and the line cover it, it shows amber (covered), no longer red. Red stays only when even the credit is not enough." },
          { fr: "Nouvelle carte « Remboursement carte et marge » : ce que tu dois, le crédit disponible, combien tu peux rembourser chaque mois sans jamais passer sous 0, et en combien de mois.", en: "New \"Card and line repayment\" card: what you owe, the credit available, how much you can repay each month without ever going below 0, and in how many months." },
          { fr: "Correction : l'onglet Coûts vs facturation ne devient plus noir quand un service ITCloud n'a pas de date valide.", en: "Fix: the Costs vs billing tab no longer goes black when an ITCloud service has no valid date." },
          { fr: "Les lignes de contrat Azure, à montant variable ou au prix bouche-trou (99 999 $) ne comptent plus comme argent qui rentre.", en: "Azure, variable-amount and placeholder-priced (99,999 $) contract lines no longer count as money in." },
        ],
      },
    ],
  },
  {
    id: "2026-12-06.cf1",
    date: "2026-12-06",
    sections: [
      {
        fr: "Suivi du cash flow",
        en: "Cash flow tracking",
        items: [
          { fr: "La prévision lit maintenant tes relevés importés : elle trouve toutes les dépenses récurrentes (chaque semaine, mois, trimestre ou année) du compte, de la carte et de la marge, et les ajoute en estimé. À confirmer ou ignorer dans l'onglet Détectés.", en: "The forecast now reads your imported statements: it finds every recurring expense (weekly, monthly, quarterly or yearly) on the account, the card and the credit line, and adds them as estimates. Confirm or ignore them in the Detected tab." },
          { fr: "La carte Visa compte pour un seul paiement par mois (le 21 par défaut) : ses charges récurrentes du mois précédent plus la moyenne des autres achats. Les charges de la carte s'affichent avec l'étiquette « carte » sans être comptées deux fois.", en: "The Visa card counts as one payment a month (day 21 by default): its recurring charges of the previous month plus the average of the other purchases. Card charges show with a \"card\" tag without being counted twice." },
          { fr: "Un fournisseur payé plusieurs fois par mois (ITCloud, Amazon, Ubiquiti, voip.ms…) est compté comme mensuel s'il apparaît dans 4 des 6 derniers mois (montant variable : la médiane de ses totaux mensuels). Une dépense revenant le même mois deux années différentes est annuelle. Chaque bénéficiaire d'un paiement internet est séparé. Les montants variables suivent la moyenne des 6 derniers mois ; les petites dépenses fréquentes (restos, épicerie) sont marquées « possiblement personnel » et comptées seulement dans la moyenne tant qu'on ne les confirme pas.", en: "A vendor paid several times a month (ITCloud, Amazon, Ubiquiti, voip.ms…) counts as monthly when it shows in 4 of the last 6 months (variable amount: the median of its monthly totals). An expense in the same month in two different years is yearly. Each payee of an online payment is kept apart. Variable amounts follow the 6-month mean; small frequent expenses (restaurants, groceries) are marked \"possibly personal\" and only counted in the average until confirmed." },
          { fr: "Une ligne « Autres dépenses du compte (moyenne) » ajoute chaque mois la moyenne de 6 mois de ce que rien ne détecte ; la moyenne des achats par carte suit la même règle.", en: "An \"Other account spending (average)\" line adds each month the 6-month average of what nothing detects; the card purchases average follows the same rule." },
          { fr: "Inscris la limite et le solde de la carte et de la marge (Dépenses réelles › comptes) : le pourcentage utilisé s'affiche, en rouge au-delà de 90 %. La vue d'ensemble compare aussi la sortie réelle moyenne de tes relevés à la prévision.", en: "Type the limit and balance of the card and the credit line (Real spending › accounts): the share used shows, in red over 90%. The overview also compares the real average spending in your statements with the forecast." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.16",
    date: "2026-12-05",
    sections: [
      {
        fr: "Navigation",
        en: "Navigation",
        items: [
          { fr: "Un appui long sur Ctrl + L laisse l'aperçu des apps ouvert : cliquez une app ou appuyez sur son chiffre, Échap ou un clic à côté pour fermer. Glissez les apps pour changer leur ordre (et donc leur chiffre) ; la croix les retire.", en: "A long press on Ctrl + L leaves the apps overview open: click an app or press its number, Esc or a click outside to close. Drag the apps to change their order (and so their number); the cross removes them." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.11c",
    date: "2026-12-05",
    sections: [
      {
        fr: "Comptabilité",
        en: "Accounting",
        items: [
          { fr: "Suivi du cash flow : nouvel onglet « Dépenses réelles ». Claude peut y importer les transactions réelles des relevés Desjardins (compte, carte, marge) et on voit ce qui est vraiment sorti, par mois et par catégorie, à côté de la prévision.", en: "Cash flow tracking: new Actual spending tab. Claude can import the real transactions of Desjardins statements (account, card, credit line) and you see what really went out, by month and category, next to the forecast." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.15h",
    date: "2026-12-05",
    sections: [
      {
        fr: "IA",
        en: "AI",
        items: [
          { fr: "HexaLink plus clair : un seul groupe par type de note (client, projet, outil…), une couleur par type et par sorte de lien, plus de lueur, des légendes cliquables et un filtre par tag. Les modèles et les archives ne sont plus dans le graphe.", en: "Clearer HexaLink: one group per note type (client, project, tool…), a colour per type and per kind of link, no glow, clickable legends and a tag filter. Templates and archives are no longer in the graph." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.14",
    date: "2026-12-05",
    sections: [
      {
        fr: "Navigation",
        en: "Navigation",
        items: [
          { fr: "Touches rapides du nouveau look : maintenez Ctrl + L (marche dans Vivaldi) pour l'aperçu des apps, un chiffre pour ouvrir, un tap rapide pour la recherche.", en: "New look quick keys: hold Ctrl + L (works in Vivaldi) for the apps overview, a digit to open, a quick tap for the search." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.13",
    date: "2026-12-05",
    sections: [
      {
        fr: "Navigation",
        en: "Navigation",
        items: [
          { fr: "Les touches rapides du nouveau look : Alt + Espace est pris par Windows, donc maintenez Ctrl + Espace (ou la touche à gauche du 1) pour l'aperçu des apps, un chiffre pour ouvrir, un tap rapide pour la recherche.", en: "New look quick keys: Alt + Space is taken by Windows, so hold Ctrl + Space (or the key left of 1) for the apps overview, a digit to open, a quick tap for the search." },
          { fr: "La recherche du lanceur retient vos dernières recherches et les propose pendant que vous tapez.", en: "The launcher search remembers your latest searches and suggests them as you type." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.12",
    date: "2026-12-05",
    sections: [
      {
        fr: "Navigation",
        en: "Navigation",
        items: [
          { fr: "Le lanceur s'affiche en icônes par défaut, ou en liste de texte (les cartes ont été retirées).", en: "The launcher shows icons by default, or a text list (the cards were removed)." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.11",
    date: "2026-12-05",
    sections: [
      {
        fr: "Navigation",
        en: "Navigation",
        items: [
          { fr: "Nouveau look : gardez Alt + Espace enfoncé pour voir vos apps avec un chiffre chacune (1 à 9 pour ouvrir), relâchez pour fermer ; un tap rapide ouvre la recherche.", en: "New look: hold Alt + Space to see your apps with a number each (1 to 9 to open), let go to close; a quick tap opens the search." },
          { fr: "Le lanceur est plus compact et s'affiche en cartes compactes, en icônes ou en liste (boutons en haut de la fenêtre).", en: "The launcher is more compact and shows as compact cards, icons or a list (buttons at the top of the window)." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.10q",
    date: "2026-12-05",
    sections: [
      {
        fr: "IA",
        en: "AI",
        items: [
          { fr: "Claude (MCP) peut maintenant chercher, lire, créer et modifier des soumissions et changer leur statut. La clé d'API doit avoir les droits soumissions (crayon dans Admin › Clés d'API).", en: "Claude (MCP) can now search, read, create and edit quotes and change their status. The API key needs the quote rights (pencil in Admin › API keys)." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.9",
    date: "2026-12-05",
    sections: [
      {
        fr: "Navigation",
        en: "Navigation",
        items: [
          { fr: "Le lanceur d'applications s'ouvre maintenant au centre de l'écran, avec sa liste « Mes apps » à vous (séparée des favoris de la barre latérale) et une case pour ouvrir le nouveau look par défaut sur votre compte.", en: "The app launcher now opens in the middle of the screen, with your own \"My apps\" list (apart from the sidebar favourites) and a box to open the new look by default on your account." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.8",
    date: "2026-12-05",
    sections: [
      {
        fr: "IA",
        en: "AI",
        items: [
          {
            fr: "Nouveau bouton « Connecter mon IA à HexaLink » sur la page HexaLink : un script PowerShell installe presque tout (Obsidian, Node.js, Claude Code, la règle de notes et le rappel automatique, le lien au portail), avec le guide pas à pas en dessous.",
            en: "New \"Connect my AI to HexaLink\" button on the HexaLink page: a PowerShell script installs almost everything (Obsidian, Node.js, Claude Code, the note-taking rule and the automatic reminder, the portal link), with the step-by-step guide below it.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.7",
    date: "2026-12-05",
    sections: [
      {
        fr: "Navigation",
        en: "Navigation",
        items: [
          { fr: "Aperçu d'un nouveau look : le bouton « Look classique / Nouveau look » en haut remplace la barre latérale par un lanceur d'applications (bouton carré, recherche, applications épinglées avec l'étoile, les plus utilisées, Alt + Espace). Le look classique reste là, à un clic.", en: "Preview of a new look: the \"Classic look / New look\" button at the top swaps the sidebar for an app launcher (square button, search, apps pinned with the star, most used, Alt + Space). The classic look is still there, one click away." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.6",
    date: "2026-12-05",
    sections: [
      {
        fr: "IA",
        en: "AI",
        items: [
          {
            fr: "HexaLink AI a un nouveau look : liens lumineux aux couleurs des communautés, impulsions de lumière qui circulent entre les notes, nœuds avec halo. Le graphe n'est plus dans un hexagone et a un bouton « Plein écran » (Échap pour sortir).",
            en: "HexaLink AI has a new look: glowing links in the communities' colours, light pulses travelling between notes, haloed nodes. The graph is no longer in a hexagon and has a \"Full screen\" button (Esc to leave).",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.5b",
    date: "2026-12-05",
    sections: [
      {
        fr: "Sécurité",
        en: "Security",
        items: [
          { fr: "Les fichiers ajoutés à un billet par l'équipe sont internes par défaut ; un interrupteur permet de les partager avec le client (et un bouton par fichier pour changer d'avis).", en: "Files added to a ticket by the team are internal by default; a switch shares them with the client (and a button on each file changes it later)." },
          { fr: "Gérer les techniciens, gérer les clients et voir comme un client sont réservés aux administrateurs principaux.", en: "Managing technicians, managing clients and viewing as a client are for the master administrators only." },
          { fr: "Une réponse par courriel n'est ajoutée à un billet que si l'expéditeur est un contact de cette entreprise.", en: "An email reply is added to a ticket only when the sender is a contact of that company." },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.5s",
    date: "2026-12-05",
    sections: [
      {
        fr: "IA",
        en: "AI",
        items: [
          {
            fr: "HexaLink AI se construit maintenant tout seul : le portail lit le coffre Obsidian synchronisé par LiveSync, le déchiffre avec la phrase secrète et rebâtit le graphe chaque heure (bouton « Reconstruire depuis le coffre »). Plus rien à lancer sur l'ordinateur. À régler dans Admin › Intégrations › Obsidian (LiveSync).",
            en: "HexaLink AI now builds itself: the portal reads the Obsidian vault synced by LiveSync, decrypts it with the passphrase and rebuilds the graph every hour (\"Rebuild from the vault\" button). Nothing to run on the computer any more. Set up in Admin › Integrations › Obsidian (LiveSync).",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.4",
    date: "2026-12-05",
    sections: [
      {
        fr: "Rencontre hebdomadaire",
        en: "Weekly meeting",
        items: [
          {
            fr: "« Projets en cours » montre maintenant les vrais projets du module Projets (numéro, client, responsable, échéance, tâches faites, heures, dernières notes), en lecture seule : on les change dans le projet. Le droit « Gérer les projets en cours » n'existe plus ; « Gérer la rencontre hebdomadaire » couvre les points, événements, absences et files des jauges. La semaine et le résumé de la semaine lisent aussi ces projets.",
            en: "\"Projects in progress\" now shows the real projects of the Projects module (number, client, lead, due date, tasks done, hours, latest notes), read only: they are changed in the project. The \"Manage projects in progress\" right is gone; \"Manage the weekly meeting\" covers points, events, absences and the gauges' queues. The week view and the week's summary read these projects too.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.4b",
    date: "2026-12-05",
    sections: [
      {
        fr: "IA",
        en: "AI",
        items: [
          {
            fr: "Nouvelle section « IA » avec HexaLink AI : le graphe de connaissances du coffre Obsidian d'AKAB. Cherche un sujet, filtre par communauté, clique un nœud pour voir ses liens et son fichier du coffre. Un administrateur importe le graphe (bouton ou « npm run graphify:push »).",
            en: "New \"AI\" section with HexaLink AI: the knowledge graph of AKAB's Obsidian vault. Search a topic, filter by community, click a node to see its links and its vault file. An administrator uploads the graph (button or \"npm run graphify:push\").",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.3",
    date: "2026-12-05",
    sections: [
      {
        fr: "Quarantaine courriel",
        en: "Email quarantine",
        items: [
          {
            fr: "Un client qui n'utilise pas INKY peut maintenant être ajouté à la page INKY (Microsoft 365 seulement) pour voir sa quarantaine. Nouvelle page « Quarantaine courriel » dans le portail du client, activée client par client : chaque utilisateur voit son propre courrier retenu et peut libérer un pourriel ; avec le droit d'entreprise, il voit celui de tous. L'hameçonnage et les logiciels malveillants ne sont jamais libérés par le client : sa demande devient un billet pour l'équipe AKAB.",
            en: "A client that does not use INKY can now be added to the INKY page (Microsoft 365 only) to see its quarantine. New \"Email quarantine\" page in the client portal, switched on client by client: each user sees their own held mail and can release spam; with the company-wide right they see everyone's. Phishing and malware are never released by the client: the request becomes a ticket for the AKAB team.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.2",
    date: "2026-12-05",
    sections: [
      {
        fr: "Consoles TI",
        en: "IT consoles",
        items: [
          {
            fr: "INKY › Quarantaine : nouvelle vue « Quarantaine Microsoft 365 ». Tu vois ce que Microsoft garde en quarantaine chez le client et tu peux libérer des messages (un à un ou en groupe, avec la possibilité de signaler un faux positif à Microsoft et de noter un billet). La suppression est réservée aux administrateurs. Chaque action est journalisée. L'administrateur la branche dans Admin › Intégrations › INKY › Quarantaine Microsoft 365.",
            en: "INKY › Quarantine: new \"Microsoft 365 quarantine\" view. See what Microsoft holds in quarantine for the client and release messages (one by one or in bulk, with the option to report a false positive to Microsoft and to annotate a ticket). Deleting is for administrators only. Every action is logged. An administrator connects it in Admin › Integrations › INKY › Microsoft 365 quarantine.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-05.1",
    date: "2026-12-05",
    sections: [
      {
        fr: "Consoles TI",
        en: "IT consoles",
        items: [
          {
            fr: "Nouvelle page INKY (sécurité courriel) : ton compte d'abord, puis le client de ton choix dans la liste. Onglets Aperçu (menaces par jour), Messages, Quarantaine (voir ce qu'INKY a mis de côté et autoriser un expéditeur ; libérer ou supprimer se fait dans la console INKY), Signalements, Listes (autorisés, bloqués, VIP) et Utilisation. L'administrateur la branche dans Admin › Intégrations › INKY avec une clé d'API de l'organisation racine.",
            en: "New INKY (email security) page: your own account first, then any client from the list. Tabs Overview (threats per day), Messages, Quarantine (see what INKY set aside and allow a sender; releasing or deleting is done in the INKY console), Reports, Lists (allowed, blocked, VIP) and Usage. An administrator connects it in Admin › Integrations › INKY with an API key from the root organization.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-04.4",
    date: "2026-12-04",
    sections: [
      {
        fr: "Comptabilité",
        en: "Accounting",
        items: [
          {
            fr: "Suivi du cash flow › Déposer une facture : glisse une facture de fournisseur à payer par virement. L'IA la lit, elle est classée dans SharePoint (Comptabilité › Factures AKAB › année › dossier) sous le bon nom, comptée comme sortie d'argent à son échéance et envoyée à la comptabilité avec le PDF. Une boîte de réception des factures peut aussi être lue (éteinte par défaut).",
            en: "Cash flow tracking › Drop an invoice: drag in a vendor invoice to pay by bank transfer. The AI reads it, it is filed in SharePoint (Comptabilité › Factures AKAB › year › folder) under the right name, counted as money out on its due day and emailed to accounting with the PDF. An invoices inbox can also be read (off by default).",
          },
          {
            fr: "Intégrations › GoDaddy (lecture seule) : les domaines doivent être liés à un client ou marqués internes dans Coûts vs facturation, avec une alerte pour un domaine qui expire dans 45 jours sans client.",
            en: "Integrations › GoDaddy (read only): domains must be tied to a client or marked internal in Costs vs billing, with an alert for a domain expiring within 45 days with no client.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-04.3",
    date: "2026-12-04",
    sections: [
      {
        fr: "Comptabilité",
        en: "Accounting",
        items: [
          {
            fr: "Suivi du cash flow : les crédits fournisseurs de QuickBooks viennent en déduction de ce qu'on doit, une vérification compare les comptes fournisseurs de QuickBooks au portail, la paie prévue est estimée pour chaque employé (moyenne des feuilles de temps ou de QuickBooks), et une cloche t'avertit des nouvelles dépenses récurrentes détectées.",
            en: "Cash flow tracking: QuickBooks vendor credits come off what is owed, a check compares QuickBooks' accounts payable with the portal, expected payroll is estimated for every employee (timesheet or QuickBooks average), and a bell tells you about newly detected recurring expenses.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-04.2",
    date: "2026-12-04",
    sections: [
      {
        fr: "Comptabilité",
        en: "Accounting",
        items: [
          {
            fr: "Paiements fournisseurs devient « Suivi du cash flow » : l'encaisse lue dans les comptes bancaires QuickBooks, ce qu'il faut pour tout payer ce mois-ci, dans 30 jours, 90 jours et 12 mois, et un calendrier jour par jour pour chaque mois. Les entrées comptent les factures impayées et les charges futures des contrats.",
            en: "Vendor payments becomes \"Cash flow tracking\": cash read from the QuickBooks bank accounts, what it takes to pay everything this month, in 30 days, 90 days and 12 months, and a day-by-day calendar for each month. Income counts unpaid invoices and the contracts' future charges.",
          },
          {
            fr: "Nouvel onglet Détectés : les dépenses récurrentes trouvées dans l'historique QuickBooks (loyer, abonnements...). Confirmez-les pour en faire un paiement récurrent, ou ignorez-les ; en attendant, elles sont comptées comme estimées.",
            en: "New Detected tab: recurring spending found in the QuickBooks history (rent, subscriptions...). Confirm them to make a recurring payment, or ignore them; until then they are counted as estimates.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-04.1",
    date: "2026-12-04",
    sections: [
      {
        fr: "Intégrations",
        en: "Integrations",
        items: [
          {
            fr: "Claude peut maintenant travailler dans le portail (serveur MCP) : « crée un billet pour tel client », « ajoute une charge », « prépare la facture ». Il utilise une clé d'API avec seulement les droits cochés, en lecture seule sauf si l'écriture est permise. Les instructions de connexion sont dans Admin › Clés d'API › Connecter Claude (MCP).",
            en: "Claude can now work inside the portal (MCP server): \"create a ticket for this client\", \"add a charge\", \"prepare the invoice\". It uses an API key with only the rights ticked, read only unless writing is allowed. Connection steps are in Admin › API keys › Connect Claude (MCP).",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-03.6",
    date: "2026-12-03",
    sections: [
      {
        fr: "Consoles TI",
        en: "IT consoles",
        items: [
          { fr: "Uniview : un clic sur un appareil ouvre une fenêtre avec tous les détails et l'historique des sauvegardes des 14 derniers jours. Un nouveau widget « Sauvegardes » du tableau de bord montre la santé d'un coup d'œil et ouvre Uniview ou les billets de sauvegarde.", en: "Uniview: a click on a device opens a window with every detail and the last 14 days of backups. A new \"Backups\" dashboard widget shows the health at a glance and opens Uniview or the backup tickets." },
          { fr: "Billets d'alerte automatiques (à activer dans Admin › Intégrations › Uniview) : un système en avertissement ou critique deux vérifications de suite ouvre un billet au nom du client, critique et dû le jour même, avec le rapport et la raison dans la description. L'équipe est avisée dans Teams, par la cloche et par une fenêtre où le technicien peut faire OK, prendre en charge ou assigner ; l'admin choisit qui les reçoit. Aucune réponse n'est envoyée au client pour l'instant.", en: "Automatic alert tickets (switch on in Admin › Integrations › Uniview): a system in warning or critical on two checks in a row opens a ticket under the client's name, critical and due the same day, with the report and the reason in its description. The team is told in Teams, by the bell and by a popup where a technician can say OK, take charge or assign it; the admin chooses who receives them. Nothing is sent to the client for now." },
        ],
      },
    ],
  },
  {
    id: "2026-12-03.4",
    date: "2026-12-03",
    sections: [
      {
        fr: "Consoles TI",
        en: "IT consoles",
        items: [
          { fr: "Nouvelle page « Uniview » : la santé de tous les appareils et systèmes protégés du portail Datto Backup (sauvegardes en échec, en retard ou trop anciennes, alertes, espace), en lecture seule. Branchée avec le Client ID et le Client Secret dans Admin › Intégrations › Uniview (Datto). La surveillance automatique viendra à l'étape suivante.", en: "New \"Uniview\" page: the health of all devices and protected systems of the Datto Backup portal (failed, late or too old backups, alerts, space), read only. Connected with the Client ID and Client Secret in Admin › Integrations › Uniview (Datto). Automatic monitoring comes in the next stage." },
        ],
      },
    ],
  },
  {
    id: "2026-12-03.3",
    date: "2026-12-03",
    sections: [
      {
        fr: "Billets",
        en: "Tickets",
        items: [
          {
            fr: "Icodev et ses entreprises : les demandes du tableau Monday « Guichet Interne » dont la catégorie est « Support TI/Monday » deviennent des billets, y compris les anciennes (fermées ou non), et restent synchronisées dans les deux sens (titre, statut).",
            en: "Icodev and its companies: requests of the Monday board \"Guichet Interne\" whose category is \"Support TI/Monday\" become tickets, old ones included (closed or not), and stay in step both ways (title, status).",
          },
          {
            fr: "Nouvelle colonne « Origine » dans la liste des billets : Monday ou Portail.",
            en: "New \"Origin\" column in the tickets list: Monday or Portal.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-03.2",
    date: "2026-12-03",
    sections: [
      {
        fr: "Intégrations des clients",
        en: "Client integrations",
        items: [
          {
            fr: "Chaque intégration (Monday, Google, Microsoft 365…) a maintenant son propre droit dans les groupes de rôles du client : on peut donner ou retirer Monday à une personne sans toucher aux autres. Les groupes existants gardent tout ce qu'ils voyaient.",
            en: "Each integration (Monday, Google, Microsoft 365…) now has its own right in a client's role groups: you can give or take away Monday for a person without touching the others. Existing groups keep everything they saw.",
          },
          {
            fr: "Une entreprise parente peut partager son intégration avec ses entreprises enfants (interrupteur sur sa carte, aussi disponible pour AKAB dans l'admin) : une seule configuration pour tout le groupe.",
            en: "A parent company can share its integration with its child companies (switch on its card, also available to AKAB in the admin): one setup for the whole group.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-03.1",
    date: "2026-12-03",
    sections: [
      {
        fr: "Google Workspace (portail client)",
        en: "Google Workspace (client portal)",
        items: [
          {
            fr: "Un clic sur un utilisateur ouvre sa fiche : modifier ses informations, ses alias et ses groupes, réinitialiser le mot de passe, le déconnecter partout, désactiver sa double validation ou lui créer des codes de secours.",
            en: "A click on a user opens their profile: edit their information, aliases and groups, reset the password, sign them out everywhere, turn off two-step verification or create backup codes.",
          },
          {
            fr: "Disques partagés : créer un disque, le renommer, ajouter ou retirer des membres (personnes ou groupes) et changer leur accès. Important : l'autorisation Google (délégation à l'échelle du domaine) doit maintenant inclure les portées « drive » et « admin.directory.user.security ».",
            en: "Shared drives: create a drive, rename it, add or remove members (people or groups) and change their access. Important: the Google authorization (domain-wide delegation) must now include the \"drive\" and \"admin.directory.user.security\" scopes.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-02.15",
    date: "2026-12-02",
    sections: [
      {
        fr: "Intégrations clients",
        en: "Client integrations",
        items: [
          { fr: "Chaque client peut avoir ses propres intégrations (Google et Monday pour commencer), avec ses propres identifiants, jamais partagés ni réaffichés. Le client les branche lui-même, ou AKAB les règle pour lui depuis l'admin. Admin › Intégrations › Intégrations clients rend une intégration disponible à un client (ou à tous) ; le client la configure, la teste et l'active dans Opérations › Intégrations de son portail, où ses données s'affichent. Une personne qui gère plusieurs entreprises voit en haut de la page celle qu'elle gère et peut afficher dans Billets les billets de toutes ses entreprises, avec le nom de l'entreprise sur chacun.", en: "Each client can have its own integrations (Google and Monday to start), with its own credentials, never shared nor shown again. The client connects them itself, or AKAB sets them up for them from the admin. Admin › Integrations › Client integrations makes an integration available to a client (or to all); the client sets it up, tests it and turns it on in Operations › Integrations of their portal, where its data shows. A person managing several companies sees the one they manage at the top of the page and can show the tickets of all their companies together in Tickets, each with its company name." },
          { fr: "Portail client : les paramètres admin sont maintenant des onglets (Entreprise, Usagers, Intégrations), et un nouveau droit « Gérer les usagers et en ajouter » permet à un client d'ajouter des personnes à son portail avec le groupe par défaut.", en: "Client portal: admin settings are now tabs (Company, Users, Integrations), and a new right \"Manage users and add new ones\" lets a client add people to its portal with the default group." },
          { fr: "Nouvelles intégrations pour les clients : Cloudflare, GoDaddy et Namecheap (chaque entreprise entre ses propres identifiants), et chaque intégration a un interrupteur « Disponible aux clients » dans l'admin.", en: "New client integrations: Cloudflare, GoDaddy and Namecheap (each company enters its own credentials), and every integration has an \"Available to clients\" switch in the admin." },
          { fr: "Cloudflare, GoDaddy et Namecheap sont dans vos intégrations (désactivées au départ), et la page de chacune — comme celle de Microsoft 365 — a un interrupteur « Disponible aux clients » : activé, vous l'offrez à un client qui la branche avec ses propres identifiants.", en: "Cloudflare, GoDaddy and Namecheap are in your integrations (off at first), and the page of each — like Microsoft 365's — has an \"Available to clients\" switch: turned on, you offer it to a client who connects it with their own credentials." },
          { fr: "Portail client : nouvelle page Google Workspace (sous Opérations) — utilisateurs (créer, réinitialiser le mot de passe, suspendre), groupes et listes de distribution, licences et disques partagés — chaque partie avec son propre droit à donner. L'intégration Google utilise maintenant un compte de service et un administrateur délégué.", en: "Client portal: new Google Workspace page (under Operations) — users (create, reset password, suspend), groups and distribution lists, licenses and shared drives — each part with its own right to grant. The Google integration now uses a service account and a delegated administrator." },
          { fr: "Portail client : nouvelle page « Gestion O365 » (sous Opérations, comme Google Workspace) — utilisateurs actifs avec licence, abonnements payants, création d'utilisateurs et attribution ou retrait de licences — avec un droit pour chaque partie.", en: "Client portal: new \"Microsoft 365 management\" page (under Operations, like Google Workspace) — active licensed users, paid subscriptions, creating users and giving or taking back licenses — with a right for each part." },
          { fr: "Accès à d'autres entreprises : les droits qu'un usager a dans son entreprise principale s'appliquent aussi dans ses autres entreprises, et vous pouvez ajuster à la main les droits d'une entreprise (en accorder ou en retirer là seulement).", en: "Access to other companies: the rights a user has in their main company now also apply in their other companies, and you can adjust a company's rights by hand (grant or remove some there only)." },
          { fr: "Intégration Monday des clients : synchronisation dans les deux sens entre un tableau Monday et les billets (les billets venant de Monday portent une étiquette « Monday »). Le client entre seulement son jeton ; le comportement est programmé par AKAB pour chaque client.", en: "Client Monday integration: two-way sync between a Monday board and tickets (tickets coming from Monday carry a \"Monday\" badge). The client only enters its token; the behaviour is coded by AKAB for each client." },
        ],
      },
    ],
  },
  {
    id: "2026-12-02.14",
    date: "2026-12-02",
    sections: [
      {
        fr: "Paramètres admin",
        en: "Admin settings",
        items: [
          { fr: "Les paramètres admin n'ont plus de menu latéral : une page d'accueil montre des groupes (comme le menu principal) avec chaque réglage en tuile, et les réglages d'un même groupe sont des onglets. Le groupe PSA est devenu Opérations, les clés d'API sont dans Intégrations, et une page Santé du serveur s'ajoute au Système.", en: "Admin settings no longer have a side menu: a home page shows groups (like the main menu) with each setting as a tile, and the settings of one group are tabs. The PSA group became Operations, API keys sit in Integrations, and a Server health page joins System." },
          { fr: "Passbolt est retiré. Microsoft Teams n'affiche plus « Non configuré » quand la connexion Microsoft de chaque technicien est en place.", en: "Passbolt is removed. Microsoft Teams no longer says \"Not configured\" when each technician's Microsoft sign-in is set up." },
        ],
      },
    ],
  },
  {
    id: "2026-12-02.13",
    date: "2026-12-02",
    sections: [
      {
        fr: "Portail client",
        en: "Client portal",
        items: [
          { fr: "Chaque client a un groupe par défaut (babillard et ses propres billets) dont tous les usagers font partie. Un usager peut avoir plusieurs groupes : leurs droits s'additionnent, avec les droits donnés ou retirés à la personne.", en: "Every client has a default group (message board and own tickets) that all users are in. A user can have several groups: their rights add up, with the rights given or taken from the person." },
        ],
      },
    ],
  },
  {
    id: "2026-12-02.12",
    date: "2026-12-02",
    sections: [
      {
        fr: "Portail client",
        en: "Client portal",
        items: [
          { fr: "Admin › Rôles et usagers › Clients : les filiales sont rangées sous leur maison mère (dépliables), les rôles d'une maison mère servent aussi à ses filiales et un onglet Filiales permet de les gérer depuis la maison mère.", en: "Admin › Roles and users › Clients: child companies are listed under their parent (foldable), a parent's roles also serve its children, and a Child companies tab manages them from the parent." },
        ],
      },
    ],
  },
  {
    id: "2026-12-02.11",
    date: "2026-12-02",
    sections: [
      {
        fr: "Portail client",
        en: "Client portal",
        items: [
          { fr: "Les rôles d'accès de tous les clients sont retirés : ils ne se recréent plus seuls, on les refait à la main dans Admin › Rôles et usagers › Clients (Nouveau rôle).", en: "The access roles of every client are removed: they are no longer recreated on their own, make them by hand in Admin › Roles and users › Clients (New role)." },
        ],
      },
    ],
  },
  {
    id: "2026-12-02.3",
    date: "2026-12-02",
    sections: [
      {
        fr: "Billets planifiés",
        en: "Planned tickets",
        items: [
          {
            fr: "Nouvel onglet « Planifiés » dans Opérations : un billet écrit maintenant qui n'apparaîtra que plus tard. Il n'existe dans aucune liste, jauge ni rapport tant que sa date n'est pas venue ; au début de cette journée (heure du Québec) il devient un vrai billet et la personne assignée est avisée.",
            en: "New \"Planned\" tab in Operations: a ticket written now that only shows up later. It is in no list, gauge or report until its day; at the start of that day (Québec time) it becomes a real ticket and the person it is assigned to is told.",
          },
          {
            fr: "On en crée un avec le bouton + en haut à droite (« Nouveau billet planifié »). Dans l'onglet, vous pouvez le modifier, le créer tout de suite, l'annuler (et le remettre).",
            en: "Create one with the + button at the top right (\"New planned ticket\"). In the tab you can change it, create it right away, cancel it (and put it back).",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-02.2",
    date: "2026-12-02",
    sections: [
      {
        fr: "Facturation",
        en: "Invoicing",
        items: [
          {
            fr: "Les paiements reçus par Stripe (lien de paiement, portail client, carte enregistrée d'un contrat) sont maintenant déposés dans le compte « Nouveau comptes chèque AKAB » dans QuickBooks au lieu de Fonds non déposés. Le compte se change dans Admin › Intégrations › QuickBooks › Compte de dépôt des paiements Stripe. Les paiements déjà envoyés ne sont pas changés.",
            en: "Payments received through Stripe (pay link, client portal, a contract's saved card) are now deposited into the \"Nouveau comptes chèque AKAB\" account in QuickBooks instead of Undeposited Funds. Change the account in Admin › Integrations › QuickBooks › Deposit account for Stripe payments. Payments already sent are not changed.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-02.1",
    date: "2026-12-02",
    sections: [
      {
        fr: "Facturation",
        en: "Invoicing",
        items: [
          {
            fr: "Nouveau bouton « Changer le client » sur chaque facture (Comptabilité › Factures et onglet Factures d'un client) : la facture est annulée (aussi dans QuickBooks) et refaite avec les mêmes lignes pour le bon client, sous un nouveau numéro. Vous pouvez choisir ou créer le client, et envoyer la nouvelle facture par courriel. Refusé si un paiement ou une note de crédit existe déjà sur la facture.",
            en: "New \"Change client\" button on each invoice (Accounting › Invoices and a client's Invoices tab): the invoice is voided (in QuickBooks too) and made again with the same lines for the right client, under a new number. You can pick or create the client, and email the new invoice. Refused when a payment or a credit note already exists on the invoice.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-01.2",
    date: "2026-12-01",
    sections: [
      {
        fr: "Facturation",
        en: "Invoicing",
        items: [
          {
            fr: "Nouveau bouton « Note de crédit » dans Comptabilité › Factures et sur l'onglet Factures d'un client : créditez un client sans facture. Le crédit reste au compte du client (déduit de sa prochaine facture) et est créé dans QuickBooks comme note de crédit du client (le client QuickBooks est associé ou créé au besoin). Vous pouvez aussi la lier à une facture du client.",
            en: "New \"Credit note\" button in Accounting › Invoices and on a client's Invoices tab: credit a client without an invoice. The credit stays on the client's account (taken off its next invoice) and is created in QuickBooks as the client's credit memo (the QuickBooks customer is matched or created when needed). You can also tie it to one of the client's invoices.",
          },
          {
            fr: "Une liste des notes de crédit (numéro, client, montant, utilisé / restant, état QuickBooks avec « Renvoyer ») s'affiche sous les factures.",
            en: "A list of credit notes (number, client, amount, used / left, QuickBooks state with \"Send again\") shows under the invoices.",
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-01.1",
    date: "2026-12-01",
    sections: [
      {
        fr: "QuickBooks",
        en: "QuickBooks",
        items: [
          { fr: "Tout article créé par le portail dans QuickBooks utilise maintenant le compte de revenus « Service ». Sans ce compte actif dans QuickBooks, la création est refusée avec un message clair. Les articles existants ne changent pas.", en: "Every item the portal creates in QuickBooks now uses the \"Service\" income account. Without that active account in QuickBooks, creation is refused with a clear message. Existing items are unchanged." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.13",
    date: "2026-11-30",
    sections: [
      {
        fr: "VoIP",
        en: "VoIP",
        items: [
          { fr: "Nouvelle carte Admin › Intégrations › VoIP.ms (voix) : le compte VoIP.ms d'où viennent les lignes du FreePBX (courriel et mot de passe API, test avec le solde et le nombre de numéros), à part de la carte VoIP.ms (SMS). La carte UniFi affiche enfin sa description.", en: "New Admin › Integrations › VoIP.ms (voice) card: the VoIP.ms account the FreePBX lines come from (email and API password, test showing the balance and number count), separate from the VoIP.ms (SMS) card. The UniFi card finally shows its description." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.12",
    date: "2026-11-30",
    sections: [
      {
        fr: "VoIP",
        en: "VoIP",
        items: [
          { fr: "Les réglages de connexion au FreePBX (adresse WSS, domaine SIP, STUN / TURN, préfixe, test) ont leur propre carte dans Admin › Intégrations › Téléphonie (FreePBX). L'extension et le mot de passe SIP de chaque technicien se règlent dans sa fiche d'usager (onglet Téléphone). Les onglets FreePBX et VoIP.ms de la page VoIP sont vides pour l'instant : ils accueilleront des fonctions de gestion.", en: "The FreePBX connection settings (WSS address, SIP domain, STUN / TURN, prefix, test) now have their own card in Admin › Integrations › Telephony (FreePBX). Each technician's extension and SIP password are set in their user sheet (Phone tab). The FreePBX and VoIP.ms tabs of the VoIP page are empty for now: they will hold management functions." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.11",
    date: "2026-11-30",
    sections: [
      {
        fr: "Opérations",
        en: "Operations",
        items: [
          { fr: "« Gestion de projet » n'est plus dans le menu : c'est maintenant un onglet d'Opérations, après Billets et avant Tâches. Les anciens liens continuent de fonctionner.", en: "\"Project management\" is no longer in the menu: it is now a tab of Operations, after Tickets and before Tasks. Old links still work." },
        ],
      },
      {
        fr: "VoIP",
        en: "VoIP",
        items: [
          { fr: "Nouvelle page VoIP dans le Centre de commande : un téléphone dans le navigateur avec votre propre extension FreePBX. Quand un appel arrive, une fiche s'ouvre sur n'importe quelle page avec le client et le contact qui appellent, leurs derniers billets et les billets ouverts; vous répondez, raccrochez, coupez le micro et créez un billet déjà rempli (client, contact, source téléphone) sans quitter l'appel. Vous pouvez aussi appeler un numéro ou une extension au clavier.", en: "New VoIP page in the Command center: a phone in the browser with your own FreePBX extension. When a call comes in, a card opens on any page with the client and contact who are calling, their latest tickets and the open ones; you answer, hang up, mute and create a ticket already filled in (client, contact, phone source) without leaving the call. You can also dial a number or an extension on the keypad." },
          { fr: "Pour les administrateurs, les onglets FreePBX (adresse WSS, domaine SIP, STUN / TURN, préfixe de ligne extérieure, extension et mot de passe SIP de chaque technicien, avec un test de connexion) et VoIP.ms (textos) sont dans la même page.", en: "For administrators, the FreePBX tab (WSS address, SIP domain, STUN / TURN, outside line prefix, each technician's extension and SIP password, with a connection test) and the VoIP.ms tab (texts) are on the same page." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.10",
    date: "2026-11-30",
    sections: [
      {
        fr: "Approbation",
        en: "Approval",
        items: [
          { fr: "Nouveau réglage « Montant variable — à saisir chaque mois » sur un service (Inventaire › Services; « Consommation / Utilisation Azure » est déjà marqué). Ses lignes de contrat clignotent en rouge dans Approbation (la ligne, son contrat, le client et le mois, même repliés) avec « Montant à saisir », ne peuvent pas être approuvées ni facturées tant que le montant n'est pas saisi (un prix de 99 999 $ compte aussi comme à saisir). Éléments à facturer avertit aussi.", en: "New setting \"Variable amount — enter it every month\" on a service (Inventory › Services; \"Consommation / Utilisation Azure\" is already marked). Its contract lines flash red in Approval (the line, its contract, the client and the month, even folded) with \"Amount to enter\", and cannot be approved or invoiced until the amount is entered (a price of $99,999 also counts as to enter). Items to invoice warns too." },
          { fr: "Dans Approbation, cliquez sur le montant d'une ligne pour le modifier et facturer exactement le bon montant (coche ou Entrée pour appliquer). La quantité est gardée quand le montant tombe juste, sinon la ligne devient 1 × le montant (les heures restent notées dans la description). La quantité et le prix se modifient aussi sur un écran étroit.", en: "In Approval, click a line's amount to change it and bill exactly the right amount (check or Enter to apply). The quantity is kept when the amount divides evenly, otherwise the line becomes 1 × the amount (the hours stay noted in the description). Quantity and price can also be edited on a narrow screen." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.9",
    date: "2026-11-30",
    sections: [
      {
        fr: "QuickBooks",
        en: "QuickBooks",
        items: [
          { fr: "Le portail ne choisit plus un code de taxe d'achat seulement (comme « TPS-TVQ Repas 50% ») : seuls les codes avec des taux de vente comptent, soit 14,975 % (TPS + TVQ) pour le taxable et 0 % pour l'exonéré. Les listes de codes n'offrent que ceux utilisables sur une vente.", en: "The portal no longer picks a purchase-only tax code (like \"TPS-TVQ Repas 50%\"): only codes with sales rates count, 14.975% (GST + QST) for taxable and 0% for exempt. The code lists offer only those usable on a sale." },
          { fr: "Un code sans taux de vente enregistré sur une facture, ses lignes ou les réglages est remplacé automatiquement par le bon code avant l'envoi, au lieu de refuser la facture.", en: "A code with no sales rates stored on an invoice, its lines or the settings is replaced automatically by the right one before sending, instead of refusing the invoice." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.8",
    date: "2026-11-30",
    sections: [
      {
        fr: "Gestion de projet",
        en: "Project management",
        items: [
          { fr: "Nouveau bouton « Facturer la banque d'heures au complet » dans un projet qui a une banque d'heures : une seule ligne à approuver est envoyée dans Approbation pour toute la banque (heures modifiables), une seule fois.", en: "New \"Invoice the whole hours bank\" button in a project that has an hours bank: one single line to approve is sent to Approbation for the whole bank (hours editable), only once." },
          { fr: "La colonne Facturation indique « Banque d'heures facturée » et, une fois sur une facture, si elle est Payée, Partiellement payée (reste X $), Non payée ou En retard. Nouveau filtre Payés / Non payés.", en: "The Billing column shows \"Hours bank invoiced\" and, once on an invoice, whether it is Paid, Partially paid (X left), Unpaid or Overdue. New Paid / Unpaid filter." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.7",
    date: "2026-11-30",
    sections: [
      {
        fr: "QuickBooks",
        en: "QuickBooks",
        items: [
          { fr: "Quand QuickBooks refuse une facture, la fenêtre rouge d'erreur montre maintenant la réponse complète (code, détail, élément) et un tableau « Détails envoyés à QuickBooks » : lignes, montants, article et code de taxe de chacune, date et client.", en: "When QuickBooks refuses an invoice, the red error window now shows its full answer (code, detail, element) and a \"Details sent to QuickBooks\" table: lines, amounts, item and tax code of each, date and customer." },
          { fr: "Avant d'envoyer, le portail vérifie que les codes de taxe (et leurs taux) et les articles existent et sont actifs dans QuickBooks, et nomme celui qui pose problème. Le client créé dans QuickBooks reçoit maintenant la province en code à deux lettres (QC, ON…), ce qui évite les erreurs de calcul de taxe.", en: "Before sending, the portal checks that the tax codes (and their rates) and the items exist and are active in QuickBooks, and names the one at fault. A customer created in QuickBooks now gets the province as a two-letter code (QC, ON…), which avoids tax calculation errors." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.6",
    date: "2026-11-30",
    sections: [
      {
        fr: "QuickBooks",
        en: "QuickBooks",
        items: [
          { fr: "Appariement des clients : Admin › Intégrations › QuickBooks affiche maintenant la carte en haut, avec les filtres Non liés / Liés / Tous, une recherche, un sélecteur de client QuickBooks avec recherche (suggestion en premier) et les boutons Lier / Changer / Délier. Choisir un client QuickBooks déjà lié à un autre client déplace le lien après confirmation.", en: "Client matching: Admin › Integrations › QuickBooks now shows the card at the top, with Not tied / Tied / All filters, a search, a searchable QuickBooks customer picker (suggestion first) and Tie / Change / Untie buttons. Picking a customer already tied to another client moves the link after you confirm." },
          { fr: "La fiche d'un client (Paramètres de facturation) indique le client QuickBooks associé et mène à l'appariement ; « Choisir le client QuickBooks » d'une facture en erreur ouvre directement ce client.", en: "A client's page (Invoice settings) shows the tied QuickBooks customer and links to the matching; \"Choose the QuickBooks customer\" on a failed invoice opens that client directly." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.5",
    date: "2026-11-30",
    sections: [
      {
        fr: "Facturation",
        en: "Invoicing",
        items: [
          { fr: "Envoi à QuickBooks : une ligne dont le prix unitaire arrondi ne donnait pas exactement le montant (ex. un projet de 7 h vendu 1 000 $) est maintenant envoyée en une unité du montant exact, ce qui évitait l'erreur « calcul de la taxe ». Les codes de taxe choisis automatiquement respectent aussi le type taxable / exonéré de QuickBooks.", en: "Sending to QuickBooks: a line whose rounded unit price did not give exactly the amount (e.g. a 7 h project sold for $1,000) is now sent as one unit of the exact amount, which avoids the \"tax calculation\" error. Automatically chosen tax codes also respect QuickBooks' taxable / exempt type." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.4",
    date: "2026-11-30",
    sections: [
      {
        fr: "Facturation",
        en: "Invoicing",
        items: [
          { fr: "Un client qui n'existe pas dans QuickBooks ne bloque plus la facture : le portail l'associe au client du même nom, ou le crée, puis envoie la facture. Si plusieurs clients portent le même nom, il ne devine pas et vous laisse choisir. Le badge rouge « Erreur » offre « Créer le client dans QuickBooks ».", en: "A client missing in QuickBooks no longer blocks the invoice: the portal ties it to the customer with the same name, or creates it, then sends the invoice. If several customers share the name it does not guess and lets you choose. The red \"Error\" badge offers \"Create the client in QuickBooks\"." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.3",
    date: "2026-11-30",
    sections: [
      {
        fr: "Facturation",
        en: "Invoicing",
        items: [
          { fr: "Annuler une facture de projet : ses lignes (vente, dépôt, frais) reviennent maintenant bien dans Éléments à facturer, cochées, prêtes pour la prochaine facture.", en: "Voiding a project invoice: its lines (sale, deposit, charges) now come back in Items to invoice, ticked and ready for the next invoice." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.2",
    date: "2026-11-30",
    sections: [
      {
        fr: "Projets",
        en: "Projects",
        items: [
          { fr: "Gestion de projet : une colonne « Facturation » montre d'un coup d'œil si un projet est Non envoyé, À approuver, Approuvé ou Facturé (avec le numéro de facture). Un clic ouvre Approbation ou la facture. Un projet livré ou complété qui n'est pas envoyé ressort en ambre, et un filtre « Facturation » trie la liste.", en: "Project management: a \"Billing\" column shows at a glance whether a project is Not sent, To approve, Approved or Invoiced (with the invoice number). A click opens Approbation or the invoice. A delivered or complete project that was not sent stands out in amber, and a \"Billing\" filter sorts the list." },
        ],
      },
    ],
  },
  {
    id: "2026-11-30.1",
    date: "2026-11-30",
    sections: [
      {
        fr: "Projets",
        en: "Projects",
        items: [
          { fr: "Nouvelle entrée « Gestion de projet » dans le Centre de commande : tous les projets dans une liste, avec recherche et les vues Ouverts / Livrés / Complétés. Un clic ouvre le projet.", en: "New \"Project management\" entry in the Command center: every project in one list, with search and Open / Delivered / Complete views. A click opens the project." },
          { fr: "Dans un projet complété qui n'est pas encore dans Approbation, le bouton « Envoyer à l'approbation de facturation » le met dans tes approbations pour le facturer (jamais deux fois).", en: "In a complete project that is not in Approbation yet, the \"Send to billing approval\" button puts it in your approvals to bill it (never twice)." },
          { fr: "Les projets utilisent les mêmes statuts et couleurs qu'un billet : Planifié, En cours, En attente, Complété, Annulé (Livré — à facturer reste à part). « Terminé » devient « Complété », et « Fermer le projet (facturé) » devient « Compléter le projet (facturé) ».", en: "Projects now use the same statuses and colours as a ticket: Scheduled, In progress, Waiting, Complete, Cancelled (Delivered — to bill stays apart). \"Done\" becomes \"Complete\", and \"Close the project (billed)\" becomes \"Complete the project (billed)\"." },
        ],
      },
    ],
  },
  {
    id: "2026-11-27.7",
    date: "2026-11-27",
    sections: [
      {
        fr: "Facturation",
        en: "Invoicing",
        items: [
          { fr: "Une facture qui contient le travail d'un projet le regroupe dans une section « Projet P-… — nom » : la ligne du projet (heures vendues), ses frais, le dépôt déjà facturé, puis le sous-total du projet. Le soutien et les contrats restent hors de la section, et le total ne change pas.", en: "An invoice holding a project's work now groups it in a \"Project P-… — name\" section: the project line (hours sold), its charges, the deposit already invoiced, then the project's subtotal. Support and contracts stay outside the section, and the total does not change." },
          { fr: "Rabais sur la facture (Éléments à facturer) : un montant en $ ou un pourcentage, avec une raison affichée sur la facture, pour corriger une erreur. Il devient une ligne négative répartie entre lignes taxables et non taxables (taxes justes), sur toute la facture ou dans la section d'un projet.", en: "Discount on the invoice (Éléments à facturer): an amount in $ or a percent, with a reason shown on the invoice, to correct an error. It becomes a negative line split between taxable and non-taxable lines (right taxes), on the whole invoice or inside a project's section." },
          { fr: "Projets : un dépôt déjà facturé hors du portail (Info du projet) est retiré de la facture du projet comme un dépôt de soumission, et apparaît dans sa section.", en: "Projects: a deposit already invoiced outside the portal (Project info) comes off the project's invoice like a quote deposit, and shows in its section." },
        ],
      },
    ],
  },
  {
    id: "2026-11-27.6",
    date: "2026-11-27",
    sections: [
      {
        fr: "Projets",
        en: "Projects",
        items: [
          { fr: "Un projet mis à « Terminé » va maintenant dans Approbation pour facturation, comme un projet livré (jamais deux fois). Sans heures vendues, la fenêtre les demande d'abord.", en: "A project set to \"Done\" now goes to Approbation for billing, like a delivered one (never twice). With no hours sold, the window asks for them first." },
        ],
      },
    ],
  },
  {
    id: "2026-11-27.5",
    date: "2026-11-27",
    sections: [
      {
        fr: "Projets",
        en: "Projects",
        items: [
          { fr: "Un projet supprimé ne revient plus au redémarrage : l'archive ne le réimporte plus de lui-même.", en: "A deleted project no longer comes back at restart: the archive does not import it again by itself." },
        ],
      },
      {
        fr: "Soumissions",
        en: "Quotes",
        items: [
          { fr: "Quand une soumission devient un projet, son numéro (P-…) s'écrit dans la soumission : un badge dans l'éditeur et dans la liste ouvre le projet.", en: "When a quote becomes a project, its number (P-…) is written on the quote: a badge in the editor and in the list opens the project." },
        ],
      },
    ],
  },
  {
    id: "2026-11-27.4",
    date: "2026-11-27",
    sections: [
      {
        fr: "Billets",
        en: "Tickets",
        items: [
          { fr: "Dans « Mes billets », « Non assignés » et « À échéance », le filtre de statut « Complété » montre maintenant les billets complétés (il n'en montrait aucun).", en: "In \"My tickets\", \"Unassigned\" and \"Due\", the \"Complete\" status filter now shows the completed tickets (it showed none)." },
          { fr: "Le filtre « En retard » (et « Aujourd'hui ») ne compte plus les billets complétés dans la vue « Tous ».", en: "The \"Overdue\" (and \"Today\") filter no longer counts completed tickets in the \"All\" view." },
        ],
      },
    ],
  },
  {
    id: "2026-11-27.3",
    date: "2026-11-27",
    sections: [
      {
        fr: "Projets livrés",
        en: "Delivered projects",
        items: [
          { fr: "Marquer un projet comme livré demande maintenant les heures vendues s'il n'en a pas (avec le montant que cela donne), pour qu'il arrive toujours dans Approbation. Un projet livré sans ligne propose d'inscrire les heures et « Envoyer à l'approbation », et dit où en est sa ligne avec un lien « Voir dans Approbation ».", en: "Marking a project delivered now asks for the hours sold when it has none (with the amount that comes to), so it always reaches Approbation. A delivered project with no line offers to enter the hours and \"Send to approval\", and says where its line stands with a \"See in Approbation\" link." },
          { fr: "Fermer un projet dont le minuteur a moins de 3 minutes jette le temps sans rien demander, comme un billet.", en: "Closing a project whose timer is under 3 minutes throws the time away without asking, like a ticket." },
          { fr: "Dans les frais d'un projet, le bouton « Étiquette » est maintenant bien visible sur chaque frais.", en: "In a project's charges, the \"Label\" button is now clearly visible on each charge." },
        ],
      },
    ],
  },
  {
    id: "2026-11-27.2",
    date: "2026-11-27",
    sections: [
      {
        fr: "Projets livrés",
        en: "Delivered projects",
        items: [
          { fr: "Pour ceux qui vérifient et facturent, les projets livrés restent en haut de la liste des billets, avec « Livré — à facturer » et la date, jusqu'à leur fermeture. Un compteur « n livrés » est sur le bouton Tous les projets, et le projet ouvert propose « Envoyer à l'approbation » et « Fermer le projet (facturé) ».", en: "For the people who check and bill, delivered projects stay at the top of the tickets list, marked \"Delivered — to bill\" with the date, until they are closed. An \"n delivered\" count sits on the All projects button, and the opened project offers \"Send to approval\" and \"Close the project (billed)\"." },
        ],
      },
      {
        fr: "Facturation des projets",
        en: "Project billing",
        items: [
          { fr: "Un projet se facture toujours sur les heures vendues, jamais sur les heures travaillées : plus aucune ligne par entrée de temps. « Heures vendues » est obligatoire (sauf sous une banque d'heures prépayée), et le client ne voit jamais les heures travaillées.", en: "A project is always billed on the hours sold, never the hours worked: no more line per time entry. \"Hours sold\" is required (except under a prepaid hours bank), and the client never sees the hours worked." },
        ],
      },
    ],
  },
  {
    id: "2026-11-27.1",
    date: "2026-11-27",
    sections: [
      {
        fr: "Banques d'heures prépayées",
        en: "Prepaid hours banks",
        items: [
          { fr: "On peut vendre une banque d'heures dans une soumission (ligne « Banque d'heures », créée quand la soumission est acceptée), dans Factures › Éléments à facturer ou dans l'onglet Contrats du client. Elle s'ajoute au client et le temps travaillé s'en déduit jusqu'à ce qu'il n'en reste plus.", en: "An hours bank can be sold in a quote (a \"Hours bank\" line, made when the quote is accepted), in Invoices › Items to invoice or in the client's Contracts tab. It is added to the client and the time worked is taken off it until none is left." },
          { fr: "Une banque peut être liée à un billet ou à un projet précis : un client peut avoir plusieurs banques, une par projet. Le reste d'heures s'affiche dans le choix du contrat du billet et du projet.", en: "A bank can be tied to one ticket or one project: a client can have several banks, one per project. The hours left show in the ticket's and the project's contract choice." },
        ],
      },
      {
        fr: "Billets",
        en: "Tickets",
        items: [
          { fr: "Fermer un billet dont le minuteur a moins de 3 minutes jette le temps sans rien demander.", en: "Closing a ticket whose timer is under 3 minutes throws the time away without asking." },
        ],
      },
    ],
  },
  {
    id: "2026-11-26.2",
    date: "2026-11-26",
    sections: [
      {
        fr: "Utilisation sur téléphone",
        en: "Using it on a phone",
        items: [
          { fr: "Le portail a été vérifié page par page sur un téléphone : les pages plus larges que l'écran s'ajustent maintenant (fenêtres de billet et de projet, Ma journée, Inventaire, RH, Rencontre hebdomadaire, Paiements fournisseurs, Ventes).", en: "The portal was checked page by page on a phone: pages that were wider than the screen now fit (ticket and project windows, Ma journée, Inventory, HR, Weekly meeting, Vendor payments, Sales)." },
        ],
      },
      {
        fr: "Facturation",
        en: "Billing",
        items: [
          { fr: "Approbation sépare les clients facturés en fin de mois (le 30 pour la période du 1er au 30) de ceux facturés en début de mois (le 1er pour le mois à venir), avec un filtre. Le moment se règle dans les paramètres de facturation du client, ou d'un clic sur l'étiquette du client dans Approbation.", en: "Approbation separates the clients billed at the end of the month (on the 30th for the 1st–30th) from those billed at the start (on the 1st for the month ahead), with a filter. The timing is set in the client's invoice settings, or with one click on the client's badge in Approbation." },
        ],
      },
      {
        fr: "Projets",
        en: "Projects",
        items: [
          { fr: "« Marquer comme livré » avise maintenant aussi la personne qui clique quand c'est elle qui vérifie et facture, et envoie le projet dans Approbation pour qu'il soit facturé. « Remettre en cours » retire la ligne si elle n'a pas encore été approuvée.", en: "\"Mark as delivered\" now also tells the person who clicks when they are the one who checks and bills, and sends the project to Approbation to be billed. \"Back in progress\" removes the line if it was not approved yet." },
        ],
      },
    ],
  },
  {
    id: "2026-11-26.1",
    date: "2026-11-26",
    sections: [
      {
        fr: "Projets",
        en: "Projects",
        items: [
          { fr: "Nouveau bouton « Tous les projets » parmi les boutons rapides des billets : il affiche tous les projets ouverts, peu importe le responsable ou le client, sans les billets, avec des filtres Ouverts, Livrés et Terminés.", en: "New \"All projects\" button among the ticket quick buttons: it shows every open project, whoever leads it or whichever client, without tickets, with Open, Delivered and Finished filters." },
          { fr: "Le bouton + de la barre du haut propose maintenant « Nouveau projet ».", en: "The + button of the top bar now offers \"New project\"." },
          { fr: "Dans un projet : la cloche « Notifier un technicien » (cloche, courriel, texto, Teams) et, sur une note interne, le choix des collègues à aviser, comme sur un billet.", en: "In a project: the \"Notify a technician\" bell (bell, email, text, Teams) and, on an internal note, a choice of colleagues to tell, like on a ticket." },
          { fr: "Nouveau bouton « Marquer comme livré » : le projet passe à « Livré — à facturer » et les personnes qui vérifient et facturent (réglage par un gestionnaire, sinon les administrateurs principaux) reçoivent la cloche et un courriel.", en: "New \"Mark as delivered\" button: the project becomes \"Delivered — to bill\" and the people who check and bill (set by a manager, otherwise the master administrators) get the bell and an email." },
          { fr: "Un projet qui a des heures vendues est facturé selon ces heures (jamais selon les heures travaillées) et ses entrées de temps ne sont pas facturées une à une. Quand les heures travaillées dépassent les heures vendues, les mêmes personnes sont averties une fois, et la jauge indique le dépassement.", en: "A project with hours sold is billed by those hours (never the hours worked) and its time entries are not billed one by one. When the hours worked pass the hours sold, the same people are told once, and the gauge shows the overrun." },
        ],
      },
    ],
  },
  {
    id: "2026-11-23.4",
    date: "2026-11-23",
    sections: [
      {
        fr: "Billets",
        en: "Tickets",
        items: [
          { fr: "Nouvel onglet « Tâches » après Activité, Textos et Pièces jointes : la liste de contrôle du billet y est, et l'onglet montre les tâches restantes sur le total (1/2 = une tâche reste à faire, 0/2 = tout est fait).", en: "New \"Tasks\" tab after Activity, Texts and Attachments: the ticket's checklist lives there, and the tab shows tasks left out of the total (1/2 = one task left, 0/2 = all done)." },
        ],
      },
    ],
  },
  {
    id: "2026-11-23.3",
    date: "2026-11-23",
    sections: [
      {
        fr: "Vente",
        en: "Sales",
        items: [
          { fr: "Nouvelle section Opportunités (menu Vente) : un technicien signale une demande de vente pour le technicien aux ventes, avec le client, le contact, la description, et si une soumission suffit ou s'il faut appeler le client. Le bouton « Créer une opportunité » est dans la fenêtre du billet, qui reste liée à l'opportunité. On choisit par courriel qui informer; un badge dans le menu et une étoile près de Vente indiquent les nouvelles.", en: "New Opportunities section (Sales menu): a technician flags a sales request for the sales technician, with the client, the contact, the description, and whether a quote is enough or the client must be called. The \"Create an opportunity\" button is in the ticket window, and the ticket stays linked. You pick who is told by email; a badge in the menu and a star near Sales show the new ones." },
          { fr: "Depuis une opportunité on crée une soumission (liée automatiquement) ou on lie un contrat, un frais ou un projet. Une opportunité gagnée, perdue ou annulée est archivée, jamais supprimée, et l'onglet Rapport compte ce qu'on a gagné, perdu et ce que ça a rapporté.", en: "From an opportunity you create a quote (linked automatically) or link a contract, a charge or a project. A won, lost or canceled opportunity is archived, never deleted, and the Report tab counts what was won, lost and what it brought in." },
        ],
      },
    ],
  },
  {
    id: "2026-11-23.2",
    date: "2026-11-23",
    sections: [
      {
        fr: "Billets",
        en: "Tickets",
        items: [
          { fr: "Nouveau bouton « Étiquette d'équipement » dans le billet : imprime le nombre d'étiquettes voulu (Équipement 1/2, 2/2…) avec le numéro du billet, son titre et le client, à coller sur l'équipement du client.", en: "New \"Equipment label\" button in the ticket: prints as many labels as you want (Equipment 1/2, 2/2…) with the ticket number, title and client, to stick on the client's equipment." },
        ],
      },
    ],
  },
  {
    id: "2026-11-23.1",
    date: "2026-11-23",
    sections: [
      {
        fr: "Courriel",
        en: "Email",
        items: [
          { fr: "Le courriel « Billet reçu » (flux de travail « Réponse à un nouveau billet », toujours désactivé jusqu'à ce que vous l'activiez) dit maintenant qu'un technicien sera assigné sous peu, donne le numéro du soutien pour une urgence (514-834-3344, option 1) et invite à suivre la demande sur le portail ou à nous contacter pour obtenir l'accès. Le texte reste modifiable dans Admin › Courriel.", en: "The \"Ticket received\" email (the \"Reply to a new ticket\" workflow, still off until you switch it on) now says a technician will be assigned shortly, gives the support number for an emergency (514-834-3344, option 1) and invites people to follow the request on the portal or contact us for access. The text can still be edited in Admin › Email." },
        ],
      },
    ],
  },
  {
    id: "2026-11-22.1",
    date: "2026-11-22",
    sections: [
      {
        fr: "Billets",
        en: "Tickets",
        items: [
          { fr: "Une réponse du client par courriel ou par texto sur un billet fermé rouvre maintenant le billet (statut « Nécessite attention »), comme une réponse faite dans le portail. Un billet fusionné reste fermé.", en: "A client's reply by email or text on a closed ticket now reopens it (status \"Needs attention\"), like a reply made in the portal. A merged ticket stays closed." },
        ],
      },
    ],
  },
  {
    id: "2026-11-19.2",
    date: "2026-11-19",
    sections: [
      {
        fr: "Vault pour les clients",
        en: "Vault for clients",
        items: [
          { fr: "Le portail client a maintenant une page Vault (Opérations) : le client s'y connecte avec son propre compte Vault. Le droit « Ouvrir le coffre-fort » est donné à tous les rôles client et se retire par rôle.", en: "The client portal now has a Vault page (Operations): the client signs in with their own Vault account. The \"Open the vault\" right is given to every client role and can be removed per role." },
        ],
      },
    ],
  },
  {
    id: "2026-11-19.1",
    date: "2026-11-19",
    sections: [
      {
        fr: "Mes outils TI",
        en: "My IT tools",
        items: [
          { fr: "Nouvelle page Vault : le coffre-fort vault.akab.ca s'affiche dans le portail. À la première visite, la connexion Microsoft 365 se fait dans un nouvel onglet.", en: "New Vault page: the vault.akab.ca password vault shows inside the portal. On the first visit, the Microsoft 365 sign-in is done in a new tab." },
        ],
      },
    ],
  },
  {
    id: "2026-11-18.1",
    date: "2026-11-18",
    sections: [
      {
        fr: "Dashboard TV",
        en: "Dashboard TV",
        items: [
          { fr: "Nouvel écran technique pour la télé du département : billets ouverts, en retard et non assignés, équipe, projets en cours, parc Datto, réseau UniFi et tendance de la semaine. Il a son propre lien et sa propre clé (Dashboard TV, onglet Écran technique), et ne montre ni adresse, ni courriel, ni note, ni montant.", en: "New technical screen for the department's TV: open, overdue and unassigned tickets, team, projects in progress, Datto devices, UniFi network and the week's trend. It has its own link and key (Dashboard TV, Technical screen tab), and shows no address, email, note or amount of money." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.15",
    date: "2026-11-17",
    sections: [
      {
        fr: "Intégrations",
        en: "Integrations",
        items: [
          { fr: "Datto RMM et UniFi : le bouton Tester enregistre d'abord la clé tapée, puis la teste (avant, il testait l'ancienne clé enregistrée).", en: "Datto RMM and UniFi: the Test button first saves the key typed, then tests it (it used to test the key saved before)." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.14",
    date: "2026-11-17",
    sections: [
      {
        fr: "Mes outils TI",
        en: "My IT tools",
        items: [
          { fr: "L'ancien réglage « Liens vers le RMM » est retiré : les boutons Contrôle à distance et Ouvrir dans Datto d'un billet viennent maintenant de Datto RMM.", en: "The old “RMM links” setting is removed: a ticket's Remote control and Open in Datto buttons now come from Datto RMM." },
          { fr: "Console UniFi : le firmware des consoles est mieux lu.", en: "UniFi console: the consoles' firmware is read better." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.13",
    date: "2026-11-17",
    sections: [
      {
        fr: "Mes outils TI",
        en: "My IT tools",
        items: [
          { fr: "La page Appareils (le parc Datto RMM de tous les clients) est maintenant dans Mes outils TI, à côté de la Console UniFi.", en: "The Devices page (every client's Datto RMM fleet) is now under My IT tools, next to the UniFi console." },
          { fr: "Nouvelle section « Mes outils TI » dans le menu avec la Console UniFi : consoles, sites et appareils UniFi (Ubiquiti) en lecture seule, ce qui est hors ligne ou à mettre à jour en premier.", en: "New \"My IT tools\" section in the menu with the UniFi console: UniFi (Ubiquiti) consoles, sites and devices, read only, with what is offline or needs an update first." },
          { fr: "Un administrateur branche la clé d'API dans Admin › Intégrations › UniFi.", en: "An administrator connects the API key in Admin › Integrations › UniFi." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.12",
    date: "2026-11-17",
    sections: [
      {
        fr: "Menu",
        en: "Menu",
        items: [
          { fr: "Nouvelle section Marketing dans le menu de gauche : l'Infolettre y est maintenant (elle n'est plus dans Gestion). L'entrée « Marketing » qui attendait dans Vente est retirée.", en: "New Marketing section in the left menu: the Newsletter is there now (no longer under Management). The placeholder Marketing entry under Sales is gone." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.11",
    date: "2026-11-17",
    sections: [
      {
        fr: "Billets",
        en: "Tickets",
        items: [
          { fr: "Fermer un billet avec un minuteur ouvre d'abord une petite fenêtre à 3 choix, comme pour un projet : saisir le temps maintenant (la grande fenêtre s'ouvre alors), plus tard (le billet va dans le tiroir et le minuteur continue) ou fermer sans temps. La fenêtre de saisie du temps a aussi un bouton pour la réduire dans le tiroir.", en: "Closing a ticket with a timer now first opens a small 3-choice window, like a project: enter the time now (the big window then opens), later (the ticket goes to the drawer and the timer keeps going) or close without time. The time entry window also has a button to minimize it to the drawer." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.10",
    date: "2026-11-17",
    sections: [
      {
        fr: "Billets",
        en: "Tickets",
        items: [
          { fr: "Dans la liste des billets et dans Ma journée, chaque échéance a son propre fond légèrement différent (en alternance) : on voit tout de suite où la date change. Les projets suivent le même fond que les billets (en gardant leur barre et leur numéro mauves), et un billet long terme a son titre en bleu.", en: "In the tickets list and in My day, each due day has its own slightly different background (alternating): you see right away where the date changes. Projects follow the same background as tickets (keeping their purple bar and number), and a long term ticket has its title in blue." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.9",
    date: "2026-11-17",
    sections: [
      {
        fr: "Billets",
        en: "Tickets",
        items: [
          { fr: "Nouveau type de billet : court terme (jaune, comme avant) ou long terme (orange). Il se choisit à la création et se change en tout temps dans le billet; le numéro du billet prend la couleur du type dans les listes, la vue compacte et Ma journée.", en: "New ticket type: short term (yellow, as before) or long term (orange). Pick it when creating and change it any time in the ticket; the ticket number takes the type's colour in the lists, the compact view and My day." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.8",
    date: "2026-11-17",
    sections: [
      {
        fr: "Projets",
        en: "Projects",
        items: [
          { fr: "Le statut d'un projet est maintenant : Planification, En cours, En attente du client, En attente du fournisseur ou Terminé. Il s'affiche sur chaque projet dans Comptabilité › Approbation (onglet Projets).", en: "A project's status is now: Planning, In progress, Waiting on customer, Waiting on vendor or Done. It shows on each project in Accounting › Approvals (Projects tab)." },
          { fr: "Corrigé : la fenêtre « Quelle entrée de temps ? » débordait avec de longues notes et cachait le bouton de confirmation.", en: "Fixed: the “Which time entry?” window overflowed with long notes and hid the confirm button." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.7",
    date: "2026-11-17",
    sections: [
      {
        fr: "Ma journée",
        en: "Ma journée",
        items: [
          { fr: "Ce que tu retires de ta journée disparaît du plan (au lieu d'être grisé). Un bloc est grisé seulement quand son heure est passée, qu'il est terminé ou que tu le mets de côté. Deux boutons au survol d'un bloc : ✓ Terminé (demande le temps final) et ⏭ Continuer un autre jour (grise l'élément pour la journée et propose de mettre à jour l'information ou d'entrer du temps).", en: "What you remove from your day disappears from the plan (instead of being greyed). A block is greyed only when its time has passed, it is finished, or you set it aside. Two buttons on hover: ✓ Done (asks for the final time) and ⏭ Continue another day (greys the item for the day and offers to update the information or enter time)." },
          { fr: "Corrigé : un élément déplacé à la main dans un plan fait par l'IA apparaissait en double, ce qui empêchait aussi de chevaucher deux éléments. Ils peuvent maintenant se chevaucher côte à côte.", en: "Fixed: an item dragged by hand in an AI plan showed up twice, which also stopped two items from overlapping. They can now overlap side by side." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.6",
    date: "2026-11-17",
    sections: [
      {
        fr: "Clients et contrats",
        en: "Clients and contracts",
        items: [{ fr: "Chaque nouveau client reçoit deux contrats à taux horaire, sans date de fin : « Contrat de soutien » (100 $/h, contrat de soutien par défaut) et « Application development » (150 $/h). Admin › Rôles et usagers › Clients : le bouton « Créer les contrats de base » les crée pour les clients actifs existants (le contrat de soutien est créé inactif si le client a déjà un contrat par défaut).", en: "Every new client gets two hourly contracts with no end date: \"Contrat de soutien\" (100 $/h, the default support contract) and \"Application development\" (150 $/h). Admin › Roles and users › Clients: the \"Create the base contracts\" button makes them for the existing active clients (the support contract is made inactive when the client already has a default)." }],
      },
    ],
  },
  {
    id: "2026-11-17.5",
    date: "2026-11-17",
    sections: [
      {
        fr: "Ma journée",
        en: "Ma journée",
        items: [{ fr: "Le plan fait par l'IA laisse 5 minutes entre les éléments et un trou de 15 minutes toutes les 2 heures pour les imprévus (seulement si la journée n'en souffre pas). « Remplir avec l'IA » garde environ 12 % du temps libre en réserve.", en: "The AI plan leaves 5 minutes between items and a 15-minute gap every 2 hours for the unexpected (only when the day does not suffer for it). \"Fill with AI\" keeps about 12% of the free time in reserve." }],
      },
    ],
  },
  {
    id: "2026-11-17.4",
    date: "2026-11-17",
    sections: [
      {
        fr: "Appareils",
        en: "Devices",
        items: [
          { fr: "La page Appareils du menu est active : tous les appareils de tous les clients (Datto RMM), groupés par client (on les ouvre ou on les réduit), avec le dernier utilisateur, ce qu'il faut faire en premier (correctifs, redémarrage, antivirus, fin de support, hors ligne, garantie), les sources (D = Datto, A = agent AKAB à venir) et une fiche à droite avec le contrôle à distance. Le terminal viendra avec l'agent AKAB.", en: "The Devices page of the menu is live: every device of every client (Datto RMM), grouped by client (open or fold them), with the last user, what to do first (patches, reboot, antivirus, end of support, offline, warranty), the sources (D = Datto, A = AKAB agent to come) and a side panel with remote control. The terminal will come with the AKAB agent." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.3",
    date: "2026-11-17",
    sections: [
      {
        fr: "Ma journée",
        en: "My day",
        items: [
          { fr: "Plan de la journée : un bouton « Remplir avec l'IA » analyse tous vos billets, puis vos tâches de projet, vos projets et vos tâches internes (dans cet ordre) et remplit la journée de 8 h à 17 h autour de vos événements Outlook, avec des sprints : un long travail n'avance que d'une partie aujourd'hui, pour que tout progresse et que rien ne reste pour la dernière minute. Vous pouvez ensuite tout ajuster.", en: "Daily plan: a \"Fill with AI\" button looks at all your tickets, then your project tasks, projects and internal tasks (in that order) and fills the day from 8 to 5 around your Outlook events, in sprints: a long job only advances by a part today, so everything moves and nothing is left for the last minute. You can then adjust everything." },
          { fr: "Un bouton « Vider la journée » retire tout ce qui est planifié (les événements Outlook et les plages bloquées restent).", en: "A \"Clear the day\" button removes everything planned (Outlook events and blocked slots stay)." },
          { fr: "La grille montre de 6 h à 19 h. Le travail est planifié entre 8 h et 17 h, mais un bloc glissé à la main reste là où vous le déposez, même avant 8 h, après 17 h ou sur un événement. Les blocs qui se chevauchent sont affichés côte à côte.", en: "The grid shows 6 am to 7 pm. Work is planned between 8 and 5, but a block you drag stays where you drop it, even before 8, after 5 or over an event. Overlapping blocks are shown side by side." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.2",
    date: "2026-11-17",
    sections: [
      {
        fr: "Projets",
        en: "Projects",
        items: [
          { fr: "Le minuteur d'un projet démarre tout seul à l'ouverture et s'affiche en haut de la fenêtre, comme celui d'un billet, avec pause / lecture et un bouton « Saisir le temps ». Le même bouton est dans le tiroir des éléments minimisés, où un minuteur en marche reste visible. L'entrée de temps reprend automatiquement le temps du minuteur.", en: "A project's timer starts by itself when it is opened and shows at the top of the window, like a ticket's, with pause / play and an \"Enter time\" button. The same button is in the drawer of minimized items, where a running timer stays visible. The time entry takes the timer's time automatically." },
          { fr: "Fermer un projet dont le minuteur tourne demande quoi faire : saisir le temps, le jeter, ou attendre (le projet est réduit dans le tiroir et le minuteur continue).", en: "Closing a project whose timer is running asks what to do: enter the time, discard it, or wait (the project is minimized to the drawer and the timer keeps going)." },
        ],
      },
    ],
  },
  {
    id: "2026-11-17.1",
    date: "2026-11-17",
    sections: [
      {
        fr: "Projets",
        en: "Projects",
        items: [
          { fr: "Dans un projet, la tuile Frais est active : on y met le matériel vendu (article de l'inventaire ou frais ponctuel), avec rabais, coût, étiquette et suivi Commandé / Reçu au bureau. Un frais facturable va tout de suite à l'approbation, pour le client du projet. Un projet fait depuis une soumission reçoit ses produits comme frais.", en: "In a project, the Charges tile now works: put the equipment sold there (an inventory item or a one-time charge), with rebate, cost, label and Ordered / Received at the office tracking. A billable charge goes straight to approval for the project's client. A project made from a quote gets its products as charges." },
          { fr: "Les tâches faites d'un projet sont nettement plus foncées (ligne presque noire, texte gris barré) : les tâches ouvertes ressortent.", en: "A project's finished tasks are clearly darker (near-black row, grey struck-out text), so the open ones stand out." },
        ],
      },
    ],
  },
  {
    id: "2026-11-16.4",
    date: "2026-11-16",
    sections: [
      {
        fr: "Dashboard TV",
        en: "Dashboard TV",
        items: [
          { fr: "La télé du hall protège son écran : l'image se décale de quelques pixels toutes les 2 minutes, la luminosité est réglable et l'écran se met au repos hors des heures d'ouverture (horloge pâle qui change de place). Réglages dans Dashboard TV › Gérer › Protection de l'écran.", en: "The lobby TV protects its panel: the picture shifts a few pixels every 2 minutes, the brightness can be set and the screen rests outside opening hours (a dim clock that moves around). Settings in Dashboard TV › Manage › Screen protection." },
        ],
      },
    ],
  },
  {
    id: "2026-11-16.3",
    date: "2026-11-16",
    sections: [
      {
        fr: "Contrats",
        en: "Contracts",
        items: [{ fr: "Une ligne de contrat peut recevoir ou perdre des unités à partir d'un jour : une unité ajoutée en milieu de mois est facturée au prorata (à approuver dans Approbation), une unité retirée crédite ce qui était déjà approuvé.", en: "A contract line can gain or lose units from a given day: a unit added mid-month is billed prorated (queued in Approbation), a unit taken off credits what was already approved." }],
      },
    ],
  },
  {
    id: "2026-11-16.2",
    date: "2026-11-16",
    sections: [
      {
        fr: "Projets",
        en: "Projects",
        items: [{ fr: "La fenêtre d'un projet a un bouton Réduire (en haut) : le projet reste dans le tiroir, comme un billet, et se rouvre en un clic.", en: "A project window has a Minimize button (top): the project waits in the drawer like a ticket and reopens in one click." }],
      },
    ],
  },
  {
    id: "2026-11-16.1",
    date: "2026-11-16",
    sections: [
      {
        fr: "Rappel d'inactivité",
        en: "Inactivity reminder",
        items: [
          { fr: "Ma journée et la liste des billets : un projet a maintenant le même menu qu'un billet (le trait à gauche) : ajouter à ma journée, ouvrir.", en: "Ma journée and the tickets list: a project now has the same menu as a ticket (the line on the left): add to my day, open." },
          { fr: "Admin › Billets : un bouton remet à zéro tous les rappels d'un coup, sans ouvrir chaque billet, tâche ou projet.", en: "Admin › Tickets: one button resets every reminder at once, without opening each ticket, task or project." },
        ],
      },
    ],
  },
  {
    id: "2026-11-15.1",
    date: "2026-11-15",
    sections: [
      {
        fr: "Tri des projets par tâche",
        en: "Projects sorted by task",
        items: [
          { fr: "Un projet est classé selon l'échéance de sa tâche la plus proche (sinon son échéance). Un projet sans tâche clignote, affiche « Aucune tâche » et avertit à l'ouverture.", en: "A project is sorted by the due date of its nearest task (else its own). A project with no task flashes, says \"No task\" and warns when opened." },
        ],
      },
    ],
  },
  {
    id: "2026-11-13.4",
    date: "2026-11-13",
    sections: [
      {
        fr: "Projets et billets mélangés; démarrage d'un projet",
        en: "Mixed projects and tickets; starting a project",
        items: [
          { fr: "Les projets et les billets sont mélangés et triés par échéance dans la liste des billets et dans Ma journée. Boutons Tout / Billets / Projets et Regrouper pour les séparer.", en: "Projects and tickets are mixed and sorted by due date in the tickets list and in Ma journée. Use All / Tickets / Projects and Group to keep them apart." },
          { fr: "Un nouveau projet (à la main, depuis une soumission ou un billet) ouvre une fenêtre : responsable, équipe, courte description et notes. Le tout va dans les notes du projet et le responsable est avisé par courriel et par la cloche.", en: "A new project (by hand, from a quote or from a ticket) opens a pop-up: lead, team, short description and notes. They go in the project's notes and the lead is told by email and by the bell." },
        ],
      },
    ],
  },
  {
    id: "2026-11-13.3",
    date: "2026-11-13",
    sections: [
      {
        fr: "Projets de l'archive",
        en: "Archive projects",
        items: [
          { fr: "Les anciens projets sont maintenant des projets du nouveau format : ils apparaissent dans la liste des billets (P-###), avec leurs tâches, notes, fichiers, temps et facturation.", en: "The old projects are now projects of the new format: they show in the tickets list (P-###), with their tasks, notes, files, time and billing." },
          { fr: "« Archive projets » n'est plus dans le menu.", en: "\"Archive projets\" is no longer in the menu." },
        ],
      },
    ],
  },
  {
    id: "2026-11-13.2",
    date: "2026-11-13",
    sections: [
      {
        fr: "Rappel d'inactivité",
        en: "Inactivity reminder",
        items: [
          { fr: "Un billet, une tâche, un « à faire » ou un projet sans aucune activité clignote dans les listes après 3 jours ouvrables (fins de semaine exclues).", en: "A ticket, task, to-do or project with no activity flashes in the lists after 3 working days (weekends excluded)." },
          { fr: "Si l'échéance est à plus de 3 semaines, le délai passe automatiquement à 6 jours ouvrables.", en: "When the due day is more than 3 weeks away, the delay automatically becomes 6 working days." },
          { fr: "Ouvrir l'élément ou cliquer « Remettre à zéro » relance le compte ; le délai peut aussi être choisi sur l'élément.", en: "Opening the item or clicking \"Reset\" starts the count again; the delay can also be set on the item." },
        ],
      },
      {
        fr: "Une seule date : l'échéance",
        en: "One date: the due day",
        items: [
          { fr: "La date de début et le checkpoint sont retirés partout ; il reste l'échéance (sans heure).", en: "The start date and checkpoint are gone everywhere; only the due day remains (no time)." },
          { fr: "Le tri par défaut des billets, tâches, « à faire » et projets est l'échéance.", en: "The default sort of tickets, tasks, to-dos and projects is the due day." },
          { fr: "Ma journée ne se remplit plus seule : seulement ce que vous y ajoutez.", en: "Ma journée no longer fills itself: only what you add." },
        ],
      },
    ],
  },
  {
    id: "2026-11-13.1",
    date: "2026-11-13",
    sections: [
      {
        fr: "Projets : facturation et import",
        en: "Projects: billing and import",
        items: [
          { fr: "Approbation : le temps des projets s'approuve par mois, puis par projet (fini les jalons).", en: "Approval: project time is approved by month, then by project (no more milestones)." },
          { fr: "Facturation d'un projet : à l'heure, sous contrat, taux spécial, prix fixe ou banque d'heures.", en: "Project billing: hourly, under a contract, special rate, fixed price or bank of hours." },
          { fr: "Fichiers joints aux notes et aux réponses, comme sur un billet.", en: "Files attached to notes and replies, like on a ticket." },
          { fr: "Importer l'archive des anciens projets dans le nouveau format.", en: "Import the old archive projects into the new format." },
          { fr: "Boutons « Transformer en projet » (billet) et « Créer un projet » (soumission).", en: "\"Turn into a project\" (ticket) and \"Create a project\" (quote) buttons." },
        ],
      },
    ],
  },
  {
    id: "2026-11-12.1",
    date: "2026-11-12",
    sections: [
      {
        fr: "Nouveau format des projets",
        en: "New project format",
        items: [
          { fr: "Les projets sont dans la liste des billets (P-###), en violet, avec un filtre Tout / Billets / Projets.", en: "Projects are in the tickets list (P-###), in violet, with an All / Tickets / Projects filter." },
          { fr: "Liste de tâches assignées, notes qui ciblent des tâches, minuteur du projet et entrées de temps.", en: "Assigned task list, notes that tag tasks, project timer and time entries." },
        ],
      },
    ],
  },
];
