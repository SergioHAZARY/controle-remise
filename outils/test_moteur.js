/* Tests du moteur, sous Node. Lit les VRAIS exports SUSI du projet et un extrait
 * de la sortie de l'extracteur PDF, puis verifie que les constats tombent juste.
 *
 *   node site/test_moteur.js
 */
'use strict';
/* Le test du classeur utilise `await` : tout le fichier tourne donc dans une
   fonction asynchrone, appelee en fin de script. */
const fs = require('fs');
const path = require('path');
const AFM = require(require('fs').existsSync(require('path').join(__dirname, 'moteur.js'))
  ? './moteur.js' : '../moteur.js');

/* Les donnees ne sont pas dans le depot : on remonte jusqu'au dossier qui
   contient « cp afm ». Sans lui, les tests qui lisent les vrais exports SUSI
   ne peuvent pas tourner — et un test sur des donnees inventees ne prouverait
   rien sur un format binaire. */
const racine = (function () {
  let d = __dirname;
  for (let i = 0; i < 4; i++) {
    if (fs.existsSync(path.join(d, 'cp afm'))) return d;
    d = path.join(d, '..');
  }
  return path.join(__dirname, '..');
})();
let echecs = 0, reussis = 0;

function verifie(libelle, condition, detail) {
  if (condition) { reussis++; console.log('  ok   ' + libelle); }
  else { echecs++; console.log('  ECHEC ' + libelle + (detail ? '  -> ' + detail : '')); }
}

/* ---------- 1. Montants en lettres ---------- */
console.log('\n== Montants ecrits en lettres ==');
[
  ['cinquante neuf euros et soixante dix sept', 59.77],
  ['Trente sept euros 88c', 37.88],
  ['quarantes six euros et quatres vingt huits centimes', 46.88],
  ['Soixante cinq Euro quarante huit', 65.48],
  ['Trente neuf euro quatre Vingt Huit', 39.88],
  ['Vingt six EUROS quatre vingt huit centimes', 26.88],
  ['soixante quatre Euro 86 ct', 64.86],
  ['Quarante Euros 87 centimes', 40.87],
  ['cinquante euros et 87 centimes', 50.87],
  ['Quarante sept euros et quatre Vingt huit centimes', 47.88],
  ['Vingt euros et quatre-vingt huit centimes', 20.88],
  ['trente et un Euro quatre Vingt Neuf centime', 31.89],
  ['Dix sept euros quatre-vingt neuf centimes', 17.89],
  ['QUARANTE DEUX FURS et 88 ccNTiMES', 42.88],
  ['cent quarante deux euro 82/cts', 142.82],
  ['Quatre vingt onze Euros 93 centimes', 91.93],
  ['Trente Cing Euros quatre vingt Huit Centimes', 35.88],
  ['soixante euros et quatre vingt six centimes', 60.86],
  ['trente quatre euros 88 contimes', 34.88],
  ['Trente quatre euros et vingt huit', 34.28],
  ['trente trois euros 87 centimes', 33.87],
  ['deux cent trente euros', 230.00],
  ['cent quatre vingt euros 50', 180.50]
].forEach(([texte, attendu]) => {
  const r = AFM.montantEnLettres(texte);
  verifie('« ' + texte.slice(0, 46) + ' » = ' + attendu.toFixed(2),
          r.ok && Math.abs(r.valeur - attendu) < 0.005,
          r.ok ? 'lu ' + r.valeur.toFixed(2) : r.raison);
});
verifie('« trauti siz Euro 98 » declare illisible', !AFM.montantEnLettres('trauti siz Euro 98').ok
        || AFM.montantEnLettres('trauti siz Euro 98').confiance === 'basse');

/* ---------- 2. Montants en chiffres ---------- */
console.log('\n== Montants ecrits en chiffres ==');
[['2,457.96', 2457.96], ['31,83 €', 31.83], ['59,77', 59.77], ['33,87€', 33.87],
 ['46.88', 46.88], ['65.78€', 65.78], ['26,93 €', 26.93], ['1 234,56', 1234.56]
].forEach(([t, a]) => verifie(t + ' = ' + a, Math.abs(AFM.montant(t) - a) < 0.005,
                              'lu ' + AFM.montant(t)));

/* LES GRAPHIES REELLES D'UN LOT, RELEVEES UNE A UNE.
   L'extracteur a inventorie ce qu'il rendait sur 100 pages d'un lot : le
   separateur est bien transcrit, mais sous toutes ses formes. Le symbole
   monetaire encadre parfois le montant au lieu de le couper — « €144€83 »,
   « 38 88€ », « € 73,86- » — et tant qu'il reste colle au nombre, les regles de
   separateur ne le reconnaissent pas : les deux groupes se collent et 144,83
   devient 14 483. C'est le mecanisme qui a produit dix cheques a cent fois leur
   valeur sur un lot reel. */
console.log('\n== Les graphies relevees sur un lot reel ==');
[['144 83', 144.83], ['€144€83', 144.83], ['64€90', 64.90], ['38 88€', 38.88],
 ['54,87 €', 54.87], ['€ 73,86-', 73.86], ['24E89', 24.89]
].forEach(([t, a]) => verifie('« ' + t + ' » = ' + a, AFM.montant(t) === a,
                              'lu ' + AFM.montant(t)));

/* LE SIGNE EURO COMME SEPARATEUR DECIMAL.
   C'est ainsi qu'un montant s'ecrit sur un cheque, et l'extracteur le rend
   maintenant tel quel. Le lecteur retirait le symbole d'abord et collait les
   deux groupes : « 38€ 88c » devenait 3888. Sur un vrai lot, cela a produit une
   correction proposee de 3 888,00 EUR contre un cheque de 38,88 — la piece
   exacte que la regle « les chiffres font foi » aurait fait appliquer. */
console.log('\n== Le signe euro comme separateur decimal ==');
[['38€ 88c', 38.88], ['67€ 87', 67.87], ['64€87', 64.87], ['19€50c', 19.50],
 ['19€5', 19.50], ['38 € 88 c', 38.88], ['48€88cts', 48.88], ['-12€50', -12.50],
 ['48 EUR 88', 48.88],
 /* et ce qui ne doit surtout PAS etre coupe : l'euro y est une unite */
 ['126,72 €', 126.72], ['3 888 €', 3888], ['387.88', 387.88], ['3888', 3888]
].forEach(([t, a]) => verifie('« ' + t + ' » = ' + a, AFM.montant(t) === a,
                              'lu ' + AFM.montant(t)));
[['€', null], ['abc', null], ['', null], [null, null]
].forEach(([t, a]) => verifie('« ' + t + ' » illisible', AFM.montant(t) === a,
                              'lu ' + AFM.montant(t)));

/* ---------- 3. Beneficiaire vs client ---------- */
console.log('\n== Nom du client sur le cheque ==');
['Atlas 111', 'ATLAS FORMEN', 'Atlas For Hen', 'Athas Formen', 'Atlas for Men Ill',
 'D\'ATLAS', 'ATLAS M', 'DIAtlas', 'Atlas W'
].forEach(n => verifie('« ' + n + ' » reconnu comme beneficiaire', AFM.estBeneficiaire(n)));
['MME CATHERINE DAUMARK', 'M ET MME JEAN MASALA', 'CAULOT PIERRE'
].forEach(n => verifie('« ' + n + ' » reconnu comme client', !AFM.estBeneficiaire(n)));

/* ---------- 4. Lecture des vrais exports SUSI ---------- */
console.log('\n== Exports SUSI reels (.xls BIFF8) ==');
const fichiersSusi = [
  '09072026FR ATLAS III FID 50CH22 SUSI 1.xls',
  '09072026FR ATLAS III FID 50CH22 SUSI 2.xls'
];
const susi = fichiersSusi.map(f => {
  const octets = fs.readFileSync(path.join(racine, 'cp afm', f));
  const feuilles = AFM.lireXLS(new Uint8Array(octets));
  return AFM.lireSUSI(feuilles, f);
});
verifie('SUSI 1 : 48 lignes de detail', susi[0].lignes.length === 48, susi[0].lignes.length + ' lues');
verifie('SUSI 1 : lot P275075', susi[0].enteteLot.lot === 'P275075', susi[0].enteteLot.lot);
verifie('SUSI 2 : lot P276249', susi[1].enteteLot.lot === 'P276249', susi[1].enteteLot.lot);
verifie('accents conserves', susi[0].lignes.some(l => /É|È|Ê/.test(l.nom)),
        susi[0].lignes.map(l => l.nom).slice(0, 4).join(' | '));
const masala = susi[0].lignes.filter(l => /MASALA/i.test(l.nom))[0];
verifie('MASALA lu a 37,88 €', masala && Math.abs(masala.net - 37.88) < 0.005,
        masala ? String(masala.net) : 'absent');
verifie('N° client MASALA normalise', masala && masala.idClient === '14157479', masala && masala.idClient);
const totalSusi = susi[0].lignes.reduce((a, l) => a + l.net, 0);
verifie('somme SUSI 1 = 2 457,96 € (le total du lot)', Math.abs(totalSusi - 2457.96) < 0.02,
        totalSusi.toFixed(2));

/* ---------- 5. Extraction PDF ---------- */
console.log('\n== Extraction PDF ==');
const csv = AFM.lireCSV(AFM.decoder(fs.readFileSync(path.join(__dirname, 'extraction_essai.csv'))));
verifie('CSV : 40 colonnes', csv.entetes.length === 40, String(csv.entetes.length));
verifie('CSV : accents lus', csv.lignes.some(l => /Chèque/.test(l.payment_method)));
const ex = AFM.lireExtraction(csv);
verifie('14 paires (14 cheques, 13 bons de commande)', ex.paires.length === 14, String(ex.paires.length));
verifie('page 24 classee bon de commande malgre sa somme en lettres',
        ex.pages.filter(p => p.page === 24)[0].nature === 'bdc',
        ex.pages.filter(p => p.page === 24)[0].nature);
verifie('3 pages en echec detectees', ex.erreurs.length === 3, String(ex.erreurs.length));
const pMasala = ex.paires.filter(p => /MASALA/i.test(p.nom))[0];
verifie('paire MASALA : pages 1 et 2', pMasala && pMasala.pages.join('/') === '1/2',
        pMasala && pMasala.pages.join('/'));
const pDaumark = ex.paires.filter(p => /DAUMARK/i.test(p.nom))[0];
verifie('DAUMARK retrouve malgre « Atlas 111 » sur le cheque', !!pDaumark);
verifie('LEMOINE reste orphelin (aucun bon de commande)',
        ex.paires.some(p => /LEMOINE/i.test(p.nom) && !p.bdc));

/* ---------- 6. Controles ---------- */
console.log('\n== Controles et corrections ==');
const res = AFM.controler(ex, susi);
const par = t => res.constats.filter(c => c.type === t);
const pour = n => res.constats.filter(c => new RegExp(n, 'i').test(c.client));

/* La regle : les CHIFFRES font foi. Un desaccord entre les lettres et les
   chiffres ne produit plus aucun constat — les lettres sont une indication. */
verifie('aucun constat « Chèque incohérent » ne subsiste',
        par('Chèque incohérent').length === 0);
verifie('aucun constat « Bon de commande incohérent » ne subsiste',
        par('Bon de commande incohérent').length === 0);
verifie('GUILLERMIN : correction vers 29,88 € (les chiffres), pas 20,88 € (les lettres)',
        pour('GUILLERMIN').some(c => c.correction != null
          && Math.abs(c.correction - 29.88) < 0.005),
        pour('GUILLERMIN').map(c => c.type + '→' + c.correction).join(', '));
verifie('GUILLERMIN : la somme en lettres est conservee, marquee divergente',
        pour('GUILLERMIN').some(c => c.lettresDivergentes === true
          && Math.abs(c.montantLettres - 20.88) < 0.005),
        pour('GUILLERMIN').map(c => c.montantLettres).join(', '));
verifie('BRESSAND : bon de commande 64,88 vs cheque 64,86',
        pour('BRESSAND').some(c => c.type === 'Bon de commande ≠ chèque'),
        pour('BRESSAND').map(c => c.type).join(', '));
verifie('MASALA : n° client divergent (0014154749 / 14157479)',
        pour('MASALA').some(c => c.type === 'N° client divergent'),
        pour('MASALA').map(c => c.type).join(', '));
verifie('BUCHOLZER rapproche sur le lot complementaire P276249',
        pour('BUCHOLZER').some(c => c.lot === 'P276249'),
        pour('BUCHOLZER').map(c => c.lot + ':' + c.type).join(', '));
verifie('LEMOINE conforme a 42,88 € malgre « QUARANTE DEUX FURS »',
        pour('LEMOINE').every(c => c.gravite === 'CONFORME'),
        pour('LEMOINE').map(c => c.gravite + ':' + c.type).join(', '));
verifie('GUILLERMIN : SUSI porte 20,88 €, donc a corriger',
        pour('GUILLERMIN').some(c => Math.abs(c.susiNet - 20.88) < 0.005),
        pour('GUILLERMIN').map(c => c.susiNet).join(', '));
verifie('GUILLERMIN : bon de commande 34,98 € ≠ chèque 29,88 €',
        pour('GUILLERMIN').some(c => c.type === 'Bon de commande ≠ chèque'),
        pour('GUILLERMIN').map(c => c.type).join(', '));

/* ---------- Le cas remonte par le service client ----------
   Un chiffre mal lu, SANS bon de commande pour le contredire.

   Case « 24E89 » : le 2 lu 8, donc 84,89. Les lettres disent nettement 24,89, et
   SUSI aussi. Le controle proposait une correction — deux erreurs a la fois : un
   montant faux, et la confiance perdue de l'agent.

   La regle des deux temoins ne jouait pas : elle ne comptait que le bon de
   commande ET SUSI. Quand le bon de commande manque, les lettres nettes en
   tiennent lieu. Elles ne peuvent que BLOQUER, jamais corriger.

   Et le contre-exemple qui borne la regle, dans la foulee : chez GUILLERMIN,
   lettres et SUSI s'accordent aussi contre la case — mais la c'est la case qui a
   raison. La difference est le bon de commande, present chez l'un, absent chez
   l'autre. C'est pourquoi le temoin des lettres ne vaut QUE sans bon de commande. */
console.log('\n== Chiffre mal lu sans bon de commande (cas service client) ==');
{
  const ENT_C = 'page_number;num_client;nom_client;total_price;type;bank_name;'
    + 'check_number;amount;montant_chiffres;somme_en_toutes_lettres;'
    + 'montant_concordance;products;order_number;error';
  const chq = '21;;M OU MME DOMINIQUE BAUDON;;cheque;BQ;001;89.88;89,88;'
    + 'Trente neuf euros quatre vingt huit centimes;false;;;';
  const bdc = '22;0012549847;Madame Dominique BAUDON;89.88;BON DE COMMANDE;;;;;;;[{}];A1;';
  const jouer = l => AFM.controler(AFM.lireExtraction(AFM.lireCSV([ENT_C].concat(l).join('\r\n'))), susi)
    .constats.filter(c => /BAUDON/i.test(c.client));

  const sansBDC = jouer([chq]);
  verifie('sans bon de commande : AUCUNE correction proposee',
          sansBDC.every(c => c.correction == null),
          sansBDC.map(c => c.type + '→' + c.correction).join(', '));
  verifie('sans bon de commande : la lecture du chèque est declaree douteuse',
          sansBDC.some(c => c.type === 'Montant en chiffres du chèque douteux'),
          sansBDC.map(c => c.type).join(', '));

  const avecBDC = jouer([chq, bdc]);
  verifie('avec un bon de commande qui confirme la case : la correction revient',
          avecBDC.some(c => c.correction != null && AFM.cts(c.correction) === 8988),
          avecBDC.map(c => c.type + '→' + c.correction).join(', '));
}

/* ---------- Trente-deux anomalies, ou une seule ? ----------
   Un agent du service client : « il me dit qu'il y a 32 cheques sans bon de
   commande alors qu'il y en a bien ». Il avait raison. Les bons de commande
   existaient ; c'est le PDF extrait qui s'arretait avant la fin du lot.

   L'outil enumerait le symptome — une ligne par paiement orphelin — sans jamais
   nommer la cause, et le laissait chercher. Quand le tiers d'un lot n'a pas de
   contrepartie, ce n'est plus une liste d'anomalies : c'est un fait unique. */
console.log('\n== Une extraction qui ne couvre pas le lot le dit ==');
{
  const grille = AFM.grilleCSV(AFM.decoder(
    fs.readFileSync(path.join(racine, 'result pdf', 'PDF 50CH15.csv'))));
  const enCSV = g => g.map(l => l.map(c => {
    const t = String(c == null ? '' : c);
    return /["\r\n;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }).join(';')).join('\r\n');
  const lot = [AFM.lireSUSI(AFM.lireXLS(new Uint8Array(fs.readFileSync(
    path.join(racine, 'cp afm', '09072026FR ATLAS III FID 50CH15 SUSI.xls')))),
    '50CH15.xls')];

  /* L'extraction s'arrete a la page 40 : la moitie du lot reste sans contrepartie. */
  const tronque = enCSV([grille[0]].concat(
    grille.slice(1).filter(l => +l[0] <= 40)));
  const rT = AFM.controler(AFM.lireExtraction(AFM.lireCSV(tronque)), lot);
  const couverture = rT.constats.filter(
    c => c.type === 'L’extraction ne couvre pas tout le lot');
  verifie('une extraction tronquee est nommee comme telle',
          couverture.length === 1, couverture.length + ' constat(s)');
  verifie('le constat chiffre ce qui manque, et le montant en jeu',
          couverture.length === 1 && /30 lignes de paiement sur 50/.test(couverture[0].texte)
            && /1463\.52/.test(couverture[0].texte),
          couverture.length ? couverture[0].texte.slice(0, 80) : '—');
  verifie('il dit de ne PAS traiter les lignes une par une avant cela',
          couverture.length === 1 && /une par une/.test(couverture[0].solution));

  /* Il doit se lire AVANT les trente lignes qu'il explique. */
  const aVerifier = rT.constats.filter(c => c.gravite === 'A VERIFIER');
  verifie('il arrive en tete des lignes qu’il explique',
          aVerifier.length > 1
            && aVerifier[0].type === 'L’extraction ne couvre pas tout le lot',
          aVerifier.length ? aVerifier[0].type : 'aucun');

  /* Et sur le lot complet, aucune alerte : pas de fausse frayeur. */
  const rC = AFM.controler(
    AFM.lireExtraction(AFM.lireCSV(enCSV(grille))), lot);
  verifie('aucune alerte quand l’extraction couvre le lot',
          !rC.constats.some(c => c.type === 'L’extraction ne couvre pas tout le lot'));
}

/* ---------- Une page muette ne passe plus en silence ----------
   L'extracteur n'echoue pas toujours franchement : il rend parfois une ligne
   dont on ne tire ni cheque ni bon de commande. Cette page ne produit alors
   aucun rapprochement — et un controle par rapprochement ne peut pas signaler ce
   qu'il n'a jamais recu.

   Un lot reel l'a montre : page 55 illisible, page 56 portant son bon de
   commande, et l'outil annoncait « chaque bon de commande extrait a trouve sa
   ligne de paiement ». Le paiement, lui, n'avait jamais ete saisi.

   C'est le pire endroit ou un paiement peut disparaitre : sans trace. */
console.log('\n== Une page lue dont on ne tire rien ==');
{
  const ENT_V = 'page_number;num_client;nom_client;total_price;type;bank_name;'
    + 'check_number;amount;somme_en_toutes_lettres;products;order_number;error';
  const exV = AFM.lireExtraction(AFM.lireCSV([ENT_V,
    '55;;;;;;;;;;;',
    '56;9999999;Madame Test CLIENTE;44,88;BON DE COMMANDE;;;;;[{}];A1;'
  ].join('\r\n')));

  verifie('la page muette est relevee, et distinguee d’une erreur d’extraction',
          exV.muettes.length === 1 && exV.muettes[0].page === 55
            && exV.erreurs.length === 0,
          exV.muettes.length + ' muette(s), ' + exV.erreurs.length + ' erreur(s)');

  const rV = AFM.controler(exV, susi);
  const alerte = rV.constats.filter(c => c.type === 'Page sans donnée exploitable');
  verifie('elle produit un constat, au lieu de rester invisible',
          alerte.length === 1 && /55/.test(alerte[0].pages),
          alerte.length ? alerte[0].pages : 'aucun constat');
  verifie('le constat dit ou un paiement peut disparaitre sans trace',
          alerte.length === 1 && /sans que rien ne le signale/.test(alerte[0].texte),
          alerte.length ? alerte[0].texte.slice(0, 60) : '—');

  /* Et sans page muette, aucun constat de ce type : pas de fausse alerte. */
  const exNet = AFM.lireExtraction(AFM.lireCSV([ENT_V,
    '55;;M OU MME TEST;;cheque;BQ;001;44,88;quarante quatre euros 88;;;',
    '56;9999999;Madame Test CLIENTE;44,88;BON DE COMMANDE;;;;;[{}];A1;'
  ].join('\r\n')));
  verifie('aucune fausse alerte quand toutes les pages parlent',
          (exNet.muettes || []).length === 0
            && !AFM.controler(exNet, susi).constats
                 .some(c => c.type === 'Page sans donnée exploitable'));
}

/* L'extracteur pose desormais ses propres alertes de completude : il voit la
   SEQUENCE des pages, que nous ne voyons plus une fois les paires formees. On
   reprend sa remarque telle quelle plutot que de refaire la regle de notre cote
   — une deuxieme copie finirait par diverger de la premiere. */
console.log('\n== L\'alerte posee par l\'extracteur est reprise ==');
{
  const ENT_A = 'page_number;num_client;nom_client;total_price;type;bank_name;'
    + 'check_number;amount;somme_en_toutes_lettres;products;order_number;'
    + 'alerte_controle;error';
  const rA = AFM.controler(AFM.lireExtraction(AFM.lireCSV([ENT_A,
    '55;;M OU MME TEST;;cheque;BQ;001;44,88;quarante quatre euros 88;;;'
      + 'paiement possiblement non saisi : chèque sans bon de commande adjacent;',
    '56;9999999;Madame Test CLIENTE;44,88;BON DE COMMANDE;;;;;[{}];A1;;'
  ].join('\r\n'))), susi);
  const vus = rA.constats.filter(c => c.type === 'Page signalée par l’extracteur');
  verifie('l’alerte de l’extracteur remonte dans les constats',
          vus.length === 1 && /p55/.test(vus[0].texte)
            && /sans bon de commande adjacent/.test(vus[0].texte),
          vus.length ? vus[0].texte.slice(0, 70) : 'aucune');

  /* Un export sans cette colonne — l'ancien format — ne doit rien declencher. */
  const ENT_B = 'page_number;num_client;nom_client;total_price;type;bank_name;'
    + 'check_number;amount;somme_en_toutes_lettres;products;order_number;error';
  const rB = AFM.controler(AFM.lireExtraction(AFM.lireCSV([ENT_B,
    '55;;M OU MME TEST;;cheque;BQ;001;44,88;quarante quatre euros 88;;;',
    '56;9999999;Madame Test CLIENTE;44,88;BON DE COMMANDE;;;;;[{}];A1;'
  ].join('\r\n'))), susi);
  verifie('un export sans la colonne se comporte comme avant',
          !rB.constats.some(c => c.type === 'Page signalée par l’extracteur'));
}

/* ---------- L'export SUSI est-il complet ? ----------
   Tout le controle suppose que le fichier recu porte bien toutes ses lignes. Un
   export tronque ferait apparaitre des clients « non saisis » qui l'etaient
   parfaitement, et l'agent irait ressaisir des paiements deja enregistres.

   Le fichier porte de quoi le verifier : l'en-tete du lot annonce le montant
   BRUT, avant annulations. Piege a eviter — le compare au NET donne un faux
   ecart des qu'un paiement est annule : sur un lot reel, en-tete 139,54,
   annulation 38,88, net 100,66. Les trois chiffres sont justes ensemble. */
console.log('\n== L\'export SUSI est-il complet ? ==');
const susiTous = fs.readdirSync(path.join(racine, 'cp afm'))
  .filter(n => /[.]xls$/i.test(n))
  .map(n => AFM.lireSUSI(AFM.lireXLS(new Uint8Array(
    fs.readFileSync(path.join(racine, 'cp afm', n)))), n));
susiTous.forEach(f => {
  if (!f.enteteLot || f.enteteLot.montantLot == null) return;
  const brut = f.lignes.reduce((a, l) =>
    a + AFM.cts(l.paiement != null ? l.paiement : l.net), 0);
  verifie('« ' + f.fichier.slice(0, 38) + ' » : les lignes retombent sur l en-tete',
          brut === AFM.cts(f.enteteLot.montantLot),
          AFM.eur(brut / 100) + ' contre ' + AFM.eur(f.enteteLot.montantLot));
});
verifie('un export ampute est signale',
        (() => {
  const complet = susiTous.filter(f => f.lignes.length > 3)[0];
  if (!complet) return false;
  /* On retire une ligne : l'en-tete du lot ne colle plus. */
  const ampute = Object.assign({}, complet, {
    lignes: complet.lignes.slice(0, complet.lignes.length - 1)
  });
  const r = AFM.controler(ex, [ampute]);
  return r.constats.some(c => c.type === 'Export SUSI incomplet');
})());

/* ---------- Le montant seul ne rapproche pas ----------
   Sur un lot de cinquante cheques de catalogue, les montants se repetent. Un
   client absent de SUSI se trouvait apparie a la ligne d'un AUTRE client, au seul
   motif qu'ils portaient la meme somme. Il disparaissait alors de la liste des
   non-saisis — un lot reel a livre « Aucun » alors qu'une page manquait — et la
   ligne SUSI de son voisin etait consommee. Deux clients perdus pour un
   rapprochement invente. */
console.log('\n== Un client absent de SUSI ne se cache pas derriere un montant ==');
{
  const ENT_M = 'page_number;num_client;nom_client;total_price;type;bank_name;'
    + 'check_number;amount;montant_chiffres;somme_en_toutes_lettres;'
    + 'montant_concordance;products;order_number;error';
  /* 44,88 EUR est le montant d'une ligne SUSI existante, au nom d'une autre
     cliente. Le client ci-dessous, lui, n'est nulle part dans SUSI. */
  const csvAbsent = [ENT_M,
    '55;;M OU MME ROBERT DUPONTEL;;cheque;BQ;001;44,88;44,88;quarante quatre euros 88;true;;;',
    '56;9999999;Monsieur Robert DUPONTEL;44,88;BON DE COMMANDE;;;;;;;[{}];Z9;'
  ].join('\r\n');
  const res = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvAbsent)), susi);

  const absents = res.constats.filter(c => c.gravite === 'NON SAISI');
  verifie('le client absent de SUSI est signale, malgre un montant qui existe ailleurs',
          absents.length === 1 && /DUPONTEL/i.test(absents[0].client),
          absents.map(c => c.client).join(', ') || 'aucun');
  verifie('ses deux pages du PDF sont nommees',
          absents.length === 1 && absents[0].pageCheque === 55
            && absents[0].pageBDC === 56,
          absents.length ? absents[0].pageCheque + '/' + absents[0].pageBDC : '—');

  const oublie = res.pont.postes.filter(p => p.cle === 'oublie')[0];
  verifie('le pont porte le poste « clients non saisis », pas « Aucun »',
          !!oublie && oublie.entrees.length === 1
            && AFM.cts(Math.abs(oublie.total)) === 4488,
          oublie ? oublie.entrees.length + ' entree(s)' : 'poste absent');

  /* Et la ligne SUSI qui n'a plus de bon de commande doit apparaitre elle aussi :
     visible des deux cotes vaut mieux qu'un appariement faux et silencieux. */
  verifie('la ligne SUSI liberee est signalee sans bon de commande',
          res.constats.some(c => c.type === 'Saisie sans bon de commande'),
          res.constats.filter(c => c.gravite !== 'CONFORME')
            .map(c => c.type).slice(0, 3).join(' | '));
}

/* ---------- Le separateur decimal perdu ----------
   Un cheque de 64,87 EUR est ressorti a 6487,00 — et le bon de commande avec,
   la meme graphie les traversant tous les deux. Les deux temoins disaient donc
   la meme betise, et la regle des deux temoins ne pouvait pas jouer.

   Mais les lettres disaient « Soixante quatre euros ». Les EUROS s'ecrivent en
   mots entiers : c'est la partie fiable, meme quand les centimes sont illisibles.
   6 487 euros s'ecrirait « six mille quatre cent quatre-vingt-sept ».

   On ne repare QUE si diviser par cent rend le nombre coherent avec les euros en
   lettres. Un simple desaccord ne suffit pas — sinon la reparation deviendrait
   l'arbitrage qu'on refuse depuis le debut. */
console.log('\n== Le separateur decimal perdu ==');
{
  const ENT_S = 'page_number;num_client;nom_client;total_price;type;bank_name;'
    + 'check_number;amount;montant_chiffres;somme_en_toutes_lettres;'
    + 'montant_concordance;products;order_number;error';
  const jouer = (chq, bdc) => AFM.lireExtraction(AFM.lireCSV(
    [ENT_S, chq, bdc].filter(Boolean).join('\r\n'))).paires[0];

  const casse = jouer(
    '19;;M OU MME LUCIENNE MULLER;;cheque;BQ;001;6487;6487;Soixante quatre euros;false;;;',
    '20;14902703;Madame Lucienne MULLER;6487;BON DE COMMANDE;;;;;;;[{}];A1;');
  verifie('6487 avec « Soixante quatre euros » est retabli a 64,87',
          AFM.cts(casse.montantCheque) === 6487, AFM.eur(casse.montantCheque));
  verifie('le bon de commande est retabli lui aussi',
          AFM.cts(casse.totalBDC) === 6487, AFM.eur(casse.totalBDC));
  verifie('la reparation est signalee',
          casse.separateurRepare === true);

  /* Le cas miroir : un simple desaccord ne doit RIEN declencher. */
  const miroir = jouer(
    '19;;M X;;cheque;BQ;001;29.88;29,88;Vingt euros quatre vingt huit centimes;false;;;',
    '20;111;Monsieur X;34.98;BON DE COMMANDE;;;;;;;[{}];A1;');
  verifie('un desaccord ordinaire ne declenche aucune reparation',
          miroir.separateurRepare === false
            && AFM.cts(miroir.montantCheque) === 2988,
          AFM.eur(miroir.montantCheque));

  /* Et un vrai montant a quatre chiffres reste intact. */
  const vrai = jouer(
    '19;;M Y;;cheque;BQ;001;6487;6487;six mille quatre cent quatre vingt sept euros;true;;;',
    '20;222;Monsieur Y;6487;BON DE COMMANDE;;;;;;;[{}];A1;');
  verifie('un montant de 6 487 EUR reellement ecrit en lettres reste intact',
          vrai.separateurRepare === false
            && AFM.cts(vrai.montantCheque) === 648700,
          AFM.eur(vrai.montantCheque));

  /* LE VERROU DE LA TRANSCRIPTION LITTERALE.
     On ne repare que ce qui ne portait AUCUN separateur. Un vrai montant de
     6 487,00 EUR, ecrit avec ses separateurs, doit rester intact meme si la
     lecture des lettres se trompe — sinon la reparation deviendrait une facon
     detournee de laisser les lettres faire foi. */
  const avecSeparateurs = jouer(
    '19;;M B;;cheque;BQ;001;6 487,00;6 487,00;Soixante quatre euros;false;;;',
    '20;2;Monsieur B;6 487,00;BON DE COMMANDE;;;;;;;[{}];A1;');
  verifie('une transcription qui PORTE ses separateurs n’est jamais reparee',
          avecSeparateurs.separateurRepare === false
            && AFM.cts(avecSeparateurs.montantCheque) === 648700,
          AFM.eur(avecSeparateurs.montantCheque));

  /* L'ESPACE COMME SEPARATEUR : « 568 98 ». Il se LIT, il ne se repare pas. */
  const espace = jouer(
    '19;;M C;;cheque;BQ;001;568 98;568 98;cinq cent soixante huit euros quatre vingt dix huit centimes;true;;;',
    '20;3;Monsieur C;568 98;BON DE COMMANDE;;;;;;;[{}];A1;');
  verifie('« 568 98 » se lit 568,98 directement, sans reparation',
          espace.separateurRepare === false
            && AFM.cts(espace.montantCheque) === 56898
            && AFM.cts(espace.totalBDC) === 56898,
          AFM.eur(espace.montantCheque) + ' / ' + AFM.eur(espace.totalBDC));

  /* LE BON DE COMMANDE COMME TEMOIN, QUAND LES LETTRES SONT ILLISIBLES.
     Sur un lot reel, 11 cheques dont la somme en lettres etait illisible
     portaient 60 266 EUR de faux doute, et le total affiche annoncait
     62 855 EUR pour 50 cheques de catalogue. Une case qui vaut exactement cent
     fois la commande n'est pas un desaccord : personne ne paie cent fois. */
  const contreBDC = jouer(
    '3;;M A;;cheque;BQ;001;5487;5487;xxxx yyyy;false;;;',
    '4;1;Monsieur A;54,87;BON DE COMMANDE;;;;;;;[{}];A1;');
  verifie('lettres illisibles : le bon de commande fait le temoin du facteur cent',
          contreBDC.separateurRepare === true
            && AFM.cts(contreBDC.montantCheque) === 5487,
          AFM.eur(contreBDC.montantCheque));

  const pasCent = jouer(
    '3;;M B;;cheque;BQ;001;5487;5487;xxxx yyyy;false;;;',
    '4;2;Monsieur B;60,00;BON DE COMMANDE;;;;;;;[{}];A1;');
  verifie('un ecart qui n’est PAS un facteur cent ne repare rien',
          pasCent.separateurRepare === false
            && AFM.cts(pasCent.montantCheque) === 548700,
          AFM.eur(pasCent.montantCheque));

  /* Contre un temoin CHIFFRE, la transcription n'a pas a etre nue : le verrou du
     separateur protege la reparation fondee sur les LETTRES, ou le temoin est
     faible. Un total de bon de commande est un nombre, et le rapport de cent est
     exact. Applique ici a tort, ce verrou laissait dix cheques d'un lot reel a
     cent fois leur valeur. */
  [['5487', 'case nue'],
   ['5487,00', 'case avec virgule'],
   ['5 487,00', 'case avec espace et virgule']
  ].forEach(([graphie, quoi]) => {
    const p = jouer(
      '3;;M C;;cheque;BQ;001;' + graphie + ';' + graphie + ';xxxx;false;;;',
      '4;3;Monsieur C;54,87;BON DE COMMANDE;;;;;;;[{}];A1;');
    verifie('facteur cent contre le bon de commande — ' + quoi,
            p.separateurRepare === true && AFM.cts(p.montantCheque) === 5487,
            AFM.eur(p.montantCheque));
  });

  const memeMontantPartout = jouer(
    '3;;M F;;cheque;BQ;001;54,87;54,87;xxxx;false;;;',
    '4;6;Monsieur F;54,87;BON DE COMMANDE;;;;;;;[{}];A1;');
  verifie('sans aucun facteur, rien n’est touche',
          memeMontantPartout.separateurRepare === false
            && AFM.cts(memeMontantPartout.montantCheque) === 5487,
          AFM.eur(memeMontantPartout.montantCheque));

  /* Sans lettres lisibles, on ne repare pas : il n'y aurait aucun temoin. */
  const sansLettres = jouer(
    '19;;M Z;;cheque;BQ;001;6487;6487;;;;;',
    '20;333;Monsieur Z;6487;BON DE COMMANDE;;;;;;;[{}];A1;');
  verifie('sans somme en lettres lisible, aucune reparation',
          sansLettres.separateurRepare === false
            && AFM.cts(sansLettres.montantCheque) === 648700,
          AFM.eur(sansLettres.montantCheque));
}

/* ---------- La contre-expertise de notre lecture des lettres ----------
   L'extracteur rend sa propre lecture des lettres en nombre. Deux lecteurs
   independants sur la meme source : quand ils divergent, l'un se trompe et rien
   ne dit lequel. Notre lecture cesse alors de pouvoir temoigner.

   Mesure sur un lot reel de 45 cheques : trois divergences, et dans les TROIS
   c'est NOTRE lecture qui etait fausse — les centimes perdus sur une graphie
   inattendue. Sans ce garde-fou, ces pages fondaient un temoignage faux. */
console.log('\n== Deux lectures des lettres : la contre-expertise ==');
{
  const ENT_L = 'page_number;num_client;nom_client;total_price;type;bank_name;'
    + 'check_number;amount;montant_chiffres;somme_en_toutes_lettres;'
    + 'montant_lettres_valeur;montant_concordance;products;order_number;error';
  const paire = (lettres, valeurIA) => AFM.lireExtraction(AFM.lireCSV([ENT_L,
    '21;;M OU MME DOMINIQUE BAUDON;;cheque;BQ;001;101.84;101,84;' + lettres
      + ';' + valeurIA + ';true;;;'
  ].join('\r\n'))).paires[0];

  /* Le cas reel : « Cent un Euros 84 CT Euros » — nous lisons 101,00 */
  const contredite = paire('Cent un Euros 84 CT Euros', '101.84');
  verifie('notre lecture perd bien les centimes sur cette graphie',
          contredite.montantLettres != null
            && AFM.cts(contredite.montantLettres) === 10100,
          'lu ' + contredite.montantLettres);
  verifie('la divergence avec l’extracteur est relevee',
          contredite.lettresContredites === true,
          'nous ' + contredite.montantLettres + ', extracteur ' + contredite.lettresIA);
  verifie('une lecture contredite ne peut plus servir de temoin',
          contredite.lettres.contredite === true);
  /* Ici « 84 » est un mot que notre lecteur ne resout pas : la formulation « mal
     lue » est plus precise que « deux lectures divergentes », et passe donc
     devant. Ce qui compte est qu'aucune des deux n'affirme un montant. */
  const motsDeContredite = AFM.concordanceEnMots(
    Object.assign({}, contredite, { concordance: false }));
  verifie('la concordance n’affirme aucun montant sur une lecture contredite',
          /mal lue|deux lectures divergentes/.test(motsDeContredite)
            && !/NON — les lettres disent/.test(motsDeContredite),
          motsDeContredite);

  /* Une lecture SANS mot inconnu, centimes lus, mais contredite : c'est la
     branche propre a la contre-expertise. */
  const propre = paire('Cent un euros quatre vingt', '101.84');
  const motsPropre = AFM.concordanceEnMots(
    Object.assign({}, propre, { concordance: false }));
  verifie('une lecture propre mais contredite est nommee comme telle',
          /deux lectures divergentes/.test(motsPropre), motsPropre);

  /* Quand les deux lecteurs s'accordent, rien ne change. */
  const accord = paire('Cent un euros et quatre vingt quatre centimes', '101.84');
  verifie('deux lectures d’accord : aucune defiance',
          accord.lettresContredites === false
            && AFM.cts(accord.montantLettres) === 10184,
          'lu ' + accord.montantLettres);
  /* Et sans seconde opinion, on ne change rien non plus : l'ancien comportement
     doit survivre a un extracteur qui ne fournit pas le champ. */
  const sansIA = paire('Cent un euros et quatre vingt quatre centimes', '');
  verifie('sans seconde opinion, le comportement d’origine est conserve',
          sansIA.lettresContredites === false && sansIA.lettresIA == null,
          'lettresIA = ' + sansIA.lettresIA);
}

/* Le cas qui a motive la regle : chiffres concordants partout, lettres seules
   divergentes. Ce n'est PAS une anomalie, et surtout pas une correction. */
console.log('\n== Chiffres concordants, lettres divergentes ==');
const concordants = res.constats.filter(c =>
  c.lettresDivergentes && c.montantCheque != null && c.susiNet != null
  && AFM.memeMontant(c.montantCheque, c.susiNet));
verifie('aucune correction proposee quand les chiffres concordent',
        concordants.every(c => c.correction == null),
        concordants.map(c => c.client + ':' + c.correction).join(', '));
verifie('ces cas sont declares conformes',
        concordants.every(c => c.gravite === 'CONFORME'),
        concordants.map(c => c.client + ':' + c.gravite).join(', ') || 'aucun cas dans ce jeu');

/* Les centimes : comptes en entiers, jamais arrondis, jamais derives. */
console.log('\n== Centimes exacts ==');
verifie('eur(0.1 + 0.2) = 0.30', AFM.eur(0.1 + 0.2) === '0.30', AFM.eur(0.1 + 0.2));
verifie('eur(48.88) = 48.88', AFM.eur(48.88) === '48.88', AFM.eur(48.88));
verifie('eur(31.83) = 31.83', AFM.eur(31.83) === '31.83', AFM.eur(31.83));
verifie('eur(2558.6) = 2558.60', AFM.eur(2558.6) === '2558.60', AFM.eur(2558.6));
verifie('50 fois 48,88 sans derive',
        AFM.eur(Array.from({ length: 50 }).reduce(a => a + AFM.cts(48.88), 0) / 100) === '2444.00');
verifie('le pont retombe au centime exact', res.pont.equilibre,
        'residu ' + AFM.eur(res.pont.residu));
verifie('pages non extraites signalees', par('Extraction incomplète').length === 1);
verifie('CAULOT conforme a 59,77 €',
        pour('CAULOT').every(c => c.gravite === 'CONFORME'),
        pour('CAULOT').map(c => c.gravite + ':' + c.type).join(', '));
verifie('aucun client rapproche deux fois',
        new Set(res.rapprochement.liens.map(l => l.susi)).size === res.rapprochement.liens.length);
verifie('export CSV genere avec en-tetes',
        AFM.exporterCSV(res.constats).split('\r\n')[0].indexOf('Montant corrigé') > 0);

/* ---------- 7. Regression : chiffres concordants, lettres divergentes ----------
   Le cas signale sur le lot 50CH18. Le cheque porte 48,88 en chiffres, le bon de
   commande totalise 48,88, SUSI a saisi 48,88 : tout concorde. Seule la lecture
   des lettres, tronquee par l'OCR (« quarante huit E. quatres »), tombait sur
   48,04 — et l'outil proposait alors de corriger une saisie juste. C'est le faux
   positif le plus couteux possible : il fait modifier une donnee correcte. */
console.log('\n== Regression : les lettres ne corrigent plus rien ==');
const susi18 = [AFM.lireSUSI(
  AFM.lireXLS(new Uint8Array(fs.readFileSync(
    path.join(racine, 'cp afm', '09072026FR ATLAS III FID 50CH18 SUSI 1.xls')))),
  '09072026FR ATLAS III FID 50CH18 SUSI 1.xls')];

const cible = susi18[0].lignes.filter(l => /DECOUFLEY/i.test(l.nom))[0];
verifie('la ligne SUSI existe et porte 48,88 €',
        cible && AFM.memeMontant(cible.net, 48.88),
        cible ? cible.nom + ' = ' + cible.net : 'absente');

const entetes = ['page_number', 'num_client', 'nom_client', 'total_price', 'type',
  'bank_name', 'check_number', 'amount', 'somme_en_toutes_lettres', 'products', 'error'];
const csvCas = [entetes.join(';'),
  /* page 41 : le cheque. Les lettres sont tronquees par l'OCR. */
  ['41', '', 'MME MARIE THERES R GAUTIE', '', 'cheque', 'LA BANQUE POSTALE',
   '2501193', '48.88', 'quarante huit E. quatres', '', ''].join(';'),
  /* page 42 : le bon de commande. total_price est exact. */
  ['42', '0008966296', 'Madame Marie Therese DECOUFLEY', '48.88', 'BON DE COMMANDE',
   '', '', '', '', '[{"designation":"article"}]', ''].join(';')
].join('\r\n');

const exCas = AFM.lireExtraction(AFM.lireCSV(csvCas));
verifie('les deux pages forment une seule paire', exCas.paires.length === 1,
        String(exCas.paires.length));
const paire = exCas.paires[0];
verifie('le montant retenu est 48,88 € (les chiffres)',
        AFM.memeMontant(AFM.valeurRetenue(paire), 48.88),
        String(AFM.valeurRetenue(paire)));
verifie('la somme en lettres est bien lue differemment, et conservee',
        paire.montantLettres != null && !AFM.memeMontant(paire.montantLettres, 48.88),
        'lettres = ' + paire.montantLettres + ', ecrit = « ' + paire.cheque.sommeLettres + ' »');

const resCas = AFM.controler(exCas, susi18);
/* Uniquement la cliente du cas : l export SUSI du lot contient une cinquantaine
   d autres paiements, sans bon de commande dans ce jeu reduit. */
const cCas = resCas.constats.filter(c => /DECOUFLEY/i.test(c.client)
  && c.pages);
verifie('AUCUNE correction proposee',
        cCas.every(c => c.correction == null),
        cCas.map(c => c.type + '→' + c.correction).join(', '));
verifie('AUCUN constat « A ARBITRER »',
        cCas.every(c => c.gravite !== 'A ARBITRER'),
        cCas.map(c => c.gravite).join(', '));
verifie('le cas est declare CONFORME',
        cCas.length > 0 && cCas.every(c => c.gravite === 'CONFORME'),
        cCas.map(c => c.gravite + ':' + c.type).join(', '));
verifie('le constat mentionne la lecture en lettres comme indication',
        cCas.some(c => /indication seulement/.test(c.texte)),
        cCas.map(c => c.texte).join(' | ').slice(0, 150));
verifie('la somme en lettres reste dans l export',
        AFM.exporterCSV(cCas).indexOf('quarante huit E. quatres') > 0);

/* ---------- 8. Le classeur Excel ----------
   L'agent doit pouvoir reprendre le resultat dans Excel : trier, filtrer,
   additionner. On ecrit donc un vrai .xlsx — puis on le relit avec le lecteur
   .xlsx du moteur. Ecrire et relire avec deux codes independants, c'est la seule
   verification qui vaille sans lancer Excel. */
console.log('\n== Classeur Excel ==');
const classeur = AFM.exporterXLSX(res, susi);
verifie('le classeur est produit', classeur instanceof Uint8Array && classeur.length > 5000,
        classeur.length + ' octets');
verifie('signature zip valide', classeur[0] === 0x50 && classeur[1] === 0x4B,
        classeur[0] + ',' + classeur[1]);

/* Le CSV emporte lui aussi TOUT le resultat. */
const csvTout = AFM.exporterCSV(res.constats);
verifie('le CSV compte une ligne par constat',
        csvTout.split(String.fromCharCode(13) + String.fromCharCode(10)).length
          === res.constats.length + 1,
        csvTout.split(String.fromCharCode(13) + String.fromCharCode(10)).length + ' lignes');
verifie('le CSV porte la marque UTF-8 pour Excel', csvTout.charCodeAt(0) === 0xFEFF);

/* ---------- 8 bis. « Lettres = chiffres ? » ne rend pas de verdict ----------
   Un echantillon de sortie reel portait cinq lignes au statut VIDE — donc
   conformes — qui affichaient « NON — a verifier » dans cette colonne. Une ligne
   se contredisait elle-meme. La cause : la colonne rendait un verdict alors que
   le verdict appartient a la colonne « Statut correction ». Elle enonce
   desormais ce que NOTRE lecture a trouve, et pourquoi elle n'a pas abouti.

   Les dix graphies ci-dessous sont celles de l'echantillon, telles quelles. */
console.log('\n== La concordance des lettres n\'est pas un verdict ==');

[['Sortante Euros, 87 cts', 63.87, /^NON — les lettres disent 60\.87/],
 ['Soixante Sept Euros', 67.86, /^centimes non lus/],
 ['Vingt huit euros 98 cts', 28.88, /^euros identiques, centimes différents/],
 ['SOIXANTE SIX Eunos', 66.87, /^centimes non lus/],
 ['Trente Sept euros Poctus', 37.78, /^somme en lettres mal lue/],
 ['Soixante et onze euro et quatre vingt', 71.86, /^euros identiques, centimes différents/],
 ['duapante trois euros et 87 cintimes', 43.87, /^non recoupé par l’extracteur/],
 ['Trente neuf euros et 89 Cts', 29.89, /^NON — les lettres disent 39\.89/],
 ['cinquante cinq EROS', 55.97, /^centimes non lus/],
 ['Cent quarante neuf eune et quatre rapt din oh', 149.82, /^somme en lettres mal lue/]
].forEach(([texte, ref, attendu]) => {
  const lu = AFM.montantEnLettres(texte);
  const mots = AFM.concordanceEnMots({
    concordance: false, montantCheque: ref,
    montantLettres: lu.ok ? lu.valeur : null, lettres: lu
  });
  verifie('« ' + texte.slice(0, 34) + ' » (' + ref + ')', attendu.test(mots), mots);
});

/* L'invariant, plus fort que les dix cas : quand notre lecture n'aboutit pas,
   la mention ne peut pas reclamer une verification — c'est notre lacune, pas un
   desaccord du client. Seule une lecture NETTE qui dit autre chose le peut. */
['', 'euros', 'Soixante Sept Euros', 'SOIXANTE SIX Eunos', 'Trente Sept euros Poctus',
 'zzz qqq', 'quarante huit E. quatres', 'cinquante cinq EROS'
].forEach(texte => {
  const lu = AFM.montantEnLettres(texte);
  const mots = AFM.concordanceEnMots({
    concordance: false, montantCheque: 48.88,
    montantLettres: lu.ok ? lu.valeur : null, lettres: lu
  });
  const net = lu.ok && lu.centimesLus && !(lu.inconnus || []).length;
  verifie('lecture non aboutie, aucun verdict : « ' + (texte || '(vide)').slice(0, 28) + ' »',
          net || !/à vérifier|NON —/.test(mots), mots);
});

/* ---------- 9. La feuille au format SUSI ----------
   Le livrable que l'agent compare a l'original : meme mise en page, montants
   corriges, lignes vertes pour les rectifications, rouges pour les clients a
   saisir, et un total qui doit tomber au centime. */
console.log('\n== Feuille au format SUSI ==');

const modeleSusi = [AFM.lireSUSI(
  AFM.lireXLS(new Uint8Array(fs.readFileSync(
    path.join(racine, 'cp afm', '09072026FR ATLAS III FID 50CH15 SUSI.xls')))),
  '09072026FR ATLAS III FID 50CH15 SUSI.xls')];

verifie('le modele porte 50 paiements pour 2 451,81 EUR',
        modeleSusi[0].lignes.length === 50
          && AFM.memeMontant(modeleSusi[0].enteteLot.montantLot, 2451.81),
        modeleSusi[0].lignes.length + ' lignes, ' + modeleSusi[0].enteteLot.montantLot);
verifie('la carte des colonnes est relevee',
        modeleSusi[0].index.paiement === 12 && modeleSusi[0].index.nom === 9
          && modeleSusi[0].indexLot.montantLot === 8,
        JSON.stringify(modeleSusi[0].index));

/* Scenario : un client conforme, un mal saisi de 1,00 EUR, un absent de SUSI. */
const ENT = 'page_number;num_client;nom_client;total_price;type;bank_name;'
  + 'check_number;amount;somme_en_toutes_lettres;products;order_number;error';
const csvSusi = [ENT,
  '1;;MME DAISY COMPAIN;;cheque;BQ;001;44.88;quarante quatre euros 88;;;',
  '2;0011098781;Madame Daisy COMPAIN;44.88;BON DE COMMANDE;;;;;[{}];A1;',
  '41;;MR CLAUDE RICHER;;cheque;BQ;002;21.89;vingt et un euros 89;;;',
  '42;0017551169;Monsieur Claude RICHER;21.89;BON DE COMMANDE;;;;;[{}];A2;',
  '77;;MME ODETTE LEGRAND;;cheque;BQ;003;77.50;soixante dix sept euros 50;;;',
  '78;0055443322;Madame Odette LEGRAND;77.50;BON DE COMMANDE;;;;;[{}];A3;'
].join('\r\n');

const resSusi = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvSusi)), modeleSusi);
const gs = AFM.grilleSusiCorrige(resSusi, modeleSusi);
const ixS = modeleSusi[0].index;

/* Les colonnes ajoutees sont reperees par leur LIBELLE, jamais par un index :
   ajouter une colonne ne doit pas obliger a reprendre les tests un a un. */
const colSusi = nom => (gs.grille[gs.enteteDetail - 1] || [])
  .findIndex(c => c && c.texte === nom);
verifie('les colonnes de SUSI sont conservees, les ajoutees viennent apres',
        gs.largeur > modeleSusi[0].nbColonnes
          && colSusi('Statut correction') === modeleSusi[0].nbColonnes,
        gs.largeur + ' colonnes, statut en ' + colSusi('Statut correction'));
verifie('l en-tete du detail retombe sur la meme ligne que l original',
        gs.enteteDetail === modeleSusi[0].ligneEntete + 1,
        gs.enteteDetail + ' contre ' + (modeleSusi[0].ligneEntete + 1));

const texteDe = (l, c) => (l[c] && l[c].texte !== undefined) ? l[c].texte : '';
const nombreDe = (l, c) => (l[l.length] , (l[c] && l[c].nombre !== undefined) ? l[c].nombre : null);
const lEntete = gs.grille[gs.enteteDetail - 1];
verifie('les libelles de l en-tete sont ceux de SUSI',
        texteDe(lEntete, ixS.nom) === 'Nom client'
          && texteDe(lEntete, ixS.paiement) === 'Montant paiement'
          && texteDe(lEntete, ixS.net) === 'Montant Net',
        [texteDe(lEntete, ixS.nom), texteDe(lEntete, ixS.paiement)].join(' | '));

/* Le style porte la couleur : 7/8 vert, 5/6 rouge, 9/10 total. */
const styles = l => new Set(l.filter(Boolean).map(c => c.style));
const aVert = l => styles(l).has(7) || styles(l).has(8);
const aRouge = l => styles(l).has(5) || styles(l).has(6);

const vertes = gs.grille.filter(aVert);
const rouges = gs.grille.filter(aRouge);
verifie('1 ligne verte : le montant corrige', vertes.length === 1, String(vertes.length));
verifie('la ligne verte est bien RICHER, a 21,89 EUR',
        vertes.length === 1 && /RICHER/i.test(texteDe(vertes[0], ixS.nom))
          && AFM.memeMontant(vertes[0][ixS.paiement].nombre, 21.89),
        vertes.length ? texteDe(vertes[0], ixS.nom) : '');
verifie('la ligne verte garde le montant d origine dans sa colonne',
        vertes.length === 1
          && AFM.memeMontant((vertes[0][colSusi('Montant SUSI d’origine')] || {}).nombre, 20.89),
        vertes.length
          ? String((vertes[0][colSusi('Montant SUSI d’origine')] || {}).nombre) : '');
verifie('la ligne verte porte le nom complet du bon de commande',
        vertes.length === 1
          && /RICHER/i.test((vertes[0][colSusi('Nom complet (bon de commande)')] || {}).texte || ''),
        vertes.length
          ? String((vertes[0][colSusi('Nom complet (bon de commande)')] || {}).texte) : '');
verifie('2 lignes rouges : le client a saisir, plus sa ligne dans l en-tete du lot',
        rouges.length === 2, String(rouges.length));
verifie('la ligne rouge du detail est LEGRAND, a 77,50 EUR',
        rouges.some(l => /LEGRAND/i.test(texteDe(l, ixS.nom))
          && AFM.memeMontant((l[ixS.paiement] || {}).nombre, 77.50)),
        rouges.map(l => texteDe(l, ixS.nom)).join(', '));
verifie('la ligne rouge porte son statut « À SAISIR »',
        rouges.some(l => /À SAISIR/.test(texteDe(l, modeleSusi[0].nbColonnes))));

/* LE TOTAL. 2 451,81 d origine + 1,00 corrige + 77,50 ajoute = 2 530,31 */
verifie('total d origine relu : 2 451,81 EUR',
        gs.centsOrigine === 245181, String(gs.centsOrigine));
verifie('total corrige exact : 2 530,31 EUR',
        gs.centsCorrige === 253031, AFM.eur(gs.centsCorrige / 100));
verifie('le total corrige est la somme exacte des montants de la feuille',
        gs.centsCorrige === gs.grille
          .filter(l => l !== gs.grille[gs.enteteDetail - 1])
          .filter(l => l[ixS.paiement] && l[ixS.paiement].nombre !== undefined
                    && !styles(l).has(9) && !styles(l).has(10) && !styles(l).has(1)
                    && !styles(l).has(3))
          .reduce((a, l) => a + AFM.cts(l[ixS.paiement].nombre), 0),
        'ecart de ' + AFM.eur((gs.centsCorrige - gs.grille
          .filter(l => l[ixS.paiement] && l[ixS.paiement].nombre !== undefined
                    && !styles(l).has(9) && !styles(l).has(10) && !styles(l).has(1)
                    && !styles(l).has(3) && l !== gs.grille[gs.enteteDetail - 1])
          .reduce((a, l) => a + AFM.cts(l[ixS.paiement].nombre), 0)) / 100));

const ligneTotal = gs.grille.filter(l => texteDe(l, ixS.pays) === 'Total'
  && l[ixS.paiement] && l[ixS.paiement].nombre !== undefined)[0];
verifie('la ligne Total du detail porte le total corrige',
        ligneTotal && AFM.cts(ligneTotal[ixS.paiement].nombre) === 253031,
        ligneTotal ? String(ligneTotal[ixS.paiement].nombre) : 'absente');
verifie('l en-tete du lot porte aussi le total corrige',
        gs.grille.some(l => l[modeleSusi[0].indexLot.montantLot]
          && AFM.cts(l[modeleSusi[0].indexLot.montantLot].nombre) === 253031));
verifie('l ecart apporte par la correction est affiche : +78,50 EUR',
        gs.grille.some(l => /Écart apporté/.test(texteDe(l, ixS.nom))
          && AFM.cts(l[ixS.paiement].nombre) === 7850));

/* --- Une ligne conforme ne se contredit pas -----------------------------
   Bout en bout, dans la feuille livree : trois chèques dont l'extracteur
   signale que les lettres ne recoupent pas les chiffres, mais dont le bon de
   commande ET SUSI confirment le montant. Le controle les declare conformes —
   la colonne « Lettres = chiffres ? » ne doit donc reclamer aucune verification.
   C'est le defaut releve sur un echantillon reel : statut vide, « NON — a
   verifier » a cote. */
const ENTC = 'page_number;num_client;nom_client;total_price;type;bank_name;'
  + 'check_number;amount;somme_en_toutes_lettres;montant_concordance;products;order_number;error';
const csvConc = [ENTC,
  /* centimes non lus */
  '1;;MME DAISY COMPAIN;;cheque;BQ;001;44.88;Quarante quatre Euros;false;;;',
  '2;0011098781;Madame Daisy COMPAIN;44.88;BON DE COMMANDE;;;;;;[{}];A1;',
  /* un mot que personne ne peut lire */
  '3;;MME ARLETTE NOWAK;;cheque;BQ;002;48.87;Quarante huit euros Poctus;false;;;',
  '4;0012111985;Madame Arlette NOWAK;48.87;BON DE COMMANDE;;;;;;[{}];A2;',
  /* euros identiques, centimes divergents — confirme par le bon et par SUSI */
  '5;;M GAETAN PYRAM;;cheque;BQ;003;67.87;Soixante sept euros et 97 cts;false;;;',
  '6;0015991683;Monsieur Gaetan PYRAM;67.87;BON DE COMMANDE;;;;;;[{}];A3;'
].join('\r\n');

const resConc = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvConc)), modeleSusi);
const gConc = AFM.grilleSusiCorrige(resConc, modeleSusi);
const enConc = gConc.grille[gConc.enteteDetail - 1] || [];
const iStatSusi = enConc.findIndex(c => c && c.texte === 'Statut correction');
const iConcSusi = enConc.findIndex(c => c && c.texte === 'Lettres = chiffres ?');
const lignesConc = gConc.grille.slice(gConc.enteteDetail)
  .filter(l => l && l[iConcSusi] && l[iConcSusi].texte);

verifie('les trois chèques portent une mention de concordance',
        lignesConc.length === 3, lignesConc.length + ' ligne(s)');
verifie('les trois sont declares conformes (statut vide)',
        lignesConc.every(l => !texteDe(l, iStatSusi)),
        lignesConc.map(l => texteDe(l, iStatSusi) || '(vide)').join(' | '));
verifie('aucune ligne conforme ne reclame une verification',
        lignesConc.every(l => !/à vérifier|NON —/i.test(texteDe(l, iConcSusi))),
        lignesConc.map(l => texteDe(l, iConcSusi).slice(0, 40)).join(' | '));
verifie('chaque mention dit ce que notre lecture a trouve',
        /centimes non lus/.test(texteDe(lignesConc[0] || [], iConcSusi))
          && /mal lue/.test(texteDe(lignesConc[1] || [], iConcSusi))
          && /centimes différents/.test(texteDe(lignesConc[2] || [], iConcSusi)),
        lignesConc.map(l => texteDe(l, iConcSusi).slice(0, 34)).join(' | '));

/* Le meme resultat exporte : la feuille Verification n'ecrit pas autre chose
   que la feuille SUSI. C'est la troisieme copie possible de cette formulation. */
const vConc = AFM.feuilleVerification(resConc);
const iVC = (vConc[0] || []).findIndex(c => c && c.texte === 'Lettres = chiffres ?');
verifie('la feuille Vérification emploie la meme formulation',
        vConc.slice(1).every(l => !/à vérifier|NON —/i.test((l[iVC] || {}).texte || '')),
        vConc.slice(1).map(l => String((l[iVC] || {}).texte || '').slice(0, 30)).join(' | '));

/* Le CSV rend le meme tableau. */
const csvS = AFM.exporterSusiCSV(resSusi, modeleSusi);
const lignesCSV = csvS.split('\r\n');
verifie('le CSV a autant de lignes que la grille',
        lignesCSV.length === gs.grille.length,
        lignesCSV.length + ' contre ' + gs.grille.length);
verifie('le CSV porte le statut a la place de la couleur',
        /À SAISIR/.test(csvS) && /CORRIGÉ/.test(csvS));
verifie('les montants du CSV sont a la francaise', /2530,31/.test(csvS));

/* ---------- 10. La page du PDF ----------
   Sans elle, un agent qui lit « RICHER CLAUDE, corrige » doit chercher dans cent
   pages. Deux colonnes et non une : un montant se controle sur la page du CHEQUE,
   un nom ou un numero de commande sur celle du BON DE COMMANDE. */
console.log('\n== La page du PDF ==');

const COL = {
  statut: colSusi('Statut correction'),
  pageCheque: colSusi('Page PDF — chèque'),
  pageBDC: colSusi('Page PDF — bon de commande'),
  nomComplet: colSusi('Nom complet (bon de commande)'),
  avant: colSusi('Montant SUSI d’origine'),
  ecart: colSusi('Écart (€)'),
  expl: colSusi('Explication')
};
verifie('toutes les colonnes ajoutees sont presentes et nommees',
        Object.keys(COL).every(k => COL[k] > 0), JSON.stringify(COL));
verifie('les pages viennent juste apres le statut',
        COL.pageCheque === COL.statut + 1 && COL.pageBDC === COL.statut + 2,
        COL.statut + ' / ' + COL.pageCheque + ' / ' + COL.pageBDC);
verifie('les en-tetes des pages sont explicites',
        texteDe(lEntete, COL.pageCheque) === 'Page PDF — chèque'
          && texteDe(lEntete, COL.pageBDC) === 'Page PDF — bon de commande',
        texteDe(lEntete, COL.pageCheque) + ' | ' + texteDe(lEntete, COL.pageBDC));

const pageDe = (l, c) => (l[c] && l[c].nombre !== undefined) ? l[c].nombre : null;
const ligneDe = nom => gs.grille.filter(l => new RegExp(nom, 'i').test(texteDe(l, ixS.nom)))[0];

const lRicher = ligneDe('RICHER');
verifie('la ligne corrigee porte ses deux pages : cheque 41, bon 42',
        lRicher && pageDe(lRicher, COL.pageCheque) === 41
          && pageDe(lRicher, COL.pageBDC) === 42,
        lRicher ? pageDe(lRicher, COL.pageCheque) + ' / ' + pageDe(lRicher, COL.pageBDC) : 'absente');

const lLegrand = ligneDe('LEGRAND');
verifie('la ligne a saisir porte ses deux pages : cheque 77, bon 78',
        lLegrand && pageDe(lLegrand, COL.pageCheque) === 77
          && pageDe(lLegrand, COL.pageBDC) === 78,
        lLegrand ? pageDe(lLegrand, COL.pageCheque) + ' / ' + pageDe(lLegrand, COL.pageBDC) : 'absente');

const lCompain = ligneDe('COMPAIN');
verifie('une ligne CONFORME est paginee aussi : on doit pouvoir tout verifier',
        lCompain && pageDe(lCompain, COL.pageCheque) === 1
          && pageDe(lCompain, COL.pageBDC) === 2,
        lCompain ? pageDe(lCompain, COL.pageCheque) + ' / ' + pageDe(lCompain, COL.pageBDC) : 'absente');

verifie('une ligne SUSI sans bon de commande n a pas de page inventee',
        gs.grille.filter(l => texteDe(l, COL.statut) === 'SANS BON DE COMMANDE')
          .every(l => pageDe(l, COL.pageCheque) === null && pageDe(l, COL.pageBDC) === null));

/* Les styles 0, 1, 5, 7 et 9 portent le format General : un entier s'y affiche
   « 41 » et non « 41,00 ». Ici la ligne est verte, donc style 7. */
const GENERAL = [0, 1, 5, 7, 9];
verifie('les pages sont des NOMBRES au format General, donc « 41 » et triables',
        lRicher && typeof lRicher[COL.pageCheque].nombre === 'number'
          && GENERAL.indexOf(lRicher[COL.pageCheque].style) >= 0,
        lRicher ? 'style ' + lRicher[COL.pageCheque].style : '');

/* Les constats et le pont les portent aussi. */
const cRicher = res.constats.filter(c => c.pageCheque != null)[0];
verifie('les constats portent pageCheque et pageBDC',
        res.constats.some(c => c.pageCheque != null),
        cRicher ? 'ex. ' + cRicher.client + ' p.' + cRicher.pageCheque : 'aucun');
verifie('les colonnes d export nomment les deux pages',
        AFM.COLONNES_EXPORT.some(c => c[1] === 'Page PDF — chèque')
          && AFM.COLONNES_EXPORT.some(c => c[1] === 'Page PDF — bon de commande'));
verifie('le poste « montants mal saisis » indique la page dans son detail',
        resSusi.pont.postes.filter(x => x.cle === 'malSaisi')
          .every(x => x.entrees.every(e => e.pageCheque != null)),
        JSON.stringify(resSusi.pont.postes.filter(x => x.cle === 'malSaisi')
          .map(x => x.entrees.map(e => e.pageCheque))));
verifie('le poste « clients non saisis » porte les pages',
        resSusi.pont.postes.filter(x => x.cle === 'oublie')
          .every(x => x.entrees.every(e => e.pageCheque === 77)));

verifie('le CSV au format SUSI contient les pages',
        /;41;42;/.test(csvS.replace(/;+/g, ';')) || /41/.test(csvS));

/* ---------- 11. La case en chiffres du cheque ----------
   L'extracteur rend desormais trois colonnes de plus : `montant_chiffres` (la
   case a droite du cheque), `montant_verifie` (son recoupement) et
   `montant_concordance`. Les deux cheques ci-dessous sont ceux des captures :
   sur le premier, les « 87 cts » manuscrits n'ont pas ete lus, et c'est
   exactement le cas ou la case doit sauver le montant. */
console.log('\n== La case en chiffres du chèque ==');

const ENTX = 'page_number;num_client;nom_client;total_price;type;bank_name;'
  + 'check_number;amount;somme_en_toutes_lettres;montant_chiffres;montant_verifie;'
  + 'montant_concordance;products;order_number;error';

/* Credit Mutuel : lettres tronquees a « Soixante quatre euros », case 64,87 €.
   SG : lettres completes, case 126,72 €, concordance vraie. */
const csvCase = [ENTX,
  '11;;M OU MME DENIS RENE MULLER;;cheque;Crédit Mutuel;6483758;;'
    + 'Soixante quatre euros;64,87 €;64.87;false;;;',
  '12;0020244801;Monsieur Denis MULLER;64.87;BON DE COMMANDE;;;;;;;;[{}];A1;',
  '13;;MME ARLETTE VITRY;;cheque;BANQUE FRANÇAISE MUTUALISTE;3030;;'
    + 'Cent vingt six euros et soixante douze centimes;126,72;126.72;true;;;',
  '14;0050054702;Madame Arlette VITRY;126.72;BON DE COMMANDE;;;;;;;;[{}];A2;'
].join('\r\n');

const exCase = AFM.lireExtraction(AFM.lireCSV(csvCase));
verifie('les deux chèques forment deux paires', exCase.paires.length === 2,
        String(exCase.paires.length));

const pMuller = exCase.paires.filter(p => /MULLER/i.test(p.nom))[0];
const pVitry = exCase.paires.filter(p => /VITRY/i.test(p.nom))[0];

verifie('la case en chiffres est lue : 64,87 €',
        pMuller && AFM.memeMontant(pMuller.montantCase, 64.87),
        pMuller ? String(pMuller.montantCase) : 'absente');
verifie('le montant vérifié par l’extracteur est lu : 64,87 €',
        pMuller && AFM.memeMontant(pMuller.montantVerifie, 64.87),
        pMuller ? String(pMuller.montantVerifie) : '');
verifie('LE POINT CLE : le montant retenu est 64,87 € et non 64,00 € des lettres',
        pMuller && AFM.memeMontant(pMuller.montantCheque, 64.87)
          && AFM.memeMontant(pMuller.montantLettres, 64.00),
        pMuller ? 'retenu ' + pMuller.montantCheque + ', lettres ' + pMuller.montantLettres : '');
verifie('la discordance signalée par l’extracteur est conservée',
        pMuller && pMuller.concordance === false, pMuller ? String(pMuller.concordance) : '');
verifie('la concordance vraie est conservée aussi',
        pVitry && pVitry.concordance === true && AFM.memeMontant(pVitry.montantCheque, 126.72),
        pVitry ? String(pVitry.concordance) : '');

/* Un booleen de CSV arrive en texte, sous des formes variees. */
verifie('booleen : true / TRUE / 1 / oui',
        [AFM.booleen('true'), AFM.booleen('TRUE'), AFM.booleen('1'), AFM.booleen('oui')]
          .every(v => v === true));
verifie('booleen : false / FALSE / 0 / non',
        [AFM.booleen('false'), AFM.booleen('FALSE'), AFM.booleen('0'), AFM.booleen('non')]
          .every(v => v === false));
verifie('booleen : un champ absent vaut null, jamais false',
        AFM.booleen('') === null && AFM.booleen(null) === null && AFM.booleen('?') === null);

/* La discordance ne devient un constat que si le chiffre est la SEULE source.
   Ici SUSI porte 64,87 comme la case et le bon de commande : trois sources
   concordantes, l'illisibilite des lettres n'y change rien. */
const susiConcord = [{
  fichier: 'essai.xls',
  enteteLot: { pays: 'France-fr', lot: 'PTEST', operatrice: 'AA', devise: 'EUR',
    mode: 'Chèque', nbPaiement: 2, nbAnnulation: 0, montantLot: 191.59 },
  index: { pays: 1, date: 3, lot: 5, operatrice: 6, idClient: 7, nom: 9,
    paiement: 12, annulation: 15, net: 16, devise: 17, mode: 18, id: 19 },
  indexLot: { pays: 1, lot: 3, operatrice: 5, nbPaiement: 6, nbAnnulation: 7,
    montantLot: 8, devise: 10, mode: 11 },
  ligneEntete: 9, ligneLot: 3, nbColonnes: 20, entetesDetail: [], entetesLot: [],
  lignes: [
    { source: 'essai.xls', ligneFeuille: 10, pays: 'France-Français', operatrice: 'AA',
      devise: 'EUR', lot: 'PTEST', date: '14/07/2026', idClient: '20244801',
      nom: 'MULLER DENIS', paiement: 64.87, annulation: 0, net: 64.87,
      mode: 'Chèque', id: '1', motsNom: AFM.motsNom('MULLER DENIS')
        .reduce((o, m) => (o[m] = true, o), {}) },
    { source: 'essai.xls', ligneFeuille: 11, pays: 'France-Français', operatrice: 'AA',
      devise: 'EUR', lot: 'PTEST', date: '14/07/2026', idClient: '50054702',
      nom: 'VITRY ARLETTE', paiement: 120.00, annulation: 0, net: 120.00,
      mode: 'Chèque', id: '2', motsNom: AFM.motsNom('VITRY ARLETTE')
        .reduce((o, m) => (o[m] = true, o), {}) }
  ]
}];
const resCase = AFM.controler(exCase, susiConcord);
const pourC = n => resCase.constats.filter(c => new RegExp(n, 'i').test(c.client));

verifie('MULLER : aucune alerte de discordance, le montant est confirmé 3 fois',
        pourC('MULLER').every(c => c.type !== 'Lettres et chiffres discordants sur le chèque'),
        pourC('MULLER').map(c => c.gravite + ':' + c.type).join(', '));
verifie('MULLER est déclaré conforme à 64,87 €',
        pourC('MULLER').every(c => c.gravite === 'CONFORME'),
        pourC('MULLER').map(c => c.gravite).join(', '));
verifie('VITRY : SUSI porte 120,00 € au lieu de 126,72 € — correction proposée',
        pourC('VITRY').some(c => c.gravite === 'CORRECTION'
          && AFM.memeMontant(c.correction, 126.72)),
        pourC('VITRY').map(c => c.gravite + '→' + c.correction).join(', '));
verifie('la case et la concordance voyagent jusqu’au constat',
        pourC('MULLER').some(c => AFM.memeMontant(c.montantCase, 64.87)
          && c.concordance === false));
verifie('les colonnes d’export nomment la case et la concordance',
        AFM.COLONNES_EXPORT.some(c => c[1] === 'Chèque — case en chiffres')
          && AFM.COLONNES_EXPORT.some(c => c[1] === 'Lettres = chiffres ?'));

/* Et le cas ou le chiffre EST la seule source : SUSI diverge, donc on alerte. */
const susiSeul = JSON.parse(JSON.stringify(susiConcord));
susiSeul[0].lignes.forEach(l => { l.motsNom = susiConcord[0].lignes
  .filter(x => x.nom === l.nom)[0].motsNom; });
susiSeul[0].lignes[0].net = 60.00;
susiSeul[0].lignes[0].paiement = 60.00;
const resSeul = AFM.controler(exCase, susiSeul);
verifie('quand SUSI diverge, la discordance EST signalée',
        resSeul.constats.some(c => /MULLER/i.test(c.client)
          && c.type === 'Lettres et chiffres discordants sur le chèque'),
        resSeul.constats.filter(c => /MULLER/i.test(c.client))
          .map(c => c.type).join(', '));
verifie('et la correction vise 64,87 €, le chiffre de la case',
        resSeul.constats.some(c => /MULLER/i.test(c.client)
          && AFM.memeMontant(c.correction, 64.87)));

/* ---------- 12. Le garde-fou du temoin unique ----------
   Cas BRISSON RENE, releve en production : la case du cheque est lue « 387,88 »,
   le bon de commande dit 38,88, SUSI dit 38,88, les lettres disent « Trente huit
   euros ». Un chiffre de trop a la lecture est infiniment plus probable qu'une
   double erreur de saisie identique — l'outil proposait pourtant de crediter
   349,00 EUR de plus. C'est le miroir du cas DECOUFLEY : « les chiffres font foi »
   reste vrai, mais cela ne dispense pas de compter les temoins. */
console.log('\n== Le garde-fou du temoin unique ==');

const brisson = modeleSusi[0].lignes.filter(l => /BRISSON/i.test(l.nom))[0];
verifie('BRISSON est bien a 38,88 EUR dans le vrai export SUSI',
        brisson && AFM.memeMontant(brisson.net, 38.88),
        brisson ? String(brisson.net) : 'absent');

const csvDouteux = [ENTX,
  '37;;Atlas For Men;;cheque;BQ;025042841;;Trente huit euros mes;387,88 €;387.88;false;;;',
  '38;0013294331;Monsieur Rene BRISSON;38.88;BON DE COMMANDE;;;;;;;;[{}];025042841;'
].join('\r\n');
const resDouteux = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvDouteux)), modeleSusi);
const cBrisson = resDouteux.constats.filter(c => /BRISSON/i.test(c.client));

verifie('AUCUNE correction n est proposee : 2 temoins contre 1 lecture',
        cBrisson.every(c => c.correction == null),
        cBrisson.map(c => c.type + '→' + c.correction).join(', '));
verifie('le montant en chiffres est declare douteux',
        cBrisson.some(c => c.type === 'Montant en chiffres du chèque douteux'),
        cBrisson.map(c => c.type).join(', '));
verifie('le constat cite les deux sources concordantes',
        cBrisson.some(c => /bon de commande et SUSI portent tous deux 38.88/.test(c.texte)));
verifie('il renvoie a la page du cheque a relire',
        cBrisson.some(c => /page 37/.test(c.solution || '')));
verifie('un seul constat, pas trois : la discordance et l ecart sont redondants',
        cBrisson.length === 1, cBrisson.length + ' : ' + cBrisson.map(c => c.type).join(', '));
verifie('rien n apparait comme CORRECTION dans le bilan',
        resDouteux.bilan.corrections === 0, String(resDouteux.bilan.corrections));

/* Le cas inverse doit continuer de corriger : quand le cheque ET le bon de
   commande s'accordent, c'est SUSI qui est en tort. */
const csvSusiEnTort = [ENTX,
  '37;;Atlas For Men;;cheque;BQ;025042841;;Trente huit euros 88;38,88 €;38.88;true;;;',
  '38;0013294331;Monsieur Rene BRISSON;38.88;BON DE COMMANDE;;;;;;;;[{}];025042841;'
].join('\r\n');
const susiEnTort = JSON.parse(JSON.stringify(modeleSusi));
susiEnTort[0].lignes.forEach((l, i) => { l.motsNom = modeleSusi[0].lignes[i].motsNom; });
const iBrisson = susiEnTort[0].lignes.findIndex(l => /BRISSON/i.test(l.nom));
susiEnTort[0].lignes[iBrisson].net = 30.00;
susiEnTort[0].lignes[iBrisson].paiement = 30.00;
const resEnTort = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvSusiEnTort)), susiEnTort);
verifie('quand SUSI est le seul en desaccord, la correction est bien proposee',
        resEnTort.constats.some(c => /BRISSON/i.test(c.client)
          && c.gravite === 'CORRECTION' && AFM.memeMontant(c.correction, 38.88)),
        resEnTort.constats.filter(c => /BRISSON/i.test(c.client))
          .map(c => c.gravite + '→' + c.correction).join(', '));

/* Et quand il n y a pas de bon de commande, le chiffre reste la reference. */
/* Le cheque doit porter un nom de client lisible : « Atlas For Men » est le
   beneficiaire, il est ecarte, et la paire ne se rapprocherait alors que par le
   montant — tombant sur n'importe quelle ligne du meme montant. */
const csvSansBDC = [ENTX,
  '37;;MR RENE BRISSON;;cheque;BQ;025042841;;Trente huit euros 88;38,88 €;38.88;true;;;'
].join('\r\n');
const resSansBDC = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvSansBDC)), susiEnTort);
verifie('sans bon de commande, le chiffre du cheque garde son autorite',
        resSansBDC.constats.some(c => c.gravite === 'CORRECTION'
          && AFM.memeMontant(c.correction, 38.88)),
        resSansBDC.constats.filter(c => c.correction != null)
          .map(c => c.client + '→' + c.correction).join(', '));

/* ---------- 13. Le cheque dans la feuille telechargee ----------
   La case en chiffres et la somme en toutes lettres doivent figurer dans la
   feuille « SUSI corrige » elle-meme : c'est le fichier sur lequel l'agent
   travaille. Les chercher dans une autre feuille lui couterait un aller-retour a
   chaque ligne. */
console.log('\n== Le chèque dans la feuille téléchargée ==');

const csvCheque = [ENTX,
  '11;;M OU MME DENIS RENE MULLER;;cheque;Crédit Mutuel;6483758;;'
    + 'Soixante quatre euros et 87 cts;64,87 €;64.87;false;;;',
  '12;0017551169;Monsieur Claude RICHER;64.87;BON DE COMMANDE;;;;;;;;[{}];A1;',
  '13;;MME ARLETTE VITRY;;cheque;SG;3030;;'
    + 'Cent vingt six euros et soixante douze centimes;126,72;126.72;true;;;',
  '14;0008998753;Monsieur Francois VITRY;126.72;BON DE COMMANDE;;;;;;;;[{}];A2;'
].join('\r\n');

const resCheque = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvCheque)), modeleSusi);
const gc = AFM.grilleSusiCorrige(resCheque, modeleSusi);
const colC = nom => (gc.grille[gc.enteteDetail - 1] || [])
  .findIndex(c => c && c.texte === nom);

const iCase = colC('Chèque — case en chiffres');
const iLettres = colC('Chèque — somme en toutes lettres');
const iConc = colC('Lettres = chiffres ?');
verifie('les trois colonnes du chèque sont dans la feuille SUSI',
        iCase > 0 && iLettres > 0 && iConc > 0,
        'case ' + iCase + ', lettres ' + iLettres + ', concordance ' + iConc);
/* Ordre attendu : les deux noms, puis ce que dit le chèque, puis ce qu'avait SUSI. */
const ordreAttendu = ['Nom complet (bon de commande)',
  'Nom porté par le chèque (titulaire du compte)', 'Chèque — case en chiffres',
  'Chèque — somme en toutes lettres', 'Lettres = chiffres ?',
  'Montant SUSI d’origine'];
verifie('les colonnes du chèque suivent les noms, avant le montant d’origine',
        ordreAttendu.every((n, i) => i === 0 || colC(n) === colC(ordreAttendu[i - 1]) + 1),
        ordreAttendu.map(n => n.slice(0, 12) + ':' + colC(n)).join(' / '));

const val = (l, c) => !l[c] ? null : (l[c].nombre !== undefined ? l[c].nombre : l[l ? c : c].texte);
const ligneC = nom => gc.grille.filter(l => l[colC('Nom complet (bon de commande)')]
  && new RegExp(nom, 'i').test(l[colC('Nom complet (bon de commande)')].texte || ''))[0];

const lRich = ligneC('RICHER');
verifie('la case en chiffres est écrite : 64,87 €',
        lRich && AFM.memeMontant(val(lRich, iCase), 64.87), String(lRich && val(lRich, iCase)));
verifie('LA SOMME EN TOUTES LETTRES est écrite EN ENTIER',
        lRich && val(lRich, iLettres) === 'Soixante quatre euros et 87 cts',
        String(lRich && val(lRich, iLettres)));
/* Ici les lettres se lisent 64,87 comme les chiffres : l'extracteur n'a pas su
   recouper la graphie, mais notre lecture tombe juste. La colonne doit le dire
   ainsi — ecrire « à vérifier » contredirait un constat conforme. */
verifie('la discordance est écrite en clair, pas en « false »',
        lRich && /notre lecture donne le même montant/.test(String(val(lRich, iConc))),
        String(lRich && val(lRich, iConc)));
verifie('et rien n’invite à vérifier quand notre lecture concorde',
        lRich && !/à vérifier/.test(String(val(lRich, iConc))),
        String(lRich && val(lRich, iConc)));

const lVit = ligneC('VITRY');
verifie('la ligne ajoutée porte aussi la case et les lettres',
        lVit && AFM.memeMontant(val(lVit, iCase), 126.72)
          && /Cent vingt six euros/.test(String(val(lVit, iLettres))),
        lVit ? val(lVit, iCase) + ' | ' + val(lVit, iLettres) : 'absente');
verifie('une concordance vraie s’écrit « oui »',
        lVit && val(lVit, iConc) === 'oui', String(lVit && val(lVit, iConc)));

verifie('la case en chiffres est un NOMBRE au format monétaire',
        lRich && lRich[iCase].nombre !== undefined
          && [2, 6, 8].indexOf(lRich[iCase].style) >= 0,
        lRich ? 'style ' + lRich[iCase].style : '');

/* Et le CSV les emporte aussi. */
const csvS2 = AFM.exporterSusiCSV(resCheque, modeleSusi);
verifie('le CSV porte la somme en toutes lettres en entier',
        /Soixante quatre euros et 87 cts/.test(csvS2));
verifie('le CSV porte la case en chiffres', /64,87/.test(csvS2));

/* La feuille Constats aussi, avec des libellés parlants. */
verifie('la feuille Constats nomme les colonnes du chèque',
        ['Chèque — case en chiffres', 'Chèque — somme en toutes lettres',
         'Chèque — lettres, converties en nombre', 'Lettres = chiffres ?']
          .every(n => AFM.COLONNES_EXPORT.some(c => c[1] === n)),
        AFM.COLONNES_EXPORT.filter(c => /Chèque|Lettres/.test(c[1]))
          .map(c => c[1]).join(' | '));

/* ---------- 14. D'ou vient le nom affiche ----------
   Question posee devant un resultat ou « Monsieur Rene BRISSON » cotoyait
   « M OU MME GERARD CYMERMAN » : le premier vient du bon de commande, le second du
   cheque. Deux causes possibles, traitees toutes deux.

   a) Un cheque portant un `num_client` etait classe bon de commande. La paire se
      defaisait, et le « nom du bon de commande » affiche etait celui du cheque.
   b) Quand le bon de commande ne livre pas de nom, on se rabat sur celui du cheque
      — ce qui est utile, mais devait etre DIT. */
console.log('\n== D’où vient le nom affiché ==');

/* a) Un cheque garde son classement meme s'il porte un numero de client. */
const csvClasse = [ENTX,
  '5;0011098781;M OU MME GERARD CYMERMAN;;cheque;Crédit Mutuel;6483758;;'
    + 'Soixante quatre euros;64,87 €;64.87;false;;;',
  '6;0011098781;Monsieur Gerard CYMERMAN;64.87;BON DE COMMANDE;;;;;;;;[{"a":1}];A9;'
].join('\r\n');
const exClasse = AFM.lireExtraction(AFM.lireCSV(csvClasse));
verifie('un chèque portant un n° client reste un chèque',
        exClasse.pages.filter(p => p.page === 5)[0].nature === 'cheque',
        exClasse.pages.filter(p => p.page === 5)[0].nature);
verifie('le bon de commande reste un bon de commande',
        exClasse.pages.filter(p => p.page === 6)[0].nature === 'bdc',
        exClasse.pages.filter(p => p.page === 6)[0].nature);
verifie('les deux pages forment UNE paire, pas deux',
        exClasse.paires.length === 1, String(exClasse.paires.length));
verifie('le nom retenu est celui du bon de commande',
        AFM.nomClient(exClasse.paires[0], '').nom === 'Monsieur Gerard CYMERMAN'
          && AFM.nomClient(exClasse.paires[0], '').source === 'bon de commande',
        JSON.stringify(AFM.nomClient(exClasse.paires[0], '')));
verifie('le nom du chèque est conservé à part, sans jamais servir de nom de client',
        exClasse.paires[0].nomCheque === 'M OU MME GERARD CYMERMAN',
        exClasse.paires[0].nomCheque);

/* b) Sans nom sur le bon de commande, LE NOM DU CHEQUE N'EST PAS PRIS.
   Un cheque porte le titulaire du compte — « M OU MME GERARD DUPONTEL » — qui
   peut etre le conjoint, ou deux personnes. Le presenter comme le client serait
   faux. On le dit, et on renvoie a la page a lire.
   Le client choisi est absent de SUSI et d'un montant qu'aucune ligne ne porte :
   la paire reste donc orpheline, et c'est bien le cas qu'on veut observer. */
const csvSansNom = [ENTX,
  '7;;M OU MME GERARD DUPONTEL;;cheque;Crédit Mutuel;6483758;;'
    + 'Sept cent soixante dix sept euros 77;777,77 €;777.77;false;;;',
  '8;0044556677;;777.77;BON DE COMMANDE;;;;;;;;[{"a":1}];A9;'
].join('\r\n');
const exSansNom = AFM.lireExtraction(AFM.lireCSV(csvSansNom));
const nomSansBDC = AFM.nomClient(exSansNom.paires[0], '');
verifie('LE NOM DU CHEQUE N EST JAMAIS PRIS comme nom de client',
        nomSansBDC.nom !== 'M OU MME GERARD DUPONTEL', nomSansBDC.nom);
verifie('a la place, le resultat dit ou lire le nom',
        /bon de commande/.test(nomSansBDC.nom) && /page 8/.test(nomSansBDC.nom),
        nomSansBDC.nom);
verifie('et aucune origine n est revendiquee',
        nomSansBDC.source === '', JSON.stringify(nomSansBDC.source));

const resSansNom = AFM.controler(exSansNom, modeleSusi);
const eOublie = resSansNom.pont.postes.filter(x => x.cle === 'oublie')[0];
verifie('le poste « clients non saisis » ne prend pas le nom du chèque',
        eOublie && eOublie.entrees.every(e => e.client !== 'M OU MME GERARD DUPONTEL'),
        eOublie ? eOublie.entrees.map(e => e.client).join(', ') : 'aucun poste');
verifie('mais il cite le titulaire du compte, pour information',
        eOublie && eOublie.entrees.some(e => /titulaire du compte/.test(e.detail)
          && /GERARD DUPONTEL/.test(e.detail)),
        eOublie ? eOublie.entrees.map(e => e.detail).join(' | ').slice(0, 120) : '');
verifie('aucun constat ne revendique le chèque comme origine du nom',
        resSansNom.constats.every(c => c.clientSource !== 'chèque'),
        [...new Set(resSansNom.constats.map(c => c.clientSource))].join(', '));
verifie('le nom du chèque reste exporté, en colonne d’information',
        AFM.COLONNES_EXPORT.some(c => /titulaire du compte/.test(c[1])),
        AFM.COLONNES_EXPORT.filter(c => /chèque/i.test(c[1])).map(c => c[1]).join(' | '));
verifie('la colonne « Origine du nom » existe dans l’export',
        AFM.COLONNES_EXPORT.some(c => c[1] === 'Origine du nom'));

/* c) « chèque de X € » n'est plus ecrit quand le montant vient du bon de commande. */
const csvBDCSeul = [ENTX,
  '9;0099887766;Madame Odette LEGRAND;77.50;BON DE COMMANDE;;;;;;;;[{"a":1}];A7;'
].join('\r\n');
const resBDCSeul = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvBDCSeul)), modeleSusi);
const oub = resBDCSeul.pont.postes.filter(x => x.cle === 'oublie')[0];
verifie('un montant venu du bon de commande n’est plus annoncé « chèque de »',
        oub && oub.entrees.some(e => /bon de commande de 77.50/.test(e.detail)),
        oub ? oub.entrees.map(e => e.detail).join(' | ').slice(0, 90) : 'aucun poste');

/* ---------- 15. L'identite du bon de commande prime ----------
   Trois defauts trouves en verifiant le classeur, en cascade — chacun revele par la
   correction du precedent :

   a) Le rapprochement s'appuyait sur l'union des noms, cheque compris. Un cheque au
      nom de M. BERTRAND rapprochait M. ZOLTANESCU d'une « BERTRAND ANNIE ».
   b) La regle de prefixe jouait dans les deux sens, si bien que « Marc » — quatre
      lettres — se prefixait a « MARCHAND ».
   c) Le patronyme du titulaire du compte valait meme SEUL, malgre 691 EUR d'ecart.
*/
console.log('\n== L’identité du bon de commande prime ==');

const csvIdent = [ENTX,
  '31;;M OU MME BERTRAND ZOLTANESCU;;cheque;BQ;002;;'
    + 'Sept cent onze euros 11;711,11 €;711.11;true;;;',
  '32;0033445566;Monsieur Marc ZOLTANESCU;711.11;BON DE COMMANDE;;;;;;;;[{"a":1}];A2;'
].join('\r\n');
const exIdent = AFM.lireExtraction(AFM.lireCSV(csvIdent));
const pIdent = exIdent.paires[0];

verifie('l’identité ne retient que les mots du bon de commande',
        Object.keys(pIdent.motsIdentite).sort().join(',') === 'marc,zoltanescu',
        Object.keys(pIdent.motsIdentite).join(','));
verifie('l’union avec le titulaire du chèque reste disponible à part',
        pIdent.motsNom.bertrand === true,
        Object.keys(pIdent.motsNom).join(','));

const resIdent = AFM.controler(exIdent, modeleSusi);
verifie('a) ZOLTANESCU ne se rapproche plus d’une BERTRAND ANNIE',
        !resIdent.rapprochement.liens.some(l => /BERTRAND/i.test(l.susi.nom)),
        resIdent.rapprochement.liens.map(l => l.susi.nom).join(', ') || 'aucun lien');
verifie('b) « Marc » ne se préfixe plus à « MARCHAND »',
        !resIdent.rapprochement.liens.some(l => /MARCHAND/i.test(l.susi.nom)),
        resIdent.rapprochement.liens.map(l => l.susi.nom).join(', ') || 'aucun lien');
verifie('c) le patronyme du titulaire seul ne suffit plus',
        resIdent.rapprochement.liens.length === 0,
        String(resIdent.rapprochement.liens.length) + ' lien(s)');
verifie('le client est donc déclaré NON SAISI, à son vrai nom',
        resIdent.constats.some(c => c.gravite === 'NON SAISI'
          && c.client === 'Monsieur Marc ZOLTANESCU'),
        resIdent.constats.map(c => c.gravite + ':' + c.client).join(' | '));
verifie('et le titulaire du compte est cité à part',
        resIdent.constats.some(c => c.clientCheque === 'M OU MME BERTRAND ZOLTANESCU'));

/* La troncature legitime doit continuer de fonctionner : SUSI coupe la FIN. */
verifie('la troncature de SUSI est toujours rattrapée (BRESSAND MARIE-THÉRÉ)',
        pour('BRESSAND').length > 0,
        pour('BRESSAND').map(c => c.client).join(', '));

/* Le classeur : trois colonnes de nom, chacune nommee pour ce qu'elle est. */
console.log('\n== Les trois colonnes de nom du classeur ==');
const csvTrois = [ENTX,
  '11;;M OU MME DENIS MULLER;;cheque;BQ;001;;Vingt et un euros 89;21,89 €;21.89;true;;;',
  '12;0017551169;Monsieur Claude RICHER;21.89;BON DE COMMANDE;;;;;;;;[{"a":1}];A1;',
  '59;;MME KWIATKOWSKA ARLETTE OU MME CATHERINE DELACOTTE;;cheque;BQ;003;;'
    + 'Huit cent douze euros 22;812,22 €;812.22;true;;;',
  '60;0041420341;;812.22;BON DE COMMANDE;;;;;;;;[{"a":1}];A3;'
].join('\r\n');
const resTrois = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvTrois)), modeleSusi);
const gt = AFM.grilleSusiCorrige(resTrois, modeleSusi);
const colT = n => (gt.grille[gt.enteteDetail - 1] || []).findIndex(c => c && c.texte === n);
const iNom = modeleSusi[0].index.nom;
const iBDC = colT('Nom complet (bon de commande)');
const iChq = colT('Nom porté par le chèque (titulaire du compte)');
const iStat = colT('Statut correction');
const tx = (l, c) => (l[c] && l[c].texte !== undefined) ? l[c].texte : '';

verifie('les trois colonnes de nom existent et sont distinctes',
        iBDC > 0 && iChq === iBDC + 1 && iNom < iBDC,
        'SUSI ' + iNom + ', bon de commande ' + iBDC + ', chèque ' + iChq);

const lR = gt.grille.filter(l => tx(l, iStat) === 'CORRIGÉ')[0];
verifie('ligne corrigée : le nom du client vient du bon de commande',
        lR && tx(lR, iBDC) === 'Monsieur Claude RICHER', lR ? tx(lR, iBDC) : 'absente');
verifie('ligne corrigée : le titulaire du chèque est à part, jamais confondu',
        lR && tx(lR, iChq) === 'M OU MME DENIS MULLER', lR ? tx(lR, iChq) : '');
verifie('ligne corrigée : la colonne SUSI garde son propre libellé',
        lR && tx(lR, iNom) === 'RICHER CLAUDE', lR ? tx(lR, iNom) : '');

const lA = gt.grille.filter(l => /À SAISIR/.test(tx(l, iStat)))[0];
verifie('ligne ajoutée sans nom au bon de commande : AUCUN nom de chèque en « Nom client »',
        lA && !/KWIATKOWSKA/.test(tx(lA, iNom)), lA ? tx(lA, iNom) : 'absente');
verifie('à la place, la ligne dit où lire le nom',
        lA && /bon de commande/.test(tx(lA, iNom)) && /60/.test(tx(lA, iNom)),
        lA ? tx(lA, iNom) : '');
verifie('mais le titulaire du chèque est bien écrit dans SA colonne',
        lA && /KWIATKOWSKA/.test(tx(lA, iChq)), lA ? tx(lA, iChq) : '');

/* ---------- 16. L'onglet « Vérification » ----------
   La liste de travail de l'agent : une ligne par constat a traiter, avec ou
   regarder, quel est le probleme, comment le resoudre, et ce que dit chaque
   source. Tout existait dans la page ; il manquait une feuille pour le travailler. */
console.log('\n== L’onglet « Vérification » ==');

/* Le cas releve en production : la case du cheque lue 110,00 quand le bon de
   commande et SUSI portent tous deux 110,80. */
const susi12 = [AFM.lireSUSI(
  AFM.lireXLS(new Uint8Array(fs.readFileSync(
    path.join(racine, 'cp afm', '09072026FR ATLAS III FID 50CH12 SUSI.xls')))),
  '09072026FR ATLAS III FID 50CH12 SUSI.xls')];
const guiraud = susi12[0].lignes.filter(l => /GUIRAUD/i.test(l.nom))[0];
verifie('GUIRAUD est bien a 110,80 EUR dans le vrai export SUSI',
        guiraud && AFM.memeMontant(guiraud.net, 110.80),
        guiraud ? String(guiraud.net) : 'absent');

const csvVerif = [ENTX,
  '81;;Atlas For Men;;cheque;BQ;009;;ceut dix ean;110,00 €;110.00;true;;;',
  '82;0001714514;Monsieur Jean GUIRAUD;110.80;BON DE COMMANDE;;;;;;;;[{"a":1}];;'
].join('\r\n');
const resVerif = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvVerif)), susi12);
const fv = AFM.feuilleVerification(resVerif);
const colV = n => AFM.COLONNES_VERIF.findIndex(c => c[1] === n);
const valV = (l, n) => {
  const c = l[colV(n)];
  return !c ? null : (c.nombre !== undefined ? c.nombre : c.texte);
};

verifie('la feuille a 24 colonnes', fv[0].length === 24, String(fv[0].length));
verifie('les colonnes essentielles y sont, et nommees',
        ['Gravité', 'Problème rencontré', 'Client — nom complet (bon de commande)',
         'Page PDF — chèque', 'Page PDF — bon de commande', 'Constat',
         'Comment le résoudre', 'Chèque — case en chiffres',
         'Chèque — somme en toutes lettres', 'Lettres = chiffres ?',
         'Nom dans SUSI', 'Montant saisi dans SUSI (€)', 'Fichier SUSI']
          .every(n => colV(n) >= 0),
        AFM.COLONNES_VERIF.length + ' colonnes declarees');

const lg = fv.slice(1).filter(l => /GUIRAUD/i.test(String(valV(l, 'Client — nom complet (bon de commande)'))))[0];
verifie('la ligne GUIRAUD existe', !!lg,
        fv.slice(1).map(l => valV(l, 'Client — nom complet (bon de commande)')).join(', '));
verifie('gravité et problème', lg && valV(lg, 'Gravité') === 'A VERIFIER'
          && valV(lg, 'Problème rencontré') === 'Montant en chiffres du chèque douteux',
        lg ? valV(lg, 'Gravité') + ' / ' + valV(lg, 'Problème rencontré') : '');
verifie('les deux pages du PDF', lg && valV(lg, 'Page PDF — chèque') === 81
          && valV(lg, 'Page PDF — bon de commande') === 82,
        lg ? valV(lg, 'Page PDF — chèque') + ' / ' + valV(lg, 'Page PDF — bon de commande') : '');
verifie('le constat explique les deux sources concordantes',
        lg && /bon de commande et SUSI portent tous deux 110.80/.test(String(valV(lg, 'Constat'))),
        lg ? String(valV(lg, 'Constat')).slice(0, 70) : '');
verifie('la solution renvoie a la page du chèque',
        lg && /page 81/.test(String(valV(lg, 'Comment le résoudre'))),
        lg ? String(valV(lg, 'Comment le résoudre')).slice(0, 60) : '');
verifie('la case en chiffres et les lettres sont écrites',
        lg && AFM.memeMontant(valV(lg, 'Chèque — case en chiffres'), 110.00)
          && valV(lg, 'Chèque — somme en toutes lettres') === 'ceut dix ean',
        lg ? valV(lg, 'Chèque — case en chiffres') + ' | '
             + valV(lg, 'Chèque — somme en toutes lettres') : '');
verifie('le nom SUSI et celui du bon de commande cohabitent',
        lg && valV(lg, 'Nom dans SUSI') === 'GUIRAUD JEAN'
          && valV(lg, 'Client — nom complet (bon de commande)') === 'Monsieur Jean GUIRAUD');
verifie('le fichier SUSI est nommé',
        lg && /50CH12/.test(String(valV(lg, 'Fichier SUSI'))), lg ? valV(lg, 'Fichier SUSI') : '');
verifie('aucune correction proposée : c’est bien une vérification',
        lg && (valV(lg, 'Montant corrigé (€)') === '' || valV(lg, 'Montant corrigé (€)') === null),
        lg ? JSON.stringify(valV(lg, 'Montant corrigé (€)')) : '');

/* La teinte porte la gravite, comme dans la page. */
const styles16 = l => new Set(l.filter(Boolean).map(c => c.style));
verifie('la ligne « A VERIFIER » est teintée en bleu (styles 13/14)',
        lg && (styles16(lg).has(13) || styles16(lg).has(14)),
        lg ? [...styles16(lg)].join(',') : '');

/* Les conformes n'ont rien a faire dans une liste de travail. */
const gravites = new Set(fv.slice(1).map(l => valV(l, 'Gravité')));
verifie('aucun CONFORME dans la feuille de vérification',
        !gravites.has('CONFORME'), [...gravites].join(', '));
verifie('la feuille compte exactement les constats à traiter',
        fv.length - 1 === resVerif.constats.filter(c => c.gravite !== 'CONFORME').length,
        (fv.length - 1) + ' lignes pour '
          + resVerif.constats.filter(c => c.gravite !== 'CONFORME').length + ' constats');

/* Et quand tout va bien, la feuille le dit plutot que de rester vide. */
const resVide = { constats: [{ gravite: 'CONFORME', type: 'Conforme' }] };
const fvVide = AFM.feuilleVerification(resVide);
verifie('sans rien à traiter, la feuille l’écrit',
        fvVide.length === 2 && /RIEN À VÉRIFIER/.test(fvVide[1][0].texte),
        fvVide.length + ' lignes');

/* ---------- 17. Les centimes : les mots avant les chiffres ----------
   Deux cas releves en production.

   LHUILIER « Cent deux euros quatre vingt cinq 05 » — les MOTS disent quatre-vingt
   cinq, soit 85, et le cheque porte 102,85. Le lecteur cherchait d'abord des
   CHIFFRES dans la partie centimes et tombait sur le « 05 » parasite de l'OCR. Or
   une somme en toutes lettres s'ecrit en mots : les chiffres n'y valent qu'a defaut.

   BORGNA « Trente Sept euros Poctus » — « Poctus » est illisible, les centimes n'ont
   PAS ete lus. Rendre 37,00 avec la mention « != chiffres » affichait notre lacune
   comme un desaccord du client. */
console.log('\n== Les centimes : les mots avant les chiffres ==');

const lu = t => AFM.montantEnLettres(t);

const lLHU = lu('Cent deux euros quatre vingt cinq 05');
verifie('LHUILIER : les mots l’emportent sur le « 05 » parasite — 102,85 €',
        lLHU.ok && AFM.memeMontant(lLHU.valeur, 102.85), AFM.eur(lLHU.valeur));
verifie('LHUILIER : les centimes sont bien lus, et en mots',
        lLHU.centimesLus === true && lLHU.centimesEnMots === true,
        lLHU.centimesLus + ' / ' + lLHU.centimesEnMots);

const lBOR = lu('Trente Sept euros Poctus');
verifie('BORGNA : les centimes ne sont PAS déclarés lus',
        lBOR.centimesLus === false, String(lBOR.centimesLus));
verifie('BORGNA : le mot illisible compte parmi les inconnus',
        lBOR.inconnus.indexOf('poctus') >= 0, JSON.stringify(lBOR.inconnus));
verifie('BORGNA : la confiance tombe à « basse »',
        lBOR.confiance === 'basse', lBOR.confiance);

/* Les centimes en chiffres restent lus quand aucun mot ne les porte. */
[['Trente sept euros 88c', 37.88], ['cent quarante deux euro 82/cts', 142.82],
 ['soixante quatre Euro 86 ct', 64.86], ['cent quatre vingt euros 50', 180.50],
 ['Quatre vingt onze Euros 93 centimes', 91.93], ['Trente neuf euros et 89 Cts', 39.89]
].forEach(([t, a]) => {
  const r = lu(t);
  verifie('les chiffres valent encore à défaut de mots : « ' + t.slice(0, 34) + '… » = '
            + a.toFixed(2),
          r.ok && AFM.memeMontant(r.valeur, a) && r.centimesLus === true,
          AFM.eur(r.valeur));
});

/* Et dans les constats : une lacune n'est plus un desaccord. */
const susiC = [AFM.lireSUSI(
  AFM.lireXLS(new Uint8Array(fs.readFileSync(
    path.join(racine, 'cp afm', '09072026FR ATLAS III FID 50CH12 SUSI.xls')))),
  '09072026FR ATLAS III FID 50CH12 SUSI.xls')];

[['LHUILIER', 'Cent deux euros quatre vingt cinq 05', '102,85 €', '102.85',
  '3;;Atlas For Men', '4;0018433071;Madame Annette LHUILIER'],
 ['BORGNA', 'Trente Sept euros Poctus', '37,78 €', '37.78',
  '49;;Atlas For Men', '50;0015770410;Madame Caroline BORGNA']
].forEach(([nom, lettres, caseTxt, mt, pCheque, pBDC]) => {
  const csvC = [ENTX,
    pCheque + ';;cheque;BQ;900;;' + lettres + ';' + caseTxt + ';' + mt + ';false;;;',
    pBDC + ';' + mt + ';BON DE COMMANDE;;;;;;;;[{"a":1}];;'
  ].join('\r\n');
  const rC = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvC)), susiC);
  const cC = rC.constats.filter(c => new RegExp(nom, 'i').test(c.client)
    && c.pageCheque != null)[0];
  verifie(nom + ' : le constat est CONFORME',
          cC && cC.gravite === 'CONFORME', cC ? cC.gravite + ' — ' + cC.type : 'absent');
  if (nom === 'BORGNA') {
    verifie('BORGNA : aucune divergence n’est affichée sur une lecture incomplète',
            cC && cC.lettresDivergentes === false && cC.lettresCentimesLus === false,
            cC ? cC.lettresDivergentes + ' / ' + cC.lettresCentimesLus : '');
    verifie('BORGNA : le constat dit que les centimes n’ont pas été lus',
            cC && /centimes de la somme en toutes lettres n’ont pas pu être lus/.test(cC.texte),
            cC ? cC.texte : '');
  } else {
    verifie('LHUILIER : plus aucune mention de divergence, la lecture est juste',
            cC && cC.lettresDivergentes === false,
            cC ? String(cC.lettresDivergentes) : '');
  }
});

/* ---------- 18. Les defauts releves en recette ----------
   BLOQUANT — la feuille « SUSI corrige » sortait un cheque declare douteux a
   300,00 EUR en vert « CORRIGE », alors que l'ecran et l'onglet Verification
   disaient de ne rien corriger. Elle RECALCULAIT le verdict au lieu de lire celui
   de controler() : troisieme copie d'une meme regle, apres celle du pont.

   MAJEUR — la zone « Extraction du PDF » acceptait tout : fichier vide, .txt,
   image. Un faux succes silencieux est pire qu'un echec. */
console.log('\n== Les défauts relevés en recette ==');

const susiQA = [AFM.lireSUSI([{ nom: 'csv', grille: AFM.grilleCSV([
  ';;;;;;;;;;;;;;;;;;;',
  ';Pays;;Lot ;;Opératrice;Nb paiement;Nb annulation;Montant lot;;Devise;Mode paiement;;;;;;;;',
  ';France-fr;;PTEST01;;AA_QA_01;4;0;180,53;;EUR;Chèque;;;;;;;;',
  ';;;;;;;;;;;;;;;;;;;',
  ';Pays;;Date;;Lot;Opératrice;N° Client (CRM ID);;Nom client;;;Montant paiement;;;'
    + 'Montant annulation;Montant Net;Devise;Mode règlement;ID',
  ';France-Français;;10/07/2026;;PTEST01;AA_QA_01;10000001;;DURAND PAUL;;;45,90;;;0,00;45,90;EUR;Chèque;900001',
  ';France-Français;;10/07/2026;;PTEST01;AA_QA_01;10000002;;MARTIN SOPHIE;;;62,40;;;0,00;62,40;EUR;Chèque;900002',
  ';France-Français;;10/07/2026;;PTEST01;AA_QA_01;10000003;;PETIT LUC;;;30,00;;;0,00;30,00;EUR;Chèque;900003',
  ';France-Français;;10/07/2026;;PTEST01;AA_QA_01;10000004;;ROUX CLAIRE;;;42,23;;;0,00;42,23;EUR;Chèque;900004'
].join('\r\n')) }], 'susi-qa.csv')];

const csvQA = [ENTX,
  '1;;M OU MME PAUL DURAND;;cheque;CREDIT TEST;000101;;Quarante cinq euros et 90 centimes;45,90 €;45.90;true;;;',
  '2;0010000001;Monsieur Paul DURAND;45.90;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD001;',
  '3;;Atlas For Men;;cheque;CREDIT TEST;000102;;Soixante douze euros et 40 centimes;72,40 €;72.40;true;;;',
  '4;0010000002;Madame Sophie MARTIN;72.40;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD002;',
  '5;;M OU MME LUC PETIT;;cheque;CREDIT TEST;000103;;Trente euros;300,00 €;300.00;false;;;',
  '6;0010000003;Monsieur Luc PETIT;30.00;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD003;',
  '7;;MME CLAIRE ROUX;;cheque;CREDIT TEST;000104;;Cinquante deux euros et 23 centimes;42,23 €;42.23;false;;;',
  '8;0010000004;Madame Claire ROUX;42.23;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD004;',
  '9;;M OU MME HENRI NOEL;;cheque;CREDIT TEST;000105;;Dix neuf euros et 50 centimes;19,50 €;19.50;true;;;',
  '10;0010000005;Monsieur Henri NOEL;19.50;BON DE COMMANDE;;;;;;;;[{"a":1}];CMD005;',
  '11;;;;;;;;;;;;;;"API error: RATELIMIT_EXCEEDED"'
].join('\r\n');

const resQA = AFM.controler(AFM.lireExtraction(AFM.lireCSV(csvQA)), susiQA);
const gQA = AFM.grilleSusiCorrige(resQA, susiQA);
const eQA = gQA.grille[gQA.enteteDetail - 1];
const cQA = n => eQA.findIndex(x => x && x.texte === n);
const iNomQA = susiQA[0].index.nom, iMtQA = susiQA[0].index.paiement;
const iStQA = cQA('Statut correction');
const vQA = (l, c) => !l[c] ? '' : (l[c].nombre !== undefined ? l[c].nombre : l[c].texte);
const ligneQA = n => gQA.grille.filter(l => l[iNomQA]
  && new RegExp(n, 'i').test(String(l[iNomQA].texte || '')))[0];

/* Le cas qui a motive tout ceci. */
const lPetit = ligneQA('PETIT');
verifie('SUSI corrigé : PETIT reste à 30,00 €, il n’est PAS corrigé à 300',
        lPetit && AFM.memeMontant(vQA(lPetit, iMtQA), 30.00),
        lPetit ? String(vQA(lPetit, iMtQA)) : 'ligne absente');
verifie('SUSI corrigé : son statut dit « À VÉRIFIER », jamais « CORRIGÉ »',
        lPetit && /À VÉRIFIER/.test(String(vQA(lPetit, iStQA)))
          && !/^CORRIGÉ/.test(String(vQA(lPetit, iStQA))),
        lPetit ? String(vQA(lPetit, iStQA)) : '');
verifie('SUSI corrigé : sa ligne n’est pas verte (styles bleus 13/14)',
        lPetit && lPetit.filter(Boolean).every(c => c.style !== 7 && c.style !== 8),
        lPetit ? [...new Set(lPetit.filter(Boolean).map(c => c.style))].join(',') : '');

/* Ce qui doit continuer d'etre corrige l'est. */
const lMartin = ligneQA('MARTIN');
verifie('SUSI corrigé : MARTIN est bien corrigé à 72,40 €, en vert',
        lMartin && AFM.memeMontant(vQA(lMartin, iMtQA), 72.40)
          && vQA(lMartin, iStQA) === 'CORRIGÉ'
          && lMartin.filter(Boolean).some(c => c.style === 7 || c.style === 8),
        lMartin ? vQA(lMartin, iMtQA) + ' / ' + vQA(lMartin, iStQA) : '');

/* Et les totaux suivent. */
verifie('le total corrigé vaut 210,03 € et non 480,03 €',
        gQA.centsCorrige === 21003, AFM.eur(gQA.centsCorrige / 100));
verifie('l’écart apporté par la correction vaut +29,50 €',
        gQA.centsCorrige - gQA.centsOrigine === 2950,
        AFM.eur((gQA.centsCorrige - gQA.centsOrigine) / 100));

/* La feuille et l'ecran doivent dire la meme chose. */
const constatPetit = resQA.constats.filter(c => /PETIT/i.test(c.client)
  && c.pageCheque != null)[0];
verifie('l’écran et le classeur s’accordent sur PETIT',
        constatPetit && constatPetit.correction == null
          && AFM.memeMontant(vQA(lPetit, iMtQA), 30.00),
        constatPetit ? 'écran ' + constatPetit.correction : '');

/* Le CSV porte la marque UTF-8, sinon Excel affiche du charabia. */
verifie('le CSV commence par la marque UTF-8 (BOM)',
        AFM.exporterSusiCSV(resQA, susiQA).charCodeAt(0) === 0xFEFF,
        'U+' + AFM.exporterSusiCSV(resQA, susiQA).charCodeAt(0).toString(16).toUpperCase());

/* MAJEUR — la zone Extraction refuse ce qui n'est pas un export. */
console.log('\n== La zone Extraction refuse les intrus ==');
[['un fichier vide', ''],
 ['du texte quelconque', 'bonjour ceci est un fichier texte'],
 ['des octets binaires', String.fromCharCode(0x89) + 'PNG' + String.fromCharCode(13, 10, 26, 10)],
 ['un CSV sans rapport', 'nom;prenom;ville\nDupont;Jean;Paris'],
 ['un export SUSI déposé au mauvais endroit', ';Pays;;Lot ;;Opératrice;Nb paiement']
].forEach(([quoi, contenu]) => {
  let refuse = false, message = '';
  try { AFM.lireExtraction(AFM.lireCSV(contenu)); }
  catch (e) { refuse = true; message = e.message; }
  verifie('refusé : ' + quoi, refuse && /export de l’extracteur PDF/.test(message),
          refuse ? message.slice(0, 50) : 'ACCEPTÉ — faux succès');
});
verifie('mais un vrai export passe toujours',
        AFM.lireExtraction(AFM.lireCSV(csvQA)).paires.length === 5);

/* ---------- Bilan ---------- */
console.log('\n== Bilan produit par le moteur ==');
const b = res.bilan;
console.log('   pages lues              ' + b.pages);
console.log('   paires reconstituees    ' + b.paires);
console.log('   lignes SUSI             ' + b.lignesSusi);
console.log('   corrections proposees   ' + b.corrections + '  (' + AFM.eur(b.montantCorrige) + ' EUR)');
console.log('   non saisis              ' + b.nonSaisis);
console.log('   a arbitrer              ' + b.aArbitrer);
console.log('   a verifier              ' + b.aVerifier);
console.log('   conformes               ' + b.conformes);

console.log('\n== Constats par gravite ==');
AFM.GRAVITES.forEach(g => {
  const l = res.constats.filter(c => c.gravite === g);
  if (!l.length) return;
  console.log('\n' + g + ' (' + l.length + ')');
  l.slice(0, 6).forEach(c => {
    console.log('   ' + (c.client || '—').padEnd(26).slice(0, 26) + ' ' + c.type);
    if (c.gravite !== 'CONFORME') console.log('      ' + c.texte);
  });
  if (l.length > 6) console.log('   … et ' + (l.length - 6) + ' autre(s)');
});

/* La relecture du classeur est asynchrone : le compte final l'attend. Nos
   entrees zip sont stockees sans compression, donc aucun deflate n'intervient. */
AFM.lireXLSX(classeur).then(relu => {
  console.log(String.fromCharCode(10) + '== Relecture du classeur ==');
  verifie('7 feuilles relues', Array.isArray(relu) && relu.length === 7,
          'feuilles : ' + (relu || []).length);

  /* `lireXLSX` ne relit pas les noms d'onglets : il numerote. On retrouve donc
     chaque feuille a son contenu, jamais a son rang — un rang fige se decale des
     qu'un onglet est ajoute, et le test se met alors a mentir. C'est exactement
     ce qui vient d'arriver en inserant « Correction ». */
  const onglet = pred => (relu.find(f => pred(f.grille[0] || [], f.grille))
                          || { grille: [] }).grille;
  const aColonne = (e, t) => e.indexOf(t) >= 0;

  const fVerif = onglet(e => e[0] === 'Gravité' && aColonne(e, 'Comment le résoudre'));
  verifie('l’onglet Vérification est present, avec son en-tete',
          fVerif.length > 0, String((fVerif[0] || []).slice(0, 3)));

  const fS = onglet((e, g) => g.some(l => String((l || [])[9]) === 'Nom client'));
  verifie('feuille 1 : le format SUSI, en-tete du detail a sa place',
          fS.some(l => String((l || [])[9]) === 'Nom client'),
          'ligne trouvee : ' + fS.findIndex(l => String((l || [])[9]) === 'Nom client'));
  verifie('feuille 1 : la ligne Total porte un nombre',
          fS.some(l => String((l || [])[1]) === 'Total' && typeof (l || [])[12] === 'number'));

  const f1 = onglet(e => e[0] === 'Gravité' && aColonne(e, 'Montant corrigé'));
  verifie('feuille 1 : en-tetes des constats',
          f1[0] && f1[0][0] === 'Gravité' && f1[0].indexOf('Montant corrigé') > 0,
          (f1[0] || []).slice(0, 3).join(' | '));
  verifie('feuille 1 : une ligne par constat',
          f1.length === res.constats.length + 1,
          f1.length + ' lignes pour ' + res.constats.length + ' constats');
  /* On cherche la colonne par son libelle : un index figé se decale des qu'une
     colonne est ajoutee, et le test se met alors a mentir. */
  const colDe = nom => (f1[0] || []).indexOf(nom);
  const iSusi = colDe('Montant saisi SUSI'), iCase = colDe('Chèque — case en chiffres');
  verifie('les colonnes de montant sont retrouvees par leur libelle',
          iSusi > 0 && iCase > 0, 'SUSI ' + iSusi + ', case ' + iCase);
  verifie('les montants sont des NOMBRES, pas du texte',
          f1.slice(1).some(l => typeof l[iSusi] === 'number'),
          'types colonne ' + iSusi + ' : '
            + [...new Set(f1.slice(1).map(l => typeof l[iSusi]))].join(','));
  verifie('les pages sont des NOMBRES dans la feuille Constats',
          f1.slice(1).some(l => typeof l[colDe('Page PDF — chèque')] === 'number'));

  const f2 = onglet(e => e[0] === 'Poste');
  verifie('feuille 2 : le pont part du total des cheques',
          f2[1] && /Total des chèques lus/.test(String(f2[1][0])), String((f2[1] || [])[0]));
  verifie('feuille 2 : le pont finit par le controle',
          f2.some(l => /Contrôle/.test(String(l[0]))));

  const fNS = onglet(e => aColonne(e, 'Où le trouver dans le PDF'));
  verifie('feuille 4 : clients non saisis, nommes par le bon de commande',
          fNS[0] && /nom complet/i.test(String(fNS[0][0])),
          String((fNS[0] || [])[0]));
  verifie('feuille 6 : la synthese porte le total SUSI',
          onglet(e => e[0] === 'Indicateur').some(l => /Total saisi SUSI/.test(String(l[0]))));

  /* ---- L'onglet « Correction » ------------------------------------------
     Il rend compte de ce que la plateforme a corrige. Ce qu'on verifie ici,
     c'est qu'il LIT le verdict au lieu de le refaire : rien d'autre qu'un
     constat CORRECTION ne doit y figurer. */
  const fC = onglet(e => aColonne(e, 'Comment la plateforme l’a corrigé — le détail'));
  verifie('l’onglet Correction est present', fC.length > 0,
          'colonnes : ' + (fC[0] || []).length);
  const colC = nom => (fC[0] || []).indexOf(nom);
  const corriges = res.constats.filter(c => c.gravite === 'CORRECTION');
  verifie('une ligne par correction, pas une de plus',
          fC.length === Math.max(corriges.length, 1) + 1,
          fC.length + ' lignes pour ' + corriges.length + ' corrections');
  const iFaux = colC('Montant saisi dans SUSI — faux (€)');
  const iVrai = colC('Montant corrigé — retenu (€)');
  const iExpl = colC('Comment la plateforme l’a corrigé — le détail');
  verifie('les colonnes de la feuille Correction sont retrouvees par leur libelle',
          iFaux > 0 && iVrai > 0 && iExpl > 0,
          'faux ' + iFaux + ', vrai ' + iVrai + ', explication ' + iExpl);
  verifie('les montants de la feuille Correction sont des NOMBRES',
          corriges.length === 0
            || fC.slice(1).every(l => typeof l[iFaux] === 'number'
                                   && typeof l[iVrai] === 'number'),
          'types : ' + [...new Set(fC.slice(1).map(l => typeof l[iVrai]))].join(','));
  verifie('aucune ligne de la feuille Correction n’a montant faux = montant retenu',
          fC.slice(1).every(l => typeof l[iVrai] !== 'number'
                              || AFM.cts(l[iFaux]) !== AFM.cts(l[iVrai])));
  verifie('l’explication cite le montant retenu et la ligne SUSI',
          corriges.length === 0
            || fC.slice(1).every(l => /Montant retenu/.test(String(l[iExpl]))
                                   && /SUSI corrigé/.test(String(l[iExpl]))),
          String((fC[1] || [])[iExpl]).slice(0, 90));
  /* Une correction peut tenir sur les seuls chiffres du cheque. Quand c'est le
     cas, la feuille doit le DIRE — sinon l'agent lit une liste de sources et
     croit qu'elles concordent. L'invariant se verifie dans les deux sens. */
  const iApp = colC('Ce qui recoupe ce montant');
  const iBDC = colC('Bon de commande — total (€)');
  const iLet = colC('Chèque — lettres converties (€)');
  verifie('« AUCUNE autre source » est ecrit exactement quand rien ne recoupe',
          fC.slice(1).every(l => {
            const r = l[iVrai];
            if (typeof r !== 'number') return true;
            const recoupe = (typeof l[iBDC] === 'number' && AFM.cts(l[iBDC]) === AFM.cts(r))
                         || (typeof l[iLet] === 'number' && AFM.cts(l[iLet]) === AFM.cts(r));
            return /AUCUNE autre source/.test(String(l[iApp])) === !recoupe;
          }),
          fC.slice(1).map(l => String(l[iApp]).slice(0, 34)).join(' | '));

  /* Le cas qui avait fait sortir PETIT corrige a tort : une lecture de cheque
     douteuse n'est pas une correction, elle n'a rien a faire ici. */
  const douteux = res.constats.filter(c => c.gravite === 'A VERIFIER'
                                        && /douteux/.test(String(c.type)));
  const iClient = colC('Client — nom complet (bon de commande)');
  verifie('aucune lecture douteuse ne figure dans la feuille Correction',
          douteux.every(d => !fC.slice(1).some(l => String(l[iClient]) === String(d.client))),
          douteux.length + ' lecture(s) douteuse(s) dans le lot');
}).catch(e => {
  verifie('le classeur se relit', false, e.message);
}).then(() => {
  console.log(String.fromCharCode(10) + reussis + ' verifications passees, '
              + echecs + ' en echec.');
  process.exit(echecs ? 1 : 0);
});
