# Guide de l'administrateur : gérer les droits des employés

## Le principe
**Donner le minimum nécessaire.** Un droit en trop, c'est un employé qui peut, par erreur ou si son compte est volé, lire, modifier ou envoyer ce qu'il ne devrait pas. Chaque ajout de droit devrait répondre à : « Qu'est-ce qu'il ne peut pas faire sans ça ? »

## Qui devrait avoir quoi
- **Administrateur principal** : 2 personnes maximum (propriétaires). Seul rôle qui touche aux rôles, intégrations, serveur courriel et clés d'API.
- **Administrateur global** : seulement les gens de confiance qui gèrent le quotidien. Il peut tout, sauf ce qui est réservé au principal.
- **Technicien** : le travail terrain. Ni finances, ni RH, ni administration.
- **Lecture seule** : stagiaires, consultants.
Préférez un rôle existant + quelques droits à la carte plutôt que de créer des administrateurs.

## Droits dangereux (à donner au compte-goutte)
| Droit | Pourquoi c'est dangereux |
|---|---|
| `admin.staff` | Équivaut à devenir administrateur : changer les rôles, réinitialiser mots de passe et MFA du personnel. |
| `admin.clients` | Prendre le contrôle de n'importe quel compte client. |
| `admin.roles`, `admin.integrations`, `admin.billing` | Changer qui peut quoi, voir/modifier les intégrations (QuickBooks, Stripe, Microsoft), la facturation. |
| `clientview.use` | Voir le portail comme n'importe quel client (données et factures). |
| `hr.manage` | Salaires, banques d'heures et vacances de tout le monde. |
| `accounting.manage`, `crm.billing` | Approuver, facturer, créer des notes de crédit, changer des contrats. |
| `crm.delete`, `tickets.delete` | Suppressions difficiles à défaire. |
| `inky.release` / `inky.purge` | Libérer ou supprimer du courriel en quarantaine des clients (un faux positif libéré = hameçonnage chez un client). |
| `inky.releaseAkab` | Libérer ou supprimer dans la quarantaine d'**AKAB même**. Les techniciens ne l'ont pas : ils libèrent chez les clients, pas chez AKAB. |
| `outlook.anyMailbox` | Lire la boîte de n'importe qui. |
| `sms.view` | Envoyer des textos et supprimer des conversations. |
| `messages.email` | Envoyer des courriels à tous les clients. |
| `timesheets.manage` | Modifier le temps et les dépenses des autres. |
| Clés d'API avec droit d'écriture | Contournent le MFA ; à réserver à des outils précis. |

Quarantaine Microsoft 365 : le rôle Technicien garde `inky.release` pour tous les clients ; la quarantaine d'AKAB (l'équipe INKY choisie comme celle d'AKAB, ou le locataire de l'accès Microsoft 365 de l'organisation) demande en plus `inky.releaseAkab`, que seuls les administrateurs ont par défaut.

## À l'embauche
1. Créer le compte avec le **rôle le plus bas** qui convient.
2. Exiger le **MFA** (application d'authentification) et activer l'approbation par le téléphone.
3. Ajouter ses droits un à un, selon son poste, avec une note de la raison.
4. Si l'employé suit des clients précis, rien de plus : les clients ne sont pas filtrés par technicien, soyez-en conscient.

## En cours d'emploi
- **Revue trimestrielle** : Admin › Techniciens : qui a quels droits ? Qui n'en a plus besoin ? Les droits s'accumulent avec le temps, retirez-les.
- **Changement de poste** : retirer les droits de l'ancien poste avant d'ajouter ceux du nouveau.
- **Adresses protégées** (Quarantaine Microsoft 365) : gardez les propriétaires sur la liste pour que les techniciens ne voient pas leur courrier.
- **Journal d'activité** : consultez-le régulièrement (connexions inhabituelles, changements de droits, clés d'API, vue-comme-client, créations de comptes).
- Un message « Ce n'est pas moi » sur une approbation push = on prend ça au sérieux (compte suspendu 15 min, administrateurs avertis) : vérifiez immédiatement.

## Au départ d'un employé (le jour même)
1. **Désactiver le compte** (met fin à toutes les sessions).
2. Réinitialiser le MFA et retirer ses téléphones enregistrés.
3. Ses **clés d'API** sont révoquées d'office quand le compte est désactivé (et à tout changement ou réinitialisation de mot de passe ou de MFA) ; vérifier les connexions Microsoft 365 qu'il a liées.
4. Réaffecter ses billets, tâches et projets.
5. Changer les mots de passe partagés qu'il connaissait (coffre, comptes de service, écrans TV).

## Clés d'API et outils externes (Grok, Claude…)
- Une clé par outil, nommée d'après l'outil, **lecture seule** par défaut, **durée limitée**, droits minimaux.
- Ne donnez l'écriture que si l'outil doit agir ; ne mettez jamais de droits financiers.
- Révoquez-la dès que l'outil n'est plus utilisé ou si elle a été partagée.

## Comptes clients
- Donnez l'accès portail **contact par contact**, avec le rôle le plus bas utile. Les rôles « administrateur » chez le client doivent être rares.
- Le droit de gérer les usagers client permet de désactiver d'autres usagers : ne le donnez qu'à l'administrateur du client.
- Les intégrations d'un client (Google, Microsoft, Monday) utilisent **ses propres identifiants** ; AKAB ne voit jamais ses secrets.

## Courriels entrants : méfiance
Un courriel peut mentir sur son expéditeur. Pour toute demande sensible reçue par courriel ou billet (réinitialiser un mot de passe ou un MFA, ajouter un usager, changer un courriel de facturation, libérer de la quarantaine), **confirmez par téléphone** avec la personne, à un numéro que vous connaissez déjà.

## Les 5 habitudes qui comptent le plus
1. MFA partout, approbation par téléphone pour les administrateurs.
2. Très peu d'administrateurs principaux.
3. Droits minimaux, revus chaque trimestre.
4. Départ = désactiver + clés + MFA le même jour.
5. Vérifier par téléphone toute demande sensible venue par courriel.
