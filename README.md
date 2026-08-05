# Contrôle des paiements par chèque — Atlas For Men

Chaîne complète de **vérification et de correction** des remises de chèques :
lecture des bons de commande et des chèques scannés, rapprochement avec les
exports SUSI, correction des montants mal saisis.

```
   PDF des bons de commande et chèques
              │
              ▼
   ┌──────────────────────┐   extracteur/  ·  Express + React + Gemini
   │   AI PDF Extractor   │   convertit chaque page en image (pdftoppm)
   │                      │   puis la fait lire par Gemini 2.5 Flash
   └──────────┬───────────┘
              │  .csv — une ligne par page
              ▼
   ┌──────────────────────┐   site/  ·  page statique, zéro dépendance
   │  Contrôle des remises│   rapproche le CSV et les exports SUSI,
   │                      │   propose les corrections, produit le classeur
   └──────────┬───────────┘
              │
              ├──► classeur Excel au format SUSI, corrigé
              └──► n8n/  ·  workflows de contrôle planifié
```

**En ligne : https://controle-remise.vercel.app** (déployé depuis
[`SergioHAZARY/controle-remise`](https://github.com/SergioHAZARY/controle-remise),
qui ne contient que `site/`)

---

## Ce dépôt ne contient aucune donnée

Le dossier de travail pèse **1,4 Go**, dont l'essentiel est de la donnée :
chèques scannés avec numéros de compte, exports SUSI nominatifs, images de chèques
redressés. S'y ajoutent la clé de l'API n8n et les accès SFTP.

**Rien de tout cela n'est ici, et rien ne doit y entrer.** Un historique Git est
définitif, et un dépôt privé peut devenir public d'un clic.

`site/assembler_depot.js` reconstruit ce dépôt à partir du dossier de travail, par
**liste blanche**, et refuse de publier s'il trouve un secret ou un fichier de
données. Il connaît les formes de clés usuelles (JWT n8n, `AIza…` Google,
`sk-…` OpenAI, `ghp_…` GitHub, `vca_…` Vercel, clés privées PEM) et les extensions
de données (`.pdf`, `.xls`, `.xlsx`, images).

Quelques patronymes réels subsistent dans `docs/` et dans les assertions de
`site/test_moteur.js` : ce sont les cas d'étude qui ont fondé les règles, et les
anonymiser rendrait le raisonnement incompréhensible. Le contrôle les tolère **là
et seulement là** ; ailleurs, leur présence est traitée comme une fuite et bloque
la publication.

---

## Ce qu'il faut pour travailler

### Les données, à récupérer séparément

| Dossier attendu | Contenu |
|---|---|
| `cp afm/` | les PDF de bons de commande et les exports SUSI `.xls`, par lot |
| `site/extraction_essai.csv` | un extrait d'export de l'extracteur, pour les tests |

Sans ces fichiers, `site/test_moteur.js` ne peut pas tourner : il lit les **vrais**
exports SUSI, parce qu'un test sur des données inventées ne prouve rien sur un
format binaire.

### Les secrets, jamais dans le dépôt

| Variable | Pour quoi |
|---|---|
| `AI_INTEGRATIONS_GEMINI_API_KEY` | l'extracteur (fournie par Replit) |
| `AI_INTEGRATIONS_GEMINI_BASE_URL` | idem |
| `ANTHROPIC_API_KEY` | `local/ocr_bdc.py`, lecture des chèques par vision |
| `N8N_KEY` | les générateurs de `n8n/` |

---

## Les trois composants

### `site/` — le contrôle des remises

Une page statique, **sans aucune dépendance**. Les trois lecteurs de fichiers sont
écrits à la main :

| Format | Comment |
|---|---|
| CSV | délimiteur deviné, guillemets, retours à la ligne, UTF-8 ou Windows-1252 |
| XLS | BIFF8 dans un conteneur OLE — FAT, répertoire, mini-flux, `SST` / `LABELSST` / `NUMBER` / `RK` / `MULRK` / `FORMULA` |
| XLSX | zip + XML, décompressé par `DecompressionStream` |

Un écrivain `.xlsx` est également écrit de zéro : zip en méthode stockée, XML
SpreadsheetML, remplissages et bordures.

Pourquoi sans bibliothèque : les fichiers ne quittent pas le navigateur, aucun code
tiers ne les voit passer, et rien ne casse parce qu'un CDN a bougé.

```bash
node site/test_moteur.js      # 222 vérifications du calcul
node site/verifier.js         # revue statique de la page
node site/construire.js       # regénère depot/ et la version autonome
node site/assembler_depot.js  # regénère ce dépôt-ci
```

`site/moteur.js` ne touche jamais au DOM : toute la logique y est testable sous
Node. `site/index.html` ne fait que l'afficher.

### `extracteur/` — AI PDF Extractor

Le projet Replit, tel qu'il tourne. `server/pdf-processor.ts` convertit les pages
avec `pdftoppm` (poppler, binaire natif) puis appelle **Gemini 2.5 Flash** page par
page, six en parallèle, avec reprise exponentielle sur les erreurs de débit.

```bash
cd extracteur && npm install && npm run dev
```

`node_modules`, `dist` et `attached_assets` ne sont pas ici — le premier se
reconstruit, le dernier contient un vrai bon de commande client.

Il tourne aussi sur Replit :
`git+ssh://git@ssh.riker.replit.dev:/home/runner/workspace`

### `n8n/` — les workflows

Générateurs Python de workflows n8n, poussés par l'API publique de l'instance.
`n8n_procedure_v3.py` est le contrôle planifié ; `n8n_resultat.py` ajoute la couche
de restitution. Voir [`docs/N8N.md`](docs/N8N.md).

---

## Les règles métier, et pourquoi

Elles ont toutes été apprises sur des cas réels. Chacune a un test de régression.

| Règle | Le cas qui l'a imposée |
|---|---|
| **Le montant en chiffres fait foi ; les lettres sont une indication** | un chèque de 48,88 € dont l'OCR a rendu `quarante huit E. quatres`, lu 48,04 € — l'outil proposait de corriger une saisie juste |
| **La case en chiffres du chèque prime sur `amount`** | un chèque de 64,87 € dont les « 87 cts » manuscrits n'ont pas été lus |
| **Aucune source seule ne corrige contre deux sources concordantes** | une case lue `387,88` quand le bon de commande et SUSI disaient tous deux `38,88` — 349 € d'erreur évités |
| **La banque paie sur les lettres : un désaccord sur les euros n'est jamais « conforme »** | un chèque de 29,89 € portant « Trente neuf euros et 89 Cts » — 10 € possiblement crédités en trop |
| **Le nom du client vient du bon de commande, jamais du chèque** | un chèque porte le **titulaire du compte** : `MME COFFIN ARLETTE OU MME CATHERINE DELACOTTE` |
| **L'identité du bon de commande prime dans le rapprochement** | un chèque au nom de M. BERTRAND rapprochait M. ZOLTANESCU d'une « BERTRAND ANNIE » |
| **Les montants se comptent en centimes entiers** | 50 × 48,88 en flottants donnait 2 444,000000000003 |
| **On corrige quand les fusions de E et F couvrent les mêmes lignes** | un seuil en euros bloquait à tort une correction de 24,19 € |

Détail et démonstrations : [`docs/RAPPORT.md`](docs/RAPPORT.md).

---

## Documentation

| Fichier | Sujet |
|---|---|
| [`docs/RAPPORT.md`](docs/RAPPORT.md) | l'analyse des lots, l'écart de 0,64 €, la cause racine |
| [`docs/PIPELINE.md`](docs/PIPELINE.md) | la chaîne locale → n8n |
| [`docs/N8N.md`](docs/N8N.md) | les workflows, nœud par nœud |
| [`docs/SORTIE.md`](docs/SORTIE.md) | le classeur de sortie et le journal |
| [`docs/SITE.md`](docs/SITE.md) | le site de contrôle |

## Périmètre à respecter

- Onglets **`AA *`** uniquement. Les onglets `OUT *` appartiennent au partenaire.
- La colonne **I « Commentaire AA »** est réservée aux notes de l'agent ;
  l'automatisation n'y écrit jamais.
- La colonne **J « Retour OUT »** appartient au partenaire.
- Le classeur de suivi est **lu, jamais écrit** : les corrections sont produites
  dans un classeur de sortie.

## Licence

Usage interne.
