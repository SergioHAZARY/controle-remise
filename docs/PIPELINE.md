# Chaîne locale → n8n

Le travail lourd (lecture des chèques, rapprochement) se fait **en local**. n8n n'est déclenché qu'une fois la vérification locale passée, et se charge du Drive et du classeur.

```
   PDF des bons de commande            ┌──────────── LOCAL ────────────┐
   (cp afm/*BDC*.pdf)          ──────► │  1. ocr_bdc.py                │
                                       │     découpe + redresse         │
                                       │     lit lettres ET chiffres    │
                                       │     cache : jamais deux fois   │
                                       └───────────┬───────────────────┘
   Exports SUSI (.xls)         ──────► ┌───────────▼───────────────────┐
                                       │  2. verifier_et_declencher.py │
                                       │     rapproche chèques ↔ SUSI   │
                                       │     produit les anomalies      │
                                       │     n'envoie QUE si c'est sain │
                                       └───────────┬───────────────────┘
                                                   │ POST (webhook)
                              ┌────────────────────▼──────────────────┐
                              │  n8n : AFM 3 - Reception              │
                              │    étape 3 : Drive (PDF + .xls ?)     │
                              │    localise la ligne du lot           │
                              │    étape 6 : écrit la colonne I       │
                              └───────────────────────────────────────┘
```

---

## 1. `ocr_bdc.py` — lecture des chèques

### Pourquoi pas un OCR classique

Vos PDF **contiennent déjà** une couche OCR. Elle lit le texte imprimé mais reste aveugle au manuscrit. Vérifié sur le chèque n°04 du lot 50CH22 :

```
CAULOT PIERRE                    ← nom IMPRIMÉ : lu
CRÉDIT AGRICOLE CHAMPAGNE-BOURGOGNE
Y,Ar\^t]L      Ât6,1             ← montant MANUSCRIT : illisible
```

Aucun des mots *cinquante, neuf, euro, soixante, dix, sept* n'apparaît dans la couche OCR — alors que le chèque porte bien « cinquante neuf euros et soixante dix sept ». **Un OCR n'est pas entraîné sur du manuscrit ; aucun réglage ne corrige cela.** La lecture se fait donc par un modèle de vision.

### Ce que fait le script

1. Découpe chaque PDF — page paire = chèque, page impaire = bon de commande
2. **Détecte et corrige l'orientation** : la ligne magnétique CMC7 du bas du chèque laisse dans la couche OCR une signature de caractères unique ; si elle est en haut de page, le scan est à 180°. Repli sur la densité d'encrage quand la CMC7 manque. **56 scans sur 200 étaient renversés.**
3. Lit chaque chèque : titulaire, **montant en lettres**, **montant en chiffres**, séparément, avec un niveau de confiance
4. **Met en cache** : un chèque déjà lu n'est jamais relu — relances gratuites, interruption et reprise possibles

### Usage

```bash
set ANTHROPIC_API_KEY=sk-ant-...

python ocr_bdc.py --etat            # où en est-on, sans rien appeler
python ocr_bdc.py                   # lit ce qui manque
python ocr_bdc.py --lot 50CH22      # un seul lot
python ocr_bdc.py --relire 50CH12:6 # forcer la relecture d'un chèque
```

La clé se trouve sur console.anthropic.com, ou dans le credential *Anthropic account* de votre n8n. **~1,50 € pour 200 chèques.**

Le cache est déjà amorcé avec les 200 chèques du 09/07 (`_local/lecture_cheques.json`) : la vérification tourne sans appel API.

---

## 2. `verifier_et_declencher.py` — vérification, puis déclenchement

Rapproche les chèques lus et les exports SUSI, **en local**, et n'appelle n8n que si le résultat tient.

```bash
python verifier_et_declencher.py                     # vérifie, n'envoie rien
python verifier_et_declencher.py --envoyer           # déclenche n8n si c'est sain
python verifier_et_declencher.py --forcer --envoyer  # envoie malgré les réserves
```

### Résultat sur le lot du 09/07

```
LOT         NB     EN LETTRES    EN CHIFFRES   écart
50CH12      50        2443.51        2443.31   +0.20  <--
50CH15      50        2452.81        2452.81   +0.00
50CH18      50        2169.96        2169.96   +0.00
50CH22      50        2558.62        2558.62   +0.00
```

| Gravité | Client | Constat |
|---|---|---|
| **BLOQUANT** | RICHER CLAUDE | chèque 21,89 € — saisi 20,89 € → **sous-crédité de 1,00 €** |
| **BLOQUANT** | PLAT JEAN-MICHEL | chèque 48,87 € — saisi 49,87 € → **sur-crédité de 1,00 €** |
| À ARBITRER | BARBIER MICHEL | lettres 22,99 / chiffres 22,89 |
| À ARBITRER | DEGUEUR ERIC | lettres 18,99 / chiffres 18,89 |
| Information | DEUTSCH VERONIQUE | saisie puis annulée, effet nul |

Zéro faux positif. Les 0,20 € du lot 50CH12 sont exactement les deux chèques incohérents.

### Trois pièges d'appariement, corrigés au fil des tests

| Piège | Symptôme | Correction |
|---|---|---|
| Pool global tous lots | un chèque de 50CH18 se mariait avec un paiement de 50CH12 du même montant → **4 faux positifs** | l'appariement reste enfermé dans le lot, rattaché par le nom du fichier `.xls` |
| Glouton chèque par chèque | LAVESQUE 21,89 et RICHER 21,89 : le premier servi captait la ligne de l'autre | **passes globales** : montant+nom, puis montant, puis nom |
| Prénom pris pour un patronyme | « CLAUDE RICHER » captait la ligne de « DABIER JEAN CLAUDE » sur le mot CLAUDE | on exige le **nom de famille** (premier mot du nom SUSI) |

### Le garde-fou

Si la vérification laisse des **BLOQUANTS** ou des lectures **à revoir**, n8n n'est pas appelé et le script explique pourquoi. `--forcer` passe outre, en connaissance de cause.

---

## 3. n8n — `AFM 3 - Reception du controle local`

[`FzCgmQcxKcLtYplv`](https://dev-ai.app.n8n.cloud/workflow/FzCgmQcxKcLtYplv) · webhook `POST /webhook/afm-controle-local` · 🟢 actif

| Nœud | Rôle |
|---|---|
| Webhook | reçoit la charge utile locale |
| **Étape 3 — Vérifier le dossier Drive** | le PDF du bon de commande et les exports SUSI sont-ils bien dans le dossier partagé ? |
| Lister / lire les onglets AA | jamais les onglets `OUT` |
| Localiser les lots | par **référence datée** |
| **Étape 6 — Écrire la colonne I** | commentaire nominatif, sous l'existant |
| Réponse | compte rendu renvoyé au script local |

### Un bug réel trouvé ici

**Le code de lot n'est pas unique entre les dates.** `50CH12` existe aussi dans `AA 10-07`. Le premier essai a écrit le commentaire du 09/07 sur la ligne du 10/07. La cellule a été restaurée et l'appariement se fait maintenant sur la **référence complète** (`09072026FR ATLAS III FID 50CH12`), seule clé sûre.

### Exemple de commentaire produit (colonne I, ligne 25)

> CONTROLE CHEQUES 2026-07-30 — Lecture locale des 50 chèques : 2452.81 EUR en lettres, 2452.81 EUR en chiffres (concordants). Dossier Drive : bon de commande présent, 1 export SUSI présent. **M CLAUDE RICHER : chèque de 21.89 EUR, saisi 20.89 EUR dans SUSI, soit un sous-crédit de 1.00 EUR. A CORRIGER DANS SUSI.**

Idempotent : deux envois le même jour n'empilent pas deux commentaires.

---

## Répartition des rôles entre les deux workflows

Pour qu'ils ne se disputent pas les mêmes cellules :

| Workflow | Détecte | Écrit |
|---|---|---|
| **AFM - Procedure de correction** (planifié 8 h) | colonne G ≠ 0, au niveau du **lot** | colonne **E** (E := F) + colonne I |
| **AFM 3 - Reception du controle local** (sur déclenchement) | erreurs **client par client**, via les chèques | colonne **I** seulement |

La **colonne J (Retour OUT)** appartient à votre partenaire : aucun des deux n'y touche. Vérifié après chaque écriture.

---

## Automatiser le déclenchement

Les deux scripts locaux s'enchaînent dans une tâche planifiée Windows :

```bat
cd /d F:\WORK\afm
set ANTHROPIC_API_KEY=sk-ant-...
python ocr_bdc.py
python verifier_et_declencher.py --envoyer
```

Planificateur de tâches → tous les jours à 7 h 30. n8n prend le relais dès que la vérification locale passe.

---

## Fichiers

| Chemin | Contenu |
|---|---|
| `ocr_bdc.py` | lecture des chèques (découpe, redressement, vision, cache) |
| `verifier_et_declencher.py` | rapprochement local + déclenchement n8n |
| `_local/lecture_cheques.json` | cache des lectures — 200 chèques |
| `_local/cheques/<LOT>/chq_NN.jpg` | chèques redressés |
| `_local/rapport_verification.json` | dernier rapport, tel qu'envoyé à n8n |
| `_auto/n8n_reception.py` | script de déploiement du workflow AFM 3 |

## Sécurité

Votre clé API n8n a circulé en clair dans nos échanges : **régénérez-la** dans Settings → n8n API.
