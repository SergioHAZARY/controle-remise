# Contrôle des remises — chèques ⇄ SUSI

Outil de vérification et de correction pour le service client : il confronte
l'extraction d'un PDF de bons de commande et de chèques avec les exports SUSI du
même lot, relit les sommes écrites en toutes lettres, et propose le montant
corrigé pour chaque paiement mal saisi.

**En ligne : https://controle-remise.vercel.app**

---

## Aucune donnée ne quitte le poste de travail

Les fichiers sont lus **dans le navigateur**. Il n'y a pas de serveur, pas
d'envoi, pas de stockage. Ce n'est pas une intention : `vercel.json` pose
l'en-tête

```
connect-src 'none'
```

qui **interdit à la page toute requête réseau** — ni `fetch`, ni `XHR`, ni
WebSocket. Les chèques et les exports déposés par l'agent ne *peuvent pas*
partir, même si le code essayait.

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

| Contrôle | Ce qu'il compare | Qui fait foi |
|---|---|---|
| **Somme en lettres** | le manuscrit converti en nombre | — |
| **Lettres ≠ chiffres** | sur le chèque lui-même | les lettres, en cas de litige bancaire |
| **Bon de commande ≠ chèque** | total commandé ⇄ chèque joint | le chèque |
| **Chèque ≠ saisie SUSI** | le cœur du contrôle | le chèque → SUSI est corrigé |
| **Identité** | nom et n° client entre bon de commande et SUSI | le bon de commande |
| **Rien d'oublié** | paiement non saisi · saisie sans justificatif · page non extraite | — |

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

### Le nom du client sur un chèque

Le chèque est libellé à l'ordre du destinataire, jamais du client. L'extraction
range ce nom tantôt dans `nom_client`, tantôt dans `beneficiary_name`, et l'OCR
le déforme sans cesse. Le moteur écarte toute la famille de variantes et retient
le champ qui reste.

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
− Paiements oubliés à la saisie                                  − …
+ Saisies sans bon de commande retrouvé                          + …
= Total saisi SUSI                                        2 558,62 €
  ✓ Contrôle : résidu 0,00 €
```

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
node site/construire.js    # regenere depot/ et la version autonome
node site/test_moteur.js   # 70 verifications, sur les fixtures locales
```

Vercel déploie automatiquement à chaque poussée sur `main`.

## Licence

Usage interne.
