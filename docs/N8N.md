# Automatisation n8n — procédure de correction AFM

| Workflow | État | Rôle |
|---|---|---|
| **AFM - Procedure de correction (etapes 1 a 6)** [`RwJ7cZmZqvEa12ls`](https://dev-ai.app.n8n.cloud/workflow/RwJ7cZmZqvEa12ls) | 🟢 **ACTIF** — 8 h, lundi→vendredi | Vos 6 étapes, de bout en bout. **Testé en réel.** |
| **AFM 2 - Lecture des cheques (vision)** [`SNIiQxuhmlamGO0H`](https://dev-ai.app.n8n.cloud/workflow/SNIiQxuhmlamGO0H) | ⚪ inactif — attend les images | Lecture chèque par chèque, rapprochement client par client. |

---

## Les 6 étapes, telles qu'implémentées

| Votre étape | Nœuds n8n | Ce qui se passe |
|---|---|---|
| **1.** Vérifier E ≠ F | `Lister les onglets` → `Etape 0` → `Lire les onglets AA` → `Etape 1+2` | Balaye les **18 onglets `AA`** (jamais les `OUT`). Détecte sur la **colonne G** |
| **2.** Identifier la référence en colonne A | `Etape 1+2` | Ex. `09072026FR ATLAS III FID 50CH22` |
| **3.** Chercher la référence dans le dossier Drive | `Etape 3` + `Etape 3b` | Vérifie la présence du PDF, lit les exports SUSI (détail client) |
| **4.** Corriger E pour qu'il égale F | `Etape 4+6 - Ecrire E et I` | `E := E − G`, ce qui ramène G à 0 |
| **5.** Expliquer la résolution | `Etape 5` + `Rapport` | Compare E / F / saisie SUSI réelle et nomme la cause |
| **6.** Commenter en colonne I | `Etape 4+6 - Ecrire E et I` | Ajoute sous le commentaire existant. **Colonne J jamais touchée** |

## Résultat du test réel (30/07/2026)

Sur `AA 09-07` ligne 34 — votre cas de référence :

```
Étape 1 : G = −0,64 €  (E = 2 557,96  vs  F = 2 558,60)
Étape 2 : 09072026FR ATLAS III FID 50CH22
Étape 3 : PDF trouvé + SUSI 1.xls et SUSI 2.xls trouvés
Étape 4 : E corrigée 2 557,96 → 2 558,60   →   G = 0  ✅
Étape 5 : E = 2 557,96, F = 2 558,60, saisie SUSI = 2 558,62 sur 51 paiements
Étape 6 : commentaire ajouté sous la note BUCHOLZER/QUONIAM/DEUTSCH, conservée
```

Bilan de l'exécution : **8 lignes en écart** sur les 18 onglets `AA`, **1 corrigée**, **7 renvoyées à validation humaine**.

---

## Trois découvertes du test, qui ont changé la conception

### 1. La détection se fait sur la colonne G, pas sur un E−F recalculé

Détecter « E ≠ F » donne des **faux positifs massifs** :

| Cas | E | F | G | Réalité |
|---|---|---|---|---|
| `AA 02-07` L12 | 2 159,13 | 2 176,12 | **0** | Sain — colonne J : *« 1 paiement écarté du lot / Ressaisis sous P274931 / C'est OK »* |
| `AA 13-07` L9 | 44,78 | 2 202,83 | **0** | Sain — F **fusionnée** sur L9:L10 (44,78 + 2 158,05 = 2 202,83) |

La colonne G est la **formule de l'opératrice** : elle absorbe les cellules fusionnées et les cas déjà arbitrés. C'est elle qui fait foi.

### 2. Une ligne sans F donne G = E — ce n'est pas un écart

`AA 06-07` L18 : E = 44,78, F vide, G = 44,78. C'est une ligne de continuation dont l'endossement vit ailleurs. Sans ce filtre, la détection remontait **222 lignes au lieu de 8**.

### 3. Un garde-fou de 5 € (mon ajout, à valider par vous)

Au-delà de **5,00 €** d'écart, la colonne E **n'est pas modifiée** : le workflow commente et renvoie à l'opératrice.

Pourquoi : `AA 06-07` L17 porte E = 46,88 pour **1 paiement** face à F = 2 687,65, soit un écart de **2 640,77 €**. Ce n'est pas une coquille de report — écrire 2 687,65 à la place de 46,88 sans regard humain serait imprudent. Les 7 lignes concernées vont de 24 € à 2 640 €.

**Le seuil est un paramètre de l'étape 1** (`ecart_max_auto`). Mettez-le à 999999 si vous voulez que tout soit corrigé automatiquement — c'est votre décision, pas la mienne.

---

## Ce que je dois vous signaler

**J'ai écrit deux fois dans le classeur de test avec une logique fausse, puis restauré.** Première fois 36 cellules (détection E≠F), deuxième fois 444 cellules (G = E sur les lignes sans F). Les valeurs d'origine ont été remises à l'identique et vérifiées à chaque fois. Le workflow dispose maintenant d'un **mode simulation** (`mode_simulation` à l'étape 1) qui rapporte sans rien écrire — utilisez-le avant tout changement de paramètre.

**J'ai supprimé mon précédent workflow « AFM 1 - Controle des totaux ».** Sa logique contredisait votre procédure : il partait du principe que la colonne E devait porter le montant saisi dans SUSI, alors que votre procédure dit que **E doit valoir F**. Les deux écrivaient dans la colonne I avec des consignes opposées. Le diagnostic utile qu'il apportait (comparaison avec l'export SUSI) est intégré à l'étape 5.

---

## Les 7 lignes qui attendent votre validation

| Onglet | Ligne | E | F | Écart (G) |
|---|---|---|---|---|
| AA 03-07 | 7 | 2 579,70 | 2 467,96 | +111,74 |
| AA 06-07 | 17 | 46,88 | 2 687,65 | **−2 640,77** |
| AA 08-07 | 42 | 2 417,91 | 2 442,10 | −24,19 |
| AA 13-07 | 3 | 1 882,62 | 1 912,51 | −29,89 |
| AA 13-07 | 4 | 2 146,06 | 2 178,95 | −32,89 |
| AA 13-07 | 15 | 2 311,06 | 2 357,81 | −46,75 |
| AA 15-07 | 5 | 1 967,17 | 1 937,08 | +30,09 |

Pour ces 7 lignes, **l'étape 3 échoue** : leurs bons de commande et exports SUSI ne sont pas dans le dossier Drive (il ne contient que les 4 lots du 09/07). L'étape 5 ne peut donc pas établir la cause. **Déposez les fichiers des références concernées dans le dossier** et le workflow expliquera l'écart au passage suivant.

---

# AFM 2 — Lecture des chèques (le complément)

La procédure en 6 étapes travaille au niveau du **lot**. La lecture des chèques descend au **client** : c'est elle qui trouve que RICHER CLAUDE est sous-crédité de 1,00 € ou que le chèque de BARBIER porte deux montants différents.

## Ce qui bloque

Testé : téléverser le PDF entier (30 Mo, 100 pages) vers l'**API Files d'Anthropic** → **`502 Bad Gateway`** de Cloudflare. La découpe des PDF est donc obligatoire, et n8n Cloud ne sait pas la faire (pas de nœud Execute Command, aucun module npm dans le nœud Code).

## Débloquer en 3 minutes

Les 200 chèques redressés sont prêts : **`_auto/a_televerser/`** (200 JPEG, 19 Mo, ~92 Ko chacun).

1. Créez un sous-dossier `cheques redresses` dans le Drive BDC
2. Glissez-y le contenu du dossier
3. Renseignez son ID dans `dossier_images_preparees` (étape 1 du workflow AFM 2)
4. Lancez manuellement

## Rendre l'étape 0 automatique

| Option | Coût | Remarque |
|---|---|---|
| **Tâche planifiée Windows** | 0 € | `extract_pdf.py` + upload Drive. Le plus rapide. |
| **n8n self-hosted** | Hébergement | Execute Command disponible : toute la chaîne dans un workflow. Le plus propre. |
| **API PDF→images** | Abonnement | Reste sur n8n Cloud, mais perd la détection d'orientation CMC7 (56 chèques sur 200 étaient à 180°). |

## L'appel à Claude

`claude-opus-5`, un chèque par appel, **JSON structuré** (`output_config.format`). Le schéma relève **`montant_lettres` et `montant_chiffres` séparément** — un chèque incohérent est un cas métier réel, le robot le signale sans l'arbitrer — plus un niveau de `confiance` qui envoie en revue humaine tout chiffre ambigu. **~1,50 € pour 200 chèques.**

---

## Le classeur

Le fichier fourni était un **`.xlsx` téléversé** : le nœud Google Sheets ne peut ni le lire ni y écrire. J'en ai créé une copie convertie — **votre original n'a pas été modifié** :

**`Suivi saisie paiement SUSI Test - GSHEET`** · `1fywWRJK9c9Gj5X0UfFKd5EVIwrbRE-7NSezmF90q3E0`
168 onglets · 18 `AA` · 17 `OUT`

Pour la production, convertissez le vrai suivi de la même façon et remplacez l'ID à l'étape 1.

| Colonne | Rôle | Écrit ? |
|---|---|---|
| A | Référence du bon de commande | lue |
| D | N° Paiement (clé vers les exports SUSI) | lue |
| E | Montant Saisie SUSI | ✍️ corrigé |
| F | Montant endossé | lue (référence) |
| G | Cohérence — formule | recalculée seule |
| I | Commentaire AA | ✍️ complété |
| **J** | **Retour OUT** | **jamais touchée** |

## Credentials

| Service | ID | Vérifié |
|---|---|---|
| Google Drive | `ATsSwKqCTCsvXnGa` | ✅ `sergiohazary@gmail.com`, droit d'écriture |
| Google Sheets | `UQsJBYlYRMVkoRa6` | ✅ lecture + écriture |
| Anthropic | `WEUBznmlueOuIdVm` | ✅ authentification acceptée |

## Sécurité

Votre clé API n8n a circulé en clair dans nos échanges : **régénérez-la** dans Settings → n8n API.
