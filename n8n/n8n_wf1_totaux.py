# -*- coding: utf-8 -*-
"""
WORKFLOW 1 - "AFM 1 - Controle des totaux (auto)"

Autonome et automatique : declencheur planifie, aucune dependance externe.
Drive -> exports SUSI -> totaux nets par lot -> comparaison a la colonne E du
suivi -> ecriture du constat en colonne I -> rapport.

C'est le controle qui aurait attrape les 4 anomalies du 09/07 sans lire un seul
cheque. Il tourne seul, tous les jours.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
GSHEET = '1fywWRJK9c9Gj5X0UfFKd5EVIwrbRE-7NSezmF90q3E0'
DOSSIER = '1uQ2FbmozWe9zRA4ABXIm49SIhgG4V-IQ'

CRED_DRIVE = {'googleDriveOAuth2Api': {'id': 'ATsSwKqCTCsvXnGa', 'name': 'Google Drive account 10'}}
CRED_SHEET = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:1200]); raise


# on reprend le code deja valide par le test reel
prod = {n['name']: n for n in call('/workflows/SNIiQxuhmlamGO0H')['nodes']}
CODE_TOTAUX = prod['Etape 5 - Totaux SUSI par lot']['parameters']['jsCode']
CODE_CTRL1 = (prod['Etape 7 - CONTROLE 1 : colonne E vs SUSI']['parameters']['jsCode']
              .replace("$('Etape 5 - Totaux SUSI par lot')", "$('Etape 4 - Totaux SUSI par lot')"))

CODE_COMMENT = r"""// Constat par lot, dans le style des commentaires existants de la colonne I.
// Le commentaire deja saisi par l'equipe est CONSERVE : le constat s'ajoute en dessous.
// La colonne J (Retour OUT) appartient au partenaire : on n'y touche jamais.
const jour = new Date().toISOString().slice(0, 10);
const out = [];

for (const it of $input.all()) {
  const r = it.json;
  const scinde = r.sous_lots.length > 1;

  let constat;
  if (!r.anomalie) {
    constat = 'CONTROLE AUTO ' + jour + ' - Lot conforme : colonne E = saisie SUSI reelle ('
            + r.susi_net.toFixed(2) + ' EUR sur ' + r.nb_paiements + ' paiements).';
  } else {
    const detail = scinde
      ? 'Somme des sous-lots : ' + r.sous_lots.join(' + ') + ' = ' + r.susi_net.toFixed(2) + ' EUR.'
      : 'Saisie SUSI reelle : ' + r.susi_net.toFixed(2) + ' EUR.';
    constat = 'CONTROLE AUTO ' + jour + ' - ECART COLONNE E de '
            + r.ecart_E_vs_SUSI.toFixed(2) + ' EUR. '
            + 'Colonne E = ' + r.E.toFixed(2) + ' EUR. ' + detail + ' '
            + r.diagnostic + ' '
            + 'RAPPEL : la colonne E doit porter le montant SAISI dans SUSI, jamais le montant '
            + 'endosse - sinon G affiche 0 et masque l\'ecart.';
  }

  const ancien = (r.commentaire_existant || '').trim();
  // idempotence : on ne empile pas deux constats du meme jour
  const dejaFait = ancien.includes('CONTROLE AUTO ' + jour);

  out.push({ json: {
    row_number: r.row_number,
    'Commentaire AA': dejaFait ? ancien : (ancien ? ancien + '\n\n' + constat : constat),
    _lot: r.lot, _ecart: r.ecart_E_vs_SUSI, _anomalie: r.anomalie,
    _E: r.E, _F: r.F, _susi: r.susi_net, _deja_fait: dejaFait,
  }});
}
return out;"""

CODE_RAPPORT = r"""// Synthese de fin d'execution : ce que l'operatrice doit regarder.
const l = $input.all().map(i => i.json);
const ano = l.filter(x => x._anomalie);
return [{ json: {
  execute_le: new Date().toISOString(),
  lots_controles: l.length,
  lots_conformes: l.length - ano.length,
  lots_en_ecart: ano.length,
  total_ecarts_eur: Math.round(ano.reduce((s, x) => s + x._ecart, 0) * 100) / 100,
  detail: l.map(x => ({
    lot: x._lot, ligne: x.row_number,
    E: x._E, F: x._F, susi_reel: x._susi,
    ecart: x._ecart, statut: x._anomalie ? 'ECART' : 'conforme',
    commentaire_deja_pose: x._deja_fait,
  })),
  a_faire: ano.length
    ? 'Corriger la colonne E des lots en ecart, puis corriger SUSI la ou le cheque le justifie.'
    : 'Rien a faire : tous les lots sont conformes.',
}}];"""

nodes = [
    {'name': 'Tous les jours a 8h', 'type': 'n8n-nodes-base.scheduleTrigger', 'typeVersion': 1.2,
     'position': [-720, 200],
     'parameters': {'rule': {'interval': [{'field': 'cronExpression', 'expression': '0 8 * * 1-5'}]}}},

    {'name': 'Lancement manuel', 'type': 'n8n-nodes-base.manualTrigger', 'typeVersion': 1,
     'position': [-720, 400], 'parameters': {}},

    {'name': 'Etape 1 - Parametres', 'type': 'n8n-nodes-base.set', 'typeVersion': 3.4,
     'position': [-500, 300], 'parameters': {
         'assignments': {'assignments': [
             {'id': 'p1', 'name': 'dossier_bdc', 'type': 'string', 'value': DOSSIER},
             {'id': 'p2', 'name': 'id_sheet_suivi', 'type': 'string', 'value': GSHEET},
             {'id': 'p3', 'name': 'onglet_suivi', 'type': 'string', 'value': 'AA 09-07'},
         ]}, 'options': {}}},

    {'name': 'Etape 2 - Drive : exports SUSI', 'type': 'n8n-nodes-base.googleDrive',
     'typeVersion': 3, 'position': [-280, 300], 'credentials': CRED_DRIVE,
     'parameters': {'resource': 'fileFolder', 'searchMethod': 'query',
                    'queryString': "={{ \"'\" + $json.dossier_bdc + \"' in parents and name contains 'SUSI' and trashed = false\" }}",
                    'options': {}}},

    {'name': 'Etape 3 - Telecharger', 'type': 'n8n-nodes-base.googleDrive', 'typeVersion': 3,
     'position': [-60, 300], 'credentials': CRED_DRIVE,
     'parameters': {'operation': 'download',
                    'fileId': {'__rl': True, 'value': '={{ $json.id }}', 'mode': 'id'},
                    'options': {}}},

    {'name': "Etape 3b - Lire le .xls", 'type': 'n8n-nodes-base.extractFromFile', 'typeVersion': 1,
     'position': [160, 300],
     'parameters': {'operation': 'xls', 'options': {'headerRow': False, 'rawData': True}}},

    {'name': 'Etape 4 - Totaux SUSI par lot', 'type': 'n8n-nodes-base.code', 'typeVersion': 2,
     'position': [380, 300], 'parameters': {'jsCode': CODE_TOTAUX}},

    {'name': 'Etape 5 - Lire le suivi (onglet AA)', 'type': 'n8n-nodes-base.googleSheets',
     'typeVersion': 4.7, 'position': [600, 300], 'credentials': CRED_SHEET, 'executeOnce': True,
     'parameters': {
         'documentId': {'__rl': True, 'value': GSHEET, 'mode': 'id'},
         'sheetName': {'__rl': True, 'value': "={{ $('Etape 1 - Parametres').first().json.onglet_suivi }}", 'mode': 'name'},
         'options': {}}},

    {'name': 'Etape 6 - CONTROLE : colonne E vs SUSI', 'type': 'n8n-nodes-base.code',
     'typeVersion': 2, 'position': [820, 300], 'parameters': {'jsCode': CODE_CTRL1}},

    {'name': 'Etape 7 - Constat colonne I', 'type': 'n8n-nodes-base.code', 'typeVersion': 2,
     'position': [1040, 300], 'parameters': {'jsCode': CODE_COMMENT}},

    {'name': 'Etape 8 - Ecrire colonne I', 'type': 'n8n-nodes-base.googleSheets',
     'typeVersion': 4.7, 'position': [1260, 300], 'credentials': CRED_SHEET,
     'parameters': {
         'operation': 'update',
         'documentId': {'__rl': True, 'value': GSHEET, 'mode': 'id'},
         'sheetName': {'__rl': True, 'value': "={{ $('Etape 1 - Parametres').first().json.onglet_suivi }}", 'mode': 'name'},
         'columns': {'mappingMode': 'autoMapInputData', 'matchingColumns': ['row_number'],
                     'value': {}, 'schema': []},
         'options': {}}},

    {'name': 'Etape 9 - Rapport', 'type': 'n8n-nodes-base.code', 'typeVersion': 2,
     'position': [1480, 300], 'parameters': {'jsCode': CODE_RAPPORT}},
]

seq = ['Etape 1 - Parametres', 'Etape 2 - Drive : exports SUSI', 'Etape 3 - Telecharger',
       'Etape 3b - Lire le .xls', 'Etape 4 - Totaux SUSI par lot',
       'Etape 5 - Lire le suivi (onglet AA)', 'Etape 6 - CONTROLE : colonne E vs SUSI',
       'Etape 7 - Constat colonne I', 'Etape 8 - Ecrire colonne I', 'Etape 9 - Rapport']
conns = {seq[i]: {'main': [[{'node': seq[i + 1], 'type': 'main', 'index': 0}]]}
         for i in range(len(seq) - 1)}
for t in ['Tous les jours a 8h', 'Lancement manuel']:
    conns[t] = {'main': [[{'node': 'Etape 1 - Parametres', 'type': 'main', 'index': 0}]]}

payload = {'name': 'AFM 1 - Controle des totaux (auto)', 'nodes': nodes,
           'connections': conns, 'settings': {'executionOrder': 'v1'}}

ex = [w for w in call('/workflows?limit=200')['data'] if w['name'] == payload['name']]
if ex:
    r = call('/workflows/' + ex[0]['id'], 'PUT', payload)
    print('MIS A JOUR :', r['id'])
else:
    r = call('/workflows', 'POST', payload)
    print('CREE :', r['id'])
print('https://dev-ai.app.n8n.cloud/workflow/' + r['id'])
print('WF1=' + r['id'])
