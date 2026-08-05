# -*- coding: utf-8 -*-
"""
Le fichier de test est un .xlsx televerse, pas un Google Sheet natif : le noeud
Google Sheets de n8n ne sait ni le lire ni y ecrire (l'API Sheets v4 ne travaille
que sur des fichiers natifs).

Ce workflow temporaire :
  1. en cree une copie CONVERTIE en Google Sheet natif (l'original n'est pas touche) ;
  2. liste les onglets du resultat ;
  3. lit la ligne d'en-tete de l'onglet AA 09-07 pour verifier les noms de colonnes
     dont dependent les noeuds Code du workflow principal.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
WF = 'v1J2oN4y4EPnf8PD'
DOC = '1rCxzBaK9-Wk2luZtc4-TbZqFAPCPT5J5'

CRED_DRIVE = {'googleDriveOAuth2Api': {'id': 'ATsSwKqCTCsvXnGa', 'name': 'Google Drive account 10'}}
CRED_SHEET = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}
REP = {'response': {'response': {'fullResponse': True, 'neverError': True}}}


def http(nom, pos, url, cred, method='GET', body=None):
    p = {'url': url, 'method': method,
         'authentication': 'predefinedCredentialType',
         'nodeCredentialType': list(cred.keys())[0],
         'options': dict(REP, timeout=300000)}
    if body:
        p.update({'sendBody': True, 'specifyBody': 'json', 'jsonBody': body})
    return {'name': nom, 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2,
            'position': pos, 'parameters': p, 'credentials': cred,
            'onError': 'continueRegularOutput'}


nodes = [
    {'name': 'Webhook', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2, 'position': [-460, 300],
     'parameters': {'httpMethod': 'GET', 'path': 'afm-diagnostic', 'responseMode': 'responseNode',
                    'options': {}},
     'webhookId': 'afm-diagnostic-0001'},

    http('1. Convertir en Google Sheet', [-240, 300],
         'https://www.googleapis.com/drive/v3/files/' + DOC + '/copy?supportsAllDrives=true',
         CRED_DRIVE, 'POST',
         '={{ JSON.stringify({ name: "Suivi saisie paiement SUSI Test - GSHEET",'
         ' mimeType: "application/vnd.google-apps.spreadsheet" }) }}'),

    http('2. Lister les onglets', [-20, 300],
         '=https://sheets.googleapis.com/v4/spreadsheets/{{ $json.body.id }}'
         '?fields=properties.title,sheets.properties(sheetId,title,gridProperties)',
         CRED_SHEET),

    http('3. Lire l\'en-tete AA 09-07', [200, 300],
         "=https://sheets.googleapis.com/v4/spreadsheets/"
         "{{ $('1. Convertir en Google Sheet').first().json.body.id }}"
         "/values/%27AA%2009-07%27!A1:L2",
         CRED_SHEET),

    {'name': 'Synthese', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [420, 300],
     'parameters': {'jsCode': """const cp  = $('1. Convertir en Google Sheet').first().json;
const ong = $('2. Lister les onglets').first().json;
const hdr = $input.first().json;

const b = x => (x && x.body) ? x.body : (x || {});
const C = b(cp), O = b(ong), H = b(hdr);

const onglets = O.sheets ? O.sheets.map(s => s.properties.title) : [];
return [{ json: {
  conversion_status: cp.statusCode ?? '?',
  nouveau_sheet_id: C.id ?? null,
  nouveau_nom: C.name ?? null,
  nouveau_mimeType: C.mimeType ?? null,
  conversion_erreur: C.error ? C.error.message : null,

  nb_onglets: onglets.length,
  onglet_AA_09_07_present: onglets.includes('AA 09-07'),
  onglets_AA: onglets.filter(t => t.startsWith('AA ')),
  onglets_OUT: onglets.filter(t => t.startsWith('OUT ')).length,
  onglets_erreur: O.error ? O.error.message : null,

  entetes_AA_09_07: H.values ? H.values[0] : null,
  premiere_ligne: H.values && H.values[1] ? H.values[1] : null,
  entete_erreur: H.error ? H.error.message : null,
}}];"""}},

    {'name': 'Reponse', 'type': 'n8n-nodes-base.respondToWebhook', 'typeVersion': 1,
     'position': [640, 300],
     'parameters': {'respondWith': 'allIncomingItems', 'options': {}}},
]

connections = {
    'Webhook': {'main': [[{'node': '1. Convertir en Google Sheet', 'type': 'main', 'index': 0}]]},
    '1. Convertir en Google Sheet': {'main': [[{'node': '2. Lister les onglets', 'type': 'main', 'index': 0}]]},
    '2. Lister les onglets': {'main': [[{'node': "3. Lire l'en-tete AA 09-07", 'type': 'main', 'index': 0}]]},
    "3. Lire l'en-tete AA 09-07": {'main': [[{'node': 'Synthese', 'type': 'main', 'index': 0}]]},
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
print('workflow diagnostic mis a jour et actif')
