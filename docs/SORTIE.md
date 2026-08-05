# Classeur de sortie — journal des contrôles et corrections

**[AFM - RESULTAT de la mission (corrections)](https://docs.google.com/spreadsheets/d/1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA)**
`1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA`

Rangé dans le **dossier projet AFM** sur Drive, à côté de `Suivi saisie paiement SUSI Test.xlsx`, et partagé avec `sergiohazary@gmail.com`.

C'est le **livrable de l'automatisation**. Deux onglets :

| Onglet | Contenu | Comportement |
|---|---|---|
| **`Corrections`** | le **résultat corrigé** : colonne E alignée sur F, avec l'explication | **réécrit** à chaque passage — l'état courant |
| `Journal` | l'historique des contrôles : problème, cause, solution, reste à faire | **s'accumule**, sans doublon |

**Le classeur de suivi n'est jamais écrit.** Il est lu, rien de plus.

---

## Pourquoi ce classeur existe

Ce classeur n'était visible que de `dev@regardbeauty.com` — le compte de la connexion Google de n8n — et se trouvait à la racine du Drive partagé. C'est pourquoi vous ne le trouviez pas. Il est désormais renommé, rangé dans le dossier projet et partagé.

> **À vérifier de votre côté** : en entrant dans le dossier projet, le fichier a hérité d'un partage `toute personne disposant du lien : éditeur`. Si ce n'est pas voulu, le réglage est à corriger sur le **dossier AFM** lui-même, pas sur ce fichier.

Vous avez demandé que **rien ne soit écrit dans le classeur de suivi**. L'automatisation le lit désormais en `GET` uniquement — trois lectures, aucune écriture — et produit le résultat corrigé ici.

La colonne I « Commentaire AA » du suivi est **réservée aux notes de votre agent**. L'automatisation n'y écrit plus rien.

J'y avais écrit lors des essais précédents : **16 cellules ont été nettoyées**, en conservant intact tout ce que votre équipe avait saisi. Vérifié après nettoyage sur `AA 09-07` — les notes JEAN-MICHEL, DOUET, PESTELARD et BUCHOLZER sont bien là, et rien d'autre.

Ce que l'automatisation touche dans le suivi : **plus rien**. L'étape 4 de votre procédure — « la colonne E doit avoir le même montant que la colonne F » — est exécutée **dans l'onglet `Corrections`**, colonne `E CORRIGE (= F)`. Le report dans le suivi reste votre décision.

---

## L'onglet `Corrections` — le résultat de l'étape 4

| # | Colonne | Contenu |
|---|---|---|
| A–D | Date · Onglet suivi · Ligne · Cellule | où se situe la ligne |
| E–F | Référence bon de commande · N° Paiement | l'identification de l'étape 2 |
| G | `E - Montant Saisie SUSI (faux)` | la valeur telle qu'elle est dans le suivi |
| H | `F - Montant endossé (vrai)` | la référence |
| **I** | **`E CORRIGE (= F)`** | **la valeur corrigée** |
| J | Écart corrigé (€) | F − E |
| K | Statut | `CORRIGE` · `NON APPLICABLE - structure particulière` |
| **L** | **`Comment le problème a été résolu`** | **l'étape 5** |
| M | Contrôle E = F | `OK` |

## Les 18 colonnes du journal

| # | Colonne | Contenu |
|---|---|---|
| A | Date du contrôle | |
| B–C | Onglet suivi · Ligne | où se trouve le problème dans le suivi |
| D | Référence bon de commande | ex. `09072026FR ATLAS III FID 50CH22` |
| E | N° Paiement | ex. `P275075` |
| F | Gravité | `CORRIGE` · `A VALIDER` · `BLOQUANT` · `A ARBITRER` · `INFORMATION` |
| G | Type de problème | |
| H | Client concerné | nommé, quand le problème est au niveau client |
| I–J | Montant du chèque · Montant saisi SUSI | |
| K–M | Colonne E avant · Colonne F · Écart | valeurs du **lot** |
| **N** | **Problème rencontré** | ce qui ne va pas |
| **O** | **Cause identifiée** | pourquoi |
| **P** | **Solution appliquée** | ce que l'automatisation a fait |
| **Q** | **Reste à faire** | l'action humaine attendue |
| R | Source | quel workflow a produit la ligne |

Les colonnes N à Q sont le cœur du livrable : **problème → cause → solution → reste à faire.**

---

## Le critère de correction : l'alignement des fusions, pas un seuil en euros

Une première version bloquait les corrections au-delà de 5 € — un seuil arbitraire, qui refusait à tort votre cas `AA 08-07` (−24,19 €). La carte des cellules fusionnées, relevée sur le classeur, donne le vrai critère :

| Situation | Décision |
|---|---|
| E et F fusionnées sur **les mêmes lignes** (`E42:E44` et `F42:F44`) | **E := F**, quel que soit le montant |
| Aucune fusion sur E ni F | **E := F** |
| **F fusionnée sur plus de lignes que E** | **on ne touche pas** — voir ci-dessous |

Le dernier cas est `AA 06-07` : **F17:F55 est fusionnée sur 39 lignes** (2 687,65 €) alors que chaque E reste sur sa ligne. La colonne G y compare une ligne isolée (46,88 €) au total du bloc — c'est un artefact de formule, pas un écart. Et la vérification le confirme : **la somme des E sur les 39 lignes vaut exactement 2 687,65 €, écart réel 0,00 €**. Le bloc est juste. Écrire `E17 := 2 687,65` aurait détruit 46,88 € dans un bloc parfaitement équilibré.

L'écriture cible toujours la **cellule du haut de la fusion** — la seule qui porte la valeur.

## Résultat de l'exécution du 30/07/2026

### Colonne E alignée sur F — 6 corrections, produites dans l'onglet `Corrections`

| Onglet | Cellule | E (faux) | E CORRIGE (= F) | Fusion | Écart |
|---|---|---|---|---|---|
| AA 03-07 | E7 | 2 579,70 | **2 467,96** | E7:E8 = F7:F8 | 0 |
| **AA 08-07** | **E42** | **2 417,91** | **2 442,10** | E42:E44 = F42:F44 | **0** |
| AA 13-07 | E3 | 1 882,62 | **1 912,51** | aucune | 0 |
| AA 13-07 | E4 | 2 146,06 | **2 178,95** | aucune | 0 |
| AA 13-07 | E15 | 2 311,06 | **2 357,81** | aucune | 0 |
| AA 15-07 | E5 | 1 967,17 | **1 937,08** | aucune | 0 |

Total corrigé : **275,55 €**. Chacune de ces lignes est vérifiée : les fusions de E et de F couvrent exactement les mêmes lignes, donc l'alignement est sûr. Un report de ces six valeurs dans le suivi ramène la colonne G à zéro sur les six (vérifié lors d'un essai antérieur : le total de `AA 08-07` passe alors de 78 453,24 € à 78 477,43 €, la valeur de la remise).

### Non corrigé — 1 ligne

`AA 06-07` L17 : bloc `F17:F55` équilibré (somme des E = F = 2 687,65 €). Rien à corriger ; le journal explique que la colonne G est trompeuse à cet endroit.

### Problèmes client par client — 9 lignes, source *Réception du contrôle local*

Une ligne de synthèse par lot, plus une ligne par problème :

| Gravité | Client | Problème | Reste à faire |
|---|---|---|---|
| **BLOQUANT** | RICHER CLAUDE | SUSI 20,89 € ≠ chèque 21,89 € — **sous-crédit de 1,00 €** | Corriger la saisie SUSI : 20,89 → 21,89 € |
| **BLOQUANT** | PLAT JEAN-MICHEL | SUSI 49,87 € ≠ chèque 48,87 € — **sur-crédit de 1,00 €** | Corriger la saisie SUSI : 49,87 → 48,87 € |
| A ARBITRER | BARBIER MICHEL | chèque : 22,99 € en lettres, 22,89 € en chiffres | Arbitrer avec la banque, puis aligner SUSI |
| A ARBITRER | DEGUEUR ERIC | chèque : 18,99 € en lettres, 18,89 € en chiffres | Arbitrer avec la banque, puis aligner SUSI |
| INFORMATION | DEUTSCH VERONIQUE | 38,88 € saisi puis annulé | — effet net nul |

Exemple de ligne complète (RICHER) :

> **Problème** — Le montant saisi dans SUSI (20.89 EUR) diffère du chèque (21.89 EUR).
> **Cause** — Erreur de saisie : sous-crédit de 1.00 EUR pour ce client.
> **Solution appliquée** — Signalé. La correction se fait dans SUSI, hors de portée de l'automatisation.
> **Reste à faire** — Corriger la saisie SUSI de M CLAUDE RICHER : 20.89 → 21.89 EUR.

---

## Ce que l'automatisation fait, et ce qu'elle ne fait pas

| Elle fait | Elle ne fait pas |
|---|---|
| Produire la colonne E alignée sur F quand les fusions concordent, sans limite de montant | **Écrire dans le classeur de suivi** — il est lu seulement |
| | Corriger SUSI — c'est une application, hors de portée |
| Lire les montants en lettres et en chiffres des 200 chèques | Arbitrer entre lettres et chiffres sur un chèque incohérent |
| Rapprocher chèques ↔ SUSI ↔ colonnes E/F | Toucher la colonne I (agent) ou la colonne J (partenaire) |
| Consigner problème, cause, solution et reste à faire | Écrire dans E quand F couvre plus de lignes (elle explique à la place) |

---

## Qui écrit quoi

| Workflow | Déclenchement | Écrit dans le suivi | Écrit dans le journal |
|---|---|---|---|
| [AFM - Procedure de correction](https://dev-ai.app.n8n.cloud/workflow/RwJ7cZmZqvEa12ls) | planifié, 8 h lun→ven | **rien — lecture seule** | onglet `Corrections` réécrit + 1 ligne de journal par écart nouveau |
| [AFM 3 - Reception du controle local](https://dev-ai.app.n8n.cloud/workflow/FzCgmQcxKcLtYplv) | par le script local | rien | 1 ligne par lot + 1 par problème client |

Le journal **s'accumule** : chaque exécution ajoute ses lignes, datées. L'historique reste consultable.

### Voir le résultat dans n8n

Ouvrez [l'exécution](https://dev-ai.app.n8n.cloud/workflow/RwJ7cZmZqvEa12ls) → onglet **Executions** :

- le nœud **`RESULTAT - Google Sheet de sortie`** est un vrai nœud Google Sheets : il affiche le classeur et l'onglet `Corrections` lus, avec leur contenu ;
- le dernier nœud **`RESULTAT DE LA MISSION`** remet ce contenu en forme, colonne par colonne, avec le lien du classeur sur chaque ligne ;
- les **chiffres clés** (`ecarts_detectes`, `colonne_E_corrigee`, `montant_corrige_eur`, `classeur_de_sortie`) apparaissent dans la liste des exécutions, sans rien ouvrir ;
- les **pense-bêtes** sur la toile nomment les 6 étapes de votre procédure.

---

## Pour lancer

```bash
python verifier_et_declencher.py --envoyer   # lecture OCR locale -> n8n
python _auto/lancer.py                        # forcer un passage de la procedure
```

La procédure planifiée tourne seule à 8 h. Détail du pipeline dans [PIPELINE.md](PIPELINE.md), détail des workflows dans [N8N.md](N8N.md).
