# -*- coding: utf-8 -*-
"""
WORKFLOW "AFM - Procedure de correction (etapes 1 a 6)" - version 2

Ce qu'a appris le premier test reel sur le classeur :

  * La colonne G "Coherence" est une FORMULE ecrite par l'operatrice, et c'est
    elle - pas un E-F recalcule - qui dit si la ligne est equilibree :
      - AA 02-07 L12 : E=2159,13, F=2176,12 mais G=0  -> ligne saine (cas documente en I)
      - AA 13-07 L9  : E=44,78,   F=2202,83 mais G=0  -> F fusionnee sur L9:L10
                                                          (44,78 + 2158,05 = 2202,83)
    Detecter sur E != F produit donc des faux positifs massifs. On detecte sur G.

  * Corriger par E := E - G ramene G a zero et vaut exactement E := F dans le cas
    simple (AA 09-07 L34 : 2557,96 - (-0,64) = 2558,60 = F).

  * Garde-fou : au-dela d'un seuil, on n'ecrit pas E, on signale. Un ecart de
    2 640 EUR sur une ligne a 1 paiement (AA 06-07 L17) n'est pas une coquille
    de report : il demande un oeil humain.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
GSHEET = '1fywWRJK9c9Gj5X0UfFKd5EVIwrbRE-7NSezmF90q3E0'
DOSSIER = '1uQ2FbmozWe9zRA4ABXIm49SIhgG4V-IQ'
SORTIE = '1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA'   # classeur de sortie (journal)
SIMULATION = False    # True = aucune ecriture, on rapporte seulement
SEUIL = 5.00          # EUR : au-dela, on signale sans corriger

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

JS_ETAPE12 = r"""// ETAPE 1 : reperer les lignes ou la colonne E (montant saisi, faux) ne colle pas
//           a la colonne F (montant endosse, vrai).
// On lit la colonne G "Coherence" : c'est la formule de l'operatrice, et elle tient
// compte des cellules F fusionnees sur les lots scindes. Un E != F avec G = 0 est
// une ligne SAINE (cas documente ou F fusionnee) : la recalculer produirait un faux positif.
//
// ETAPE 2 : lire la reference du bon de commande en colonne A.
const b = (r => r.body || r)($input.first().json);
if (b.error) throw new Error('batchGet a echoue : ' + b.error.message);

const A = 0, C = 2, D = 3, E = 4, F = 5, G = 6, H = 7, I = 8;
const eur = v => Math.round((Number(v) || 0) * 100) / 100;
const nb = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : eur(v);

// passe 1 : regrouper les lignes par onglet + reference (un lot scinde partage sa reference)
const groupes = {};
for (const vr of (b.valueRanges || [])) {
  const onglet = (vr.range.match(/^'?(.*?)'?!/) || [])[1];
  const rows = vr.values || [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], ref = String(row[A] ?? '').trim();
    if (!ref || !/FID|PAIEMENTS/i.test(ref)) continue;
    const cle = onglet + '||' + ref;
    (groupes[cle] = groupes[cle] || { onglet, reference: ref, lignes: [] }).lignes.push({
      ligne: i + 1, code: String(row[D] ?? '').trim(), no_lot: String(row[C] ?? '').trim(),
      E: nb(row[E]), F: nb(row[F]), G: nb(row[G]),
      remise: String(row[H] ?? '').trim(), commentaire: String(row[I] ?? ''),
    });
  }
}

// passe 2 : ne retenir que les groupes dont une ligne porte un G non nul
const out = [];
for (const g of Object.values(groupes)) {
  // La ligne porteuse doit avoir E ET F renseignes. Sur une ligne de continuation
  // sans F, la formule donne G = E (ex. AA 06-07 L18 : E=44,78 et G=44,78) : ce n'est
  // pas un ecart, c'est une ligne dont l'endossement vit ailleurs.
  const porteuse = g.lignes.find(l =>
    l.G !== null && l.E !== null && l.F !== null && Math.abs(l.G) >= 0.005);
  if (!porteuse) continue;                       // ligne saine

  const ligneF = g.lignes.find(l => l.F !== null) || {};
  out.push({
    onglet: g.onglet, ligne: porteuse.ligne, reference: g.reference,
    no_lot: porteuse.no_lot, no_paiement: porteuse.code,
    codes: g.lignes.map(l => l.code).filter(Boolean),
    E: porteuse.E, F: ligneF.F ?? null, G: porteuse.G,
    E_corrige: eur((porteuse.E ?? 0) - porteuse.G),     // ramene G a zero
    somme_E: eur(g.lignes.reduce((s, l) => s + (l.E ?? 0), 0)),
    nb_lignes_lot: g.lignes.length,
    remise: porteuse.remise, commentaire_existant: porteuse.commentaire,
  });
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
  const g = parLot[lot] = parLot[lot] || { lot, net: 0, nb: 0, lignes: [] };
  g.net += pai - ann; g.nb += 1;
  g.lignes.push({ crm: map.crm >= 0 ? String(r[map.crm]).trim() : '',
                  nom: map.nom >= 0 ? String(r[map.nom]).trim() : '',
                  paiement: pai, annulation: ann,
                  net: Math.round((pai - ann) * 100) / 100 });
}
for (const g of Object.values(parLot)) g.net = Math.round(g.net * 100) / 100;
return [{ json: { par_lot: parLot } }];"""

JS_ETAPE5 = r"""// ETAPE 3 (verification du dossier) + ETAPE 5 (explication) + preparation 4 et 6.
const SEUIL = Number($('Parametres').first().json.ecart_max_auto);
const anomalies = $('Etape 1+2 - Ecarts et reference').all()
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
  const exp = trouves.filter(f => /\.xls/i.test(f));

  // detail SUSI : uniquement les codes de CE lot (lot initial + complementaire)
  const codes = a.codes.filter(c => susi[c]);
  const susiNet = codes.length ? eur(codes.reduce((s, c) => s + susi[c].net, 0)) : null;
  const nbPai = codes.reduce((s, c) => s + susi[c].nb, 0);

  // --- ETAPE 5 : d'ou vient l'ecart ?
  let cause;
  if (susiNet === null) {
    cause = "Aucun export SUSI pour cette reference dans le dossier Drive"
          + (bdc.length ? '' : ' (le PDF du bon de commande est egalement absent)')
          + " : l'origine de l'ecart n'a pas pu etre etablie automatiquement.";
  } else if (Math.abs(susiNet - a.F) < 0.005) {
    cause = "La saisie SUSI reelle (" + susiNet.toFixed(2) + " EUR sur " + nbPai
          + " paiements) egale le montant endosse : l'erreur etait un mauvais report en "
          + "colonne E, pas une erreur de saisie des paiements.";
  } else if (Math.abs(susiNet - a.somme_E) < 0.005) {
    const cand = codes.flatMap(c => susi[c].lignes)
      .filter(l => Math.abs(l.net - Math.abs(a.G)) < 0.005)
      .map(l => l.nom + ' / ' + l.net.toFixed(2) + ' EUR');
    cause = "La colonne E correspond a la saisie SUSI (" + susiNet.toFixed(2)
          + " EUR) : l'ecart vient de l'endossement. "
          + (cand.length ? "Un paiement du montant exact de l'ecart est en cause ("
                           + cand.join(', ') + ")."
                         : "Aucun paiement ne correspond exactement a l'ecart : a verifier "
                           + "sur le bordereau de remise " + (a.remise || '?') + ".");
  } else {
    cause = "Les trois sources divergent : colonne E = " + (a.E ?? 0).toFixed(2)
          + " EUR, colonne F = " + (a.F ?? 0).toFixed(2) + " EUR, saisie SUSI = "
          + susiNet.toFixed(2) + " EUR sur " + nbPai + " paiements.";
  }

  // --- garde-fou : au-dela du seuil on signale sans ecrire
  const auto = Math.abs(a.G) <= SEUIL;
  const resolution = auto
    ? "Colonne E corrigee de " + (a.E ?? 0).toFixed(2) + " a " + a.E_corrige.toFixed(2)
      + " EUR : la coherence (colonne G) revient a zero."
    : "ECART DE PLUS DE " + SEUIL.toFixed(2) + " EUR : la colonne E n'a PAS ete modifiee "
      + "automatiquement. A valider par l'operatrice avant correction"
      + (a.nb_lignes_lot > 1 ? " (lot sur " + a.nb_lignes_lot + " lignes, colonne F fusionnee)." : ".");

  out.push({ json: {
    onglet: a.onglet, ligne: a.ligne, reference: a.reference, no_paiement: a.no_paiement,
    remise: a.remise, E_avant: a.E, F: a.F, G: a.G, E_apres: a.E_corrige,
    somme_E: a.somme_E, nb_lignes_lot: a.nb_lignes_lot,
    susi_net: susiNet, nb_paiements: nbPai,
    bdc_trouve: bdc, exports_susi: exp, corrige_auto: auto,
    cause, resolution,
    commentaire: 'CORRECTION AUTO ' + jour + ' - Colonne G = ' + a.G.toFixed(2)
      + ' EUR (colonne E ' + (a.E ?? 0).toFixed(2) + ' EUR vs colonne F '
      + (a.F ?? 0).toFixed(2) + ' EUR). Bon de commande ' + a.reference + ' : '
      + (bdc.length ? 'PDF trouve dans le dossier Drive' : 'PDF absent du dossier Drive')
      + (exp.length ? ', export SUSI ' + exp.join(', ') : '') + '. ' + cause + ' ' + resolution,
    commentaire_existant: a.commentaire_existant,
    deja_traite: a.commentaire_existant.includes('CORRECTION AUTO ' + jour),
  }});
}
return out;"""

JS_BATCH = r"""// ETAPE 4 : corriger la colonne E. Et RIEN D'AUTRE dans le suivi.
// La colonne I ("Commentaire AA") est reservee aux notes de l'agent : le constat
// de l'automatisation part dans le classeur de sortie, pas ici.
// La colonne J ("Retour OUT") appartient au partenaire.
const simulation = $('Parametres').first().json.mode_simulation === true;
const items = $input.all().map(i => i.json).filter(x => !x.aucune_anomalie);
const data = [];
if (!simulation) {
  for (const x of items) {
    if (x.corrige_auto) {
      data.push({ range: "'" + x.onglet + "'!E" + x.ligne, values: [[x.E_apres]] });
    }
  }
}
return [{ json: { valueInputOption: 'RAW', data, simulation } }];"""

JS_JOURNAL = r"""// Le classeur de SORTIE : un probleme par ligne, avec sa cause, la solution
// appliquee et ce qui reste a faire. C'est le livrable de l'automatisation.
const simulation = $('Parametres').first().json.mode_simulation === true;
const items = $('Etape 5 - Expliquer et preparer').all()
  .map(i => i.json).filter(x => !x.aucune_anomalie);
const jour = new Date().toISOString().slice(0, 10);
const n2 = v => (v === null || v === undefined || v === '') ? '' : Number(v).toFixed(2);

const values = items.map(x => [
  jour, x.onglet, x.ligne, x.reference, x.no_paiement,
  x.corrige_auto ? 'CORRIGE' : 'A VALIDER',
  'Ecart entre la colonne E (montant saisi) et la colonne F (montant endosse)',
  '',                                                   // niveau lot : pas de client nomme
  '', n2(x.susi_net), n2(x.E_avant), n2(x.F), n2(x.G),
  'La colonne E indique ' + n2(x.E_avant) + ' EUR alors que le montant endosse (colonne F) '
    + 'est de ' + n2(x.F) + ' EUR, soit un ecart de ' + n2(x.G) + ' EUR.',
  x.cause,
  simulation ? 'SIMULATION : aucune ecriture effectuee.' : x.resolution,
  x.corrige_auto
    ? ((x.susi_net !== null && Math.abs(x.susi_net - x.F) > 0.005)
        ? 'Verifier la saisie SUSI : elle vaut ' + n2(x.susi_net) + ' EUR, pas ' + n2(x.F) + ' EUR.'
        : '')
    : 'Valider l ecart avec l operatrice, puis corriger la colonne E.',
  'AFM - Procedure de correction (etapes 1 a 6)',
]);
return [{ json: { values, nb: values.length } }];"""

JS_RAPPORT = ('const SORTIE_ID = "%s";' % SORTIE) + r"""
// ETAPE 5 (restitution) : compte rendu de ce qui a ete corrige et de ce qui attend un humain.
const ajout = $input.first().json, A = ajout.body || ajout;
const maj = $('Etape 4 - Corriger la colonne E').first().json, M = maj.body || maj;
const items = $('Etape 5 - Expliquer et preparer').all()
  .map(i => i.json).filter(x => !x.aucune_anomalie);
const auto = items.filter(x => x.corrige_auto);
const humain = items.filter(x => !x.corrige_auto);
const vue = x => ({ onglet: x.onglet, ligne: x.ligne, reference: x.reference,
  E_avant: x.E_avant, E_apres: x.E_apres, F: x.F, G: x.G,
  saisie_susi: x.susi_net, bdc: x.bdc_trouve.length ? 'trouve' : 'absent', cause: x.cause });

return [{ json: {
  execute_le: new Date().toISOString(),
  MODE: $('Parametres').first().json.mode_simulation === true
        ? 'SIMULATION - aucune ecriture dans le classeur'
        : 'REEL - colonne E corrigee, journal de sortie alimente',
  onglets_AA_lus: $('Etape 0 - Plages des onglets AA').first().json.nb_onglets,
  seuil_correction_auto_eur: Number($('Parametres').first().json.ecart_max_auto),
  lignes_en_ecart: items.length,
  corrigees_automatiquement: auto.length,
  a_valider_par_un_humain: humain.length,
  colonne_E_corrigee: M.totalUpdatedCells ?? 0,
  ecriture_status: maj.statusCode ?? '?',
  ecriture_erreur: M.error ? M.error.message : null,
  journal_lignes_ajoutees: (A.updates && A.updates.updatedRows) || 0,
  journal_status: ajout.statusCode ?? '?',
  journal_erreur: A.error ? A.error.message : null,
  journal_url: 'https://docs.google.com/spreadsheets/d/' + SORTIE_ID,
  detail_corrige: auto.map(vue),
  detail_a_valider: humain.map(vue),
}}];"""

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
         {'id': 'p3', 'name': 'ecart_max_auto', 'type': 'number', 'value': SEUIL},
         {'id': 'p4', 'name': 'mode_simulation', 'type': 'boolean', 'value': SIMULATION},
     ]}, 'options': {}}},

    http('Lister les onglets', [-540, 300],
         '=https://sheets.googleapis.com/v4/spreadsheets/{{ $json.id_sheet }}'
         '?fields=sheets.properties(title)', CRED_SHEET),
    code('Etape 0 - Plages des onglets AA', [-320, 300], JS_PLAGES),
    http('Lire les onglets AA', [-100, 300],
         "=https://sheets.googleapis.com/v4/spreadsheets/"
         "{{ $('Parametres').first().json.id_sheet }}/values:batchGet"
         "?valueRenderOption=UNFORMATTED_VALUE&{{ $json.ranges }}", CRED_SHEET),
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
    code('Etape 4 - Construire la correction E', [1660, 300], JS_BATCH),
    http('Etape 4 - Corriger la colonne E', [1880, 300],
         "=https://sheets.googleapis.com/v4/spreadsheets/"
         "{{ $('Parametres').first().json.id_sheet }}/values:batchUpdate",
         CRED_SHEET, 'POST',
         '={{ JSON.stringify({valueInputOption:$json.valueInputOption, data:$json.data}) }}'),
    code('Journal - Construire les lignes', [2100, 300], JS_JOURNAL),
    http('Journal - Ajouter au classeur de sortie', [2320, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE
         + "/values/Journal!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS",
         CRED_SHEET, 'POST', '={{ JSON.stringify({values: $json.values}) }}'),
    code('Rapport', [2540, 300], JS_RAPPORT),
]

seq = ['Parametres', 'Lister les onglets', 'Etape 0 - Plages des onglets AA', 'Lire les onglets AA',
       'Etape 1+2 - Ecarts et reference', 'Etape 3 - Fichiers du dossier BDC',
       'Filtrer les exports SUSI', 'Telecharger les exports', 'Lire les .xls',
       'Etape 3b - Detail SUSI par lot', 'Etape 5 - Expliquer et preparer',
       'Etape 4 - Construire la correction E', 'Etape 4 - Corriger la colonne E',
       'Journal - Construire les lignes', 'Journal - Ajouter au classeur de sortie', 'Rapport']
conns = {seq[i]: {'main': [[{'node': seq[i + 1], 'type': 'main', 'index': 0}]]}
         for i in range(len(seq) - 1)}
for t in ['Tous les jours a 8h', 'Lancement manuel']:
    conns[t] = {'main': [[{'node': 'Parametres', 'type': 'main', 'index': 0}]]}
conns['TEST webhook'] = {'main': [[{'node': 'Parametres', 'type': 'main', 'index': 0}]]}
nodes.append({'name': 'TEST webhook', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2,
              'position': [-980, 600], 'webhookId': 'afm-proc-test-01',
              'parameters': {'httpMethod': 'GET', 'path': 'afm-proc-test',
                             'responseMode': 'lastNode', 'options': {}}})

payload = {'name': 'AFM - Procedure de correction (etapes 1 a 6)', 'nodes': nodes,
           'connections': conns, 'settings': {'executionOrder': 'v1'}}

ex = [w for w in call('/workflows?limit=200')['data'] if w['name'] == payload['name']]
wid = ex[0]['id']
call('/workflows/%s/deactivate' % wid, 'POST')
call('/workflows/' + wid, 'PUT', payload)
call('/workflows/%s/activate' % wid, 'POST')
print('v2 en place :', wid, '| seuil de correction auto =', SEUIL, 'EUR')
