/** Texts of the client portal's Google Workspace section (users, groups, licenses, shared drives). */
export const fr = { clientGoogle: {
  "section": "Google Workspace",
  "nav": "Google Workspace",
  "title": "Google Workspace",
  "subtitle": "Votre propre Google Workspace, géré depuis le portail.",
  "subtitleDomain": "Votre Google Workspace — {{domain}}",
  "notConnected": "Google Workspace n'est pas branché. Un administrateur doit entrer la clé du compte de service dans Paramètres admin › Intégrations.",
  "close": "Fermer",
  "tabs": {
    "users": "Utilisateurs",
    "groups": "Groupes et listes",
    "licenses": "Licences",
    "drive": "Disques partagés"
  },
  "password": {
    "title": "Mot de passe temporaire",
    "hint": "Pour {{email}}. La personne devra le changer à sa première connexion.",
    "once": "Il n'est affiché qu'une seule fois : copiez-le maintenant et transmettez-le de façon sécuritaire."
  },
  "users": {
    "search": "Chercher par nom ou courriel (Entrée)",
    "add": "Nouvel utilisateur",
    "addHint": "Le compte est créé dans votre Google Workspace avec un mot de passe temporaire.",
    "givenName": "Prénom",
    "familyName": "Nom de famille",
    "admin": "Admin",
    "suspended": "Suspendu",
    "lastLogin": "Vu {{when}}",
    "neverLogged": "Jamais connecté",
    "reset": "Réinitialiser le mot de passe",
    "resetTitle": "Réinitialiser le mot de passe de {{email}} ?",
    "resetText": "Un nouveau mot de passe temporaire est créé et son mot de passe actuel cesse de fonctionner.",
    "suspend": "Suspendre",
    "suspendTitle": "Suspendre {{email}} ?",
    "suspendText": "La personne ne peut plus se connecter. Rien n'est supprimé : vous pouvez réactiver le compte.",
    "reactivate": "Réactiver",
    "reactivateTitle": "Réactiver {{email}} ?",
    "reactivateText": "La personne pourra se connecter de nouveau.",
    "none": "Aucun utilisateur."
  },
  "groups": {
    "hint": "Un groupe Google sert aussi de liste de distribution : un courriel envoyé à son adresse arrive à tous ses membres.",
    "add": "Nouveau groupe",
    "addHint": "L'adresse doit être dans votre domaine.",
    "f": {
      "name": "Nom",
      "email": "Adresse du groupe",
      "description": "Description (facultatif)"
    },
    "members": "{{count}} membre(s)",
    "none": "Aucun groupe.",
    "delete": "Supprimer",
    "deleteTitle": "Supprimer le groupe {{email}} ?",
    "deleteText": "Le groupe et sa liste de membres sont supprimés. Les comptes des membres ne changent pas.",
    "memberEmail": "Courriel du membre",
    "addMember": "Ajouter",
    "noMembers": "Aucun membre.",
    "role": {
      "MEMBER": "Membre",
      "MANAGER": "Gestionnaire",
      "OWNER": "Propriétaire"
    }
  },
  "licenses": {
    "hint": "Licences attribuées par produit (Google ne donne pas le nombre acheté à ce niveau d'accès).",
    "assigned": "attribuée(s)",
    "none": "Aucune licence trouvée.",
    "products": {
      "101001": "Cloud Identity gratuit",
      "101005": "Cloud Identity Premium",
      "101031": "Google Workspace for Education",
      "101033": "Google Voice",
      "101034": "Gemini",
      "Google-Apps": "Google Workspace",
      "Google-Drive-storage": "Stockage Drive supplémentaire",
      "Google-Vault": "Google Vault"
    }
  },
  "drive": {
    "hint": "Les disques partagés de votre organisation. Les règles de partage et de stockage se règlent dans la console d'administration Google.",
    "none": "Aucun disque partagé."
  },
  "errors": {
    "generic": "Google a refusé la demande ({{code}}).",
    "not_connected": "Google Workspace n'est pas branché.",
    "bad_key": "La clé du compte de service n'est pas valide.",
    "bad_admin_email": "Le courriel de l'administrateur délégué n'est pas valide.",
    "not_delegated": "Le compte de service n'a pas la délégation à l'échelle du domaine pour ces autorisations. Voir les instructions de l'intégration.",
    "unauthorized": "Google refuse ces identifiants.",
    "forbidden": "Cette autorisation manque côté Google.",
    "rejected": "Google a refusé les valeurs envoyées.",
    "already_exists": "Cette adresse existe déjà.",
    "not_found": "Introuvable.",
    "wrong_domain": "L'adresse doit être dans le domaine de votre Google Workspace.",
    "protected_account": "Ce compte est celui que le portail utilise pour gérer Google : il ne peut pas être modifié d'ici.",
    "unreachable": "Google est injoignable pour l'instant."
  }
} };
export const en = { clientGoogle: {
  "section": "Google Workspace",
  "nav": "Google Workspace",
  "title": "Google Workspace",
  "subtitle": "Your own Google Workspace, managed from the portal.",
  "subtitleDomain": "Your Google Workspace — {{domain}}",
  "notConnected": "Google Workspace is not connected. An administrator must enter the service account key in Admin settings › Integrations.",
  "close": "Close",
  "tabs": {
    "users": "Users",
    "groups": "Groups & lists",
    "licenses": "Licenses",
    "drive": "Shared drives"
  },
  "password": {
    "title": "Temporary password",
    "hint": "For {{email}}. They will have to change it at first sign-in.",
    "once": "It is shown only once: copy it now and pass it on securely."
  },
  "users": {
    "search": "Search by name or email (Enter)",
    "add": "New user",
    "addHint": "The account is created in your Google Workspace with a temporary password.",
    "givenName": "First name",
    "familyName": "Last name",
    "admin": "Admin",
    "suspended": "Suspended",
    "lastLogin": "Seen {{when}}",
    "neverLogged": "Never signed in",
    "reset": "Reset password",
    "resetTitle": "Reset the password of {{email}}?",
    "resetText": "A new temporary password is created and the current one stops working.",
    "suspend": "Suspend",
    "suspendTitle": "Suspend {{email}}?",
    "suspendText": "The person can no longer sign in. Nothing is deleted: you can reactivate the account.",
    "reactivate": "Reactivate",
    "reactivateTitle": "Reactivate {{email}}?",
    "reactivateText": "The person will be able to sign in again.",
    "none": "No users."
  },
  "groups": {
    "hint": "A Google group also works as a distribution list: an email sent to its address reaches all its members.",
    "add": "New group",
    "addHint": "The address must be in your domain.",
    "f": {
      "name": "Name",
      "email": "Group address",
      "description": "Description (optional)"
    },
    "members": "{{count}} member(s)",
    "none": "No groups.",
    "delete": "Delete",
    "deleteTitle": "Delete the group {{email}}?",
    "deleteText": "The group and its member list are deleted. The members' accounts do not change.",
    "memberEmail": "Member's email",
    "addMember": "Add",
    "noMembers": "No members.",
    "role": {
      "MEMBER": "Member",
      "MANAGER": "Manager",
      "OWNER": "Owner"
    }
  },
  "licenses": {
    "hint": "Licenses assigned per product (Google does not give the number bought at this level of access).",
    "assigned": "assigned",
    "none": "No licenses found.",
    "products": {
      "101001": "Cloud Identity Free",
      "101005": "Cloud Identity Premium",
      "101031": "Google Workspace for Education",
      "101033": "Google Voice",
      "101034": "Gemini",
      "Google-Apps": "Google Workspace",
      "Google-Drive-storage": "Extra Drive storage",
      "Google-Vault": "Google Vault"
    }
  },
  "drive": {
    "hint": "Your organization's shared drives. Sharing and storage rules are set in the Google Admin console.",
    "none": "No shared drives."
  },
  "errors": {
    "generic": "Google refused the request ({{code}}).",
    "not_connected": "Google Workspace is not connected.",
    "bad_key": "The service account key is not valid.",
    "bad_admin_email": "The delegated administrator email is not valid.",
    "not_delegated": "The service account does not have domain-wide delegation for these scopes. See the integration's instructions.",
    "unauthorized": "Google refuses these credentials.",
    "forbidden": "That permission is missing on Google's side.",
    "rejected": "Google refused the values sent.",
    "already_exists": "That address already exists.",
    "not_found": "Not found.",
    "wrong_domain": "The address must be in your Google Workspace domain.",
    "protected_account": "This is the account the portal uses to manage Google: it cannot be changed from here.",
    "unreachable": "Google cannot be reached right now."
  }
} };
