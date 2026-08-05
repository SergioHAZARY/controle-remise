# -*- coding: utf-8 -*-
"""
Deux operations en un passage :

  1. NETTOYER la colonne I. Elle est reservee aux notes de l'agent : tout ce que
     mes workflows y ont ecrit ('CONTROLE AUTO', 'CORRECTION AUTO',
     'CONTROLE CHEQUES') est retire, en conservant intact ce qui precede.

  2. CREER le classeur de SORTIE : un journal ou l'automatisation consigne les
     problemes rencontres, leur cause, la solution appliquee et ce qui reste a faire.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
GSHEET = '1fywWRJK9c9Gj5X0UfFKd5EVIwrbRE-7NSezmF90q3E0'
CRED = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}
REP = {'response': {'response': {'fullResponse': True, 'neverError': True}}, 'timeout': 300000}

ENTETES = ['Date du controle', 'Onglet suivi', 'Ligne', 'Reference bon de commande',
           'N Paiement', 'Gravite', 'Type de probleme', 'Client concerne',
           'Montant du cheque', 'Montant saisi SUSI', 'Colonne E avant', 'Colonne F',
           'Ecart (EUR)', 'Probleme rencontre', 'Cause identifiee',
           'Solution appliquee', 'Reste a faire', 'Source']

MARQUEURS = ['CONTROLE AUTO', 'CORRECTION AUTO', 'CONTROLE CHEQUES']


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r) if r.length != 0 else {}
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:1200]); raise


def http(nom, pos, url, method='GET', body=None):
    p = {'url': url, 'method': method, 'authentication': 'predefinedCredentialType',
         'nodeCredentialType': 'googleSheetsOAuth2Api', 'options': dict(REP)}
    if body:
        p.update({'sendBody': True, 'specifyBody': 'json', 'jsonBody': body})
    return {'name': nom, 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2,
            'position': pos, 'parameters': p, 'credentials': CRED}


def code(nom, pos, js):
    return {'name': nom, 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': pos,
            'parameters': {'jsCode': js}}


JS_PLAGES = r"""const b = (r => r.body || r)($input.first().json);
if (b.error) throw new Error(b.error.message);
const onglets = (b.sheets || []).map(s => s.properties.title).filter(t => /^AA /.test(t));
const ranges = onglets.map(t => 'ranges=' + encodeURIComponent("'" + t + "'!I1:I2000")).join('&');
return [{ json: { onglets, ranges } }];"""

JS_NETTOYER = (r"""// La colonne I appartient a l'agent : on retire tout ce que l'automatisation
// y a ecrit, en conservant intact ce qui la precede.
const MARQUEURS = """ + json.dumps(MARQUEURS) + r""";
const b = (r => r.body || r)($input.first().json);
if (b.error) throw new Error(b.error.message);

const data = [], touche = [];
for (const vr of (b.valueRanges || [])) {
  const onglet = (vr.range.match(/^'?(.*?)'?!/) || [])[1];
  const rows = vr.values || [];
  for (let i = 0; i < rows.length; i++) {
    const val = String((rows[i] || [])[0] ?? '');
    if (!val) continue;
    let coupe = -1;
    for (const m of MARQUEURS) {
      const p = val.indexOf(m);
      if (p >= 0 && (coupe < 0 || p < coupe)) coupe = p;
    }
    if (coupe < 0) continue;
    const propre = val.slice(0, coupe).replace(/\s+$/, '');
    data.push({ range: "'" + onglet + "'!I" + (i + 1), values: [[propre]] });
    touche.push({ onglet, ligne: i + 1, avant: val.length, apres: propre.length });
  }
}
return [{ json: { valueInputOption: 'RAW', data, touche, nb: data.length } }];""")

JS_CREER = (r"""// Le classeur de sortie : un journal des problemes et des solutions.
return [{ json: {
  properties: { title: 'AFM - Journal des controles et corrections', locale: 'fr_FR' },
  sheets: [{ properties: { title: 'Journal', gridProperties: { frozenRowCount: 1 } } }],
  _entetes: """ + json.dumps(ENTETES) + r""",
} }];""")

JS_ENTETES = r"""const c = (r => r.body || r)($input.first().json);
if (c.error) throw new Error('Creation du classeur impossible : ' + c.error.message);
const ent = $('Definir le classeur de sortie').first().json._entetes;
return [{ json: { id: c.spreadsheetId, url: c.spreadsheetUrl,
                  valueInputOption: 'RAW',
                  data: [{ range: "'Journal'!A1", values: [ent] }] } }];"""

JS_FIN = r"""const maj = $input.first().json, M = maj.body || maj;
const creation = $('Ajouter les en-tetes').first().json;
const net = $('Nettoyer la colonne I').first().json;
return [{ json: {
  colonne_I_nettoyee: net.nb,
  cellules_nettoyees: net.touche,
  sortie_id: creation.id,
  sortie_url: creation.url,
  entetes_ecrites: M.totalUpdatedCells ?? 0,
  entetes_erreur: M.error ? M.error.message : null,
} }];"""

nodes = [
    {'name': 'Webhook', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2, 'position': [-1000, 300],
     'webhookId': 'afm-sortie-01',
     'parameters': {'httpMethod': 'GET', 'path': 'afm-sortie', 'responseMode': 'lastNode',
                    'options': {}}},

    http('Lister les onglets', [-780, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + GSHEET
         + '?fields=sheets.properties(title)'),
    code('Plages colonne I', [-560, 300], JS_PLAGES),
    http('Lire la colonne I', [-340, 300],
         '=https://sheets.googleapis.com/v4/spreadsheets/' + GSHEET
         + '/values:batchGet?{{ $json.ranges }}'),
    code('Nettoyer la colonne I', [-120, 300], JS_NETTOYER),
    http('Ecrire le nettoyage', [100, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + GSHEET + '/values:batchUpdate',
         'POST', '={{ JSON.stringify({valueInputOption:$json.valueInputOption,data:$json.data}) }}'),

    code('Definir le classeur de sortie', [320, 300], JS_CREER),
    http('Creer le classeur de sortie', [540, 300],
         'https://sheets.googleapis.com/v4/spreadsheets', 'POST',
         '={{ JSON.stringify({properties:$json.properties, sheets:$json.sheets}) }}'),
    code('Ajouter les en-tetes', [760, 300], JS_ENTETES),
    http('Ecrire les en-tetes', [980, 300],
         '=https://sheets.googleapis.com/v4/spreadsheets/{{ $json.id }}/values:batchUpdate',
         'POST', '={{ JSON.stringify({valueInputOption:$json.valueInputOption,data:$json.data}) }}'),
    code('Compte rendu', [1200, 300], JS_FIN),
]

seq = [n['name'] for n in nodes]
conns = {seq[i]: {'main': [[{'node': seq[i + 1], 'type': 'main', 'index': 0}]]}
         for i in range(len(seq) - 1)}

w = call('/workflows', 'POST', {'name': 'ZZ SORTIE', 'nodes': nodes, 'connections': conns,
                               'settings': {'executionOrder': 'v1'}})
call('/workflows/%s/activate' % w['id'], 'POST')
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'zzsortie.txt'), 'w').write(w['id'])
print('WF=' + w['id'])
