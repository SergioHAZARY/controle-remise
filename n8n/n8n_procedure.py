# -*- coding: utf-8 -*-
"""
WORKFLOW "AFM - Procedure de correction (etapes 1 a 6)"

Suit a la lettre la procedure metier :
  Etape 1 : reperer les lignes ou colonne E (Montant Saisie SUSI, faux)
            differe de la colonne F (Montant endosse, vrai) - sur tous les onglets AA
  Etape 2 : lire la reference du bon de commande en colonne A
  Etape 3 : retrouver cette reference dans le dossier Drive (PDF + exports SUSI)
  Etape 4 : corriger E pour qu'il egale F
  Etape 5 : expliquer comment l'ecart a ete resolu
  Etape 6 : consigner l'explication en colonne I (Commentaire AA)

La colonne J (Retour OUT) n'est jamais touchee. Les onglets OUT ne sont pas lus.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
GSHEET = '1fywWRJK9c9Gj5X0UfFKd5EVIwrbRE-7NSezmF90q3E0'
DOSSIER = '1uQ2FbmozWe9zRA4ABXIm49SIhgG4V-IQ'

CRED_DRIVE = {'googleDriveOAuth2Api': {'id': 'ATsSwKqCTCsvXnGa', 'name': 'Google Drive account 10'}}
CRED_SHEET = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}
REP = {'response': {'response': {'fullResponse': True, 'neverError': True}}, 'timeout': 300000}


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r) if r.length != 0 else {}
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:1500]); raise


def http(nom, pos, url, cred, method='GET', body=None, once=False):
    p = {'url': url, 'method': method,
         'authentication': 'predefinedCredentialType',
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


# --------------------------------------------------------------------------- #
JS_PLAGES = r"""// On ne lit QUE les onglets 'AA ...'. Les onglets 'OUT ...' appartiennent au
// partenaire et sortent du perimetre.
const r = $input.first().json;
const b = r.body || r;
if (b.error) throw new Error('Lecture du classeur impossible : ' + b.error.message);

const onglets = (b.sheets || []).map(s => s.properties.title).filter(t => /^AA /.test(t));
if (!onglets.length) throw new Error("Aucun onglet 'AA ...' trouve dans le classeur.");

// batchGet : une plage par onglet, colonnes A a L
const ranges = onglets.map(t => 'ranges=' + encodeURIComponent("'" + t + "'!A1:L2000")).join('&');
return [{ json: { onglets, nb_onglets: onglets.length, ranges } }];"""

JS_ETAPE12 = r"""// ETAPE 1 : reperer E (Montant Saisie SUSI, faux) != F (Montant endosse, vrai)
// ETAPE 2 : lire la reference du bon de commande en colonne A
//
// Sur les lots scindes, E/F/G sont fusionnees sur les deux lignes du lot : la
// valeur vit sur une seule ligne, c'est celle-la qu'il faudra corriger.
const r = $input.first().json;
const b = r.body || r;
if (b.error) throw new Error('batchGet a echoue : ' + b.error.message);

const COL = { A: 0, B: 1, C: 2, D: 3, E: 4, F: 5, G: 6, H: 7, I: 8, J: 9, K: 10 };
const eur = v => Math.round((Number(v) || 0) * 100) / 100;
const estNombre = v => v !== '' && v !== null && v !== undefined && !isNaN(Number(v));

const anomalies = [];
for (const vr of (b.valueRanges || [])) {
  // "'AA 09-07'!A1:L2000" -> "AA 09-07"
  const onglet = (vr.range.match(/^'?(.*?)'?!/) || [])[1];
  const rows = vr.values || [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const ligne = i + 1;                                  // numero de ligne reel dans l'onglet
    const ref = String(row[COL.A] ?? '').trim();
    if (!ref || !/FID|PAIEMENTS/i.test(ref)) continue;     // en-tetes, totaux, lignes vides

    if (!estNombre(row[COL.E]) || !estNombre(row[COL.F])) continue;  // ligne de continuation
    const E = eur(row[COL.E]), F = eur(row[COL.F]);
    const ecart = eur(E - F);
    if (Math.abs(ecart) < 0.005) continue;                 // E = F : rien a faire

    anomalies.push({
      onglet, ligne, reference: ref,
      no_lot: String(row[COL.C] ?? '').trim(),
      no_paiement: String(row[COL.D] ?? '').trim(),
      E, F, ecart,
      remise: String(row[COL.H] ?? '').trim(),
      commentaire_existant: String(row[COL.I] ?? ''),
    });
  }
}
if (!anomalies.length) {
  return [{ json: { aucune_anomalie: true, message:
    'Etape 1 : aucun ecart E/F sur les onglets AA. Rien a corriger.' } }];
}
return anomalies.map(a => ({ json: a }));"""

JS_INDEX_SUSI = r"""// ETAPE 3 (suite) : indexer le detail client des exports SUSI, par code de lot.
// 'Extract from File' en mode brut renvoie { row: [cellules] } : on deplie.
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

// plusieurs fichiers concatenes : on retraite chaque bloc d'en-tete rencontre
const parLot = {};
let map = null;
for (const r of rows) {
  const s = r.map(v => String(v).trim());
  if (s.includes('Lot') && s.some(x => x.startsWith('Montant paiement'))) {
    const col = nom => s.findIndex(x => x === nom || x.startsWith(nom));
    map = { lot: col('Lot'), pai: col('Montant paiement'), ann: col('Montant annulation'),
            crm: col('N° Client'), nom: col('Nom client') };
    continue;
  }
  if (!map) continue;
  const lot = String(r[map.lot] ?? '').trim();
  if (!/^P\d+/.test(lot)) continue;
  const pai = num(r[map.pai]), ann = map.ann >= 0 ? num(r[map.ann]) : 0;
  const g = parLot[lot] = parLot[lot] || { lot, net: 0, nb: 0, lignes: [] };
  g.net += pai - ann;
  g.nb += 1;
  g.lignes.push({
    crm: map.crm >= 0 ? String(r[map.crm]).trim() : '',
    nom: map.nom >= 0 ? String(r[map.nom]).trim() : '',
    paiement: pai, annulation: ann, net: Math.round((pai - ann) * 100) / 100,
  });
}
for (const g of Object.values(parLot)) g.net = Math.round(g.net * 100) / 100;
return [{ json: { par_lot: parLot } }];"""

JS_ETAPE5 = r"""// ETAPE 3 (verification) + ETAPE 5 (explication) + preparation de l'ETAPE 4 et 6.
const anomalies = $('Etape 1+2 - Ecarts E/F et reference').all()
  .map(i => i.json).filter(a => !a.aucune_anomalie);
if (!anomalies.length) return [{ json: { aucune_anomalie: true } }];

const fichiers = $('Etape 3 - Fichiers du dossier BDC').all().map(i => i.json.name || '');
const susi = $('Etape 3b - Detail SUSI par lot').first().json.par_lot || {};
const eur = v => Math.round((Number(v) || 0) * 100) / 100;
const jour = new Date().toISOString().slice(0, 10);

const out = [];
for (const a of anomalies) {
  // --- ETAPE 3 : la reference existe-t-elle dans le dossier Drive ?
  const trouves = fichiers.filter(f => f.includes(a.reference));
  const bdc = trouves.filter(f => /\.pdf$/i.test(f));
  const exports_susi = trouves.filter(f => /\.xls/i.test(f));

  // --- ETAPE 5 : d'ou vient l'ecart ?
  // On retient tous les sous-lots SUSI de cette reference (lot initial + complementaire).
  const codes = Object.keys(susi).filter(c => c === a.no_paiement);
  // un lot scinde porte plusieurs codes : on ajoute ceux dont le detail n'est
  // rattache a aucune autre ligne en anomalie
  const codesConnus = new Set(anomalies.map(x => x.no_paiement));
  for (const c of Object.keys(susi)) if (!codesConnus.has(c) && !codes.includes(c)) codes.push(c);

  const susiNet = codes.length ? eur(codes.reduce((s, c) => s + susi[c].net, 0)) : null;
  const nbPaiements = codes.reduce((s, c) => s + (susi[c] ? susi[c].nb : 0), 0);

  let cause, resolution;
  if (susiNet !== null && Math.abs(susiNet - a.F) < 0.005) {
    cause = "La saisie SUSI reelle (" + susiNet.toFixed(2) + " EUR sur " + nbPaiements
          + " paiements) correspond au montant endosse. L'erreur etait donc un mauvais "
          + "report dans la colonne E, pas une erreur de saisie des paiements.";
    resolution = "Colonne E alignee sur la colonne F.";
  } else if (susiNet !== null && Math.abs(susiNet - a.E) < 0.005) {
    // E = ce qui est dans SUSI : c'est un paiement qui ne colle pas a l'endossement
    const cand = codes.flatMap(c => susi[c].lignes)
      .filter(l => Math.abs(l.net - Math.abs(a.ecart)) < 0.005)
      .map(l => l.nom + ' / ' + l.net.toFixed(2) + ' EUR');
    cause = "La colonne E correspond bien a la saisie SUSI (" + susiNet.toFixed(2)
          + " EUR). L'ecart de " + a.ecart.toFixed(2) + " EUR vient donc de l'endossement : "
          + (cand.length
              ? "un paiement du meme montant est en cause (" + cand.join(', ') + ")."
              : "aucun paiement ne correspond exactement a l'ecart, a verifier sur le bon "
                + "de commande et le bordereau de remise " + (a.remise || '?') + ".");
    resolution = "Colonne E alignee sur la colonne F (montant endosse = reference).";
  } else if (susiNet !== null) {
    cause = "Ni la colonne E (" + a.E.toFixed(2) + ") ni la colonne F (" + a.F.toFixed(2)
          + ") ne correspondent a la saisie SUSI reelle (" + susiNet.toFixed(2) + " EUR sur "
          + nbPaiements + " paiements) : les trois sources divergent.";
    resolution = "Colonne E alignee sur la colonne F, mais la saisie SUSI reste a verifier "
               + "client par client sur le bon de commande.";
  } else {
    cause = "Aucun export SUSI trouve pour cette reference dans le dossier Drive : "
          + "l'origine de l'ecart n'a pas pu etre etablie automatiquement.";
    resolution = "Colonne E alignee sur la colonne F.";
  }

  const commentaire =
    'CORRECTION AUTO ' + jour + ' - Ecart de ' + a.ecart.toFixed(2) + ' EUR entre la colonne E ('
    + a.E.toFixed(2) + ' EUR, montant saisi) et la colonne F (' + a.F.toFixed(2)
    + ' EUR, montant endosse). '
    + 'Bon de commande ' + a.reference + ' : '
    + (bdc.length ? 'PDF trouve (' + bdc.join(', ') + ')' : 'PDF INTROUVABLE dans le dossier Drive')
    + (exports_susi.length ? ', export SUSI ' + exports_susi.join(', ') : '') + '. '
    + cause + ' ' + resolution;

  out.push({ json: {
    onglet: a.onglet, ligne: a.ligne, reference: a.reference,
    no_paiement: a.no_paiement, remise: a.remise,
    E_avant: a.E, F: a.F, ecart: a.ecart, E_apres: a.F,
    susi_net: susiNet, nb_paiements: nbPaiements,
    bdc_trouve: bdc, exports_susi,
    cause, resolution, commentaire,
    commentaire_existant: a.commentaire_existant,
    deja_corrige: a.commentaire_existant.includes('CORRECTION AUTO ' + jour),
  }});
}
return out;"""

JS_BATCH = r"""// ETAPE 4 : ecrire E = F.   ETAPE 6 : ecrire l'explication en colonne I.
// batchUpdate cible des cellules precises, sur plusieurs onglets, sans toucher
// au reste de la ligne - et donc jamais la colonne J.
const items = $input.all().map(i => i.json).filter(x => !x.aucune_anomalie);
if (!items.length) return [{ json: { rien_a_ecrire: true, data: [] } }];

const data = [];
for (const x of items) {
  const o = "'" + x.onglet + "'!";
  data.push({ range: o + 'E' + x.ligne, values: [[x.E_apres]] });          // ETAPE 4
  const ancien = (x.commentaire_existant || '').trim();
  const texte = x.deja_corrige ? ancien
              : (ancien ? ancien + '\n\n' + x.commentaire : x.commentaire);
  data.push({ range: o + 'I' + x.ligne, values: [[texte]] });              // ETAPE 6
}
return [{ json: { valueInputOption: 'RAW', data } }];"""

JS_RAPPORT = r"""// Compte rendu : ce qui a ete corrige et pourquoi.
const maj = $input.first().json;
const M = maj.body || maj;
const items = $('Etape 5 - Expliquer et preparer').all()
  .map(i => i.json).filter(x => !x.aucune_anomalie);

return [{ json: {
  execute_le: new Date().toISOString(),
  ecriture_status: maj.statusCode ?? '?',
  cellules_mises_a_jour: M.totalUpdatedCells ?? 0,
  ecriture_erreur: M.error ? M.error.message : null,
  onglets_lus: $('Etape 0 - Plages des onglets AA').first().json.nb_onglets,
  corrections: items.map(x => ({
    onglet: x.onglet, ligne: x.ligne, reference: x.reference,
    E_avant: x.E_avant, E_apres: x.E_apres, F: x.F, ecart_resorbe: x.ecart,
    saisie_susi: x.susi_net, bdc: x.bdc_trouve.length ? 'trouve' : 'INTROUVABLE',
    cause: x.cause,
  })),
  nb_corrections: items.length,
}}];"""

# --------------------------------------------------------------------------- #
nodes = [
    {'name': 'Tous les jours a 8h', 'type': 'n8n-nodes-base.scheduleTrigger', 'typeVersion': 1.2,
     'position': [-980, 200],
     'parameters': {'rule': {'interval': [{'field': 'cronExpression', 'expression': '0 8 * * 1-5'}]}}},
    {'name': 'Lancement manuel', 'type': 'n8n-nodes-base.manualTrigger', 'typeVersion': 1,
     'position': [-980, 400], 'parameters': {}},

    {'name': 'Parametres', 'type': 'n8n-nodes-base.set', 'typeVersion': 3.4, 'position': [-760, 300],
     'parameters': {'assignments': {'assignments': [
         {'id': 'p1', 'name': 'id_sheet', 'type': 'string', 'value': GSHEET},
         {'id': 'p2', 'name': 'dossier_bdc', 'type': 'string', 'value': DOSSIER},
     ]}, 'options': {}}},

    http('Lister les onglets', [-540, 300],
         '=https://sheets.googleapis.com/v4/spreadsheets/{{ $json.id_sheet }}'
         '?fields=sheets.properties(title)', CRED_SHEET),

    code('Etape 0 - Plages des onglets AA', [-320, 300], JS_PLAGES),

    http('Lire les onglets AA', [-100, 300],
         "=https://sheets.googleapis.com/v4/spreadsheets/"
         "{{ $('Parametres').first().json.id_sheet }}/values:batchGet"
         "?valueRenderOption=UNFORMATTED_VALUE&{{ $json.ranges }}", CRED_SHEET),

    code('Etape 1+2 - Ecarts E/F et reference', [120, 300], JS_ETAPE12),

    {'name': 'Etape 3 - Fichiers du dossier BDC', 'type': 'n8n-nodes-base.googleDrive',
     'typeVersion': 3, 'position': [340, 300], 'credentials': CRED_DRIVE, 'executeOnce': True,
     'parameters': {'resource': 'fileFolder', 'searchMethod': 'query',
                    'queryString': "={{ \"'\" + $('Parametres').first().json.dossier_bdc + \"' in parents and trashed = false\" }}",
                    'options': {}}},

    {'name': 'Filtrer les exports SUSI', 'type': 'n8n-nodes-base.filter', 'typeVersion': 2.2,
     'position': [560, 300], 'parameters': {'conditions': {'options': {
         'caseSensitive': False, 'version': 2, 'typeValidation': 'loose'},
         'combinator': 'and', 'conditions': [
             {'id': 'c1', 'operator': {'type': 'string', 'operation': 'contains'},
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
    code('Etape 4+6 - Construire l ecriture', [1660, 300], JS_BATCH),

    http('Etape 4+6 - Ecrire E et I', [1880, 300],
         "=https://sheets.googleapis.com/v4/spreadsheets/"
         "{{ $('Parametres').first().json.id_sheet }}/values:batchUpdate",
         CRED_SHEET, 'POST', '={{ JSON.stringify($json) }}'),

    code('Rapport', [2100, 300], JS_RAPPORT),
]

seq = ['Parametres', 'Lister les onglets', 'Etape 0 - Plages des onglets AA', 'Lire les onglets AA',
       'Etape 1+2 - Ecarts E/F et reference', 'Etape 3 - Fichiers du dossier BDC',
       'Filtrer les exports SUSI', 'Telecharger les exports', 'Lire les .xls',
       'Etape 3b - Detail SUSI par lot', 'Etape 5 - Expliquer et preparer',
       'Etape 4+6 - Construire l ecriture', 'Etape 4+6 - Ecrire E et I', 'Rapport']
conns = {seq[i]: {'main': [[{'node': seq[i + 1], 'type': 'main', 'index': 0}]]}
         for i in range(len(seq) - 1)}
for t in ['Tous les jours a 8h', 'Lancement manuel']:
    conns[t] = {'main': [[{'node': 'Parametres', 'type': 'main', 'index': 0}]]}

payload = {'name': 'AFM - Procedure de correction (etapes 1 a 6)', 'nodes': nodes,
           'connections': conns, 'settings': {'executionOrder': 'v1'}}

ex = [w for w in call('/workflows?limit=200')['data'] if w['name'] == payload['name']]
if ex:
    call('/workflows/%s/deactivate' % ex[0]['id'], 'POST')
    r = call('/workflows/' + ex[0]['id'], 'PUT', payload); print('MIS A JOUR :', r['id'])
else:
    r = call('/workflows', 'POST', payload); print('CREE :', r['id'])
print('https://dev-ai.app.n8n.cloud/workflow/' + r['id'])
print('WFP=' + r['id'])
