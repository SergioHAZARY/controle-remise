# Contrôle des remises — chèques ⇄ SUSI

Outil de vérification et de correction pour le service client : il confronte
l'extraction d'un PDF de bons de commande et de chèques avec les exports SUSI du
même lot, relit les sommes écrites en toutes lettres, et propose le montant
corrigé pour chaque paiement mal saisi.

**En ligne : https://controle-remise.vercel.app**

---

## Le parcours de travail

```
   PDF Extractor  ──►  Extraction du PDF  ──►  Exports SUSI  ──►  Contrôle
   (cadre intégré)         (.csv)              (.xls / .xlsx)
```

L'extracteur est embarqué dans la page, à gauche des dépôts. C'est
l'application telle qu'elle tourne — même code, même clé, mêmes résultats —
plutôt qu'un portage dégradé : elle convertit les pages avec `pdftoppm`
(poppler), un binaire natif, puis appelle Gemini page par page. Ni l'un ni
l'autre ne fonctionne dans un navigateur, et une fonction serverless Vercel n'a
pas poppler.

## Où vont les données, précisément

| Étape | Ce qui se passe |
|---|---|
| **Extraction du PDF** | le PDF **part vers l'extracteur** pour y être lu. Le cadre ne se charge qu'après un clic explicite, et la page le dit avant. |
| **Comparaison, contrôle, export** | **tout reste dans le navigateur.** Aucun envoi, aucun serveur, aucun stockage. |

Ce n'est pas une intention : `vercel.json` pose l'en-tête

```
connect-src 'none'
```

qui **interdit à la page elle-même toute requête réseau** — ni `fetch`, ni `XHR`,
ni WebSocket. Les exports SUSI et le CSV déposés par l'agent ne *peuvent pas*
partir. Le seul autre domaine autorisé l'est uniquement dans un cadre
(`frame-src`), et seulement celui de l'extracteur.

> Une garantie de confidentialité fausse est pire qu'une garantie absente. Le
> cachet de la page dit donc « comparaison locale », et non plus « rien n'est
> envoyé » : l'extraction, elle, passe par un service.

C'est aussi pourquoi les trois lecteurs de fichiers sont écrits à la main dans
[`moteur.js`](moteur.js), sans aucune bibliothèque tierce :

| Format | Comment il est lu |
|---|---|
| **CSV** | délimiteur deviné, guillemets, retours à la ligne dans les champs, UTF-8 ou Windows-1252 |
| **XLS** | BIFF8 dans un conteneur OLE — FAT, répertoire, mini-flux, puis les enregistrements `SST` / `LABELSST` / `NUMBER` / `RK` / `MULRK` / `FORMULA` |
| **XLSX** | zip + XML, décompressé par `DecompressionStream` (natif) |

Zéro dépendance : rien ne peut casser parce qu'un CDN a bougé, et aucun code
tiers ne voit passer les données.

---

## Ce que l'outil vérifie

| Contrôle | Ce qu'il compare | Ce qui fait foi |
|---|---|---|
| **Montant en chiffres** | chèque et bon de commande | **la référence, toujours** |
| **Somme en lettres** | le manuscrit converti en nombre | rien — *affichée, hors calcul* |
| **Bon de commande ≠ chèque** | total commandé ⇄ chèque joint | le chèque |
| **Chèque ≠ saisie SUSI** | le cœur du contrôle | le chèque → SUSI est corrigé |
| **Identité** | nom et n° client entre bon de commande et SUSI | le bon de commande |
| **Rien d'oublié** | client non saisi · saisie sans justificatif · page non extraite | — |

### La case en chiffres du chèque

L'extracteur rend trois colonnes qui changent tout :

| Colonne | Contenu |
|---|---|
| `montant_chiffres` | la case en chiffres, à droite du chèque — « 64,87 € » |
| `montant_verifie` | le montant confirmé après recoupement par l'extracteur |
| `montant_concordance` | `true` / `false` : les lettres et la case s'accordent-elles |

La référence se prend du plus sûr au moins sûr : `montant_verifie`, puis
`montant_chiffres`, puis l'ancien champ `amount`. Jamais les lettres.

Sur le chèque du Crédit Mutuel des captures, l'extracteur n'a pas lu les « 87 cts »
manuscrits : les lettres donnent 64,00 €, la case donne **64,87 €**. C'est 64,87 €
qui est retenu. Sans la case, l'outil aurait proposé de corriger SUSI de 87 centimes
dans le mauvais sens.

**La discordance ne devient un constat que si le chiffre est la seule source.**
Quand la case, le total du bon de commande et la saisie SUSI disent la même chose,
le montant est confirmé trois fois et l'illisibilité des lettres n'y change rien —
alerter là aurait noyé l'agent sous des signaux sans objet. Dès que SUSI diverge,
en revanche, la discordance est signalée avec la page à relire.

Un champ `montant_concordance` **absent** vaut `null`, jamais `false` : « l'extracteur
ne s'est pas prononcé » n'est pas « les montants ne concordent pas ». Les anciens
exports, sans ces colonnes, continuent de fonctionner à l'identique.

### La banque paie sur les lettres

Cas **KORNYLO** : chiffres `29,89`, bon de commande `29,89`, SUSI `29,89` — et sur
le chèque « Trente neuf euros et 89 Cts », soit `39,89`. Les trois sources en
chiffres s'accordaient, donc l'outil classait **conforme**. Or si la cliente a bien
écrit trente-neuf, la banque a crédité 39,89 € et Atlas est sous-crédité de **10 €**.
Dire « conforme » envoyait l'agent voir ailleurs.

La règle de suppression du bruit était mal choisie. Ce n'est pas *le montant est-il
confirmé ailleurs* qui doit trancher, mais **quelle partie de la somme diverge** :

| Ce qui diverge | Décision | Pourquoi |
|---|---|---|
| **les euros** | **toujours signalé**, `À VÉRIFIER` | ils s'écrivent en mots entiers : `trente neuf` contre `vingt neuf` n'est pas une erreur de lecture, c'est un autre montant |
| les **centimes** seuls | signalé **si** le montant n'est pas confirmé par le bon de commande *et* SUSI | ils sont abrégés, tronqués, tantôt en chiffres tantôt en mots — `quarante huit E. quatres` se lit 48,04 quand le chèque porte 48,88 : la fin de la phrase a sauté |

Dans les deux cas **aucune correction n'est proposée** : les chiffres restent la
référence. Le constat demande qu'un œil aille voir la page, et dit quoi faire selon
ce qu'il y trouvera.

Trois cas de référence, chacun avec son test :

| Client | Lettres | Chiffres | Verdict |
|---|---|---|---|
| KORNYLO | `Trente neuf euros et 89 Cts` → 39,89 | 29,89 | `À VÉRIFIER` — les euros diffèrent |
| GUILLERMIN | `Vingt euros et quatre-vingt huit centimes` → 20,88 | 29,88 | `À VÉRIFIER` — 9 € en jeu |
| DECOUFLEY | `quarante huit E. quatres` → 48,04 | 48,88 | `CONFORME` — centimes seuls, confirmé par le bon de commande et SUSI |

Mesuré sur les lots réels : **0 à 1 constat par lot de 50 chèques**. La règle ne
noie pas l'agent.

### Aucune source seule ne corrige contre deux sources qui s'accordent

Relevé en production sur **BRISSON RENE** : la case du chèque est lue `387,88`, le
bon de commande dit `38,88`, SUSI dit `38,88`, les lettres disent
« Trente huit euros ». Un chiffre de trop à la lecture est infiniment plus probable
qu'une double erreur de saisie identique — et l'outil proposait pourtant de créditer
**349,00 € de plus**.

C'est le miroir exact du cas DECOUFLEY. « Les chiffres font foi » reste vrai ; cela
ne dispense pas de compter les témoins.

| Situation | Décision |
|---|---|
| bon de commande **=** SUSI, chèque différent | **aucune correction** — `À VÉRIFIER : montant en chiffres du chèque douteux`, avec la page à relire |
| chèque **=** bon de commande, SUSI différent | **correction** — SUSI est le seul en tort |
| pas de bon de commande | **correction** — le chèque garde son autorité |

Un seul constat est émis dans le cas douteux : signaler en plus la discordance
lettres/chiffres et l'écart bon de commande/chèque serait dire trois fois la même
chose.

### Le montant en chiffres fait foi

La référence est le montant **en chiffres** du chèque, à défaut le total du bon de
commande : les deux sont extraits en chiffres, donc exacts. La somme en toutes
lettres est **lue, affichée et exportée, mais n'entre jamais dans le calcul** — un
désaccord avec les chiffres est signalé `≠ chiffres`, sans rien corriger.

C'est une leçon de terrain : sur un chèque de 48,88 €, l'OCR avait rendu
`quarante huit E. quatres`, lu 48,04 €. Le bon de commande et SUSI portaient tous
deux 48,88 € — tout concordait, et l'outil proposait pourtant de corriger une
saisie juste. Faire modifier une donnée correcte est plus grave que manquer une
anomalie.

Les montants sont comptés en **centimes entiers** : additionner cinquante sommes à
deux décimales en flottant déplace une décimale (50 × 48,88 donnait
2 444,000000000003). Aucune décimale n'est arrondie.

### La lecture des sommes en toutes lettres

Le convertisseur tolère les fautes de plume, parce que les clients en font :

| Écrit sur le chèque | Lu |
|---|---|
| `cinquante neuf euros et soixante dix sept` | 59,77 € |
| `quarantes six euros et quatres vingt huits centimes` | 46,88 € |
| `QUARANTE DEUX FURS et 88 ccNTiMES` | 42,88 € |
| `cent quarante deux euro 82/cts` | 142,82 € |
| `trauti siz Euro 98` | **illisible** — signalé, jamais deviné |

Chaque mot est rapproché du dictionnaire à une ou deux lettres près. Quand la
partie en euros reste illisible, l'outil le dit au lieu d'inventer un montant.

### Le nom du client vient du bon de commande, jamais du chèque

| Source | Ce qu'elle donne | Usage |
|---|---|---|
| **bon de commande** | `Monsieur Francois VITRY` — civilité, prénom, patronyme | **le nom retenu** |
| SUSI | `VITRY FRANCOIS` — tronqué à la largeur de la colonne | à défaut |
| chèque | `M OU MME GERARD CYMERMAN` — le **titulaire du compte** | **jamais** |

Un chèque ne porte pas le nom du client : il porte celui du **titulaire du compte**.
Ce peut être le conjoint, ou deux personnes distinctes —
`MME COFFIN ARLETTE OU MME CATHERINE DELACOTTE`. Le présenter comme le client de la
commande serait faux au regard du métier, pas seulement inélégant.

Quand ni le bon de commande ni SUSI ne livrent de nom, l'outil **ne bricole pas** :
il l'écrit et renvoie à la page à lire —
`(nom non lu sur le bon de commande — page 38)` ou
`(bon de commande absent du PDF — chèque page 31)`.

Le nom du chèque n'est pas perdu pour autant : il reste dans la colonne
`Nom porté par le chèque (titulaire du compte)`, et le poste *Clients non saisis*
le cite dans son détail. Une colonne `Origine du nom` dit d'où vient chaque nom
affiché — `bon de commande` ou `SUSI`.

Le chèque étant libellé à l'ordre du destinataire, l'extraction range son nom
tantôt dans `nom_client`, tantôt dans `beneficiary_name`, et l'OCR le déforme sans
cesse. Le moteur écarte toute la famille de variantes (`Athas Formen`, `D'ATLAS`,
`Atlas for Men Ill`) et retient le champ qui reste.

### Un chèque ne devient pas un bon de commande

`num_client` était un indice décisif de bon de commande. Or l'extracteur peut le
lire aussi sur un chèque : le chèque devenait alors un bon de commande, la paire se
défaisait, et le « nom du bon de commande » affiché était en réalité celui du
chèque. Chaque camp est désormais défini par ce qui **n'existe que de son côté** :

| Bon de commande | Chèque |
|---|---|
| articles, n° de commande, code avantage, montant d'articles, frais d'envoi | n° de chèque, somme en lettres, case en chiffres, n° de compte, code guichet |

Quand les deux jeux d'indices apparaissent, **les articles l'emportent** — un chèque
n'en a jamais. `num_client` n'arbitre plus qu'à défaut de tout le reste.

### Le rapprochement

En **passes globales**, du plus sûr au moins sûr : numéro client, puis patronyme
et montant, puis patronyme, puis montant et un mot commun, puis montant seul.
Une passe gloutonne, client par client, échangerait deux personnes de même
montant.

---

## Le pont entre les deux totaux

Deux totaux qui ne tombent pas juste ne disent rien tant qu'on n'a pas nommé la
différence. L'outil la décompose poste par poste et **vérifie que la somme
retombe au centime** :

```
  Total des chèques lus                                     2 535,77 €
+ Montants mal saisis                                            + …
+ Chèques dont le montant n'a pas été lu                         + …
− Clients non saisis dans SUSI                                   − …
+ Saisies sans bon de commande retrouvé                          + …
= Total saisi SUSI                                        2 558,62 €
  ✓ Contrôle : résidu 0,00 €
```

Le poste **Clients non saisis dans SUSI** s'ouvre de lui-même et nomme chaque
client, y compris ceux dont le montant n'a pas été extrait : ceux-là pèsent zéro
dans les deux totaux, et passaient donc inaperçus — alors qu'un paiement *ni
saisi, ni chiffré* est le cas le plus grave que ce contrôle puisse produire.
Quand il n'y a personne, l'outil l'affirme au lieu de rester muet.

Chaque poste s'ouvre sur les clients concernés, nom par nom. L'identité est
démontrable : chaque ligne SUSI est comptée une fois et une seule, donc la somme
retombe forcément sur le total SUSI. Si un résidu apparaît, il s'affiche en
rouge — c'est un défaut du programme, pas une subtilité comptable.

> **Les deux totaux ne sont pas de même nature.** Celui de SUSI est un total de
> contrôle, à confronter au bordereau de remise. Celui des chèques n'est que la
> somme de ce que la lecture a su lire : chaque montant non extrait le diminue
> silencieusement. L'outil affiche donc aussi combien de chèques ont un montant
> lisible, et refuse de qualifier l'écart de « réel » tant que la couverture est
> incomplète.

---

## Reprendre le résultat sur son poste

Deux téléchargements, qui emportent **tout** le résultat quel que soit le filtre
affiché :

| Format | Contenu |
|---|---|
| **Excel** `.xlsx` | sept feuilles. La première, **`SUSI corrigé`**, reproduit l'export SUSI à l'identique. La deuxième, **`Correction`**, rend compte de chaque montant rectifié : le montant faux, le montant retenu, d'où il vient, ce qui le recoupe, le garde-fou qui n'a pas bloqué, et le raisonnement en six étapes. La troisième, **`Vérification`**, est la liste de ce qu'il reste à faire. Suivent *Constats*, *Écart des totaux*, *Clients non saisis*, *Synthèse*. Montants en **vrais nombres**, en-tête figé, filtre automatique. |

### L'onglet `Vérification`

La liste de ce qu'il reste à faire : **une ligne par constat à traiter**, et
vingt-quatre colonnes qui reprennent ce que le panneau de détail affiche dans la
page.

| Colonne | Contenu |
|---|---|
| `Gravité` · `Problème rencontré` | de quoi il s'agit |
| `Client — nom complet (bon de commande)` | qui |
| `Lot SUSI` · `Ligne SUSI` | où dans SUSI |
| **`Page PDF — chèque`** · **`Page PDF — bon de commande`** | **où regarder** |
| **`Constat`** | ce qui ne va pas, en une phrase |
| **`Comment le résoudre`** | l'action attendue, avec la page |
| `Chèque — case en chiffres` · `somme en toutes lettres` · `lettres converties` · `Lettres = chiffres ?` | ce que dit le chèque |
| `Bon de commande — total` · `N° commande` · `N° client` | ce que dit le bon |
| `Nom dans SUSI` · `Nom porté par le chèque` · `Montant saisi` · `Montant corrigé` · `Écart` · `Fichier SUSI` | ce que dit SUSI |

Les lignes sont **teintées selon la gravité**, comme dans la page : rouge pour ce
qui touche à l'argent, ocre pour ce qui demande un arbitrage, bleu pour ce qui
demande un coup d'œil.

Les **conformes n'y figurent pas** : une liste de travail qui contient ce qui n'a
rien à faire n'est plus une liste de travail. Et quand il n'y a rien à traiter, la
feuille l'écrit — `RIEN À VÉRIFIER` — au lieu de rester vide.
| **CSV** | le même tableau `SUSI corrigé`, séparateur `;`, marque UTF-8 pour Excel français |

Dans le panneau de détail, la somme en lettres s'affiche **dans son texte** —
`Soixante quatre euros et 87 cts` — parce que c'est cela que l'agent compare à
l'image du chèque ; le nombre qu'on en tire passe en mention. La ligne
`En chiffres` précise sa source : *case à droite du chèque*.

### La feuille `SUSI corrigé`

Même mise en page que l'export d'origine : le bloc d'en-tête du lot, l'en-tête du
détail à la même ligne, la ligne `Total`. L'agent retrouve le fichier qu'il
connaît et peut le comparer colonne par colonne.

| Couleur | Signification |
|---|---|
| 🟩 **vert** | montant **corrigé** — il était mal saisi dans SUSI |
| 🟥 **rouge** | ligne **ajoutée** — client présent dans le PDF, absent de SUSI |
| 🟧 orange | lignes de total |

Les lignes ajoutées vont en **fin de tableau**, jamais insérées au milieu : elles
n'existent pas dans l'original et ne doivent pas se faire passer pour des lignes
d'origine.

Six colonnes sont ajoutées **après** celles de SUSI — jamais au milieu, pour que
les colonnes d'origine gardent leur place :

| Colonne | Contenu |
|---|---|
| `Statut correction` | `CORRIGÉ` · `À SAISIR — absent de SUSI` · `SANS BON DE COMMANDE` |
| **`Page PDF — chèque`** | **la page exacte du chèque dans le PDF** |
| **`Page PDF — bon de commande`** | **la page exacte du bon de commande** |
| `Nom complet (bon de commande)` | `Monsieur Francois VITRY`, là où SUSI tronque |
| **`Chèque — case en chiffres`** | **`montant_chiffres` : la case à droite du chèque** |
| **`Chèque — somme en toutes lettres`** | **le texte entier : `Soixante quatre euros et 87 cts`** |
| `Lettres = chiffres ?` | ce que **notre lecture** a trouvé, jamais un verdict — le verdict est dans `Statut correction`. `oui` · `centimes non lus dans les lettres` · `somme en lettres mal lue (« … »)` · `euros identiques, centimes différents` · `non recoupé par l'extracteur — notre lecture donne le même montant` · `NON — les lettres disent … €` |
| `Montant SUSI d'origine` | ce que SUSI portait avant correction |
| `Écart (€)` | de combien |
| `Explication` | en une phrase |

L'ordre suit les questions de l'agent : qu'est-ce qui cloche, où regarder, qui
est-ce, que dit le chèque en chiffres, que dit-il en lettres, les deux
s'accordent-ils, qu'avait SUSI, de combien, pourquoi.

La somme en lettres est écrite **en entier**, telle que lue sur le chèque — pas
convertie en nombre. C'est ce texte que l'agent compare à l'image. La conversion en
nombre reste disponible dans la feuille *Constats*, colonne
`Chèque — lettres, converties en nombre`.

Ces trois colonnes sont remplies dès qu'un chèque a été apparié, corrigé ou non :
un contrôle par échantillon sur une ligne conforme fait partie du métier.

### Deux colonnes de page, et non une

Un montant se contrôle sur la page du **chèque**, un nom ou un numéro de commande
sur celle du **bon de commande**. « pages 41 / 42 » obligeait l'agent à ouvrir les
deux ; « chèque 41, bon 42 » l'envoie directement au bon endroit.

Les pages figurent aussi sur les lignes **conformes** : l'agent doit pouvoir
vérifier n'importe quelle ligne, pas seulement celles qui clochent. Une ligne SUSI
sans bon de commande rapproché reste vide — aucune page n'est inventée.

Elles sortent en **nombres au format General** : « 41 » et non « 41,00 », et la
colonne se trie. Les feuilles *Constats*, *Écart des totaux* et *Clients non
saisis* les portent également.

Trois lignes ferment le tableau :

```
Total                          2 530,31 €    ← somme EXACTE des montants corrigés
Total SUSI d'origine           2 451,81 €
Écart apporté par la correction   +78,50 €    ← 1 montant corrigé, 1 client à saisir
```

Le total est compté en **centimes entiers**, et un test vérifie qu'il égale
exactement la somme des lignes de la feuille — pas à un centime près : à l'unité.

En CSV les couleurs n'existent pas : la colonne `Statut correction` porte
l'information à leur place (`CORRIGÉ`, `À SAISIR — absent de SUSI`).

Le nom du fichier porte le lot et la date — `controle-P275075-2026-08-04.xlsx` —
pour qu'un agent enchaînant les lots n'écrase pas son fichier précédent.

L'écrivain `.xlsx` est écrit de zéro, comme les lecteurs : zip en méthode
« stockée », donc aucune dépendance à une bibliothèque de compression, et du XML
SpreadsheetML. Le test relit le classeur produit avec le lecteur `.xlsx` du
moteur : deux codes indépendants qui s'accordent, c'est la seule vérification qui
vaille sans lancer Excel.

---

## Ce dépôt ne contient aucune donnée client

Trois fichiers, et rien d'autre :

| Fichier | Rôle |
|---|---|
| [`index.html`](index.html) | l'interface |
| [`moteur.js`](moteur.js) | toute la logique, sans accès au DOM |
| [`vercel.json`](vercel.json) | les en-têtes de sécurité |

Les jeux d'essai — extraction réelle, exports SUSI, et la suite de tests dont
les assertions nomment de vrais clients — **restent hors du dépôt**, sur le poste
de travail. Le script de construction refuse de publier un fichier contenant un
patronyme témoin.

## Développement

```bash
node site/test_moteur.js   # 102 verifications du calcul, sur les fixtures locales
node site/verifier.js      # revue statique de la page
node site/construire.js    # regenere depot/ et la version autonome
```

`verifier.js` contrôle ce qu'aucun test de calcul ne voit : un identifiant renommé
dans le HTML mais pas dans le script, une fonction du moteur appelée sous un nom
qui n'existe plus, un jeton défini dans un thème et pas dans l'autre, une classe
CSS qui ne s'applique plus à rien, un cadre vers un domaine que la politique de
sécurité n'autorise pas, un nom de client dans un fichier publié. Rien de tout
cela ne casse un test — et tout cela casse la page chez l'agent.

Vercel déploie automatiquement à chaque poussée sur `main`.

## Licence

Usage interne.
