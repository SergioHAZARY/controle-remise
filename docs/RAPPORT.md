# Contrôle des bons de commande AFM — lots 50CH12 / 50CH15 / 50CH18 / 50CH22

Date du traitement : 30/07/2026 · Remise du 09/07/2026 · Opératrice `AA_AFM_13`

---

## 1. Documents identifiés

| Document | Contenu |
|---|---|
| `Suivi saisie paiement SUSI.xlsx` | 170 feuilles. Feuille utile : **`AA 09-07`** — colonne **E** = montant saisi SUSI, **F** = montant endossé, **G** = cohérence (E−F) |
| `cp afm/*BDC.pdf` (4 fichiers, 30 Mo chacun) | **100 pages chacun** = 50 chèques + 50 bons de commande, alternés : page paire = chèque, page impaire = BDC |
| `cp afm/*SUSI*.xls` (6 fichiers) | Export SUSI des paiements saisis (lot, n° client CRM, nom, montant) |
| `SFTP CP AFM.txt` | Accès SFTP `90.83.66.173:9822` (source des dossiers) |

**Chaînage établi et vérifié** : chèque page *2k* ↔ bon de commande page *2k+1* ↔ client. Le n° client imprimé sur le BDC sert de clé de rattachement.

## 2. Redressement des scans

Les PDF contiennent une couche OCR, mais **inutilisable pour les montants** (écriture manuscrite → texte illisible). Elle sert en revanche à détecter l'orientation : la ligne magnétique **CMC7** au bas du chèque produit une signature de caractères unique (`|`, `l`, `i`, `!`, `:`). Si cette ligne est en haut de page → le scan est à 180°.

- Détection automatique fiable sur **194 / 200** chèques ; 6 cas traités par repli sur la densité d'encrage puis contrôle visuel.
- **56 chèques sur 200 étaient à l'envers** (6 en 50CH12, 22 en 50CH15, 17 en 50CH18, 10 en 50CH22 — plus 1 bon de commande en 50CH15 et 1 en 50CH18).
- Livrable : `cp afm redresse/<LOT> BDC redresse.pdf` — 100 pages toutes d'aplomb et lisibles, chaque page étiquetée (~28 Mo, comparable à l'original).

> Remarque : un chèque français est **naturellement au format paysage**. Le redresser « en portrait » le rendrait illisible. J'ai donc livré chaque page **dans son sens de lecture** : chèques en paysage, bons de commande en portrait. C'est bien la lisibilité qui était l'objectif.

## 3. Lecture des 200 chèques

Les 200 chèques ont été lus un par un : titulaire du compte, **montant en toutes lettres** et **montant en case chiffres**, relevés séparément (`_auto/releve_cheques.csv`).

Exemple, chèque n°04 du lot 50CH22 : *« cinquante neuf euros et soixante dix sept »* → case chiffres `59,77` → SUSI `59,77`. ✔
*(La valeur 59,17 citée dans la demande n'existe pas : le montant est bien 59,77.)*

## 4. Rapprochement chèques ↔ SUSI ↔ colonnes E/F

| Lot | Σ chèques *lettres* | Σ chèques *chiffres* | Saisie SUSI réelle | Col. E | Col. F | **E − SUSI** | **F − chèques** |
|---|---|---|---|---|---|---|---|
| 50CH12 | 2 443,51 | **2 443,31** | 2 443,51 | 2 443,31 | 2 443,31 | **−0,20** | 0,00 |
| 50CH15 | 2 452,81 | 2 452,81 | 2 451,81 | 2 452,81 | 2 452,81 | **+1,00** | 0,00 |
| 50CH18 | 2 169,96 | 2 169,96 | 2 170,96 | 2 169,96 | 2 169,96 | **−1,00** | 0,00 |
| 50CH22 | 2 558,62 | 2 558,62 | **2 558,62** | 2 557,96 | 2 558,60 | **−0,66** | **−0,02** |

**200 / 200 chèques appariés à une ligne SUSI. Aucun client du BDC n'est resté non saisi.**

### Règle mise en évidence
**SUSI saisit le montant en LETTRES ; la banque endosse le montant en CASE CHIFFRES.** Le lot 50CH12 le prouve : total lettres = 2 443,51 = saisie SUSI, total chiffres = 2 443,31 = colonnes E/F. Quand un chèque porte deux montants différents, un écart naît mécaniquement.

## 5. Les 5 anomalies, et la cause de l'écart de 0,64 €

### 🔴 50CH22 — l'écart de 0,64 € : aucun paiement n'est en cause

Les 50 chèques totalisent **2 558,62 €** (lettres = chiffres sur les 50) et SUSI contient **exactement 2 558,62 €** net. La saisie est juste. L'écart vient **des deux cellules du fichier de suivi** :

| Cellule | Valeur saisie | Valeur correcte | Écart |
|---|---|---|---|
| **E34** | 2 557,96 = 2 457,96 **+ 100,00** | 2 558,62 = 2 457,96 **+ 100,66** | **−0,66** |
| **F34** | 2 558,60 | 2 558,62 | **−0,02** |

−0,66 + 0,02 = **−0,64** — exactement la valeur de G34.

En clair : les **66 centimes** du lot complémentaire (BUCHOLZER 65,78 + QUONIAM 34,88 = 100,66 €) ont été oubliés en reportant le total dans E, et F comporte 2 centimes d'écart. C'est pourquoi le lot a été *« vérifié 5 fois »* sans rien trouver : **l'erreur n'est pas dans les paiements, elle est dans le fichier de suivi.**

### 🔴 50CH15 — erreur de saisie réelle, toujours ouverte

**RICHER CLAUDE** (CRM 17551169), chèque n°06 : lettres *« vingt et un euros et 89 cts »* **et** case chiffres `21,89` — les deux concordent. **SUSI a saisi 20,89 €** : le « un » de « vingt et un » a été omis. **Le client est sous-crédité de 1,00 €.** Aucune mention « Correction faite » sur cette ligne.

### 🔴 50CH18 — erreur de saisie en sens inverse

**PLAT JEAN-MICHEL** (CRM 16817507), chèque n°31 : lettres *« quarante huit euros et 87 cents »* **et** case chiffres `48,87`. **SUSI a saisi 49,87 €** → client sur-crédité de 1,00 €. Le suivi porte « Correction faite », mais l'export `.xls` du dossier montre encore 49,87 : **à vérifier dans SUSI**.

### 🟠 50CH12 — 2 chèques incohérents par la faute du client

| Chèque | Titulaire | Lettres | Chiffres | SUSI |
|---|---|---|---|---|
| n°06 | BARBIER MICHEL | 22,**99** | 22,**89** | 22,99 |
| n°35 | DEGUEUR ERIC | 18,**99** | 18,**89** | 18,99 |

Le client a écrit deux montants différents sur son propre chèque. SUSI a retenu les lettres, la banque a endossé les chiffres → **0,20 €** d'écart. Juridiquement (art. L131-10 CMF) **les lettres priment**, mais c'est le montant endossé qui a été encaissé : à trancher avec la banque (remise 58911).

### ⚪ 50CH22 — point de contrôle

**DEUTSCH VERONIQUE** (38,88 €) est saisie dans le lot complémentaire de 50CH22 alors que **son chèque n'est pas dans ce BDC** (elle relève du lot 50CH21). Le paiement a été annulé → effet net nul, mais la saisie a bien eu lieu dans le mauvais lot.

## 6. Corrections — état

### ✅ Appliquées dans `Suivi saisie paiement SUSI.xlsx`, feuille `AA 09-07`

Sauvegarde préalable : `Suivi saisie paiement SUSI - AVANT CORRECTION.xlsx`.
Écriture chirurgicale dans le XML de la seule feuille `AA 09-07` (le classeur contient 168 dessins et des commentaires modernes qu'un aller-retour openpyxl aurait détruits). Contrôlé : 512 entrées du `.xlsx` préservées, 168 feuilles, formules, fusions et notes intactes.

| Cellule | Avant | Après | Motif |
|---|---|---|---|
| **E22** (50CH12) | 2 443,31 | **2 443,51** | saisie SUSI réelle du lot P275031 |
| **E25** (50CH15) | 2 452,81 | **2 451,81** | saisie SUSI réelle du lot P275039 |
| **E28** (50CH18) | 2 169,96 | **2 170,96** | saisie SUSI réelle P275069 + P276255 |
| **E34** (50CH22) | 2 557,96 | **2 558,62** | 2 457,96 **+ 100,66** (et non + 100,00) |
| **F34** (50CH22) | 2 558,60 | **2 558,62** | total endossé des 50 chèques |

`G` étant la formule `=E−F`, elle se recalcule seule. Nouvel état :

| Lot | E saisi | F endossé | **G** | Lecture |
|---|---|---|---|---|
| 50CH12 | 2 443,51 | 2 443,31 | **+0,20** | 2 chèques incohérents (BARBIER, DEGUEUR) — à arbitrer |
| 50CH15 | 2 451,81 | 2 452,81 | **−1,00** | erreur de saisie RICHER — à corriger dans SUSI |
| 50CH18 | 2 170,96 | 2 169,96 | **+1,00** | erreur de saisie PLAT — à corriger dans SUSI |
| **50CH22** | 2 558,62 | 2 558,62 | **0,00** | ✅ **soldé** |
| TOTAL feuille | 69 508,66 | 69 508,46 | +0,20 | l'écart résiduel de la feuille = BARBIER + DEGUEUR |

> ⚠️ **G n'est plus à zéro sur 3 lots : c'est voulu, ce n'est pas une régression.** Auparavant E portait le montant endossé au lieu du montant saisi, donc G affichait 0 et masquait les écarts. G signale désormais les 3 dossiers réellement ouverts. Il repassera à 0 dès que SUSI sera corrigé.

### ⚠️ Restent à saisir dans SUSI (application — pas d'accès en écriture depuis ici)

| Client | Lot SUSI | Saisi | Chèque | Action |
|---|---|---|---|---|
| **RICHER CLAUDE** (CRM 17551169) | P275039 | 20,89 € | **21,89 €** | corriger — client sous-crédité de 1,00 € |
| **PLAT JEAN-MICHEL** (CRM 16817507) | P276255 | 49,87 € | **48,87 €** | corriger — client sur-crédité de 1,00 € |

### 🟠 Décision métier à prendre (ne peut pas être corrigé unilatéralement)

**BARBIER MICHEL** (22,99 lettres / 22,89 chiffres) et **DEGUEUR ERIC** (18,99 / 18,89) : le client a écrit deux montants différents. L'art. L131-10 CMF fait primer les lettres, mais la banque a encaissé les chiffres. Arbitrer avec la banque (remise 58911), puis aligner SUSI. Ces deux chèques constituent la totalité des +0,20 € résiduels.

## 7. ⚠️ Cause racine, au-delà des chiffres

**La colonne E a été renseignée avec le montant endossé au lieu du montant réellement saisi dans SUSI, sur 3 lots sur 4.** Conséquence : G = 0 et les écarts réels de 0,20 €, 1,00 € et 1,00 € sont **restés invisibles**. Le contrôle E vs F ne contrôlait rien.

**Recommandation** : la colonne E ne doit jamais être tapée à la main — elle doit être **importée depuis l'export SUSI**. Et le contrôle utile n'est pas E vs F, mais **total des chèques du BDC vs saisie SUSI vs bordereau de remise** (trois sources indépendantes).

---

## 8. Automatisation avec n8n — c'est faisable

**Oui**, avec une réserve nette : **l'OCR classique ne sait pas lire un montant manuscrit.** Il faut un modèle de vision (Claude) sur l'image du chèque. Toute la chaîne autour est du ressort de n8n.

### Architecture proposée

| Étape | Outil |
|---|---|
| 1. Récupérer les nouveaux dossiers | Nœud **SFTP** n8n (`90.83.66.173:9822`), déclencheur planifié |
| 2. Découper le PDF, détecter et corriger l'orientation | Nœud **Execute Command** → `_auto/extract_pdf.py` (déjà écrit, détection CMC7, 97 % de fiabilité) |
| 3. Lire les 200 chèques | Nœud **HTTP Request** → API Claude, images groupées par 4, sortie **JSON structuré** : `{titulaire, montant_lettres, montant_chiffres, confiance}` |
| 4. Lire l'export SUSI `.xls` | Nœud **Spreadsheet File** |
| 5. Rapprocher | Nœud **Code** → logique de `_auto/rapprochement.py` (n° client → montant+nom → montant → nom) |
| 6. Publier | Excel / Google Sheets + alerte Teams/Slack/e-mail |

### Ce qu'il faut viser
Ne visez pas 100 % d'automatisation, mais **le tri** : le robot valide les ~97 % de chèques où *lettres = chiffres = SUSI* et pousse le reste dans une file de revue humaine. Sur ce traitement, cela signifie **5 chèques à regarder au lieu de 200**.

### Trois règles de conception, tirées de ce dossier
1. **Toujours relever lettres ET chiffres séparément.** Un chèque incohérent (BARBIER, DEGUEUR) est un cas métier réel, pas une erreur de lecture — il doit être signalé, pas arbitré par le robot.
2. **Contrôler contre trois sources** (chèques / SUSI / bordereau de remise), jamais deux : c'est précisément le contrôle à deux sources qui a masqué les écarts ici.
3. **Un seuil de confiance obligatoire.** Les chiffres manuscrits ambigus (le « 7 » continental du chèque 50CH18 n°09, les « 8 »/« 9 » de DEGUEUR) doivent partir en revue humaine plutôt que d'être devinés.

### Point bloquant à lever
Le connecteur **n8n** de cette session n'est pas autorisé — je n'ai pas pu agir sur votre instance. Pour que je construise le workflow directement, il faut autoriser le connecteur n8n dans vos réglages claude.ai (ou passer par `claude mcp` / `/mcp` en session interactive).

---

## Fichiers produits

| Fichier | Contenu |
|---|---|
| `cp afm redresse/*.pdf` | **Les 4 PDF redressés**, 100 pages lisibles chacun |
| `_auto/RAPPORT_ECARTS.csv` | Les 5 anomalies, avec gravité et justification |
| `_auto/CORRECTIONS_A_APPLIQUER.csv` | Plan de correction chiffré, cellule par cellule |
| `_auto/RAPPROCHEMENT_DETAIL.csv` | Les 200 chèques ↔ 200 lignes SUSI, avec la clé de chaînage utilisée |
| `_auto/releve_cheques.csv` | Relevé brut : titulaire, montant lettres, montant chiffres |
| `_auto/orientation.json` | Journal des rotations appliquées aux 400 pages |
| `_auto/*.py` | Scripts réutilisables (extraction, redressement, rapprochement) |
| `_auto/pages/` | ~1 Go d'images intermédiaires — **supprimable** |
| `Suivi saisie paiement SUSI - AVANT CORRECTION.xlsx` | Sauvegarde du classeur avant écriture |
| `_auto/appliquer_corrections.py` | Script d'écriture des corrections (rejouable, idempotent : il refuse d'écrire si la valeur attendue n'est pas celle en place) |

---

## Périmètre du contrôle

Seul l'onglet **`AA 09-07`** du classeur de suivi a été utilisé (18 onglets `AA` existent, ainsi que 15 onglets `OUT` — **aucun onglet `OUT` n'a été lu**). Les 4 dossiers traités correspondent aux lignes 22, 25, 28 et 34 de cet onglet.

Note de lecture : sur les lots scindés, les cellules `E`, `F`, `G` et `H` sont **fusionnées verticalement sur les deux lignes du lot** (ex. `E34:E35`). La valeur apparaît donc centrée entre les deux lignes, ce qui peut laisser croire qu'elle est portée par la ligne du lot complémentaire.
