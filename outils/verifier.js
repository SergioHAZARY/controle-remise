/* verifier.js — revue statique du site, avant toute publication.
 *
 * Ce que les tests du moteur ne voient pas : la page elle-meme. Un identifiant
 * renomme dans le HTML mais pas dans le script, une classe CSS qui ne s'applique
 * plus a rien, une fonction du moteur appelee sous un nom qui n'existe pas — rien
 * de tout cela ne fait echouer un test de calcul, et tout cela casse la page
 * silencieusement chez l'agent.
 *
 *   node site/verifier.js
 */
'use strict';
const fs = require('fs');
const path = require('path');


/* Le site vit a la racine du depot (Vercel sert cette racine) ou dans site/ quand
   on travaille dans le dossier de projet. On le cherche aux deux endroits plutot
   que de maintenir deux versions du script. */
function trouverSite(ici) {
  const candidats = [ici, path.join(ici, '..'), path.join(ici, '..', 'site')];
  for (const c of candidats) {
    if (fs.existsSync(path.join(c, 'moteur.js'))) return c;
  }
  throw new Error('moteur.js introuvable — lancez ce script depuis le depot ou le dossier de travail');
}

const ici = trouverSite(__dirname);
const html = fs.readFileSync(path.join(ici, 'index.html'), 'utf8');
const moteurSrc = fs.readFileSync(path.join(ici, 'moteur.js'), 'utf8');
const script = (html.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';

let alertes = 0, remarques = 0;
const echec = (quoi, detail) => { alertes++; console.log('  ECHEC  ' + quoi + (detail ? '  -> ' + detail : '')); };
const note = (quoi, detail) => { remarques++; console.log('  note   ' + quoi + (detail ? '  -> ' + detail : '')); };
const ok = (quoi) => console.log('  ok     ' + quoi);

/* ------------------------------------------------------------------ 1. HTML */
console.log('\n== Structure du HTML ==');

const PAIRES = ['section', 'div', 'details', 'span', 'p', 'h1', 'h2', 'h3', 'h4',
  'footer', 'header', 'ul', 'li', 'dl', 'dt', 'dd', 'button', 'main', 'summary',
  'a', 'iframe', 'canvas', 'style', 'title', 'label'];
const desequilibre = PAIRES.map(t => {
  const o = (html.match(new RegExp('<' + t + '[\\s>/]', 'g')) || []).length;
  const f = (html.match(new RegExp('</' + t + '>', 'g')) || []).length;
  return o === f ? null : t + ' (' + o + ' ouvertes, ' + f + ' fermees)';
}).filter(Boolean);
desequilibre.length ? echec('balises desequilibrees', desequilibre.join(', '))
                    : ok('toutes les balises sont equilibrees');

const ids = (html.match(/\sid="([^"]+)"/g) || []).map(m => m.match(/id="([^"]+)"/)[1]);
const doublons = ids.filter((x, i) => ids.indexOf(x) !== i);
doublons.length ? echec('identifiants en double', [...new Set(doublons)].join(', '))
                : ok(ids.length + ' identifiants, tous uniques');

/* ------------------------------------- 2. Le script parle-t-il au bon HTML ? */
console.log('\n== Le script et le HTML se repondent ==');

const idsUtilises = [...new Set([...script.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]))];
const manquants = idsUtilises.filter(i => ids.indexOf(i) < 0);
manquants.length ? echec('identifiants appeles par le script mais absents du HTML', manquants.join(', '))
                 : ok(idsUtilises.length + ' identifiants appeles, tous presents');

const inutilises = ids.filter(i => idsUtilises.indexOf(i) < 0 && !/^guilloche$/.test(i));
inutilises.length ? note('identifiants presents mais jamais appeles', inutilises.join(', '))
                  : ok('aucun identifiant orphelin');

/* --------------------------------- 3. Le script parle-t-il au bon moteur ?  */
console.log('\n== Le script et le moteur se repondent ==');

/* La facade du moteur : `racine.AFM = { ... }`. Plusieurs noms par ligne, donc on
   lit le bloc entier au lieu de compter sur l'indentation. */
const debutFacade = moteurSrc.indexOf('racine.AFM = {');
const facade = debutFacade < 0 ? ''
  : moteurSrc.slice(debutFacade, moteurSrc.indexOf('};', debutFacade));
const exposes = [...new Set([...facade.matchAll(/(\w+)\s*:/g)].map(m => m[1]))];
const appeles = [...new Set([...script.matchAll(/AFM\.(\w+)/g)].map(m => m[1]))];
const absents = appeles.filter(f => exposes.indexOf(f) < 0);
absents.length ? echec('fonctions du moteur appelees mais non exposees', absents.join(', '))
               : ok(appeles.length + ' fonctions du moteur appelees, toutes exposees');

/* Les champs du moteur que la page affiche : une faute de frappe ici produit un
   « undefined » a l'ecran, sans la moindre erreur. */
/* Uniquement dans rendreBilan, ou `b` EST le bilan : ailleurs dans le script,
   `b` designe un element du DOM et `b.className` n'a rien a voir. */
const iRendre = script.indexOf('function rendreBilan(b) {');
const corpsRendre = iRendre < 0 ? ''
  : script.slice(iRendre, script.indexOf('\n}', iRendre));
const champsBilan = [...new Set([...corpsRendre.matchAll(/\bb\.(\w+)/g)].map(m => m[1]))];
const champsAbsents = champsBilan.filter(c => !new RegExp('\\b' + c + ':').test(moteurSrc));
champsAbsents.length ? echec('champs du bilan affiches mais jamais produits', champsAbsents.join(', '))
                     : ok(champsBilan.length + ' champs du bilan affiches, tous produits');

/* ------------------------------------------------------------------ 4. CSS  */
console.log('\n== Feuille de style ==');

const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';

const varsDefinies = new Set([...css.matchAll(/^\s*(--[\w-]+):/gm)].map(m => m[1]));
const varsUtilisees = new Set([...css.matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1]));
const varsFantomes = [...varsUtilisees].filter(v => !varsDefinies.has(v));
varsFantomes.length ? echec('variables CSS utilisees sans etre definies', varsFantomes.join(', '))
                    : ok(varsUtilisees.size + ' variables CSS, toutes definies');
const varsMortes = [...varsDefinies].filter(v => !varsUtilisees.has(v));
varsMortes.length ? note('variables CSS definies mais jamais utilisees', varsMortes.join(', '))
                  : ok('aucune variable CSS morte');

/* Les classes posees par le script comptent autant que celles du HTML. */
const classesHTML = new Set();
(html.match(/class="([^"]+)"/g) || []).forEach(m =>
  m.match(/class="([^"]+)"/)[1].split(/\s+/).forEach(c => c && classesHTML.add(c)));
/* Le script pose beaucoup de classes par concatenation — `'poste' + (x ? ' saillant'
   : '')`, `'g-' + cle(gravite)`. Aucune expression rationnelle ne suivra tout cela
   proprement ; on retient donc TOUTE chaine citee du script, et on considere
   qu'une classe est utilisee si son nom y figure. C'est volontairement large :
   mieux vaut manquer une classe morte que d'en denoncer une vivante. */
[...script.matchAll(/'([^'\n]*)'/g)].forEach(m =>
  m[1].split(/[\s+]+/).forEach(c => c && classesHTML.add(c)));
/* Les gravites forment les suffixes de `g-` et `e-`. */
['CORRECTION', 'NONSAISI', 'AARBITRER', 'AVERIFIER', 'AREEXTRAIRE', 'CONFORME']
  .forEach(g => { classesHTML.add('g-' + g); classesHTML.add('e-' + g); });

const classesCSS = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(m => m[1]));
const cssMort = [...classesCSS].filter(c => !classesHTML.has(c));
cssMort.length ? note('classes CSS qui ne s\'appliquent a rien', cssMort.join(', '))
               : ok(classesCSS.size + ' classes CSS, toutes utilisees');
const sansStyle = [...classesHTML].filter(c => !classesCSS.has(c)
  && /^[a-zA-Z][\w-]*$/.test(c) && !/-$/.test(c)
  /* on ne juge que ce qui ressemble a une classe posee dans le HTML */
  && (html.indexOf('class="' + c + '"') >= 0 || html.indexOf(' ' + c + '"') >= 0));
sansStyle.length ? note('classes utilisees sans style defini', sansStyle.join(', '))
                 : ok('toutes les classes utilisees ont un style');

/* Les deux themes doivent definir les memes jetons, sinon l'un des deux casse. */
const bloc = (sel) => {
  const i = css.indexOf(sel);
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
};
const jetons = (b) => new Set([...b.matchAll(/(--[\w-]+):/g)].map(m => m[1]));
const clair = jetons(bloc(':root[data-theme="light"]'));
const sombre = jetons(bloc(':root[data-theme="dark"]'));
const media = jetons(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'),
                               css.indexOf('@media (prefers-color-scheme: dark)') + 1400));
const ecartTheme = [...clair].filter(j => !sombre.has(j))
  .concat([...sombre].filter(j => !clair.has(j)));
ecartTheme.length ? echec('jetons definis dans un theme mais pas dans l\'autre', ecartTheme.join(', '))
                  : ok(clair.size + ' jetons, identiques dans les deux themes');
const mediaManquants = [...clair].filter(j => !media.has(j));
mediaManquants.length ? note('jetons absents de @media prefers-color-scheme: dark', mediaManquants.join(', '))
                      : ok('le theme systeme couvre les memes jetons');

/* ----------------------------------------------------------- 5. Accessibilite */
console.log('\n== Accessibilite et robustesse ==');

const inputsSansLabel = (html.match(/<input[^>]*>/g) || []).filter(i =>
  !/aria-label|class="cachotte"|type="file"/.test(i));
inputsSansLabel.length ? note('champs sans intitule accessible', inputsSansLabel.length + '')
                       : ok('tous les champs ont un intitule ou sont masques');

/^<meta charset="utf-8">/m.test(html) ? ok('encodage declare en premier')
  : echec('la declaration d\'encodage doit ouvrir le document');
/<meta name="viewport"/.test(html) ? ok('viewport declare')
  : echec('viewport absent : la page ne s\'adaptera pas aux telephones');
/prefers-reduced-motion/.test(css) ? ok('animations desactivables respectees')
  : note('prefers-reduced-motion non pris en compte');
/focus-visible/.test(css) ? ok('focus clavier visible')
  : echec('aucun style de focus : la page est inutilisable au clavier');

const cibles = (html.match(/target="_blank"/g) || []).length;
const noopener = (html.match(/rel="noopener noreferrer"/g) || []).length;
cibles === noopener ? ok('tous les liens externes portent rel="noopener noreferrer"')
  : echec('lien externe sans rel="noopener"', cibles + ' cibles, ' + noopener + ' proteges');

/* ------------------------------------------------------- 6. Ce qui est publie */
console.log('\n== Ce qui part en ligne ==');

const depot = fs.existsSync(path.join(ici, 'vercel.json'))
  ? ici : path.join(ici, '..', 'depot');
/* Le depot porte tout le projet : le site a la racine, que Vercel sert, et les
   dossiers du projet, que .vercelignore empeche d'envoyer. */
const attendus = ['index.html', 'moteur.js', 'vercel.json', 'README.md',
  '.gitignore', '.vercelignore', '.git', '.vercel',
  'outils', 'docs', 'local', 'n8n', 'extracteur'];
const presents = fs.existsSync(depot) ? fs.readdirSync(depot) : [];
const intrus = presents.filter(f => attendus.indexOf(f) < 0);
intrus.length ? echec('fichiers inattendus dans depot/', intrus.join(', '))
              : ok('depot/ ne contient que le site');

const TEMOINS = /\b(MASALA|CAULOT|BUCHOLZER|BRESSAND|GUILLERMIN|LEMOINE|DAUMARK|FUDALY|TAVERNIER|CIESIELSKI)\b/i;
const fuite = ['index.html', 'moteur.js', 'vercel.json', 'README.md']
  .filter(f => fs.existsSync(path.join(depot, f))
    && TEMOINS.test(fs.readFileSync(path.join(depot, f), 'utf8')));
fuite.length ? echec('nom de client dans un fichier publie', fuite.join(', '))
             : ok('aucun nom de client dans les fichiers publies');

if (fs.existsSync(path.join(depot, 'vercel.json'))) {
  const v = JSON.parse(fs.readFileSync(path.join(depot, 'vercel.json'), 'utf8'));
  const csp = (v.headers[0].headers.find(h => h.key === 'Content-Security-Policy') || {}).value || '';
  /connect-src 'none'/.test(csp) ? ok("connect-src 'none' : la page ne peut emettre aucune requete")
    : echec("connect-src 'none' absent de la politique de securite");
  const cadres = [...html.matchAll(/<iframe[^>]*src="(https?:\/\/[^/"]+)/g)].map(m => m[1]);
  const autorises = (csp.match(/frame-src ([^;]+)/) || [' ', ''])[1].trim().split(/\s+/);
  const nonAutorises = cadres.filter(c => autorises.indexOf(c) < 0);
  nonAutorises.length ? echec('cadre vers un domaine non autorise par frame-src', nonAutorises.join(', '))
    : ok(cadres.length + ' cadre(s), tous autorises par frame-src');
}

/* ------------------------------------------------------------------- Bilan   */
console.log('\n' + (alertes ? alertes + ' probleme(s) a corriger, ' : 'aucun probleme, ')
  + remarques + ' remarque(s).');
process.exit(alertes ? 1 : 0);
