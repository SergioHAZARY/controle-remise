# -*- coding: utf-8 -*-
"""
Test decisif : peut-on supprimer l'etape 0 (decoupe/redressement des PDF) ?

Piste : l'API Files d'Anthropic accepte 500 Mo, et un document reference par
file_id n'entre pas dans la limite de 32 Mo du corps de requete. Claude peut
alors lire les 100 pages du BDC directement - et au passage lire le n° client
imprime sur le bon de commande, qui est la cle de rapprochement la plus fiable.

Ce test se limite aux 3 premiers cheques pour rester peu couteux.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
WF = 'v1J2oN4y4EPnf8PD'
DOSSIER = '1uQ2FbmozWe9zRA4ABXIm49SIhgG4V-IQ'

CRED_DRIVE = {'googleDriveOAuth2Api': {'id': 'ATsSwKqCTCsvXnGa', 'name': 'Google Drive account 10'}}
CRED_ANTHR = {'anthropicApi': {'id': 'WEUBznmlueOuIdVm', 'name': 'Anthropic account'}}

SCHEMA = {
    "type": "object",
    "properties": {
        "nb_pages_vues": {"type": "integer"},
        "structure": {"type": "string", "description": "Comment les pages alternent (cheque / bon de commande)"},
        "cheques": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "page": {"type": "integer"},
                    "titulaire": {"type": "string"},
                    "montant_lettres": {"type": "string"},
                    "montant_chiffres": {"type": "string"},
                    "coherent": {"type": "boolean"},
                    "orientation": {"type": "string", "enum": ["droite", "renversee"]},
                    "no_client_bdc": {"type": "string", "description": "N° Client imprime sur le bon de commande voisin"},
                    "confiance": {"type": "string", "enum": ["haute", "moyenne", "basse"]},
                },
                "required": ["page", "titulaire", "montant_lettres", "montant_chiffres",
                             "coherent", "orientation", "no_client_bdc", "confiance"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["nb_pages_vues", "structure", "cheques"],
    "additionalProperties": False,
}

PROMPT = ("Ce PDF est un lot de bons de commande Atlas For Men. Les pages alternent : "
          "page paire = un cheque bancaire, page impaire = le bon de commande du meme client.\n\n"
          "Pour ce TEST, ne traite que les 3 PREMIERS cheques (pages 1, 3 et 5 du document).\n\n"
          "Pour chacun : le nom imprime du titulaire du compte, le montant en toutes lettres "
          "converti au format 00.00, le montant de la case chiffres, et le N° Client imprime "
          "sur le bon de commande qui suit.\n"
          "coherent = false des que lettres et chiffres different (c'est un cas metier reel, "
          "signale-le sans trancher). orientation = \"renversee\" si le scan est a 180 degres. "
          "confiance = \"basse\" des qu'un chiffre est ambigu.\n\n"
          "Indique aussi combien de pages compte le document et confirme l'alternance observee.")


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:1200]); raise


nodes = [
    {'name': 'Webhook', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2, 'position': [-700, 300],
     'parameters': {'httpMethod': 'GET', 'path': 'afm-diagnostic', 'responseMode': 'responseNode',
                    'options': {}}, 'webhookId': 'afm-diagnostic-0001'},

    {'name': 'Un PDF', 'type': 'n8n-nodes-base.googleDrive', 'typeVersion': 3,
     'position': [-480, 300], 'credentials': CRED_DRIVE,
     'parameters': {'resource': 'fileFolder', 'searchMethod': 'query',
                    'queryString': "'%s' in parents and name contains '50CH12 BDC' and trashed = false" % DOSSIER,
                    'options': {}}},

    {'name': 'Telecharger le PDF', 'type': 'n8n-nodes-base.googleDrive', 'typeVersion': 3,
     'position': [-260, 300], 'credentials': CRED_DRIVE,
     'parameters': {'operation': 'download',
                    'fileId': {'__rl': True, 'value': '={{ $json.id }}', 'mode': 'id'},
                    'options': {}}},

    # Upload multipart vers l'API Files (limite 500 Mo, hors limite de 32 Mo du corps)
    {'name': 'Upload Files API', 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2,
     'position': [-40, 300], 'credentials': CRED_ANTHR, 'onError': 'continueRegularOutput',
     'parameters': {
         'method': 'POST', 'url': 'https://api.anthropic.com/v1/files',
         'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'anthropicApi',
         'sendHeaders': True, 'headerParameters': {'parameters': [
             {'name': 'anthropic-version', 'value': '2023-06-01'},
             {'name': 'anthropic-beta', 'value': 'files-api-2025-04-14'},
         ]},
         'contentType': 'multipart-form-data',
         'sendBody': True,
         'bodyParameters': {'parameters': [
             {'parameterType': 'formBinaryData', 'name': 'file', 'inputDataFieldName': 'data'},
         ]},
         'options': {'timeout': 600000, 'response': {'response': {'fullResponse': True, 'neverError': True}}},
     }},

    {'name': 'Claude lit le PDF', 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2,
     'position': [180, 300], 'credentials': CRED_ANTHR, 'onError': 'continueRegularOutput',
     'parameters': {
         'method': 'POST', 'url': 'https://api.anthropic.com/v1/messages',
         'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'anthropicApi',
         'sendHeaders': True, 'headerParameters': {'parameters': [
             {'name': 'anthropic-version', 'value': '2023-06-01'},
             {'name': 'anthropic-beta', 'value': 'files-api-2025-04-14'},
         ]},
         'sendBody': True, 'specifyBody': 'json',
         'jsonBody': '={{ JSON.stringify({\n'
                     '  model: "claude-opus-5", max_tokens: 16000,\n'
                     '  output_config: { effort: "high", format: { type: "json_schema", schema: '
                     + json.dumps(SCHEMA) + ' } },\n'
                     '  messages: [ { role: "user", content: [\n'
                     '    { type: "document", source: { type: "file", file_id: $json.body.id } },\n'
                     '    { type: "text", text: ' + json.dumps(PROMPT) + ' }\n'
                     '  ] } ]\n'
                     '}) }}',
         'options': {'timeout': 900000, 'response': {'response': {'fullResponse': True, 'neverError': True}}},
     }},

    {'name': 'Rapport', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [400, 300],
     'parameters': {'jsCode': """const up = $('Upload Files API').first().json;
const ms = $input.first().json;
const U = up.body || up, M = ms.body || ms;

let lu = null;
if (Array.isArray(M.content)) {
  const t = M.content.find(b => b.type === 'text');
  try { lu = JSON.parse(t.text); } catch (e) { lu = { parse_erreur: String(e), brut: t && t.text }; }
}
return [{ json: {
  upload_status: up.statusCode ?? '?',
  file_id: U.id ?? null,
  taille_octets: U.size_bytes ?? null,
  upload_erreur: U.error ? U.error.message : null,

  messages_status: ms.statusCode ?? '?',
  stop_reason: M.stop_reason ?? null,
  modele: M.model ?? null,
  usage: M.usage ? { entree: M.usage.input_tokens, sortie: M.usage.output_tokens } : null,
  messages_erreur: M.error ? M.error.message : null,
  lecture: lu,
}}];"""}},

    {'name': 'Reponse', 'type': 'n8n-nodes-base.respondToWebhook', 'typeVersion': 1,
     'position': [620, 300], 'parameters': {'respondWith': 'allIncomingItems', 'options': {}}},
]

seq = ['Webhook', 'Un PDF', 'Telecharger le PDF', 'Upload Files API',
       'Claude lit le PDF', 'Rapport', 'Reponse']
conns = {seq[i]: {'main': [[{'node': seq[i + 1], 'type': 'main', 'index': 0}]]}
         for i in range(len(seq) - 1)}

call('/workflows/%s/deactivate' % WF, 'POST')
call('/workflows/%s' % WF, 'PUT', {'name': 'ZZ TEMP - diagnostic acces Sheet AFM',
                                   'nodes': nodes, 'connections': conns,
                                   'settings': {'executionOrder': 'v1'}})
call('/workflows/%s/activate' % WF, 'POST')
print('test API Files actif')
