# -*- coding: utf-8 -*-
"""
Test REEL de la branche A (controle des totaux, sans vision), en lecture seule :
Drive -> exports SUSI -> totaux nets -> comparaison a la colonne E du Sheet.
Reprend a l'identique le code des noeuds du workflow principal.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
WF = 'v1J2oN4y4EPnf8PD'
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


# on reprend TEL QUEL le code des noeuds du workflow principal
prod = {n['name']: n for n in call('/workflows/SNIiQxuhmlamGO0H')['nodes']}
CODE_TOTAUX = prod['Etape 5 - Totaux SUSI par lot']['parameters']['jsCode']
CODE_CTRL1 = (prod['Etape 7 - CONTROLE 1 : colonne E vs SUSI']['parameters']['jsCode']
              .replace("$('Etape 5 - Totaux SUSI par lot')", "$('Totaux SUSI')"))

nodes = [
    {'name': 'Webhook', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2, 'position': [-700, 300],
     'parameters': {'httpMethod': 'GET', 'path': 'afm-diagnostic', 'responseMode': 'responseNode',
                    'options': {}}, 'webhookId': 'afm-diagnostic-0001'},

    {'name': 'Exports SUSI', 'type': 'n8n-nodes-base.googleDrive', 'typeVersion': 3,
     'position': [-480, 300], 'credentials': CRED_DRIVE,
     'parameters': {'resource': 'fileFolder', 'searchMethod': 'query',
                    'queryString': "'%s' in parents and name contains 'SUSI' and trashed = false" % DOSSIER,
                    'options': {}}},

    {'name': 'Telecharger', 'type': 'n8n-nodes-base.googleDrive', 'typeVersion': 3,
     'position': [-260, 300], 'credentials': CRED_DRIVE,
     'parameters': {'operation': 'download',
                    'fileId': {'__rl': True, 'value': '={{ $json.id }}', 'mode': 'id'},
                    'options': {}}},

    {'name': 'Lire le xls', 'type': 'n8n-nodes-base.extractFromFile', 'typeVersion': 1,
     'position': [-40, 300],
     'parameters': {'operation': 'xls', 'options': {'headerRow': False, 'rawData': True}}},

    {'name': 'Totaux SUSI', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [180, 300],
     'parameters': {'jsCode': CODE_TOTAUX}, 'onError': 'continueRegularOutput'},

    {'name': 'Lire le suivi', 'type': 'n8n-nodes-base.googleSheets', 'typeVersion': 4.7,
     'position': [400, 300], 'credentials': CRED_SHEET,
     'executeOnce': True,
     'parameters': {'documentId': {'__rl': True, 'value': GSHEET, 'mode': 'id'},
                    'sheetName': {'__rl': True, 'value': 'AA 09-07', 'mode': 'name'},
                    'options': {}}},

    {'name': 'CONTROLE 1', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [620, 300],
     'parameters': {'jsCode': CODE_CTRL1}, 'onError': 'continueRegularOutput'},

    {'name': 'Rapport', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [840, 300],
     'parameters': {'jsCode': """const t = $('Totaux SUSI').all().map(i => i.json);
return [{ json: {
  lots_susi_detectes: t.map(x => ({ lot: x.lot, nb: x.nb, net: x.net })),
  controle: $input.all().map(i => {
    const r = i.json;
    return { ligne: r.row_number, lot: r.lot, paiement: r.no_paiement,
             E: r.E, F: r.F, susi_reel: r.susi_net, ecart: r.ecart_E_vs_SUSI,
             anomalie: r.anomalie, diagnostic: r.diagnostic };
  }),
}}];"""}},

    {'name': 'Reponse', 'type': 'n8n-nodes-base.respondToWebhook', 'typeVersion': 1,
     'position': [1060, 300], 'parameters': {'respondWith': 'allIncomingItems', 'options': {}}},
]

seq = ['Webhook', 'Exports SUSI', 'Telecharger', 'Lire le xls', 'Totaux SUSI',
       'Lire le suivi', 'CONTROLE 1', 'Rapport', 'Reponse']
conns = {seq[i]: {'main': [[{'node': seq[i + 1], 'type': 'main', 'index': 0}]]}
         for i in range(len(seq) - 1)}

call('/workflows/%s/deactivate' % WF, 'POST')
call('/workflows/%s' % WF, 'PUT', {'name': 'ZZ TEMP - diagnostic acces Sheet AFM',
                                   'nodes': nodes, 'connections': conns,
                                   'settings': {'executionOrder': 'v1'}})
call('/workflows/%s/activate' % WF, 'POST')
print('test branche A actif (lecture seule)')
