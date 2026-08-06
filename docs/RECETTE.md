# Prompt de recette — à coller dans l'extension Claude Code pour Chrome

> Copiez tout ce qui suit le trait, depuis « # Recette » jusqu'à la fin.

---

# Recette de bout en bout — Contrôle des remises de chèques

## Ce que tu dois faire

Tu es testeur QA. Teste **https://controle-remise.vercel.app/** de bout en bout :
tu déposes les fichiers, tu lis les résultats, tu vérifies que chaque chiffre et
chaque verdict sont **exacts**, et tu télécharges le classeur pour le contrôler.

Ne te contente pas de vérifier que « ça s'affiche ». Vérifie que **les montants sont
justes** et que **les verdicts sont défendables**. Ce site fait corriger de l'argent
réel : un faux « conforme » laisse passer une erreur, une fausse correction en crée
une.

---

## Le métier, pour que tu saches ce qui est juste

Atlas For Men vend par correspondance. Des clients paient par **chèque**, joint à
un **bon de commande** papier. Tout est scanné dans un PDF, puis les paiements sont
saisis à la main dans un logiciel appelé **SUSI**.

Trois documents décrivent donc le même paiement, et ils ne sont pas toujours
d'accord :

| Document | Ce qu'il porte |
|---|---|
| **le chèque** | un montant en chiffres (la case à droite), un montant en toutes lettres, le nom du **titulaire du compte** |
| **le bon de commande** | le total commandé, le nom **complet et exact du client**, son n° client |
| **l'export SUSI** | ce qui a été **saisi**, ligne par ligne, avec le nom tronqué à la largeur de colonne |

**L'objectif du site : trouver les écarts entre ces trois sources, dire lequel fait
foi, proposer le montant corrigé, et indiquer la page exacte du PDF où vérifier.**

L'agent du service client ouvre le résultat, va lire la page indiquée, et corrige
dans SUSI. Le site ne modifie jamais SUSI lui-même.

## La chaîne complète

```
   PDF scanné (100 pages = 50 clients : chèque, bon, chèque, bon…)
        │
        ▼   AI PDF Extractor (encadré à gauche du site)
   CSV — une ligne par page
        │
        ▼   + les exports SUSI du même lot
   LE SITE : rapproche, contrôle, propose les corrections
        │
        ├──► constats à l'écran
        └──► classeur Excel à 6 feuilles
```

---

## Les règles métier — c'est à cette aune que tu juges

Chacune vient d'une erreur réelle rencontrée en production. **Vérifie-les une par
une**, elles sont testables avec les jeux d'essai fournis plus bas.

| # | Règle | Pourquoi |
|---|---|---|
| 1 | **Le montant en chiffres fait foi.** La somme en lettres est affichée mais n'entre jamais dans le calcul. | l'OCR tronque les lettres bien plus souvent qu'il ne se trompe sur la case |
| 2 | **La case en chiffres prime**, puis le total du bon de commande. Jamais les lettres. | |
| 3 | **Aucune source seule ne corrige contre deux sources qui s'accordent.** Si le bon de commande et SUSI disent la même chose et que seul le chèque diverge, on **ne corrige pas** : on demande de vérifier. | une case lue « 387,88 » alors que tout disait « 38,88 » → 349 € d'erreur évités |
| 4 | **La banque paie sur les lettres.** Si les **euros** en lettres diffèrent des chiffres, ce n'est **jamais conforme** → `À VÉRIFIER`. Si seuls les **centimes** diffèrent et que le montant est confirmé ailleurs, on se tait. | les euros s'écrivent en mots entiers ; les centimes sont abrégés et mal lus |
| 5 | **Le nom du client vient du bon de commande, jamais du chèque.** Un chèque porte le titulaire du compte — parfois deux personnes. | |
| 6 | **Les montants se comptent en centimes entiers.** Aucun arrondi. | 50 × 48,88 en flottants donnait 2 444,000000000003 |
| 7 | **Rien n'est oublié** : client dans le PDF absent de SUSI, saisie sans justificatif, page non extraite — chaque manque est nommé. | |

---

## Prépare tes fichiers d'essai

Crée ces deux fichiers sur ton disque. **Ils sont fictifs** : aucune donnée réelle.

### Fichier 1 — `extraction-qa.csv` (la sortie de l'extracteur)

```
page_number;num_client;nom_client;total_price;type;bank_name;check_number;amount;somme_en_toutes_lettres;montant_chiffres;montant_verifie;montant_concordance;products;order_number;error
1;;M OU MME PAUL DURAND;;cheque;CREDIT TEST;000101;;Quarante cinq euros et 90 centimes;45,90 €;45.90;true;;;
2;0010000001;Monsieur Paul DURAND;45.90;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD001;
3;;Atlas For Men;;cheque;CREDIT TEST;000102;;Soixante douze euros et 40 centimes;72,40 €;72.40;true;;;
4;0010000002;Madame Sophie MARTIN;72.40;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD002;
5;;M OU MME LUC PETIT;;cheque;CREDIT TEST;000103;;Trente euros;300,00 €;300.00;false;;;
6;0010000003;Monsieur Luc PETIT;30.00;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD003;
7;;MME CLAIRE ROUX;;cheque;CREDIT TEST;000104;;Cinquante deux euros et 23 centimes;42,23 €;42.23;false;;;
8;0010000004;Madame Claire ROUX;42.23;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD004;
9;;M OU MME HENRI NOEL;;cheque;CREDIT TEST;000105;;Dix neuf euros et 50 centimes;19,50 €;19.50;true;;;
10;0010000005;Monsieur Henri NOEL;19.50;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD005;
11;;;;;;;;;;;;;;"API error: RATELIMIT_EXCEEDED"
```

### Fichier 2 — `susi-qa.csv` (un export SUSI)

```
;;;;;;;;;;;;;;;;;;;
;Pays;;Lot ;;Opératrice;Nb paiement;Nb annulation;Montant lot;;Devise;Mode paiement;;;;;;;;
;France-fr;;PTEST01;;AA_QA_01;4;0;180,53;;EUR;Chèque;;;;;;;;
;;;;;;;;;;;;;;;;;;;
;Pays;;Date;;Lot;Opératrice;N° Client (CRM ID);;Nom client;;;Montant paiement;;;Montant annulation;Montant Net;Devise;Mode règlement;ID
;France-Français;;10/07/2026;;PTEST01;AA_QA_01;10000001;;DURAND PAUL;;;45,90;;;0,00;45,90;EUR;Chèque;900001
;France-Français;;10/07/2026;;PTEST01;AA_QA_01;10000002;;MARTIN SOPHIE;;;62,40;;;0,00;62,40;EUR;Chèque;900002
;France-Français;;10/07/2026;;PTEST01;AA_QA_01;10000003;;PETIT LUC;;;30,00;;;0,00;30,00;EUR;Chèque;900003
;France-Français;;10/07/2026;;PTEST01;AA_QA_01;10000004;;ROUX CLAIRE;;;42,23;;;0,00;42,23;EUR;Chèque;900004
```

### Ce que ces cinq clients testent

| Client | Situation construite | Verdict attendu |
|---|---|---|
| **DURAND** | tout concorde à 45,90 € | `CONFORME` |
| **MARTIN** | chèque et bon disent 72,40 · SUSI dit **62,40** | `CORRECTION` → 72,40 € · écart **+10,00 €** |
| **PETIT** | case OCR **300,00** · bon **30,00** · SUSI **30,00** | **règle 3** : `À VÉRIFIER`, **aucune correction** ; au pont, sous *Lectures de chèque douteuses* |
| **ROUX** | chiffres 42,23 partout · lettres **« Cinquante deux euros et 23 centimes »** = 52,23 | **règle 4** : `À VÉRIFIER`, euros différents, **aucune correction** |
| **NOEL** | dans le PDF, **absent de SUSI** | `NON SAISI` — 19,50 € à saisir |
| page 11 | extraction en échec | `À RÉEXTRAIRE` |

---

## Le déroulé du test

### 1. Chargement de la page

- La page s'affiche sans erreur dans la console (ouvre les DevTools).
- L'encadré **PDF Extractor** est visible à gauche et **déjà ouvert**, sans clic.
- Les deux zones de dépôt sont à droite : *Extraction du PDF* et *Exports SUSI*.
- Le bouton **Lancer le contrôle** est **désactivé** tant qu'il manque un fichier.
- Redimensionne la fenêtre à ~800 px de large : la mise en page passe sur une
  colonne, rien ne déborde horizontalement.
- Bascule le thème clair/sombre du système : les deux doivent rester lisibles.

### 2. Dépôt des fichiers

- Dépose `extraction-qa.csv` dans **Extraction du PDF** (bouton *ou* glisser-déposer :
  teste les deux). Le site doit annoncer **11 pages · 5 paires reconstituées** et
  **1 page non extraite (11)**.
- Dépose `susi-qa.csv` dans **Exports SUSI**. Le site doit annoncer
  **lot PTEST01 · 4 paiements**.
- Le bouton **Lancer le contrôle** devient actif.

### 3. Le contrôle

Clique sur **Lancer le contrôle**, puis vérifie **chaque point** :

**Les tuiles de synthèse**
- `Corrections` = **1** (MARTIN)
- `Non saisis` = **1** (NOEL)
- `À vérifier` ≥ **2** (PETIT et ROUX)
- `Total saisi SUSI` = **180,53 €**, en **vert**
- `Total des chèques lus` = **480,03 €** — volontairement gonflé par la mauvaise
  lecture de PETIT ; le pont l'explique juste en dessous
- `Écart des totaux` = **+299,50 €**, annoncé **non concluant** (l'extraction est
  incomplète : une page en échec)

**Le pont entre les deux totaux** — c'est le point le plus important

Il doit afficher **exactement** ceci, au centime près :

```
  Total des chèques lus                              480,03 €
− Montants mal saisis            1 client            − 10,00 €     Madame Sophie MARTIN
− Lectures de chèque douteuses   1 client           − 270,00 €     Monsieur Luc PETIT
− Clients non saisis dans SUSI   1 client            − 19,50 €     Monsieur Henri NOEL
= Total saisi SUSI               4 lignes            180,53 €
  ✓ Contrôle : la somme des postes retombe exactement sur le total SUSI.
```

Trois points à ne pas manquer :

- **480,03 €** inclut les **300,00 €** mal lus sur le chèque de PETIT. C'est normal :
  ce total n'est que la somme de ce que la lecture a produit, pas un total de
  contrôle. Le pont est là pour l'expliquer.
- PETIT doit être sous **« Lectures de chèque douteuses »**, **pas** sous « Montants
  mal saisis ». La saisie SUSI est correcte ; c'est la lecture qui est fautive.
  **S'il apparaît sous « mal saisis », c'est un défaut : le pont contredirait le
  constat.**
- La dernière ligne doit être **verte** avec un résidu de **0,00 €**. Si elle est
  rouge, c'est un défaut grave : signale-le.

Le poste **Clients non saisis dans SUSI** doit être **ouvert d'office** et nommer
**Monsieur Henri NOEL**, avec ses pages 9 / 10.

**Les constats, un par un**

Pour chacun des cinq clients, déplie le constat et vérifie que le verdict et le
raisonnement correspondent au tableau plus haut. Contrôle en particulier :

- **MARTIN** : la correction vise **72,40 €**, l'écart affiché est **+10,00 €**,
  et l'en-tête montre `62,40 € → 72,40 €`.
- **PETIT** : le constat doit dire que **le bon de commande et SUSI portent tous
  deux 30,00 €** et que c'est la lecture du chèque qui est douteuse.
  **Montant corrigé doit être vide (`—`).** Si le site propose de corriger vers
  300,00 €, **c'est un défaut grave : signale-le.**
- **ROUX** : le constat doit mentionner que **la banque paie sur les lettres** et
  parler d'un écart possible de **10,00 €**. **Aucune correction proposée.**
- **NOEL** : `NON SAISI`, nommé **Monsieur Henri NOEL** (le nom du **bon de
  commande**, pas `M OU MME HENRI NOEL` du chèque).
- **DURAND** : `CONFORME`.
- **MARTIN** (chèque page 3, où le chèque porte « Atlas For Men ») : le nom affiché
  doit être **Madame Sophie MARTIN**, jamais « Atlas For Men ».

**Cohérence de l'affichage** — cherche ces contradictions
- Un constat `CONFORME` ne doit **jamais** afficher « à vérifier » en orange.
- Aucun montant ne doit s'afficher avec **deux symboles €** (`43,87 € €`).
- Un marqueur ne doit jamais être **collé** au texte qui le précède.
- Chaque ligne doit porter **la page du chèque et la page du bon de commande**.

**Les filtres et la recherche**
- Les pastilles de gravité filtrent bien, et leurs compteurs sont exacts.
- La recherche par nom, par montant et par lot fonctionne.
- **Tout déplier / Tout replier** bascule bien.

### 4. Les téléchargements

Clique sur **Télécharger tout (Excel)**. Ouvre le fichier et vérifie :

- Le nom du fichier porte **le lot et la date** : `controle-PTEST01-….xlsx`
- **Six onglets** : `SUSI corrigé` · `Vérification` · `Constats` ·
  `Écart des totaux` · `Clients non saisis` · `Synthèse`

**Onglet `SUSI corrigé`** — il doit reproduire la mise en page de l'export SUSI :
- bloc d'en-tête du lot en haut, en-tête du détail à la même ligne que l'original
- **ligne verte** = montant corrigé (MARTIN), **ligne rouge** = client à saisir (NOEL)
- les lignes rouges sont **en fin de tableau**, jamais insérées au milieu
- une ligne `Total` avec la **somme exacte des montants corrigés**, suivie de
  `Total SUSI d'origine` et de `Écart apporté par la correction`
- les montants sont de **vrais nombres** (clique une cellule : la barre de formule
  montre un nombre, pas du texte), au format `#,##0.00`
- l'en-tête est **figé** et le **filtre automatique** est posé

**Onglet `Vérification`** — la liste de travail :
- une ligne par constat à traiter, **aucun `CONFORME`**
- 24 colonnes, dont **Constat**, **Comment le résoudre**, **Page PDF — chèque**,
  **Page PDF — bon de commande**
- les lignes sont **teintées selon la gravité**

Clique ensuite sur **Télécharger tout (CSV)** : il doit reprendre le tableau au
format SUSI, avec `;` comme séparateur, et s'ouvrir correctement dans Excel
(accents intacts).

### 5. Robustesse — essaie de le casser

- Dépose un fichier **vide**, un `.txt` quelconque, une **image**.
  → un message d'erreur clair, pas de page blanche, pas d'erreur console.
- Dépose le CSV d'extraction **dans la zone SUSI** et inversement.
  → message compréhensible.
- Clique **Vider** : tout doit disparaître, le bouton redevenir inactif.
- Relance le contrôle **deux fois de suite** : le résultat doit être **identique**.
- Navigue **au clavier seul** (Tab) : le focus doit rester visible partout.

### 6. Confidentialité — c'est une promesse du produit

Onglet **Réseau** des DevTools, puis relance un contrôle complet :

- **Aucune requête sortante ne doit partir** pendant le traitement des fichiers.
  La politique `connect-src 'none'` l'interdit ; si tu vois une requête, c'est un
  défaut grave.
- Le seul domaine tiers autorisé est celui de l'extracteur, **et seulement dans son
  cadre**.
- Vérifie que ces adresses renvoient **404** :
  `/README.md` · `/docs/RAPPORT.md` · `/local/ocr_bdc.py` · `/n8n/n8n_procedure_v3.py`
  → le dépôt contient tout le projet, mais seul le site doit être servi.

---

## Ce que je veux dans ton rapport

Pour chaque étape : **conforme** ou **défaut**. Pour chaque défaut :

1. ce que tu as fait, pas à pas
2. ce que tu attendais, et **pourquoi** (la règle métier concernée)
3. ce que tu as obtenu, avec la capture ou le texte exact
4. la gravité : **bloquant** (un montant faux, une fausse correction, une fuite
   réseau) · **majeur** (un verdict discutable, une information manquante) ·
   **mineur** (formulation, mise en page)

Termine par un avis franc : **cet outil peut-il être confié à un agent du service
client pour corriger de l'argent réel ?** Si non, dis ce qui manque.

Un dernier point : si un montant affiché te paraît juste mais que tu ne peux pas
le **recalculer toi-même** à partir des trois sources, dis-le. Un chiffre
invérifiable est un chiffre qu'on ne peut pas signer.
