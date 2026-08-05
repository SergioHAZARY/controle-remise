# Site de contrôle — extraction PDF ⇄ SUSI

## 🔗 [controle-remise.vercel.app](https://controle-remise.vercel.app)

**Public** : votre agent du service client ouvre ce lien directement, sans connexion.
Vérifié — `HTTP 200`, aucune redirection, aucune page de login.

| | |
|---|---|
| Dépôt | [SergioHAZARY/controle-remise](https://github.com/SergioHAZARY/controle-remise) — **privé** |
| Projet Vercel | [controle-remise](https://vercel.com/sergios-projects-f5b315d4/controle-remise), équipe *Sergio's projects* |
| Déploiement | **automatique à chaque poussée sur `main`** |
| Secours | [copie privée hors Vercel](https://claude.ai/code/artifact/811d6f1c-c24c-4040-9433-f601a19e9d1a) |

Le parcours de l'agent, de gauche à droite dans la page :

```
   PDF Extractor  ──►  Extraction du PDF  ──►  Exports SUSI  ──►  Contrôle
   (cadre intégré)         (.csv)              (.xls / .xlsx)
```

L'extracteur ([Deep-PDF-Extractor](Deep-PDF-Extractor/)) est **embarqué dans la page** : c'est l'application telle qu'elle tourne, pas un portage. Elle convertit les pages avec `pdftoppm` (poppler) puis appelle Gemini 2.5 Flash page par page — ni l'un ni l'autre ne tourne dans un navigateur, et une fonction serverless Vercel n'a pas poppler.

**Où vont les données** : le PDF part vers l'extracteur (le cadre ne se charge qu'après un clic, et la page le dit avant) ; la comparaison, le contrôle et l'export restent entièrement dans le navigateur, `connect-src 'none'` l'imposant au niveau du navigateur.

Le site confronte deux pièces d'un même lot et propose la correction des montants :

| Pièce | Provenance | Format |
|---|---|---|
| Extraction du PDF | [deep-pdf-extractor.replit.app](https://deep-pdf-extractor.replit.app/) | `.csv`, une ligne par page |
| Exports SUSI | SUSI | `.xls`, `.xlsx` ou `.csv`, plusieurs fichiers acceptés |

Le classeur `Suivi saisie paiement SUSI` n'entre pas ici : ce site travaille au niveau **client**, le workflow n8n au niveau **lot**.

---

## Les fichiers ne quittent pas votre poste

Tout est lu dans le navigateur. Aucun serveur, aucun envoi, aucune trace. C'est pour cette raison que les trois lecteurs de fichiers sont écrits à la main dans [moteur.js](site/moteur.js) plutôt que pris sur un CDN :

- **CSV** — délimiteur deviné, guillemets, retours à la ligne dans les champs, UTF-8 ou Windows-1252 ;
- **XLS** — le format des exports SUSI est du BIFF8 dans un conteneur OLE. Le lecteur descend la FAT, le répertoire, le mini-flux, puis les enregistrements `SST` / `LABELSST` / `NUMBER` / `RK` / `MULRK` / `FORMULA` ;
- **XLSX** — zip + XML, décompressé par `DecompressionStream`, présent dans tous les navigateurs récents.

Zéro dépendance : rien ne peut casser parce qu'une bibliothèque distante a bougé.

---

## Le pont entre les deux totaux

Deux totaux qui ne tombent pas juste ne disent rien tant qu'on n'a pas nommé la différence. Le site la décompose poste par poste, et **vérifie que la somme retombe au centime** :

| | | |
|---|---|---|
| Total des chèques lus | *n* chèques | 2 535,77 € |
| ▸ Montants mal saisis | SUSI a enregistré autre chose que le chèque | + … |
| ▸ Chèques dont le montant n'a pas été lu | SUSI porte un montant, le PDF n'en a pas livré | + … |
| ▸ Paiements oubliés à la saisie | présents dans le PDF, absents de SUSI | − … |
| ▸ Saisies sans bon de commande retrouvé | dans SUSI, sans bon de commande en face | + … |
| **= Total saisi SUSI** | *n* lignes de paiement | **2 558,62 €** |
| ✓ Contrôle | la somme des postes retombe exactement | résidu 0,00 € |

Chaque poste s'ouvre sur les clients concernés, nom par nom. L'identité est démontrable : chaque ligne SUSI est comptée une fois et une seule, donc la somme retombe forcément sur le total SUSI. Si un résidu apparaît, le site l'affiche en rouge — c'est un défaut du programme, pas une subtilité comptable.

> **Les deux totaux ne sont pas de même nature.** Celui de SUSI est un total de contrôle, à confronter au bordereau de remise. Celui des chèques n'est que la somme de ce que la lecture a su lire : chaque montant non extrait le diminue silencieusement. C'est pourquoi le site affiche aussi combien de chèques ont un montant lisible, et refuse de qualifier l'écart de « réel » tant que la couverture est incomplète.

---

## Les six contrôles

| Contrôle | Ce qu'il compare | Qui fait foi |
|---|---|---|
| **Somme en lettres** | le manuscrit converti en nombre | — |
| **Lettres ≠ chiffres** | sur le chèque lui-même | les lettres, en cas de litige bancaire |
| **Bon de commande ≠ chèque** | total commandé ⇄ chèque joint | le chèque |
| **Chèque ≠ saisie SUSI** | **le cœur du contrôle** | le chèque → SUSI est corrigé |
| **Identité** | nom et n° client entre bon de commande et SUSI | le bon de commande |
| **Rien d'oublié** | paiement non saisi · saisie sans justificatif · page non extraite | — |

### La lecture des sommes en lettres

Le convertisseur tolère les fautes de plume, parce que les clients en font :

| Écrit sur le chèque | Lu |
|---|---|
| `cinquante neuf euros et soixante dix sept` | 59,77 € |
| `quarantes six euros et quatres vingt huits centimes` | 46,88 € |
| `QUARANTE DEUX FURS et 88 ccNTiMES` | 42,88 € |
| `Trente Cing Euros quatre vingt Huit Centimes` | 35,88 € |
| `cent quarante deux euro 82/cts` | 142,82 € |
| `trauti siz Euro 98` | **illisible** — signalé, pas deviné |

Chaque mot est rapproché du dictionnaire à une ou deux lettres près. Quand la partie en euros reste illisible, le contrôle le dit au lieu d'inventer un montant.

### Le nom du client sur un chèque

Le chèque est libellé à l'ordre d'Atlas : ce nom-là n'est jamais celui du client. L'extraction le range tantôt dans `nom_client`, tantôt dans `beneficiary_name`, et l'OCR le déforme sans cesse — `Athas Formen`, `D'ATLAS`, `Atlas for Men Ill`, `DIAtlas`. Le moteur écarte toute la famille et retient le champ qui reste.

### Le rapprochement

En **passes globales**, du plus sûr au moins sûr : numéro client, puis patronyme + montant, puis patronyme, puis montant + un mot commun, puis montant seul. Une passe gloutonne, client par client, échangerait deux personnes du même montant.

---

## Ce que le contrôle a trouvé sur `50CH22`

Validé sur vos vrais fichiers (`node site/test_moteur.js`, **70 vérifications**) :

| Client | Constat |
|---|---|
| **GUILLERMIN CLAUDE** | chèque à **29,88 € en chiffres, 20,88 € en lettres**. SUSI a saisi 20,88 € — les lettres. Le bon de commande, lui, totalise 34,98 € en chiffres et 39,88 € en lettres. **Quatre montants pour une commande.** |
| **BUCHOLZER RENE** | chèque 65,48 €, bon de commande 65,78 € → sur-crédit de 0,30 € |
| **BRESSAND MARIE-THÉRÈSE** | bon de commande 64,88 €, chèque 64,86 € |
| **MASALA JEAN** | n° client `0014154749` au bon de commande, `14157479` dans SUSI — deux chiffres transposés |
| **LEMOINE JEAN-CLAUDE** | conforme à 42,88 €, malgré `QUARANTE DEUX FURS` |

L'export fourni s'arrête à la page 29 puis enchaîne les `RATELIMIT_EXCEEDED` : **57 pages sur 100 manquent**. Le site les signale et n'accuse pas les clients correspondants.

---

## Redéployer

```bash
node site/construire.js                              # regenere depot/
cd deploiement && vercel deploy --prod --yes     --scope sergios-projects-f5b315d4
```

`construire.js` reconstruit `depot/` à partir d'une **liste blanche** de deux fichiers.
C'est délibéré : `site/` contient `extraction_essai.csv`, avec de vrais noms, adresses et
coordonnées bancaires. Une liste noire finit toujours par oublier un fichier ; une liste
blanche ne peut pas publier ce qu'elle ne connaît pas. Le script échoue si un fichier
inattendu se retrouve dans le dossier, **ou si un patronyme de client se glisse dans un fichier publié**
— il a déjà attrapé un vrai nom de cliente resté dans un commentaire de code.

### « Rien ne sort » n'est pas une intention, c'est une règle

`depot/vercel.json` pose les en-têtes suivants, vérifiés en production :

| En-tête | Effet |
|---|---|
| **`connect-src 'none'`** | **le navigateur interdit à la page toute requête réseau** — ni `fetch`, ni `XHR`, ni WebSocket. Vos fichiers ne *peuvent pas* partir. |
| `default-src 'self'` · `object-src 'none'` · `base-uri 'none'` | aucune ressource tierce, aucun plugin, aucune réécriture d'URL de base |
| `form-action 'none'` | aucun envoi de formulaire, même injecté |
| `frame-ancestors 'none'` · `X-Frame-Options: DENY` | la page ne peut pas être encadrée par un autre site |
| `Referrer-Policy: no-referrer` | aucune adresse de lot ne fuit dans un référent |
| `X-Content-Type-Options: nosniff` · `Permissions-Policy` | pas de devinette de type, ni caméra, ni micro, ni position |

L'outil est public ; les données restent sur le poste de qui l'utilise.

### Ailleurs

Le fichier autonome `site/controle-remise.html` (85 Ko, aucune dépendance) se dépose tel quel
sur [netlify.com/drop](https://app.netlify.com/drop) ou Cloudflare Pages, renommé `index.html`.

---

## Fichiers

| Fichier | Rôle |
|---|---|
| [site/moteur.js](site/moteur.js) | toute la logique, sans DOM — lecteurs de fichiers, sommes en lettres, rapprochement, contrôles |
| [site/index.html](site/index.html) | l'interface (charge `moteur.js`) |
| [site/controle-remise.html](site/controle-remise.html) | **la version autonome à héberger** — `node site/construire.js` la régénère |
| [site/test_moteur.js](site/test_moteur.js) | 70 vérifications sur vos vrais exports SUSI |
| [site/extraction_essai.csv](site/extraction_essai.csv) | extrait de votre export Replit, pour les tests — **ne jamais publier** |
| `depot/` | le dépôt Git, qui est aussi la racine de déploiement : `index.html`, `moteur.js`, `vercel.json`, `README.md` |

```bash
node site/test_moteur.js    # verifier
node site/construire.js     # reconstruire le fichier autonome
```

Le pipeline n8n reste documenté dans [SORTIE.md](SORTIE.md) et [N8N.md](N8N.md) : il travaille au niveau du lot, ce site au niveau du client.
