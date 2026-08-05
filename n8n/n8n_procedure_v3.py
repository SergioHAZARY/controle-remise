# -*- coding: utf-8 -*-
"""
WORKFLOW "AFM - Procedure de correction (etapes 1 a 6)" - version 3

Mission : la colonne F "Montant endosse" est le chiffre exact ; la colonne E
"Montant Saisie SUSI" doit lui etre alignee.

La version 2 bloquait les corrections au-dela de 5 EUR - un seuil arbitraire, qui
refusait a tort le cas AA 08-07 L42 (-24,19 EUR). La carte des fusions, relevee
sur le classeur, donne le vrai critere :

  E42:E44 et F42:F44 fusionnees sur les MEMES lignes  -> E := F est exact
  E7:E8   et F7:F8   idem                             -> E := F est exact
  lignes sans aucune fusion                           -> E := F est exact
  E NON fusionnee mais F17:F55 sur 39 lignes          -> E := F DETRUIRAIT E17

Le dernier cas (AA 06-07 L17 : E=46,88 pour 1 paiement, F=2687,65 pour tout un
bloc) n'est pas un ecart : la colonne G y compare une ligne a un total de bloc.
La vraie comparaison est SOMME(E17:E55) contre F17, et le journal la donne.

Donc : on corrige des que E et F couvrent les memes lignes, quel que soit le
montant ; on s'abstient et on explique quand F couvre plus de lignes que E.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
GSHEET = '1fywWRJK9c9Gj5X0UfFKd5EVIwrbRE-7NSezmF90q3E0'
DOSSIER = '1uQ2FbmozWe9zRA4ABXIm49SIhgG4V-IQ'
SORTIE = '1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA'
SIMULATION = False         # False = on produit reellement le resultat corrige
# Le suivi est desormais lu SEULEMENT. La correction (E := F) est produite dans
# l'onglet 'Corrections' du classeur de SORTIE, jamais ecrite dans le classeur source.

CRED_DRIVE = {'googleDriveOAuth2Api': {'id': 'ATsSwKqCTCsvXnGa', 'name': 'Google Drive account 10'}}
CRED_SHEET = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}
REP = {'response': {'response': {'fullResponse': True, 'neverError': True}}, 'timeout': 300000}


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            return json.load(r) if r.length != 0 else {}
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:1500]); raise


def http(nom, pos, url, cred, method='GET', body=None, once=False):
    p = {'url': url, 'method': method, 'authentication': 'predefinedCredentialType',
         'nodeCredentialType': list(cred.keys())[0], 'options': dict(REP)}
    if body:
        p.update({'sendBody': True, 'specifyBody': 'json', 'jsonBody': body})
    n = {'name': nom, 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2, 'position': pos,
         'parameters': p, 'credentials': cred}
    if once:
        n['executeOnce'] = True
    return n


def code(nom, pos, js, once=False):
    n = {'name': nom, 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': pos,
         'parameters': {'jsCode': js}}
    if once:
        n['executeOnce'] = True
    return n


JS_PLAGES = r"""// Perimetre : uniquement les onglets 'AA ...'. Les 'OUT ...' sont au partenaire.
const b = (r => r.body || r)($input.first().json);
if (b.error) throw new Error('Lecture du classeur impossible : ' + b.error.message);
const onglets = (b.sheets || []).map(s => s.properties.title).filter(t => /^AA /.test(t));
if (!onglets.length) throw new Error("Aucun onglet 'AA ...' dans le classeur.");
const ranges = onglets.map(t => 'ranges=' + encodeURIComponent("'" + t + "'!A1:L2000")).join('&');
return [{ json: { onglets, nb_onglets: onglets.length, ranges } }];"""

JS_ETAPE12 = r"""// ETAPE 1 : reperer les lignes ou la colonne E (montant saisi) ne colle pas a la
//           colonne F (montant endosse, le chiffre exact).
// ETAPE 2 : lire la reference du bon de commande en colonne A.
//
// Tout repose sur les CELLULES FUSIONNEES. Sur ce classeur, un lot occupe souvent
// plusieurs lignes avec E, F et G fusionnees dessus : la valeur ne vit alors que
// dans la cellule du haut, et la colonne G compare des etendues, pas des lignes.
const vals = (r => r.body || r)($input.first().json);
const mrg = (r => r.body || r)($('Lire les fusions').first().json);
if (vals.error) throw new Error('batchGet a echoue : ' + vals.error.message);
if (mrg.error) throw new Error('lecture des fusions : ' + mrg.error.message);

const A = 0, C = 2, D = 3, E = 4, F = 5, G = 6, H = 7, I = 8;
const eur = v => Math.round((Number(v) || 0) * 100) / 100;
const num = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : eur(v);

// carte des fusions, restreinte aux colonnes utiles : "onglet|colonne|ligne" -> etendue
const fus = {};
for (const s of (mrg.sheets || [])) {
  const t = s.properties.title;
  if (!/^AA /.test(t)) continue;
  for (const m of (s.merges || [])) {
    if (m.startColumnIndex > I || m.endColumnIndex <= E) continue;
    for (let c = Math.max(m.startColumnIndex, E); c < Math.min(m.endColumnIndex, I + 1); c++) {
      for (let r = m.startRowIndex; r < m.endRowIndex; r++) {
        fus[t + '|' + c + '|' + (r + 1)] = { haut: m.startRowIndex + 1, bas: m.endRowIndex };
      }
    }
  }
}

const out = [];
for (const vr of (vals.valueRanges || [])) {
  const onglet = (vr.range.match(/^'?(.*?)'?!/) || [])[1];
  const rows = vr.values || [];
  const cell = (ligne, col) => ((rows[ligne - 1] || [])[col]);
  const etendue = (col, ligne) => fus[onglet + '|' + col + '|' + ligne] || { haut: ligne, bas: ligne };
  // une cellule fusionnee ne porte sa valeur qu'en haut de son etendue
  const valeur = (col, ligne) => num(cell(etendue(col, ligne).haut, col));

  for (let r = 1; r <= rows.length; r++) {
    const ref = String(cell(r, A) ?? '').trim();
    if (!ref || !/FID|PAIEMENTS/i.test(ref)) continue;

    const gE = etendue(G, r);
    if (gE.haut !== r) continue;                 // etendue deja examinee depuis sa ligne du haut
    const g = valeur(G, r);
    if (g === null || Math.abs(g) < 0.005) continue;   // colonne G a zero : ligne saine

    const eE = etendue(E, r), fE = etendue(F, r);
    const e = valeur(E, r), f = valeur(F, r);
    if (e === null || f === null) continue;      // ligne de continuation sans montant

    // E et F couvrent-ils les memes lignes ?
    const alignes = (eE.haut === fE.haut && eE.bas === fE.bas);

    // Quand F couvre plusieurs lignes de E, le verdict porte sur le BLOC entier :
    // une seule ligne de journal, depuis le haut de l'etendue de F. Sinon les 39
    // lignes du bloc AA 06-07 L17:L55 produiraient 39 fois le meme constat.
    if (!alignes && r !== fE.haut) continue;

    // somme des E sur l'etendue de F (chaque fusion comptee une seule fois)
    let sommeE = 0; const vus = {};
    for (let k = fE.haut; k <= fE.bas; k++) {
      const s = etendue(E, k);
      if (vus[s.haut]) continue;
      vus[s.haut] = 1;
      sommeE += valeur(E, k) || 0;
    }
    sommeE = eur(sommeE);

    out.push({
      onglet, ligne: r, reference: ref,
      no_lot: String(cell(r, C) ?? '').trim(),
      no_paiement: String(cell(r, D) ?? '').trim(),
      codes: (() => { const t = []; for (let k = fE.haut; k <= fE.bas; k++) {
        const v = String(cell(k, D) ?? '').trim(); if (v) t.push(v); } return t; })(),
      E: e, F: f, G: g,
      cellule_E: 'E' + eE.haut,
      etendue_E: eE.haut + '-' + eE.bas, etendue_F: fE.haut + '-' + fE.bas,
      alignes, somme_E_sur_F: sommeE, ecart_reel: eur(sommeE - f),
      E_apres: f,                                 // la colonne F est le chiffre exact
      remise: String(cell(etendue(H, r).haut, H) ?? '').trim(),
    });
  }
}
if (!out.length) {
  return [{ json: { aucune_anomalie: true,
    message: 'Etape 1 : colonne G a zero sur tous les onglets AA. Rien a corriger.' } }];
}
return out.map(o => ({ json: o }));"""

JS_INDEX_SUSI = r"""// ETAPE 3 : indexer le detail client des exports SUSI, par code de lot.
const rows = $input.all().map(i => {
  const v = Object.values(i.json);
  const r = (v.length === 1 && Array.isArray(v[0])) ? v[0] : v;
  return r.map(x => x == null ? '' : x);
});
const num = v => {
  const n = parseFloat(String(v).replace(/[^\d.,-]/g, '')
              .replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
};
const parLot = {};
let map = null;
for (const r of rows) {
  const s = r.map(v => String(v).trim());
  if (s.includes('Lot') && s.some(x => x.startsWith('Montant paiement'))) {
    const col = n => s.findIndex(x => x === n || x.startsWith(n));
    map = { lot: col('Lot'), pai: col('Montant paiement'), ann: col('Montant annulation'),
            crm: col('N° Client'), nom: col('Nom client') };
    continue;
  }
  if (!map) continue;
  const lot = String(r[map.lot] ?? '').trim();
  if (!/^P\d+/.test(lot)) continue;
  const pai = num(r[map.pai]), ann = map.ann >= 0 ? num(r[map.ann]) : 0;
  const g = parLot[lot] = parLot[lot] || { lot, net: 0, nb: 0 };
  g.net += pai - ann; g.nb += 1;
}
for (const g of Object.values(parLot)) g.net = Math.round(g.net * 100) / 100;
return [{ json: { par_lot: parLot } }];"""

JS_ETAPE5 = r"""// ETAPE 3 (verification du dossier) + ETAPE 5 (explication) + preparation 4 et 6.
const anomalies = $('Etape 1+2 - Ecarts et reference').all()
  .map(i => i.json).filter(a => !a.aucune_anomalie);
if (!anomalies.length) return [{ json: { aucune_anomalie: true } }];

const fichiers = $('Etape 3 - Fichiers du dossier BDC').all().map(i => i.json.name || '');
const susi = $('Etape 3b - Detail SUSI par lot').first().json.par_lot || {};
const eur = v => Math.round((Number(v) || 0) * 100) / 100;
const n2 = v => (v === null || v === undefined || v === '') ? '' : Number(v).toFixed(2);

const out = [];
for (const a of anomalies) {
  // --- ETAPE 3 : la reference est-elle dans le dossier Drive ?
  const t = fichiers.filter(f => f.includes(a.reference));
  const bdc = t.filter(f => /\.pdf$/i.test(f));
  const exp = t.filter(f => /\.xls/i.test(f));

  const codes = a.codes.filter(c => susi[c]);
  const susiNet = codes.length ? eur(codes.reduce((s, c) => s + susi[c].net, 0)) : null;
  const nbPai = codes.reduce((s, c) => s + susi[c].nb, 0);

  let probleme, cause, resolution, reste = '';

  if (!a.alignes) {
    // F couvre plus de lignes que E : la colonne G compare une ligne a un total de bloc
    probleme = 'La colonne G affiche ' + n2(a.G) + ' EUR, mais la colonne F est fusionnee sur '
             + 'les lignes ' + a.etendue_F + ' alors que la colonne E ne couvre que la ligne '
             + a.etendue_E + '.';
    cause = 'Ce n est pas un ecart de saisie : la colonne G compare une seule ligne de E ('
          + n2(a.E) + ' EUR) au montant endosse de tout le bloc (' + n2(a.F) + ' EUR). '
          + 'La vraie comparaison est la somme des E du bloc, soit ' + n2(a.somme_E_sur_F)
          + ' EUR contre ' + n2(a.F) + ' EUR'
          + (Math.abs(a.ecart_reel) < 0.005
              ? ', et elle est equilibree.'
              : ', soit un ecart reel de ' + n2(a.ecart_reel) + ' EUR.');
    resolution = 'Colonne E NON modifiee : y ecrire ' + n2(a.F) + ' EUR ecraserait le montant '
               + 'de la ligne (' + n2(a.E) + ' EUR) et fausserait le bloc.';
    reste = Math.abs(a.ecart_reel) < 0.005
      ? 'Rien a corriger : le bloc est equilibre. La colonne G est trompeuse ici.'
      : 'Repartir l ecart de ' + n2(a.ecart_reel) + ' EUR sur les lignes du bloc '
        + a.etendue_F + ', avec l operatrice.';
  } else {
    probleme = 'La colonne E indique ' + n2(a.E) + ' EUR alors que le montant endosse (colonne F) '
             + 'est de ' + n2(a.F) + ' EUR, soit un ecart de ' + n2(a.G) + ' EUR.';
    if (susiNet !== null && Math.abs(susiNet - a.F) < 0.005) {
      cause = 'La saisie SUSI reelle (' + n2(susiNet) + ' EUR sur ' + nbPai + ' paiements) egale '
            + 'le montant endosse : l erreur etait un mauvais report en colonne E.';
    } else if (susiNet !== null && Math.abs(susiNet - a.E) < 0.005) {
      cause = 'La colonne E correspond a la saisie SUSI (' + n2(susiNet) + ' EUR) : l ecart vient '
            + 'de l endossement, pas du report.';
      reste = 'Verifier le bordereau de remise ' + (a.remise || '?') + ' et la saisie SUSI.';
    } else if (susiNet !== null) {
      cause = 'Les trois sources divergent : colonne E ' + n2(a.E) + ' EUR, colonne F '
            + n2(a.F) + ' EUR, saisie SUSI ' + n2(susiNet) + ' EUR sur ' + nbPai + ' paiements.';
      reste = 'Verifier la saisie SUSI : elle vaut ' + n2(susiNet) + ' EUR.';
    } else {
      cause = 'Aucun export SUSI pour cette reference dans le dossier Drive'
            + (bdc.length ? '' : ' (le PDF du bon de commande est egalement absent)')
            + ' : la cause n a pas pu etre etablie automatiquement.';
      reste = 'Deposer le bon de commande et l export SUSI dans le dossier Drive pour que '
            + 'la cause soit etablie au prochain passage.';
    }
    resolution = 'Colonne E (' + a.cellule_E + ') alignee sur la colonne F : ' + n2(a.E)
               + ' -> ' + n2(a.F) + ' EUR. La coherence (colonne G) revient a zero.'
               + (a.etendue_E !== a.etendue_F.split('-')[0] + '-' + a.etendue_F.split('-')[1]
                  ? '' : (a.etendue_E.indexOf('-') > 0 && a.etendue_E.split('-')[0] !== a.etendue_E.split('-')[1]
                          ? ' Cellule fusionnee sur les lignes ' + a.etendue_E + '.' : ''));
  }

  out.push({ json: {
    onglet: a.onglet, ligne: a.ligne, cellule_E: a.cellule_E, reference: a.reference,
    no_paiement: a.no_paiement, remise: a.remise,
    E_avant: a.E, F: a.F, G: a.G, E_apres: a.E_apres,
    alignes: a.alignes, etendue_E: a.etendue_E, etendue_F: a.etendue_F,
    somme_E_sur_F: a.somme_E_sur_F, ecart_reel: a.ecart_reel,
    susi_net: susiNet, nb_paiements: nbPai,
    bdc_trouve: bdc, exports_susi: exp,
    corrigible: a.alignes, probleme, cause, resolution, reste,
  }});
}
return out;"""

JS_BATCH = r"""// ETAPE 4 : produire le RESULTAT CORRIGE - la colonne E alignee sur la colonne F.
// Le classeur de suivi n'est PAS modifie : il est lu, jamais ecrit. Le resultat
// part dans l'onglet 'Corrections' du classeur de sortie, ou il est relisible,
// verifiable et reportable par l'agent.
const items = $input.all().map(i => i.json).filter(x => !x.aucune_anomalie);
const jour = new Date().toISOString().slice(0, 10);
const n2 = v => (v === null || v === undefined || v === '') ? '' : Number(v).toFixed(2);

const entetes = ['Date du controle', 'Onglet suivi', 'Ligne', 'Cellule',
  'Reference bon de commande', 'N Paiement',
  'E - Montant Saisie SUSI (faux)', 'F - Montant endosse (vrai)',
  'E CORRIGE (= F)', 'Ecart corrige (EUR)', 'Statut',
  'Comment le probleme a ete resolu', 'Controle E = F'];

const lignes = [];
for (const x of items) {
  const applicable = x.corrigible;
  lignes.push([
    jour, x.onglet, x.ligne, x.cellule_E, x.reference, x.no_paiement,
    n2(x.E_avant), n2(x.F),
    applicable ? n2(x.F) : '',
    applicable ? n2((Number(x.F) || 0) - (Number(x.E_avant) || 0)) : '',
    applicable ? 'CORRIGE' : 'NON APPLICABLE - structure particuliere',
    applicable ? x.resolution
               : x.cause + ' ' + x.resolution,
    applicable ? 'OK' : '-',
  ]);
}
// les corrections d'abord, les cas particuliers ensuite
lignes.sort((a, b) => String(a[10]).localeCompare(String(b[10])) || String(a[1]).localeCompare(String(b[1])));

return [{ json: {
  valueInputOption: 'RAW',
  data: [{ range: 'Corrections!A1', values: [entetes].concat(lignes) }],
  nb_corrections: lignes.filter(l => l[10] === 'CORRIGE').length,
  nb_lignes: lignes.length,
} }];"""

JS_JOURNAL = r"""// Le classeur de SORTIE : un probleme par ligne, avec sa cause, la solution
// appliquee et ce qui reste a faire.
const simulation = $('Parametres').first().json.mode_simulation === true;
const items = $('Etape 5 - Expliquer et preparer').all()
  .map(i => i.json).filter(x => !x.aucune_anomalie);
const jour = new Date().toISOString().slice(0, 10);
const n2 = v => (v === null || v === undefined || v === '') ? '' : Number(v).toFixed(2);

// Un bloc dont F est fusionnee mais dont la somme des E tombe juste n'est PAS un
// probleme : ne pas le re-journaliser a chaque passage.
const aJournaliser = items.filter(x => x.corrigible || Math.abs(x.ecart_reel) >= 0.005);

// Le journal est un HISTORIQUE : il s'accumule. Sans garde-fou, la meme anomalie
// y reviendrait a chaque passage, puisqu'on ne corrige plus le suivi.
const dejaLa = new Set();
const lu = (r => r.body || r)($('Journal - Lire l existant').first().json);
for (const r of (lu.values || []).slice(1)) {
  dejaLa.add([r[1], r[2], r[10], r[11]].join('|'));
}
const nouvelles = aJournaliser.filter(
  x => !dejaLa.has([x.onglet, x.ligne, n2(x.E_avant), n2(x.F)].join('|')));

const values = nouvelles.map(x => [
  jour, x.onglet, x.ligne, x.reference, x.no_paiement,
  x.corrigible ? 'CORRECTION PROPOSEE' : 'STRUCTURE PARTICULIERE',
  x.corrigible ? 'Ecart entre la colonne E (saisi) et la colonne F (endosse)'
               : 'Colonne F fusionnee sur plus de lignes que la colonne E',
  '', '', n2(x.susi_net), n2(x.E_avant), n2(x.F), n2(x.G),
  x.probleme, x.cause,
  x.corrigible
    ? x.resolution + ' Valeur corrigee portee dans l onglet Corrections du classeur de sortie.'
    : x.resolution,
  x.reste, 'AFM - Procedure de correction (etapes 1 a 6)',
]);
return [{ json: { values, nb: values.length } }];"""

JS_RAPPORT = ('const SORTIE_ID = "%s";' % SORTIE) + r"""
const ajout = $input.first().json, A = ajout.body || ajout;
const maj = $('Etape 4 - Ecrire le resultat corrige').first().json, M = maj.body || maj;
const items = $('Etape 5 - Expliquer et preparer').all()
  .map(i => i.json).filter(x => !x.aucune_anomalie);
const corr = items.filter(x => x.corrigible);
const part = items.filter(x => !x.corrigible);
const vue = x => ({ onglet: x.onglet, ligne: x.ligne, cellule: x.cellule_E,
  reference: x.reference, E_avant: x.E_avant, E_apres: x.E_apres, F: x.F, G: x.G,
  etendue_E: x.etendue_E, etendue_F: x.etendue_F,
  somme_E_sur_F: x.somme_E_sur_F, ecart_reel: x.ecart_reel,
  saisie_susi: x.susi_net, bdc: x.bdc_trouve.length ? 'trouve' : 'absent' });

return [{ json: {
  execute_le: new Date().toISOString(),
  MODE: $('Parametres').first().json.mode_simulation === true
        ? 'SIMULATION'
        : 'LECTURE SEULE du suivi - resultat corrige produit dans le classeur de sortie',
  onglets_AA_lus: $('Etape 0 - Plages des onglets AA').first().json.nb_onglets,
  lignes_en_ecart: items.length,
  corrigibles: corr.length,
  structure_particuliere: part.length,
  lignes_resultat_ecrites: M.totalUpdatedRows ?? 0,
  ecriture_status: maj.statusCode ?? '?',
  onglet_corrections: 'https://docs.google.com/spreadsheets/d/' + SORTIE_ID + '#gid=Corrections',
  ecriture_erreur: M.error ? M.error.message : null,
  journal_lignes: (A.updates && A.updates.updatedRows) || 0,
  journal_erreur: A.error ? A.error.message : null,
  journal_url: 'https://docs.google.com/spreadsheets/d/' + SORTIE_ID,
  detail_corrigees: corr.map(vue),
  detail_structure: part.map(vue),
} }];"""

nodes = [
    {'name': 'Tous les jours a 8h', 'type': 'n8n-nodes-base.scheduleTrigger', 'typeVersion': 1.2,
     'position': [-1200, 200],
     'parameters': {'rule': {'interval': [{'field': 'cronExpression', 'expression': '0 8 * * 1-5'}]}}},
    {'name': 'Lancement manuel', 'type': 'n8n-nodes-base.manualTrigger', 'typeVersion': 1,
     'position': [-1200, 400], 'parameters': {}},

    {'name': 'Parametres', 'type': 'n8n-nodes-base.set', 'typeVersion': 3.4, 'position': [-980, 300],
     'parameters': {'assignments': {'assignments': [
         {'id': 'p1', 'name': 'id_sheet', 'type': 'string', 'value': GSHEET},
         {'id': 'p2', 'name': 'dossier_bdc', 'type': 'string', 'value': DOSSIER},
         {'id': 'p3', 'name': 'mode_simulation', 'type': 'boolean', 'value': SIMULATION},
     ]}, 'options': {}}},

    http('Lister les onglets', [-760, 300],
         '=https://sheets.googleapis.com/v4/spreadsheets/{{ $json.id_sheet }}'
         '?fields=sheets.properties(title)', CRED_SHEET),
    code('Etape 0 - Plages des onglets AA', [-540, 300], JS_PLAGES),
    http('Lire les fusions', [-320, 300],
         "=https://sheets.googleapis.com/v4/spreadsheets/"
         "{{ $('Parametres').first().json.id_sheet }}"
         "?fields=sheets(properties.title,merges)", CRED_SHEET, once=True),
    http('Lire les onglets AA', [-100, 300],
         "=https://sheets.googleapis.com/v4/spreadsheets/"
         "{{ $('Parametres').first().json.id_sheet }}/values:batchGet"
         "?valueRenderOption=UNFORMATTED_VALUE"
         "&{{ $('Etape 0 - Plages des onglets AA').first().json.ranges }}", CRED_SHEET, once=True),
    code('Etape 1+2 - Ecarts et reference', [120, 300], JS_ETAPE12),

    {'name': 'Etape 3 - Fichiers du dossier BDC', 'type': 'n8n-nodes-base.googleDrive',
     'typeVersion': 3, 'position': [340, 300], 'credentials': CRED_DRIVE, 'executeOnce': True,
     'parameters': {'resource': 'fileFolder', 'searchMethod': 'query',
                    'queryString': "={{ \"'\" + $('Parametres').first().json.dossier_bdc + \"' in parents and trashed = false\" }}",
                    'options': {}}},
    {'name': 'Filtrer les exports SUSI', 'type': 'n8n-nodes-base.filter', 'typeVersion': 2.2,
     'position': [560, 300], 'parameters': {'conditions': {'options': {
         'caseSensitive': False, 'version': 2, 'typeValidation': 'loose'}, 'combinator': 'and',
         'conditions': [{'id': 'c1', 'operator': {'type': 'string', 'operation': 'contains'},
                         'leftValue': '={{ $json.name }}', 'rightValue': 'SUSI'}]}, 'options': {}}},
    {'name': 'Telecharger les exports', 'type': 'n8n-nodes-base.googleDrive', 'typeVersion': 3,
     'position': [780, 300], 'credentials': CRED_DRIVE,
     'parameters': {'operation': 'download',
                    'fileId': {'__rl': True, 'value': '={{ $json.id }}', 'mode': 'id'},
                    'options': {}}},
    {'name': 'Lire les .xls', 'type': 'n8n-nodes-base.extractFromFile', 'typeVersion': 1,
     'position': [1000, 300],
     'parameters': {'operation': 'xls', 'options': {'headerRow': False, 'rawData': True}}},
    code('Etape 3b - Detail SUSI par lot', [1220, 300], JS_INDEX_SUSI),
    code('Etape 5 - Expliquer et preparer', [1440, 300], JS_ETAPE5),
    code('Etape 4 - Construire le resultat corrige', [1660, 300], JS_BATCH),
    http('Etape 4 - Creer l onglet Corrections si absent', [1880, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE + ':batchUpdate',
         CRED_SHEET, 'POST',
         '={{ JSON.stringify( { requests: [ { addSheet: { properties: { title: "Corrections" } } } ] } ) }}'),
    http('Etape 4 - Vider l onglet Corrections', [2100, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE
         + '/values/Corrections!A1:Z2000:clear', CRED_SHEET, 'POST'),
    http('Etape 4 - Ecrire le resultat corrige', [2320, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE + '/values:batchUpdate',
         CRED_SHEET, 'POST',
         "={{ JSON.stringify({valueInputOption:'RAW',"
         " data:$('Etape 4 - Construire le resultat corrige').first().json.data}) }}"),
    http('Journal - Lire l existant', [2540, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE
         + '/values/Journal!A1:R2000', CRED_SHEET),
    code('Journal - Construire les lignes', [2760, 300], JS_JOURNAL),
    http('Journal - Ajouter au classeur de sortie', [2980, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE
         + '/values/Journal!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
         CRED_SHEET, 'POST', '={{ JSON.stringify({values: $json.values}) }}'),
    code('Rapport', [3200, 300], JS_RAPPORT),
]

seq = ['Parametres', 'Lister les onglets', 'Etape 0 - Plages des onglets AA', 'Lire les fusions',
       'Lire les onglets AA', 'Etape 1+2 - Ecarts et reference',
       'Etape 3 - Fichiers du dossier BDC', 'Filtrer les exports SUSI',
       'Telecharger les exports', 'Lire les .xls', 'Etape 3b - Detail SUSI par lot',
       'Etape 5 - Expliquer et preparer', 'Etape 4 - Construire le resultat corrige',
       'Etape 4 - Creer l onglet Corrections si absent',
       'Etape 4 - Vider l onglet Corrections', 'Etape 4 - Ecrire le resultat corrige',
       'Journal - Lire l existant', 'Journal - Construire les lignes',
       'Journal - Ajouter au classeur de sortie', 'Rapport']
conns = {seq[i]: {'main': [[{'node': seq[i + 1], 'type': 'main', 'index': 0}]]}
         for i in range(len(seq) - 1)}
for t in ['Tous les jours a 8h', 'Lancement manuel']:
    conns[t] = {'main': [[{'node': 'Parametres', 'type': 'main', 'index': 0}]]}

payload = {'name': 'AFM - Procedure de correction (etapes 1 a 6)', 'nodes': nodes,
           'connections': conns, 'settings': {'executionOrder': 'v1'}}

ex = [w for w in call('/workflows?limit=200')['data'] if w['name'] == payload['name']]
wid = ex[0]['id']
call('/workflows/%s/deactivate' % wid, 'POST')
call('/workflows/' + wid, 'PUT', payload)
call('/workflows/%s/activate' % wid, 'POST')
print('v3 en place :', wid, '| simulation =', SIMULATION)
