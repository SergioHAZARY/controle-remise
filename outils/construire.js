/* Fabrique les deux livrables :
 *
 *   1. site/controle-remise.html — un seul fichier autonome, moteur inline, a
 *      deposer n'importe ou (Netlify Drop, Cloudflare Pages, une cle USB).
 *   2. depot/                    — la racine du depot Git, qui est aussi la
 *      racine de deploiement Vercel.
 *
 * REGLE DE SECURITE : `depot/` est rempli par une LISTE BLANCHE. Le dossier de
 * travail contient extraction_essai.csv (vrais noms, adresses et coordonnees
 * bancaires) et test_moteur.js (patronymes de vrais clients dans ses
 * assertions). Une liste noire finit toujours par oublier un fichier ; une liste
 * blanche ne peut pas publier ce qu'elle ne connait pas. Le script echoue si un
 * intrus apparait, ou si un nom de client se glisse dans un fichier publie.
 *
 *   node site/construire.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const ici = __dirname;

/* ---------- 1. Le fichier autonome ---------- */
const html = fs.readFileSync(path.join(ici, 'index.html'), 'utf8');
const moteur = fs.readFileSync(path.join(ici, 'moteur.js'), 'utf8');
const seul = html.replace('<script src="moteur.js"></script>',
  '<script>\n' + moteur.replace(/<\/script>/gi, '<\\/script>') + '\n</script>');
if (seul === html) {
  console.error('balise <script src="moteur.js"> introuvable dans index.html');
  process.exit(1);
}
fs.writeFileSync(path.join(ici, 'controle-remise.html'), seul);
console.log('autonome  : site/controle-remise.html  ('
  + Math.round(Buffer.byteLength(seul) / 1024) + ' Ko)');

/* ---------- 2. La racine du depot ---------- */
const depot = path.join(ici, '..', 'depot');
fs.mkdirSync(depot, { recursive: true });

const FABRIQUES = ['index.html', 'moteur.js', 'vercel.json'];
/* Ce qui vit dans le depot et ne doit pas etre efface a chaque construction */
/* Le depot porte desormais tout le projet : construire.js ne gere que le site, et
   laisse intacts les dossiers que assembler_depot.js remplit. */
const PRESERVES = ['.git', '.gitignore', '.vercel', '.vercelignore', 'README.md',
  'outils', 'docs', 'local', 'n8n', 'extracteur'];

fs.readdirSync(depot).forEach(f => {
  if (PRESERVES.indexOf(f) >= 0) return;
  fs.rmSync(path.join(depot, f), { recursive: true, force: true });
});
['index.html', 'moteur.js'].forEach(f =>
  fs.copyFileSync(path.join(ici, f), path.join(depot, f)));

/* En-tetes de securite. `connect-src 'none'` est la ligne qui compte : le
   navigateur interdit a la page toute requete reseau, donc les fichiers deposes
   par l'agent ne PEUVENT PAS partir. La promesse devient une regle. */
fs.writeFileSync(path.join(depot, 'vercel.json'), JSON.stringify({
  $schema: 'https://openapi.vercel.sh/vercel.json',
  headers: [{
    source: '/(.*)',
    headers: [
      { key: 'Content-Security-Policy', value: [
        "default-src 'self'", "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
        "font-src 'self'", "connect-src 'none'", "object-src 'none'",
        "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
        /* Le seul autre domaine autorise, et seulement dans un cadre : votre
           extracteur. connect-src reste 'none', donc la page elle-meme ne peut
           toujours emettre aucune requete. */
        "frame-src https://deep-pdf-extractor.replit.app"
      ].join('; ') },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' }
    ]
  }]
}, null, 2) + String.fromCharCode(10));

/* Vercel ecarte deja les fichiers .env, mais on ne se repose pas sur un
   comportement par defaut quand il s'agit d'un jeton. */
fs.readdirSync(depot).filter(f => /^\.env/.test(f)).forEach(f => {
  fs.rmSync(path.join(depot, f), { force: true });
  console.log('  efface  : ' + f + ' (jeton, ne doit jamais etre publie)');
});

const AUTORISES = FABRIQUES.concat(PRESERVES);
const intrus = fs.readdirSync(depot).filter(f => AUTORISES.indexOf(f) < 0);
if (intrus.length) {
  console.error('\nINTRUS dans depot/ : ' + intrus.join(', '));
  console.error('Rien de plus n\'est ecrit. Ajoutez-les a la liste blanche si c\'est voulu.');
  process.exit(1);
}

/* Ultime garde-fou : le depot part sur GitHub, donc aucun nom de client ne doit
   s'y trouver. Les patronymes du lot 50CH22 servent de temoins. */
const TEMOINS = /\b(MASALA|CAULOT|BUCHOLZER|BRESSAND|GUILLERMIN|LEMOINE|DAUMARK|FUDALY|TAVERNIER|CIESIELSKI)\b/i;
FABRIQUES.forEach(f => {
  const m = fs.readFileSync(path.join(depot, f), 'utf8').match(TEMOINS);
  if (m) {
    console.error('\nNOM DE CLIENT dans depot/' + f + ' : « ' + m[0] + ' »');
    console.error('Retirez-le : ce dossier part sur GitHub.');
    process.exit(1);
  }
});

console.log('depot     : ' + depot);
console.log('            ' + fs.readdirSync(depot).filter(f => f[0] !== '.').join('  '));
console.log('verifie   : aucun intrus, aucun jeton, aucun nom de client');
