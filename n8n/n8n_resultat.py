# -*- coding: utf-8 -*-
"""
Rend le resultat de la mission LISIBLE directement dans n8n :

  1. des pense-betes sur la toile, qui nomment les 6 etapes de la procedure ;
  2. un noeud "Execution Data" : les chiffres cles apparaissent dans la LISTE
     des executions, sans avoir a ouvrir quoi que ce soit ;
  3. un dernier noeud "RESULTAT DE LA MISSION" qui relit le journal de sortie et
     renvoie UNE LIGNE PAR PROBLEME - n8n l'affiche alors comme un tableau.

Sans cela, le rapport etait un objet JSON imbrique dans le dernier noeud : correct,
mais invisible tant qu'on ne clique pas dedans.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
WF = 'RwJ7cZmZqvEa12ls'
SORTIE = '1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA'
CRED_SHEET = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            return json.load(r) if r.length != 0 else {}
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:1200]); raise


NOTES = [
    (-1240, 40, 620, 200, 4, """## Mission
La colonne **F "Montant endosse"** porte le chiffre exact.
La colonne **E "Montant Saisie SUSI"** doit lui etre alignee.

Perimetre : **onglets `AA` uniquement**. Les onglets `OUT`
appartiennent au partenaire et ne sont jamais lus.

**Le classeur de suivi n'est JAMAIS ecrit** : il est lu,
rien de plus. Le resultat corrige (E := F) et son
explication sont produits dans l'onglet **Corrections**
du **classeur de sortie**."""),

    (-800, 40, 900, 150, 5, """## Etapes 1 et 2 - Reperer et identifier
`Lister les onglets` -> `Plages AA` -> `Lire les fusions` -> `Lire les onglets AA` -> `Ecarts et reference`

**La detection se fait sur la colonne G "Coherence"**, la formule de l'operatrice : elle tient compte
des cellules fusionnees. Un `E != F` avec `G = 0` est une ligne SAINE (cas deja arbitre, ou F fusionnee).
La reference du bon de commande est lue en colonne A."""),

    (320, 40, 900, 150, 3, """## Etape 3 - Chercher dans le dossier Drive
`Fichiers du dossier BDC` -> `Filtrer SUSI` -> `Telecharger` -> `Lire les .xls` -> `Detail SUSI par lot`

On verifie que le bon de commande est bien dans le dossier partage, et on lit les exports SUSI
pour connaitre la saisie reelle, client par client. C'est ce qui permet d'expliquer l'ecart."""),

    (1400, 40, 700, 180, 6, """## Etapes 4 et 5 - Corriger et expliquer
`Construire le resultat corrige` -> `Creer l onglet` -> `Vider` -> `Ecrire le resultat corrige`

Sortie : onglet **Corrections**, colonne `E CORRIGE (= F)` + `Comment le probleme a ete resolu`.

**E := F quand les fusions de E et de F couvrent les memes lignes**, sans limite de montant.
On s'abstient quand F couvre plus de lignes que E : la colonne G y compare une ligne
a un total de bloc, et ecrire ecraserait une valeur juste."""),

    (2080, 40, 700, 180, 7, """## Etape 6 - Consigner
`Journal - Lire` -> `Construire` -> `Ajouter` -> `Chiffres cles` -> `Relire le resultat` -> `RESULTAT`

Le constat va dans le **classeur de sortie** : probleme rencontre, cause identifiee,
solution appliquee, reste a faire.

**Le dernier noeud affiche le bilan complet** : cliquez-le pour voir le tableau."""),
]

JS_RESULTAT = r"""// RESULTAT DE LA MISSION - le contenu de l'onglet "Corrections" du Google Sheet
// de sortie, tel que le noeud Google Sheets vient de le lire. Une ligne par bon
// de commande : E (faux), F (vrai), E CORRIGE (= F), et l'explication.
const SORTIE_URL = 'https://docs.google.com/spreadsheets/d/' + '1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA';
const lignes = $input.all().map(i => i.json).filter(r => r['Onglet suivi']);
if (!lignes.length) {
  return [{ json: { resultat: 'Aucune correction a ce passage.', google_sheet: SORTIE_URL } }];
}
return lignes.map(r => ({ json: {
  onglet: r['Onglet suivi'],
  ligne: r['Ligne'],
  cellule: r['Cellule'],
  reference_bon_de_commande: r['Reference bon de commande'],
  n_paiement: r['N Paiement'],
  E_montant_saisie_SUSI_faux: r['E - Montant Saisie SUSI (faux)'],
  F_montant_endosse_vrai: r['F - Montant endosse (vrai)'],
  E_CORRIGE: r['E CORRIGE (= F)'],
  ecart_corrige_eur: r['Ecart corrige (EUR)'],
  statut: r['Statut'],
  comment_le_probleme_a_ete_resolu: r['Comment le probleme a ete resolu'],
  google_sheet_de_sortie: SORTIE_URL,
} }));"""

JS_CHIFFRES = r"""// Chiffres cles, pour le noeud Execution Data qui suit : ils s'affichent alors
// dans la LISTE des executions, sans ouvrir le detail.
const ajout = $input.first().json, A = ajout.body || ajout;
const maj = $('Etape 4 - Ecrire le resultat corrige').first().json, M = maj.body || maj;
const items = $('Etape 5 - Expliquer et preparer').all()
  .map(i => i.json).filter(x => !x.aucune_anomalie);
const corr = items.filter(x => x.corrigible);
const part = items.filter(x => !x.corrigible);
const simulation = $('Parametres').first().json.mode_simulation === true;
const eur = v => (Math.round((Number(v) || 0) * 100) / 100).toFixed(2);

return [{ json: {
  mode: simulation ? 'SIMULATION' : 'REEL',
  ecarts_detectes: String(items.length),
  lignes_resultat: String(M.totalUpdatedRows || 0),
  colonne_E_corrigee: String(corr.length),
  a_examiner: String(part.length),
  montant_corrige_eur: eur(corr.reduce((s, x) => s + Math.abs(x.G || 0), 0)),
  journal_lignes_ajoutees: String((A.updates && A.updates.updatedRows) || 0),
  classeur_de_sortie: 'https://docs.google.com/spreadsheets/d/1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA',
  detail: corr.map(x => x.onglet + ' ' + x.cellule_E + ' : ' + eur(x.E_avant)
                        + ' -> ' + eur(x.F)).join(' | ') || 'aucune correction ce passage',
} }];"""

w = call('/workflows/' + WF)
noms = {n['name'] for n in w['nodes']}

# --- pense-betes
w['nodes'] = [n for n in w['nodes'] if n['type'] != 'n8n-nodes-base.stickyNote']
for i, (x, y, wd, ht, col, txt) in enumerate(NOTES, 1):
    w['nodes'].append({'name': 'Note %d' % i, 'type': 'n8n-nodes-base.stickyNote',
                       'typeVersion': 1, 'position': [x, y],
                       'parameters': {'content': txt, 'height': ht, 'width': wd, 'color': col}})

# --- queue : chiffres cles -> Execution Data -> relecture du journal -> RESULTAT
for mort in ['Rapport', 'Chiffres cles', 'Chiffres cles pour la liste',
             'Enregistrer les chiffres cles', 'Relire le resultat corrige',
             'RESULTAT - Google Sheet de sortie',
             'RESULTAT DE LA MISSION']:
    w['nodes'] = [n for n in w['nodes'] if n['name'] != mort]
    w['connections'].pop(mort, None)

w['nodes'] += [
    {'name': 'Chiffres cles', 'type': 'n8n-nodes-base.code', 'typeVersion': 2,
     'position': [3420, 300], 'parameters': {'jsCode': JS_CHIFFRES}},

    {'name': 'Enregistrer les chiffres cles', 'type': 'n8n-nodes-base.executionData',
     'typeVersion': 1, 'position': [3640, 300], 'parameters': {'dataToSave': {'values': [
         {'key': 'mode', 'value': '={{ $json.mode }}'},
         {'key': 'ecarts_detectes', 'value': '={{ $json.ecarts_detectes }}'},
         {'key': 'colonne_E_corrigee', 'value': '={{ $json.colonne_E_corrigee }}'},
         {'key': 'a_examiner', 'value': '={{ $json.a_examiner }}'},
         {'key': 'journal_lignes', 'value': '={{ $json.journal_lignes_ajoutees }}'},
         {'key': 'classeur_de_sortie', 'value': '={{ $json.classeur_de_sortie }}'},
         {'key': 'detail', 'value': '={{ $json.detail }}'},
     ]}}},

    {'name': 'RESULTAT - Google Sheet de sortie', 'type': 'n8n-nodes-base.googleSheets',
     'typeVersion': 4.7, 'position': [3860, 300], 'credentials': CRED_SHEET,
     'executeOnce': True,
     'parameters': {
         'documentId': {'__rl': True, 'value': SORTIE, 'mode': 'id'},
         'sheetName': {'__rl': True, 'value': 'Corrections', 'mode': 'name'},
         'options': {}}},

    {'name': 'RESULTAT DE LA MISSION', 'type': 'n8n-nodes-base.code', 'typeVersion': 2,
     'position': [4080, 300], 'parameters': {'jsCode': JS_RESULTAT}},
]

w['connections']['Journal - Ajouter au classeur de sortie'] = {
    'main': [[{'node': 'Chiffres cles', 'type': 'main', 'index': 0}]]}
w['connections']['Chiffres cles'] = {
    'main': [[{'node': 'Enregistrer les chiffres cles', 'type': 'main', 'index': 0}]]}
w['connections']['Enregistrer les chiffres cles'] = {
    'main': [[{'node': 'RESULTAT - Google Sheet de sortie', 'type': 'main', 'index': 0}]]}
w['connections']['RESULTAT - Google Sheet de sortie'] = {
    'main': [[{'node': 'RESULTAT DE LA MISSION', 'type': 'main', 'index': 0}]]}

call('/workflows/%s/deactivate' % WF, 'POST')
call('/workflows/' + WF, 'PUT', {'name': w['name'], 'nodes': w['nodes'],
                                'connections': w['connections'],
                                'settings': w.get('settings', {'executionOrder': 'v1'})})
call('/workflows/%s/activate' % WF, 'POST')
print('workflow enrichi : %d noeuds (%d pense-betes)'
      % (len([n for n in w['nodes'] if n['type'] != 'n8n-nodes-base.stickyNote']),
         len([n for n in w['nodes'] if n['type'] == 'n8n-nodes-base.stickyNote'])))
