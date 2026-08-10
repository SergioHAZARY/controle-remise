/* assembler_depot.js — construit le depot de developpement, pour les collegues.
 *
 * Le dossier de travail pese 1,4 Go, dont l'essentiel est des DONNEES : chequesscannes
 * avec numeros de compte, exports SUSI nominatifs, images de cheques redresses.
 * S'y ajoutent deux fichiers d'identifiants — la cle de l'API n8n et les acces SFTP.
 * Rien de tout cela n'a sa place dans un depot Git : l'historique est definitif, et
 * un depot prive peut devenir public d'un clic.
 *
 * On assemble donc le CODE, par liste blanche, et on refuse de publier si un secret
 * ou un fichier de donnees se glisse dedans.
 *
 *   node site/assembler_depot.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const racine = path.join(__dirname, '..');
/* Le depot controle-remise lui-meme : Vercel en sert la RACINE, publiquement. Le
   site y reste donc a la racine — rien a changer dans les reglages, le deploiement
   ne casse pas — et tout le reste va dans des dossiers que .vercelignore empeche
   d'envoyer. Ce qui n'est pas envoye ne peut pas etre servi. */
const cible = path.join(racine, 'depot');

/* ------------------------------------------------------------------ 1. Plan */

/* Ce qui part : source, tests, outils, documentation. Rien d'autre. */
const PLAN = [
  /* Les outils. Le site lui-meme (index.html, moteur.js, vercel.json) est ecrit a
     la racine par construire.js — pas ici, pour qu'il n'y ait qu'un seul auteur. */
  ['site/construire.js', 'outils/construire.js'],
  ['site/verifier.js', 'outils/verifier.js'],
  ['site/test_moteur.js', 'outils/test_moteur.js'],
  ['site/comparer_extractions.js', 'outils/comparer_extractions.js'],
  ['site/assembler_depot.js', 'outils/assembler_depot.js'],

  /* Les scripts locaux : lecture OCR des cheques, verification, declenchement */
  ['ocr_bdc.py', 'local/ocr_bdc.py'],
  ['verifier_et_declencher.py', 'local/verifier_et_declencher.py'],

  /* La documentation */
  ['RAPPORT.md', 'docs/RAPPORT.md'],
  ['PIPELINE.md', 'docs/PIPELINE.md'],
  ['N8N.md', 'docs/N8N.md'],
  ['SORTIE.md', 'docs/SORTIE.md'],
  ['SITE.md', 'docs/SITE.md'],
  ['site/README-site.md', 'docs/SITE-TECHNIQUE.md'],
  ['site/README-projet.md', 'README.md'],
  ['site/README-qa.md', 'docs/RECETTE.md']
];

/* Les generateurs de workflows n8n : tous les .py de _auto, sans les donnees. */
fs.readdirSync(path.join(racine, '_auto'))
  .filter(f => /\.py$/.test(f))
  .forEach(f => PLAN.push(['_auto/' + f, 'n8n/' + f]));

/* L'extracteur PDF, tel qu'il tourne sur Replit. On copie l'arborescence de
   source ; on laisse dehors node_modules et dist (reconstruits par npm),
   attached_assets (il contient un VRAI bon de commande client), .git, .config,
   .agents et .local (memoire et outils de l'atelier Replit). */
const EXTRACTEUR_DOSSIERS = ['client', 'server', 'shared', 'script', 'scripts'];
const EXTRACTEUR_FICHIERS = ['package.json', 'package-lock.json', 'tsconfig.json',
  'vite.config.ts', 'tailwind.config.ts', 'postcss.config.js', 'components.json',
  'drizzle.config.ts', '.replit', 'replit.nix', 'replit.md', 'design_guidelines.md',
  '.gitignore'];

/* ------------------------------------------------------- 2. Ce qu'on refuse */

/* Un fichier de donnees ou de secret ne doit jamais entrer, meme par megarde. */
const EXTENSIONS_INTERDITES = /\.(pdf|xls|xlsx|jpe?g|png|gif|tar\.gz|zip)$/i;
const NOMS_INTERDITS = /(^|[\/\\])(\.env|API N8N\.txt|SFTP.*\.txt|node_modules|dist|\.git|attached_assets)([\/\\]|$)/i;
/* Les patronymes du lot servent de temoins. Ils sont ATTENDUS dans la
   documentation d'analyse et dans les tests — c'est la matiere du travail, et
   l'anonymiser mutilerait le raisonnement — ainsi que dans les garde-fous qui
   s'en servent justement pour detecter une fuite. Partout ailleurs, leur presence
   EST la fuite. */
const NOMS_ATTENDUS = /^(README\.md$|docs\/|outils\/(test_moteur|construire|verifier|assembler_depot)\.js$|index\.html$)/;
const TEMOINS = /\b(MASALA|CAULOT|BUCHOLZER|BRESSAND|GUILLERMIN|LEMOINE|DAUMARK|FUDALY|TAVERNIER|CIESIELSKI|DECOUFLEY|BRISSON|COMPAIN|SCHERER)\b/i;
/* Formes de cle connues : jeton n8n (JWT), cle Google, cle OpenAI, jeton GitHub. */
const SECRETS = [
  [/eyJhbGciOi[A-Za-z0-9_\-]{10,}/, 'jeton JWT (clé API n8n)'],
  [/AIza[0-9A-Za-z_\-]{30,}/, 'clé Google / Gemini'],
  [/sk-[A-Za-z0-9]{20,}/, 'clé OpenAI'],
  [/gh[pousr]_[A-Za-z0-9]{30,}/, 'jeton GitHub'],
  [/vca_[A-Za-z0-9]{30,}/, 'jeton Vercel'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'clé privée']
];

/* --------------------------------------------------------- 3. Assemblage */

/* On vide le dossier sans le supprimer : sous Windows il peut etre verrouille, et
   surtout .git, .gitignore et README.md y vivent — les effacer perdrait l'historique
   et le mot d'accueil. */
/* Ce que construire.js et Git gerent : on n'y touche pas. */
const A_GARDER = ['.git', '.gitignore', '.vercel', '.vercelignore', 'README.md',
  'index.html', 'moteur.js', 'vercel.json'];
fs.mkdirSync(cible, { recursive: true });
fs.readdirSync(cible).forEach(f => {
  if (A_GARDER.indexOf(f) >= 0) return;
  fs.rmSync(path.join(cible, f), { recursive: true, force: true });
});

let copies = 0, octets = 0;
const refus = [], exceptions = [];

function copier(de, vers) {
  const src = path.join(racine, de);
  if (!fs.existsSync(src)) { refus.push('absent : ' + de); return; }
  if (EXTENSIONS_INTERDITES.test(de) || NOMS_INTERDITS.test(de)) {
    refus.push('interdit : ' + de); return;
  }
  const dst = path.join(cible, vers);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  copies++; octets += fs.statSync(src).size;
}

PLAN.forEach(([de, vers]) => copier(de, vers));

/* L'extracteur, recursivement, en filtrant a chaque niveau. */
function copierDossier(de, vers) {
  const src = path.join(racine, de);
  if (!fs.existsSync(src)) return;
  fs.readdirSync(src, { withFileTypes: true }).forEach(e => {
    const sousDe = de + '/' + e.name, sousVers = vers + '/' + e.name;
    if (NOMS_INTERDITS.test(e.name)) { refus.push('interdit : ' + sousDe); return; }
    if (e.isDirectory()) copierDossier(sousDe, sousVers);
    else if (EXTENSIONS_INTERDITES.test(e.name)) refus.push('interdit : ' + sousDe);
    else copier(sousDe, sousVers);
  });
}
EXTRACTEUR_DOSSIERS.forEach(d => copierDossier('Deep-PDF-Extractor/' + d, 'extracteur/' + d));
/* Exception assumee : le favicon de l'extracteur est une image, mais c'est un
   element d'interface, pas une donnee client. Sans lui, l'application se construit
   avec une icone manquante. */
['client/public/favicon.png'].forEach(f => {
  const src = path.join(racine, 'Deep-PDF-Extractor', f);
  if (!fs.existsSync(src)) return;
  const dst = path.join(cible, 'extracteur', f);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  copies++; octets += fs.statSync(src).size;
  exceptions.push('extracteur/' + f);
});

EXTRACTEUR_FICHIERS.forEach(f => {
  if (fs.existsSync(path.join(racine, 'Deep-PDF-Extractor', f))) {
    copier('Deep-PDF-Extractor/' + f, 'extracteur/' + f);
  }
});

/* --------------------------------------------------- 4. Double controle */

const trouves = [], assumes = [];
function scanner(dir) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return scanner(p);
    const rel = path.relative(cible, p).replace(/\\/g, '/');
    if (EXTENSIONS_INTERDITES.test(e.name)) {
      if (exceptions.indexOf(rel) < 0) trouves.push('FICHIER DE DONNEES : ' + rel);
      return;
    }
    let texte;
    try { texte = fs.readFileSync(p, 'utf8'); } catch (_) { return; }
    SECRETS.forEach(([re, quoi]) => {
      if (re.test(texte)) trouves.push('SECRET (' + quoi + ') : ' + rel);
    });
    if (TEMOINS.test(texte)) {
      const ligne = rel + ' (« ' + texte.match(TEMOINS)[0] + ' »)';
      if (NOMS_ATTENDUS.test(rel)) assumes.push(ligne);
      else trouves.push('NOM DE CLIENT HORS DE SA PLACE : ' + ligne);
    }
  });
}
scanner(cible);

console.log('assemble  : ' + cible);
console.log('            ' + copies + ' fichiers, ' + Math.round(octets / 1024) + ' Ko');
if (refus.length) {
  console.log('ecartes   : ' + refus.length + ' (donnees, secrets, dependances)');
}
if (trouves.length) {
  console.error('\nCONTROLE ECHOUE — rien ne doit etre pousse :');
  trouves.forEach(t => console.error('  ' + t));
  process.exit(1);
}
console.log('controle  : aucun secret, aucun fichier de donnees');
if (exceptions.length) {
  console.log('exception : ' + exceptions.join(', ') + ' (interface, pas une donnee)');
}
if (assumes.length) {
  console.log('assume    : ' + assumes.length + ' fichier(s) citent un client, a leur place');
  assumes.forEach(a => console.log('            ' + a));
}
