# -*- coding: utf-8 -*-
"""Diagnostic v3 : lecture via le NOEUD Google Sheets (celui du workflow reel),
pour voir exactement les cles et le format des valeurs que recevront les noeuds Code."""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
WF = 'v1J2oN4y4EPnf8PD'
GSHEET = '1fywWRJK9c9Gj5X0UfFKd5EVIwrbRE-7NSezmF90q3E0'

CRED_SHEET = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}

nodes = [
    {'name': 'Webhook', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2, 'position': [-460, 300],
     'parameters': {'httpMethod': 'GET', 'path': 'afm-diagnostic', 'responseMode': 'responseNode',
                    'options': {}},
     'webhookId': 'afm-diagnostic-0001'},

    {'name': 'Lire AA 09-07', 'type': 'n8n-nodes-base.googleSheets', 'typeVersion': 4.7,
     'position': [-220, 300], 'credentials': CRED_SHEET, 'onError': 'continueRegularOutput',
     'parameters': {
         'documentId': {'__rl': True, 'value': GSHEET, 'mode': 'id'},
         'sheetName': {'__rl': True, 'value': 'AA 09-07', 'mode': 'name'},
         'options': {},
     }},

    {'name': 'Synthese', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [20, 300],
     'parameters': {'jsCode': """const items = $input.all().map(i => i.json);
const prem = items.find(r => Object.values(r).some(v => v !== '' && v != null)) || {};

// A quoi ressemble une ligne des 4 lots du 09/07 ?
const cible = items.filter(r => /50CH(12|15|18|22)$/.test(String(Object.values(r)[0] || '').trim()));

const typeDe = v => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;

return [{ json: {
  nb_lignes: items.length,
  cles: Object.keys(prem),
  encodage_ok: Object.keys(prem).includes('Montant endossé'),
  types: Object.fromEntries(Object.entries(prem).map(([k, v]) => [k, typeDe(v)])),
  exemple_brut: prem,
  lots_50CH: cible.map(r => ({
    lot: Object.values(r)[0],
    paiement: r['N° Paiement'],
    E_brut: r['Montant Saisie SUSI'],
    F_brut: r['Montant endossé'],
    G_brut: r['Cohérence'],
    I_brut: String(r['Commentaire AA'] || '').slice(0, 80),
    J_brut: r['Retour OUT'],
  })),
}}];"""}},

    {'name': 'Reponse', 'type': 'n8n-nodes-base.respondToWebhook', 'typeVersion': 1,
     'position': [260, 300], 'parameters': {'respondWith': 'allIncomingItems', 'options': {}}},
]

connections = {
    'Webhook': {'main': [[{'node': 'Lire AA 09-07', 'type': 'main', 'index': 0}]]},
    'Lire AA 09-07': {'main': [[{'node': 'Synthese', 'type': 'main', 'index': 0}]]},
    'Synthese': {'main': [[{'node': 'Reponse', 'type': 'main', 'index': 0}]]},
}


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:900]); raise


call('/workflows/%s/deactivate' % WF, 'POST')
call('/workflows/%s' % WF, 'PUT', {'name': 'ZZ TEMP - diagnostic acces Sheet AFM',
                                   'nodes': nodes, 'connections': connections,
                                   'settings': {'executionOrder': 'v1'}})
call('/workflows/%s/activate' % WF, 'POST')
print('diagnostic v3 actif')
