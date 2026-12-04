/** Texts of the client portal's Gestion O365 page (licensed users, paid subscriptions, new users, licenses). */
export const fr = { clientO365: {
  "nav": "Gestion O365",
  "title": "Gestion O365",
  "subtitle": "Votre propre Microsoft 365 : utilisateurs actifs avec licence, abonnements et licences.",
  "subtitleOrg": "Microsoft 365 — {{name}}",
  "notConnected": "Microsoft 365 n'est pas branché. Un administrateur doit entrer les identifiants de l'application dans Paramètres admin › Intégrations.",
  "close": "Fermer",
  "tabs": {
    "users": "Utilisateurs",
    "subscriptions": "Licences"
  },
  "password": {
    "title": "Mot de passe temporaire",
    "hint": "Pour {{email}}. La personne devra le changer à sa première connexion.",
    "once": "Il n'est affiché qu'une seule fois : copiez-le maintenant et transmettez-le de façon sécuritaire."
  },
  "users": {
    "search": "Chercher par nom ou courriel (Entrée)",
    "licensedOnly": "Seulement les utilisateurs avec licence",
    "add": "Nouvel utilisateur",
    "addHint": "Le compte est créé dans votre Microsoft 365 avec un mot de passe temporaire. Les licences se donnent à la création ou plus tard.",
    "displayName": "Nom complet",
    "givenName": "Prénom",
    "surname": "Nom de famille",
    "username": "Nom d'utilisateur",
    "domain": "Domaine",
    "usageLocation": "Pays d'utilisation (2 lettres, ex. CA)",
    "licenses": "Licences à donner",
    "noLicenses": "Aucune licence",
    "none": "Aucun utilisateur.",
    "manageLicenses": "Gérer les licences",
    "delete": "Supprimer l'utilisateur",
    "deleteTitle": "Supprimer {{email}} ?",
    "deleteText": "Le compte Microsoft 365 est supprimé et ses licences sont libérées. Microsoft le garde 30 jours dans les utilisateurs supprimés, où il peut être restauré.",
    "deleted": "Utilisateur supprimé.",
    "licensesOf": "Licences de {{name}}",
    "licensesHint": "Cochez les licences que la personne doit avoir. Seuls les abonnements payants sont proposés.",
    "save": "Enregistrer",
    "created": "Utilisateur créé.",
    "licenseFailed": "Le compte est créé mais la licence n'a pas pu être donnée ({{error}}).",
    "licensesSaved": "Licences mises à jour."
  },
  "subs": {
    "hint": "Vos abonnements payants. Les licences gratuites et d'essai ne sont pas listées.",
    "purchased": "achetées",
    "assigned": "attribuées",
    "available": "disponibles",
    "none": "Aucun abonnement payant trouvé."
  },
  "errors": {
    "generic": "Microsoft a refusé la demande ({{code}}).",
    "not_connected": "Microsoft 365 n'est pas branché.",
    "bad_tenant": "L'ID du locataire n'est pas valide.",
    "unauthorized": "Microsoft refuse ces identifiants.",
    "not_permitted": "Il manque une autorisation d'application (ou le consentement administrateur) chez Microsoft.",
    "already_exists": "Ce nom d'utilisateur existe déjà.",
    "usage_location_required": "Le pays d'utilisation est obligatoire pour donner une licence.",
    "license_rejected": "Microsoft a refusé la licence (aucune disponible, ou incompatible).",
    "rejected": "Microsoft a refusé les valeurs envoyées.",
    "wrong_domain": "Ce domaine n'est pas un domaine vérifié de votre Microsoft 365.",
    "unknown_license": "Cette licence n'est pas un abonnement payant de votre Microsoft 365.",
    "nothing_to_do": "Rien à changer.",
    "not_found": "Introuvable.",
    "unreachable": "Microsoft est injoignable pour l'instant."
  }
} };
export const en = { clientO365: {
  "nav": "Microsoft 365 management",
  "title": "Microsoft 365 management",
  "subtitle": "Your own Microsoft 365: active licensed users, subscriptions and licenses.",
  "subtitleOrg": "Microsoft 365 — {{name}}",
  "notConnected": "Microsoft 365 is not connected. An administrator must enter the app credentials in Admin settings › Integrations.",
  "close": "Close",
  "tabs": {
    "users": "Users",
    "subscriptions": "Licenses"
  },
  "password": {
    "title": "Temporary password",
    "hint": "For {{email}}. They will have to change it at first sign-in.",
    "once": "It is shown only once: copy it now and pass it on securely."
  },
  "users": {
    "search": "Search by name or email (Enter)",
    "licensedOnly": "Licensed users only",
    "add": "New user",
    "addHint": "The account is created in your Microsoft 365 with a temporary password. Licenses can be given now or later.",
    "displayName": "Full name",
    "givenName": "First name",
    "surname": "Last name",
    "username": "Username",
    "domain": "Domain",
    "usageLocation": "Usage location (2 letters, e.g. CA)",
    "licenses": "Licenses to give",
    "noLicenses": "No license",
    "none": "No users.",
    "manageLicenses": "Manage licenses",
    "delete": "Delete user",
    "deleteTitle": "Delete {{email}}?",
    "deleteText": "The Microsoft 365 account is deleted and its licenses are freed. Microsoft keeps it 30 days in Deleted users, where it can be restored.",
    "deleted": "User deleted.",
    "licensesOf": "Licenses of {{name}}",
    "licensesHint": "Tick the licenses the person should have. Only paid subscriptions are offered.",
    "save": "Save",
    "created": "User created.",
    "licenseFailed": "The account was created but the license could not be given ({{error}}).",
    "licensesSaved": "Licenses updated."
  },
  "subs": {
    "hint": "Your paid subscriptions. Free and trial licenses are not listed.",
    "purchased": "purchased",
    "assigned": "assigned",
    "available": "available",
    "none": "No paid subscription found."
  },
  "errors": {
    "generic": "Microsoft refused the request ({{code}}).",
    "not_connected": "Microsoft 365 is not connected.",
    "bad_tenant": "The tenant ID is not valid.",
    "unauthorized": "Microsoft refuses these credentials.",
    "not_permitted": "An application permission (or admin consent) is missing at Microsoft.",
    "already_exists": "That username already exists.",
    "usage_location_required": "A usage location is required to give a license.",
    "license_rejected": "Microsoft refused the license (none available, or incompatible).",
    "rejected": "Microsoft refused the values sent.",
    "wrong_domain": "That domain is not a verified domain of your Microsoft 365.",
    "unknown_license": "That license is not a paid subscription of your Microsoft 365.",
    "nothing_to_do": "Nothing to change.",
    "not_found": "Not found.",
    "unreachable": "Microsoft cannot be reached right now."
  }
} };
