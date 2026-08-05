# -*- coding: utf-8 -*-
"""Declenche un passage de la procedure : ajoute un webhook, l'appelle, le retire.
Le workflow reste propre - seuls le declencheur planifie et le lancement manuel
subsistent une fois le passage termine."""
import json, os, sys, urllib.request
BASE = 'https://dev-ai.app.n8n.cloud/api/v1'; KEY = os.environ['N8N_KEY']
WF = 'RwJ7cZmZqvEa12ls'


def call(p, m='GET', d=None):
    rq = urllib.request.Request(BASE + p, method=m, data=json.dumps(d).encode() if d else None,
                                headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(rq, timeout=300) as r:
        return json.load(r) if r.length != 0 else {}


def maj(w):
    call('/workflows/%s/deactivate' % WF, 'POST')
    call('/workflows/' + WF, 'PUT', {'name': w['name'], 'nodes': w['nodes'],
                                     'connections': w['connections'],
                                     'settings': w.get('settings', {'executionOrder': 'v1'})})
    call('/workflows/%s/activate' % WF, 'POST')


w = call('/workflows/' + WF)
w['nodes'].append({'name': 'ZZ lancement', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2,
                   'position': [-1200, 700], 'webhookId': 'afm-go-01',
                   'parameters': {'httpMethod': 'GET', 'path': 'afm-go',
                                  'responseMode': 'lastNode', 'options': {}}})
w['connections']['ZZ lancement'] = {'main': [[{'node': 'Parametres', 'type': 'main', 'index': 0}]]}
maj(w)
try:
    urllib.request.urlopen('https://dev-ai.app.n8n.cloud/webhook/afm-go', timeout=300).read()
except Exception as e:
    print('appel :', type(e).__name__)
finally:
    w = call('/workflows/' + WF)
    w['nodes'] = [n for n in w['nodes'] if n['name'] != 'ZZ lancement']
    w['connections'].pop('ZZ lancement', None)
    maj(w)
print('passage declenche, webhook retire')
