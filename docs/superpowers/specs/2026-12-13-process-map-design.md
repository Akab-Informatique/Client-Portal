# Carte des processus — conception

Date : 2026-12-13. Demandée par Alexandre (propriétaire d'AKAB).

## Intention

Cartographier tous les processus d'AKAB dans un éditeur visuel à la Visio : AKAB à la racine, puis
les grandes branches (Marketing, RH, Finance, Service…), puis les processus, puis les étapes.
Deux usages :

1. **Piloter l'automatisation** : chaque processus et chaque étape porte un état (manuel,
   partiellement automatisé, automatisé) et des idées d'automatisation (priorité, responsable,
   statut) ; une idée peut devenir une tâche d'Opérations pour être vraiment faite.
2. **Expliquer l'entreprise à Claude** : la carte est une description lisible par machine de
   « qui fait quoi, comment, avec quel outil » chez AKAB. Claude la lit **et l'écrit** par le
   serveur MCP du portail (par ex. « décris le processus de facturation mensuelle à partir des
   procédures »).

## Objectifs

- Une carte libre : boîtes déplaçables, flèches de flux entre n'importe quelles étapes (même
  d'une branche à l'autre), en plus du lien parent → enfant.
- Chaque élément a un vrai texte (description, qui, outil, déclencheur, résultat), pas seulement
  un libellé.
- État d'automatisation visible d'un coup d'œil (couleur), avec un pourcentage remonté par
  branche.
- Idées d'automatisation par élément ; bouton « Créer une tâche » qui la met dans une liste de
  Tâches « Automatisation » ; le statut de l'idée suit ensuite celui de la tâche.
- Liens vers ce qui existe déjà dans le portail : module, procédure (SOP), article de la base de
  connaissances, tâche, liste de tâches, flux de travail, ou une adresse web.
- Une vue **arbre** des mêmes données, pour chercher et filtrer (ex. « tout ce qui est manuel »).
- Outils MCP pour lire toute la carte, lire un élément, créer / modifier / déplacer / supprimer
  des éléments, des flèches, des idées et des liens.

## Non-objectifs

- Pas d'accès pour les techniciens ni les clients ; pas de collaboration en direct.
- Pas d'exportation PDF / image (le navigateur imprime si besoin ; à ajouter plus tard).
- Pas d'exécution : la carte décrit, elle ne déclenche aucune automatisation.
- Pas de versions / historique de la carte (le journal d'activité suffit).

## Anti-objectifs (échec même si « ça marche »)

- Une carte qu'il faut repositionner à la main à chaque ajout.
- Des données que Claude ne peut pas lire en une seule requête compacte.
- Un module visible ou modifiable par quelqu'un d'autre que les administrateurs principaux.
- Une idée qui dort dans la carte alors qu'une tâche existe déjà ailleurs pour elle (doublon de
  statut à tenir à la main).

## Contraintes (du dépôt)

- CSP stricte, pas de script externe : la librairie est empaquetée par Vite. `style-src` permet
  `'unsafe-inline'` (vérifié dans `server/app.ts`), React Flow fonctionne.
- Module dans `shared/permissions.ts`, chaque route protégée par `requirePermission`, `requireStaff`.
- Textes FR + EN (`src/i18n/processMap.ts`, fusionné dans `src/i18n/index.ts`).
- Migration Drizzle **0236** (0235 = Flotte est la dernière sur master) ; le `when` du journal doit
  être postérieur à celui de 0235.
- Tests dans `tests/processMap.test.ts` ; entrée `WHATS_NEW` ; section CLAUDE.md puis
  `npm run knowledge` ; note Obsidian ; travail sur une branche `feat/process-map` ; rien poussé
  sans l'accord d'Alexandre.
- Interface : charger le skill `design-taste-frontend`, marque AKAB (encre `#0a0a0b`, papier,
  dégradé or, Bricolage Grotesque / Instrument Sans), thème sombre par défaut.

## Approches considérées

1. **React Flow (`@xyflow/react`) + vue arbre — choisie par Alexandre.** Éditeur complet prêt
   (déplacement, zoom, flèches, sélection, mini-carte), nœuds dessinés sur mesure. ~60 Ko chargés
   seulement sur la page (chargement paresseux comme les autres pages).
2. Canevas maison (comme HexaLink AI) : aucune dépendance, mais tout l'éditeur est à coder ;
   moins solide.
3. Arbre + fiche seulement : simple, mais rien de Visio et les flux deviennent une liste.

## Décisions prises (par Alexandre)

- Carte libre, pas une hiérarchie stricte : flèches de flux permises partout.
- Seul Alexandre l'utilise (en pratique : les administrateurs principaux, donc aussi Jonathan).
- L'IA = Claude par le MCP, en lecture et en écriture.
- Idées : option B — une idée peut devenir une tâche d'Opérations et son statut suit la tâche.
- Rendu : React Flow + vue arbre.

## Conception

### Droits

- Module `processMap`, droits `processMap.view` (voir, et lire par le MCP) et `processMap.edit`
  (tout modifier). Les deux dans `MASTER_ONLY` : `lockMasterRights()` les retire de tout autre
  rôle. Ils **ne sont pas** dans `FORBIDDEN` de `server/lib/apiKeys.ts` : la clé d'API de Claude,
  appartenant à Alexandre, peut les porter (c'est voulu, contrairement à la Flotte).
- Entrée de menu **Carte des processus** (`/process-map`, section `management`, icône `Workflow`
  ou `Network` de lucide).

### Données (migration 0236)

`process_nodes`
- `id` uuid, `parent_id` uuid null (FK self, `on delete restrict`), `kind`
  `root | branch | process | step`, `title` (≤ 120), `description` text (≤ 8000), `owner_role`
  text (qui le fait, texte libre : « Technicien », « Camille »…), `owner_user_id` uuid null
  (staff), `tools` text (outils utilisés), `trigger` text, `output` text, `frequency` text
  (« chaque mois », « à chaque billet »…), `automation` `manual | partial | auto | null`
  (null = non évalué ; root et branch : toujours null, leur état est calculé), `x` / `y` real
  (position sur la carte), `width` / `height` real null, `color` text null (jeton, pas de hex
  libre), `position` int (ordre parmi les frères, pour l'arbre), `created_at`, `updated_at`,
  `updated_by`.
- Une seule racine (`kind = root`), faite par la migration avec le titre « AKAB ». Règles :
  root sans parent ; branch sous root ; process sous branch **ou** sous un autre process
  (sous-processus) ; step sous process. Sinon `node_kind_invalid`. Pas de boucle
  (`node_cycle`).
- Branches de départ créées par la migration : Marketing, Vente, Service, Finance, RH,
  Administration (choix du constructeur ; Alexandre les renomme / supprime).

`process_edges` — les flèches de flux (le lien parent → enfant n'est pas ici, il vient de
`parent_id`)
- `id`, `source_id`, `target_id` (FK nodes, `on delete cascade`), `label` text null (≤ 80),
  `kind` `flow | data | trigger` (style de trait), `created_at`. Pas de doublon
  (source, target, kind) ; pas de flèche vers soi-même.

`process_ideas`
- `id`, `node_id` (cascade), `title` (≤ 160), `description` text, `priority`
  `low | medium | high | critical`, `owner_user_id` null (staff actif), `status`
  `idea | planned | doing | done | dropped`, `task_id` uuid null (FK `pipeline_tasks`,
  `on delete set null`), `gain` text null (gain attendu, ex. « 2 h / semaine »),
  `position`, horodatages.

`process_links`
- `id`, `node_id` (cascade), `kind` `module | sop | kb | task | list | workflow | url`, `ref`
  text (clé de module, id de SOP / article / tâche / liste, clé de flux, ou adresse https),
  `label` text (nom copié au moment du lien, rafraîchi à la lecture quand la cible existe),
  `created_at`. Une cible qui n'existe plus est montrée « introuvable », jamais supprimée
  automatiquement.

### Idée → tâche (option B)

- `POST /api/process-map/ideas/:id/task` (`processMap.edit` **et** `pipeline.edit`) : crée une
  tâche de Tâches sur la liste partagée **« Automatisation »** (faite au premier usage, partagée,
  restreinte aux administrateurs principaux — `everyone = false`, membres = qui la crée), titre =
  l'idée, instructions = description + « Processus : Branche › Processus › Étape » + lien vers la
  carte, priorité = celle de l'idée, assignée au responsable de l'idée. Une seule tâche par idée
  (`idea_has_task`). Passe par les helpers existants (`resolveList`, création de tâche de
  `server/routes/pipeline.ts` ou sa fonction de service) pour garder les règles de visibilité.
- **Statut dérivé** : quand `task_id` est posé, le statut lu de l'idée vient de la tâche
  (`todo → planned`, `doing`/`blocked → doing`, `done → done`) ; le statut stocké ne sert plus
  que si la tâche disparaît. Pas de copie à tenir en synchro.
- La tâche ne pointe pas vers l'idée (aucune colonne ajoutée à `pipeline_tasks`) ; le lien se fait
  par `process_ideas.task_id`.

### État calculé

- Pour un processus qui a des étapes évaluées : l'état affiché reste le sien (saisi), mais la fiche
  montre aussi « étapes : 3 manuelles, 1 partielle, 2 automatisées ».
- Pour une branche et la racine : pourcentage d'automatisation = moyenne pondérée des processus
  évalués (manuel 0, partiel 0,5, auto 1) + nombre non évalués. Calculé à la lecture.

### API (`server/routes/processMap.ts`, montée à `/api/process-map`, staff seulement)

- `GET /` (`view`) : toute la carte en un appel — nœuds, flèches, idées (statut dérivé), liens
  (libellé rafraîchi), stats par branche. C'est aussi ce que lit Claude.
- `POST /nodes`, `PATCH /nodes/:id`, `DELETE /nodes/:id` (`edit`). Création : sans `x/y`, la
  position est calculée (sous le parent, à droite du dernier frère). Suppression : refusée si le
  nœud a des enfants (`node_has_children`) sauf `?cascade=1` ; la racine ne se supprime jamais.
  `PATCH` accepte `parentId` (déplacer dans l'arbre, mêmes règles).
- `PUT /layout { nodes: [{ id, x, y }] }` (`edit`) : enregistre les positions après un glisser
  (un appel par fin de glisser, débouncé côté écran).
- `POST /edges`, `PATCH /edges/:id`, `DELETE /edges/:id`.
- `POST /nodes/:id/ideas`, `PATCH /ideas/:id`, `DELETE /ideas/:id`, `POST /ideas/:id/task`.
- `POST /nodes/:id/links`, `DELETE /links/:id` ; la cible est vérifiée (SOP / article / tâche /
  liste existent et sont visibles par la personne ; module = clé de `STAFF_MODULES` ; flux = clé
  de `WORKFLOWS` ; url = https seulement). `GET /link-targets?kind=&q=` pour le sélecteur.
- Toutes les écritures sont auditées (`process_map.node_created`, `…_updated`, `…_deleted`,
  `edge_*`, `idea_*`, `idea_task_created`, `link_*`) sans le texte complet.

### MCP (`server/lib/mcpProcessTools.ts`, ajoutés à `TOOLS`)

Chaque outil appelle la route du portail avec la même clé (règle existante de `mcpTools.ts`).
- Lecture (`processMap.view`) : `process_map` (vue compacte : arbre indenté avec id, type, titre,
  état, nombre d'idées ouvertes, et la liste des flèches) et `get_process` (un nœud avec tout son
  texte, ses enfants, ses flèches entrantes / sortantes, ses idées, ses liens, son chemin).
- Écriture (`processMap.edit` + clé en écriture) : `upsert_process_node` (créer si pas d'id,
  sinon modifier ; parent par id ou par chemin « Service › Facturation »),
  `delete_process_node`, `link_process_steps` (créer / supprimer une flèche),
  `add_process_idea` / `update_process_idea`, `process_idea_to_task`, `link_process_item`.
- Les descriptions des outils expliquent le modèle (racine → branche → processus → étape,
  champs qui / outil / déclencheur / résultat, états) pour que Claude remplisse bien.

### Écran (`src/pages/processMap/`)

- Page `ProcessMapPage.tsx`, en-tête avec bascule **Carte / Arbre**, recherche, filtres d'état
  (manuel / partiel / auto / non évalué / avec idées ouvertes), légende. Chargée paresseusement
  (`pageLoaders`) pour que React Flow ne pèse que sur cette page.
- **Carte** (`MapCanvas.tsx`, `@xyflow/react`, style importé localement) : nœuds sur mesure par
  type (racine en pilule or, branche en grande carte, processus, étape plus petite), pastille
  d'état colorée (rouge manuel, ambre partiel, vert auto, gris non évalué), compteur d'idées,
  pourcentage sur les branches. Traits parent → enfant discrets (générés depuis `parent_id`,
  non supprimables à la main), flèches de flux en or avec libellé. Glisser = déplacer (positions
  sauvegardées) ; tirer d'une poignée vers un autre nœud = nouvelle flèche ; bouton « + » sur un
  nœud = enfant placé automatiquement ; Suppr = supprimer (confirmation). Mini-carte, zoom,
  « Ajuster à l'écran ». Les filtres estompent ce qui ne correspond pas.
- **Arbre** (`MapTree.tsx`) : arbre repliable, même pastilles, glisser pour changer de parent /
  d'ordre (`@dnd-kit`, déjà dans le projet).
- **Fiche** (`NodePanel.tsx`, panneau à droite, ouvert par un clic dans l'une ou l'autre vue) :
  titre, type, état (3 boutons), qui / outils / déclencheur / résultat / fréquence, description
  (`AiTextarea`), onglets **Idées** (liste, priorité, responsable, statut, bouton « Créer une
  tâche » puis lien vers la tâche avec son statut réel), **Liens** (ajouter par type avec
  recherche, ouvrir), **Flux** (flèches entrantes / sortantes).

### Tests (`tests/processMap.test.ts`)

Droits (technicien et administrateur global refusés, administrateur principal permis), règles de
type et de boucle, suppression refusée avec enfants / cascade, racine indélébile, flèches (doublon,
soi-même), idée → tâche (liste créée une fois, tâche unique, statut dérivé, tâche supprimée →
statut stocké), liens vérifiés (SOP inexistante refusée, url http refusée), `GET /` complet, outils
MCP lecture / écriture avec une clé (et refus sans écriture).

### Documentation

Entrée `WHATS_NEW`, section « Carte des processus » dans CLAUDE.md, `npm run knowledge` (avec la
règle d'accès du chunk = `processMap.view` dans `server/knowledge/access.ts`), mise à jour de la
note Obsidian `10-Projets/Portail Client`.

## Précisions après relecture (choix de Claude, à vérifier par Alexandre)

1. **Liste « Automatisation »** : faite au premier usage, partagée, restreinte ; membres = **tous
   les administrateurs principaux actifs** à ce moment (donc Alexandre et Jonathan). Ses tâches
   deviennent donc « private » pour les autres (`setListAudience`, `pipelineLists.ts:72`), ce qui
   est voulu.
2. **Création de tâche** : extraire de `POST /tasks` (`server/routes/pipeline.ts:802`) une
   fonction de service `createPipelineTask(...)` (résolution de liste, insertion, responsables,
   cloche `pipeline.assigned`, audit) utilisée par la route et par la carte. Le comportement de
   `POST /tasks` ne change pas ; ses tests existants doivent passer tels quels.
3. **Droits pour idée → tâche** : `processMap.edit` **et** `pipeline.edit`, aussi pour l'outil MCP
   `process_idea_to_task` (la clé de Claude doit avoir les deux cochés ; la description de l'outil
   le dit).
4. **Statut dérivé** : suit la tâche en direct (rouverte → l'idée redevient `planned` / `doing`).
   Si la tâche n'est pas visible par la personne (ou a été supprimée), on montre le statut stocké
   et `taskVisible: false`.
5. **Vérification des liens** : chaque type passe par la règle de visibilité de son propre module
   (`seenBy` pour une tâche, `visibleLists` pour une liste, règles de brouillon des SOP et des
   articles), pas une simple existence.
6. **Racine et branches de départ** : pas d'insertion dans la migration SQL ; une fonction
   idempotente `ensureProcessRoot()` les crée au démarrage (dans `seed()`) **et** au premier
   `GET /` si absentes, pour que les tests aient toujours une racine. Les branches de départ ne
   sont créées que si la carte est vide (jamais recréées après suppression).
7. **Dépendance** : ajouter `@xyflow/react`. `package-lock.json` a déjà une modification non
   commitée qui n'est pas de ce travail : la regarder avant, et ne committer que la part de ce
   travail.

## Laissé au constructeur

- Disposition précise du placement automatique (espacements).
- Choix des icônes et des jetons de couleur, dans la marque.
- Découpage des fichiers et des composants.
- Débounce des sauvegardes de positions.
