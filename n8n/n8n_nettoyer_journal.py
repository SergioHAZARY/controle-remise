# -*- coding: utf-8 -*-
"""
Le journal a accumule les lignes de mes essais successifs : logique v2 (seuil de
5 EUR), passages en simulation, et la version anterieure au regroupement du bloc
AA 06-07 (39 lignes pour un seul constat). Elles sont perimees et brouillent la
lecture.

On repart des EXECUTIONS n8n elles-memes : on reprend les lignes produites par le
dernier passage de chaque workflow avec la logique actuelle, et on reecrit le
journal avec celles-la uniquement. Rien n'est invente : chaque ligne conservee a
bien ete produite par une execution reelle.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
SORTIE = '1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA'
PROC, RECEP = 'RwJ7cZmZqvEa12ls', 'FzCgmQcxKcLtYplv'
CRED = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=240) as r:
            return json.load(r) if r.length != 0 else {}
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:600]); return None


def lignes_du_dernier_passage(wf, noeud, garder):
    """Renvoie les lignes du journal produites par le passage le plus recent qui
    satisfait `garder` - c'est-a-dire celui dont la logique est celle d'aujourd'hui."""
    ex = call('/executions?workflowId=%s&includeData=true&limit=20' % wf)
    for e in (ex or {}).get('data', []):
        if e.get('status') != 'success':
            continue
        runs = ((e.get('data') or {}).get('resultData') or {}).get('runData', {}).get(noeud)
        if not runs:
            continue
        md = runs[0].get('data', {}).get('main', [[]])
        if not (md and md[0]):
            continue
        vals = md[0][0].get('json', {}).get('values') or []
        if garder(vals):
            print('  execution %s : %d lignes retenues' % (e['id'], len(vals)))
            return vals
    return []


print('Procedure de correction :')
proc = lignes_du_dernier_passage(
    PROC, 'Journal - Construire les lignes',
    # le bon passage : celui qui a reellement corrige (gravite CORRIGE presente)
    lambda v: any(len(r) > 5 and r[5] == 'CORRIGE' for r in v))

print('Reception du controle local :')
recep = lignes_du_dernier_passage(
    RECEP, 'Journal - Construire les lignes',
    lambda v: any(len(r) > 7 and r[7] for r in v))     # au moins un client nomme

lignes = proc + recep
if not lignes:
    raise SystemExit('Aucune ligne a reecrire : on ne touche a rien.')

ENTETES = ['Date du controle', 'Onglet suivi', 'Ligne', 'Reference bon de commande',
           'N Paiement', 'Gravite', 'Type de probleme', 'Client concerne',
           'Montant du cheque', 'Montant saisi SUSI', 'Colonne E avant', 'Colonne F',
           'Ecart (EUR)', 'Probleme rencontre', 'Cause identifiee',
           'Solution appliquee', 'Reste a faire', 'Source']

print('\n%d lignes definitives a ecrire.' % len(lignes))

JS = ('return [{ json: { entetes: %s, lignes: %s } }];'
      % (json.dumps(ENTETES), json.dumps(lignes)))

nodes = [
    {'name': 'Webhook', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2, 'position': [-600, 300],
     'webhookId': 'afm-nj-01',
     'parameters': {'httpMethod': 'GET', 'path': 'afm-nj', 'responseMode': 'lastNode', 'options': {}}},
    {'name': 'Contenu', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [-380, 300],
     'parameters': {'jsCode': JS}},
    {'name': 'Vider le journal', 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2,
     'position': [-160, 300], 'credentials': CRED,
     'parameters': {'method': 'POST',
                    'url': 'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE
                           + '/values/Journal!A1:R1000:clear',
                    'authentication': 'predefinedCredentialType',
                    'nodeCredentialType': 'googleSheetsOAuth2Api',
                    'options': {'timeout': 180000,
                                'response': {'response': {'fullResponse': True, 'neverError': True}}}}},
    {'name': 'Reecrire', 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2,
     'position': [60, 300], 'credentials': CRED,
     'parameters': {'method': 'POST',
                    'url': 'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE
                           + '/values:batchUpdate',
                    'authentication': 'predefinedCredentialType',
                    'nodeCredentialType': 'googleSheetsOAuth2Api',
                    'sendBody': True, 'specifyBody': 'json',
                    'jsonBody': "={{ JSON.stringify({ valueInputOption: 'RAW', data: [{ range: 'Journal!A1',"
                                " values: [$('Contenu').first().json.entetes]"
                                ".concat($('Contenu').first().json.lignes) }] }) }}",
                    'options': {'timeout': 180000,
                                'response': {'response': {'fullResponse': True, 'neverError': True}}}}},
]
seq = [n['name'] for n in nodes]
conns = {seq[i]: {'main': [[{'node': seq[i + 1], 'type': 'main', 'index': 0}]]}
         for i in range(len(seq) - 1)}

w = call('/workflows', 'POST', {'name': 'ZZ NETTOYAGE JOURNAL', 'nodes': nodes,
                                'connections': conns, 'settings': {'executionOrder': 'v1'}})
call('/workflows/%s/activate' % w['id'], 'POST')
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'zznj.txt'), 'w').write(w['id'])
print('workflow de nettoyage pret : https://dev-ai.app.n8n.cloud/webhook/afm-nj')
