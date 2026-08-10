#!/usr/bin/env node
/* ====================================================================
   comparer_extractions.js — deux extractions du MEME PDF, cote a cote
   --------------------------------------------------------------------
   L'extracteur a ete accelere. La question n'est pas « est-ce plus rapide »
   — cela se chronometre — mais « lit-il toujours aussi bien ». Un reglage qui
   fait gagner du temps en retirant du raisonnement au modele ne se voit pas sur
   trois pages : il se voit sur un lot, et il se paie en euros.

   Cet outil ne juge pas sur impression. Il rejoue les DEUX extractions dans le
   moteur de controle, contre les MEMES exports SUSI, et compare ce qui compte :

     1. la couverture     — pages extraites, pages en echec, paires reconstituees
     2. les champs        — page par page, ce qui a change et ou
     3. la lecture des    — combien de sommes en toutes lettres sont lisibles,
        sommes en lettres   et combien retombent sur les chiffres du cheque
     4. le verdict        — conformes, corrections, a verifier, non saisis

   Le point 4 est celui qui se paie : une lecture degradee ne se traduit pas par
   une erreur visible, elle se traduit par des « a verifier » en plus — donc du
   travail humain — ou, bien pire, par une correction qu'on n'a pas vue.

   Usage :
     node site/comparer_extractions.js <avant.csv> <apres.csv> [dossier SUSI]

   Le dossier SUSI vaut « cp afm » par defaut. Sans lui, les points 1 a 3 sont
   quand meme rendus : ils ne demandent pas de verite terrain.
   ==================================================================== */

'use strict';

const fs = require('fs');
const path = require('path');
const AFM = require(path.join(__dirname, 'moteur.js'));

const racine = path.join(__dirname, '..');

/* ------------------------------------------------------------------ */

function lire(fichier) {
  if (!fs.existsSync(fichier)) {
    console.error('Fichier introuvable : ' + fichier);
    process.exit(2);
  }
  const csv = AFM.lireCSV(AFM.decoder(fs.readFileSync(fichier)));
  try {
    return { nom: path.basename(fichier), csv: csv, ex: AFM.lireExtraction(csv) };
  } catch (e) {
    console.error(path.basename(fichier) + ' : ' + e.message);
    process.exit(2);
  }
}

function chargerSusi(dossier) {
  if (!fs.existsSync(dossier)) return [];
  return fs.readdirSync(dossier)
    .filter(f => /\.xlsx?$/i.test(f) && !/^~\$/.test(f))
    .map(f => {
      const octets = new Uint8Array(fs.readFileSync(path.join(dossier, f)));
      return AFM.lireSUSI(AFM.lireXLS(octets), f);
    });
}

/* Une case de tableau, alignee. */
const col = (v, n) => String(v == null ? '' : v).padEnd(n).slice(0, n);
const num = (v, n) => String(v == null ? '' : v).padStart(n);

/** L'ecart entre deux nombres, avec son signe — « = » quand rien ne bouge. */
function delta(a, b) {
  if (a === b) return '   =';
  const d = b - a;
  return (d > 0 ? '+' : '') + d;
}

function titre(t) {
  console.log('\n' + t);
  console.log('-'.repeat(t.length));
}

/* ------------------------------------------------------------------ 1 */

function couverture(A, B) {
  titre('1. Couverture');
  const l = [
    ['pages lues', A.ex.pages.length, B.ex.pages.length],
    ['pages en echec', A.ex.erreurs.length, B.ex.erreurs.length],
    ['paires reconstituees', A.ex.paires.length, B.ex.paires.length]
  ];
  console.log(col('', 26) + num('avant', 8) + num('apres', 8) + num('ecart', 8));
  l.forEach(([t, a, b]) => {
    console.log(col(t, 26) + num(a, 8) + num(b, 8) + num(delta(a, b), 8));
  });
  if (A.ex.erreurs.length !== B.ex.erreurs.length) {
    const pA = A.ex.erreurs.map(p => p.page).join(', ');
    const pB = B.ex.erreurs.map(p => p.page).join(', ');
    console.log('  pages en echec avant : ' + (pA || 'aucune'));
    console.log('  pages en echec apres : ' + (pB || 'aucune'));
  }
}

/* ------------------------------------------------------------------ 2 */

/* Les champs sur lesquels repose le controle. Un changement ailleurs (adresse,
   telephone) ne coute rien ; un changement ici coute de l'argent. */
const CHAMPS = ['nomClient', 'numClient', 'noCommande', 'total',
  'montantBrut', 'montantCase', 'montantVerifie', 'concordance',
  'sommeLettres', 'noCheque', 'banque'];

function champs(A, B) {
  titre('2. Champs, page par page');
  const parPage = new Map();
  A.ex.pages.forEach(p => parPage.set(p.page, { a: p, b: null }));
  B.ex.pages.forEach(p => {
    const e = parPage.get(p.page) || { a: null, b: null };
    e.b = p; parPage.set(p.page, e);
  });

  const compte = {}, exemples = {};
  CHAMPS.forEach(c => { compte[c] = 0; exemples[c] = []; });
  let communes = 0;

  Array.from(parPage.keys()).sort((x, y) => x - y).forEach(n => {
    const { a, b } = parPage.get(n);
    if (!a || !b) return;
    communes++;
    CHAMPS.forEach(c => {
      const va = a[c] == null ? '' : String(a[c]);
      const vb = b[c] == null ? '' : String(b[c]);
      if (va === vb) return;
      compte[c]++;
      if (exemples[c].length < 3) {
        exemples[c].push('p' + n + ' : « ' + va.slice(0, 38) + ' » -> « '
          + vb.slice(0, 38) + ' »');
      }
    });
  });

  console.log(communes + ' page(s) presentes dans les deux extractions.\n');
  const bouges = CHAMPS.filter(c => compte[c] > 0);
  if (!bouges.length) {
    console.log('  Aucun champ de controle ne change. Les deux extractions sont');
    console.log('  identiques la ou cela compte.');
    return;
  }
  bouges.forEach(c => {
    const pc = communes ? (100 * compte[c] / communes).toFixed(1) : '0';
    console.log(col(c, 20) + num(compte[c], 5) + ' page(s)  ' + num(pc + ' %', 8));
    exemples[c].forEach(e => console.log('      ' + e));
  });
}

/* ------------------------------------------------------------------ 3 */

/** La lecture des sommes en toutes lettres, mesuree par NOTRE lecteur. C'est
 *  l'endroit ou une IA privee de reflexion se degrade en premier : l'ecriture
 *  cursive est ce qu'elle a de plus dur a rendre. */
function lettres(nom, ex) {
  let avec = 0, nettes = 0, collent = 0;
  ex.paires.forEach(p => {
    const brut = p.cheque ? p.cheque.sommeLettres : '';
    if (!brut) return;
    avec++;
    const lu = AFM.montantEnLettres(brut);
    if (lu.ok && lu.centimesLus && lu.confiance === 'haute') nettes++;
    const ref = p.montantCheque != null ? p.montantCheque : p.totalBDC;
    if (lu.ok && ref != null && AFM.memeMontant(lu.valeur, ref)) collent++;
  });
  return { avec: avec, nettes: nettes, collent: collent };
}

function sommes(A, B) {
  titre('3. Lecture des sommes en toutes lettres');
  const a = lettres(A.nom, A.ex), b = lettres(B.nom, B.ex);
  const mesure = { a: a, b: b };
  console.log(col('', 34) + num('avant', 8) + num('apres', 8) + num('ecart', 8));
  [['chèques avec une somme lue', a.avec, b.avec],
   ['dont lisibles sans ambiguite', a.nettes, b.nettes],
   ['dont retombant sur les chiffres', a.collent, b.collent]
  ].forEach(([t, x, y]) => {
    console.log(col(t, 34) + num(x, 8) + num(y, 8) + num(delta(x, y), 8));
  });
  const pc = (n, d) => d ? (100 * n / d).toFixed(1) + ' %' : '—';
  console.log(col('taux de lecture nette', 34)
    + num(pc(a.nettes, a.avec), 8) + num(pc(b.nettes, b.avec), 8));
  if (b.nettes < a.nettes) {
    console.log('\n  ATTENTION : ' + (a.nettes - b.nettes) + ' somme(s) en lettres');
    console.log('  ne sont plus lues nettement. C\'est le signe qu\'on cherche.');
  }
  if (b.collent < a.collent) {
    console.log('\n  ATTENTION : ' + (a.collent - b.collent) + ' somme(s) en lettres');
    console.log('  ne retombent plus sur les chiffres du chèque. C\'est le signal le');
    console.log('  plus sûr d\'une lecture degradee : le texte reste plausible, mais');
    console.log('  il ne dit plus le bon montant.');
  }
  return mesure;
}

/* ------------------------------------------------------------------ 4 */

function verdicts(A, B, susi) {
  titre('4. Verdict du controle, contre les memes exports SUSI');
  if (!susi.length) {
    console.log('  Aucun export SUSI charge : point non evalue.');
    return;
  }
  const rA = AFM.controler(A.ex, susi), rB = AFM.controler(B.ex, susi);
  const bA = rA.bilan, bB = rB.bilan;

  console.log(col('', 30) + num('avant', 8) + num('apres', 8) + num('ecart', 8));
  [['conformes', bA.conformes, bB.conformes],
   ['corrections proposees', bA.corrections, bB.corrections],
   ['a verifier', bA.aVerifier, bB.aVerifier],
   ['a arbitrer', bA.aArbitrer, bB.aArbitrer],
   ['clients non saisis', bA.nonSaisis, bB.nonSaisis],
   ['cheques sans montant lisible', bA.chequesIllisibles, bB.chequesIllisibles]
  ].forEach(([t, x, y]) => {
    console.log(col(t, 30) + num(x, 8) + num(y, 8) + num(delta(x, y), 8));
  });
  console.log(col('montant corrige (EUR)', 30)
    + num(AFM.eur(bA.montantCorrige), 8) + num(AFM.eur(bB.montantCorrige), 8));

  /* Le point qui se paie : une correction qui apparait ou disparait d'une
     extraction a l'autre porte sur de l'argent reel. On la nomme. */
  const cle = c => (c.numClient || c.client || '') + '|' + (c.pageCheque || '');
  const mapA = new Map(), mapB = new Map();
  rA.constats.filter(c => c.gravite === 'CORRECTION').forEach(c => mapA.set(cle(c), c));
  rB.constats.filter(c => c.gravite === 'CORRECTION').forEach(c => mapB.set(cle(c), c));

  const perdues = [...mapA.keys()].filter(k => !mapB.has(k));
  const nouvelles = [...mapB.keys()].filter(k => !mapA.has(k));
  const changees = [...mapA.keys()].filter(k => mapB.has(k)
    && AFM.cts(mapA.get(k).correction) !== AFM.cts(mapB.get(k).correction));

  if (!perdues.length && !nouvelles.length && !changees.length) {
    console.log('\n  Les memes corrections, pour les memes montants.');
  } else {
    console.log('');
    perdues.forEach(k => {
      const c = mapA.get(k);
      console.log('  DISPARUE   ' + c.client + ' — ' + AFM.eur(c.correction)
        + ' EUR (page ' + c.pageCheque + ')');
    });
    nouvelles.forEach(k => {
      const c = mapB.get(k);
      console.log('  NOUVELLE   ' + c.client + ' — ' + AFM.eur(c.correction)
        + ' EUR (page ' + c.pageCheque + ')');
    });
    changees.forEach(k => {
      console.log('  CHANGEE    ' + mapA.get(k).client + ' — '
        + AFM.eur(mapA.get(k).correction) + ' -> '
        + AFM.eur(mapB.get(k).correction) + ' EUR');
    });
  }
  return { bA: bA, bB: bB, perdues: perdues.length,
           nouvelles: nouvelles.length, changees: changees.length };
}

/* ------------------------------------------------------------------ */

function main() {
  const args = process.argv.slice(2).filter(a => a !== '--');
  if (args.length < 2) {
    console.log('Usage : node site/comparer_extractions.js <avant.csv> <apres.csv>'
      + ' [dossier SUSI]');
    console.log('\nExemple :');
    console.log('  node site/comparer_extractions.js "result pdf/PDF 50CH15.csv" \\');
    console.log('       "nouvelle-extraction.csv"');
    process.exit(1);
  }
  const A = lire(args[0]), B = lire(args[1]);
  const dossier = args[2] || path.join(racine, 'cp afm');
  const susi = chargerSusi(dossier);

  console.log('avant : ' + A.nom);
  console.log('apres : ' + B.nom);
  console.log('SUSI  : ' + (susi.length
    ? susi.length + ' fichier(s) depuis ' + dossier
    : 'aucun (points 1 a 3 seulement)'));

  couverture(A, B);
  champs(A, B);
  const s = sommes(A, B);
  const v = verdicts(A, B, susi);

  /* La conclusion LIT ce qui vient d'etre mesure. Elle ne rejuge rien de son
     cote : une premiere version recalculait ses propres criteres, en oubliait
     deux, et concluait « aucune regression » sous un tableau qui en montrait
     huit. Un rapport qui se contredit est pire qu'une absence de rapport. */
  titre('Conclusion');
  const regressions = [];
  const perte = (a, b, quoi) => { if (b < a) regressions.push((a - b) + ' ' + quoi); };
  const hausse = (a, b, quoi) => { if (b > a) regressions.push((b - a) + ' ' + quoi); };

  perte(s.a.nettes, s.b.nettes, 'somme(s) en lettres moins bien lues');
  perte(s.a.collent, s.b.collent, 'somme(s) en lettres ne retombant plus sur les chiffres');
  hausse(A.ex.erreurs.length, B.ex.erreurs.length, 'page(s) en echec en plus');
  perte(A.ex.paires.length, B.ex.paires.length, 'paire(s) perdue(s)');
  if (v) {
    perte(v.bA.conformes, v.bB.conformes, 'ligne(s) conforme(s) en moins');
    hausse(v.bA.aVerifier, v.bB.aVerifier, 'ligne(s) « a verifier » en plus (du travail humain)');
    hausse(v.bA.aArbitrer, v.bB.aArbitrer, 'ligne(s) « a arbitrer » en plus');
    hausse(v.bA.chequesIllisibles, v.bB.chequesIllisibles, 'cheque(s) sans montant lisible en plus');
    if (v.perdues) regressions.push(v.perdues + ' correction(s) DISPARUE(S) — de l\'argent qu\'on ne rend plus');
    if (v.changees) regressions.push(v.changees + ' correction(s) dont le MONTANT a change');
  }

  if (!regressions.length) {
    console.log('Aucune regression mesuree. L\'acceleration ne coute rien ici.');
    console.log('Reserve : ce verdict porte sur CE lot. Le repasser sur un autre');
    console.log('lot avant de conclure pour de bon.');
  } else {
    console.log('REGRESSION mesuree :');
    regressions.forEach(r => console.log('  - ' + r));
    console.log('\nL\'acceleration se paie. Regarder ci-dessus ou, avant de la garder.');
  }
  process.exit(regressions.length ? 1 : 0);
}

main();
