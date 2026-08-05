# -*- coding: utf-8 -*-
"""Cree un workflow de diagnostic temporaire pour verifier l'acces reel au Google Sheet."""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
DOC = '1rCxzBaK9-Wk2luZtc4-TbZqFAPCPT5J5'

CRED_DRIVE = {'googleDriveOAuth2Api': {'id': 'ATsSwKqCTCsvXnGa', 'name': 'Google Drive account 10'}}
CRED_SHEET = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}

REP = {'response': {'response': {'fullResponse': True, 'neverError': True}}}


def http(nom, pos, url, cred):
    return {
        'name': nom, 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2, 'position': pos,
        'parameters': {
            'url': url,
            'authentication': 'predefinedCredentialType',
            'nodeCredentialType': list(cred.keys())[0],
            'options': REP,
        },
        'credentials': cred,
        'onError': 'continueRegularOutput',
    }


nodes = [
    {'name': 'Webhook', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2, 'position': [-300, 300],
     'parameters': {'httpMethod': 'GET', 'path': 'afm-diagnostic', 'responseMode': 'responseNode',
                    'options': {}},
     'webhookId': 'afm-diagnostic-0001'},

    http('Drive : metadonnees du fichier', [-60, 180],
         'https://www.googleapis.com/drive/v3/files/' + DOC
         + '?fields=id,name,mimeType,size,owners(emailAddress),capabilities(canEdit)'
           '&supportsAllDrives=true',
         CRED_DRIVE),

    http('Sheets : structure du classeur', [-60, 420],
         'https://sheets.googleapis.com/v4/spreadsheets/' + DOC
         + '?fields=properties.title,sheets.properties(sheetId,title,gridProperties)',
         CRED_SHEET),

    {'name': 'Synthese', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [200, 300],
     'parameters': {'jsCode': """const drive  = $('Drive : metadonnees du fichier').first().json;
const sheets = $('Sheets : structure du classeur').first().json;

const d = drive.body || drive;
const s = sheets.body || sheets;

const rep = {
  drive_status: drive.statusCode ?? '?',
  sheets_status: sheets.statusCode ?? '?',
  nom: d.name ?? null,
  mimeType: d.mimeType ?? null,
  est_google_sheet_natif: d.mimeType === 'application/vnd.google-apps.spreadsheet',
  proprietaire: d.owners ? d.owners.map(o => o.emailAddress) : null,
  modifiable: d.capabilities ? d.capabilities.canEdit : null,
  drive_erreur: d.error ? d.error.message : null,
  sheets_erreur: s.error ? s.error.message : null,
  titre_classeur: s.properties ? s.properties.title : null,
  onglets: s.sheets ? s.sheets.map(x => ({
    gid: x.properties.sheetId,
    titre: x.properties.title,
    lignes: x.properties.gridProperties ? x.properties.gridProperties.rowCount : null,
    colonnes: x.properties.gridProperties ? x.properties.gridProperties.columnCount : null,
  })) : null,
};
return [{ json: rep }];"""}},

    {'name': 'Reponse', 'type': 'n8n-nodes-base.respondToWebhook', 'typeVersion': 1,
     'position': [440, 300],
     'parameters': {'respondWith': 'allIncomingItems', 'options': {}}},
]

connections = {
    'Webhook': {'main': [[
        {'node': 'Drive : metadonnees du fichier', 'type': 'main', 'index': 0},
        {'node': 'Sheets : structure du classeur', 'type': 'main', 'index': 0},
    ]]},
    'Drive : metadonnees du fichier': {'main': [[{'node': 'Synthese', 'type': 'main', 'index': 0}]]},
    'Sheets : structure du classeur': {'main': [[{'node': 'Synthese', 'type': 'main', 'index': 0}]]},
    'Synthese': {'main': [[{'node': 'Reponse', 'type': 'main', 'index': 0}]]},
}

payload = {'name': 'ZZ TEMP - diagnostic acces Sheet AFM', 'nodes': nodes,
           'connections': connections, 'settings': {'executionOrder': 'v1'}}


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:900]); raise


w = call('/workflows', 'POST', payload)
print('workflow diagnostic :', w['id'])
call('/workflows/%s/activate' % w['id'], 'POST')
print('active. Webhook : https://dev-ai.app.n8n.cloud/webhook/afm-diagnostic')
print('WF_ID=' + w['id'])
