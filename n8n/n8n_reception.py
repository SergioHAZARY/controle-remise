# -*- coding: utf-8 -*-
"""
WORKFLOW "AFM 3 - Reception du controle local"

Declenche par le script local (verifier_et_declencher.py --envoyer).
Recoit la lecture des cheques deja verifiee en local, puis :
  * ETAPE 3 cote Drive : verifie que le PDF du bon de commande et les exports SUSI
    de chaque lot sont bien presents dans le dossier partage ;
  * localise la ligne de chaque lot dans les onglets AA du suivi ;
  * ETAPE 6 : ecrit en colonne I un commentaire NOMINATIF, client par client.

Repartition des roles, pour que deux workflows ne se disputent pas la meme cellule :
  - "AFM - Procedure de correction" corrige la colonne E (E := F) au niveau du lot ;
  - celui-ci n'ecrit QUE la colonne I, avec le detail client que seuls les cheques
    revelent (RICHER sous-credite de 1,00 EUR, cheque de BARBIER incoherent...).
La colonne J reste au partenaire : jamais touchee.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
GSHEET = '1fywWRJK9c9Gj5X0UfFKd5EVIwrbRE-7NSezmF90q3E0'
DOSSIER = '1uQ2FbmozWe9zRA4ABXIm49SIhgG4V-IQ'
SORTIE = '1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA'   # classeur de sortie (journal)

CRED_DRIVE = {'googleDriveOAuth2Api': {'id': 'ATsSwKqCTCsvXnGa', 'name': 'Google Drive account 10'}}
CRED_SHEET = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}
REP = {'response': {'response': {'fullResponse': True, 'neverError': True}}, 'timeout': 300000}


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r) if r.length != 0 else {}
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:1500]); raise


def http(nom, pos, url, cred, method='GET', body=None, once=False):
    p = {'url': url, 'method': method, 'authentication': 'predefinedCredentialType',
         'nodeCredentialType': list(cred.keys())[0], 'options': dict(REP)}
    if body:
        p.update({'sendBody': True, 'specifyBody': 'json', 'jsonBody': body})
    n = {'name': nom, 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2, 'position': pos,
         'parameters': p, 'credentials': cred}
    if once:
        n['executeOnce'] = True
    return n


def code(nom, pos, js):
    return {'name': nom, 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': pos,
            'parameters': {'jsCode': js}}


JS_CHARGE = r"""// La charge utile envoyee par le script local.
const b = $input.first().json.body || $input.first().json;
if (!b || !Array.isArray(b.lots)) {
  throw new Error("Charge utile inattendue : attendu { lots, cheques, susi, anomalies }.");
}
return [{ json: {
  lots: b.lots, cheques: b.cheques || [], susi: b.susi || [],
  anomalies: b.anomalies || [], verification_locale: b.verification_locale || {},
  codes_lots: b.lots.map(l => l.lot),
  // La reference datee est la seule cle sure : '50CH12' existe aussi le 10/07.
  refs: Object.fromEntries(b.lots.map(l => [l.lot, l.reference || ''])),
} }];"""

JS_DRIVE = r"""// ETAPE 3 cote Drive : pour chaque lot recu, le PDF du bon de commande et les
// exports SUSI sont-ils bien dans le dossier partage ?
const charge = $('Charge utile locale').first().json;
const fichiers = $input.all().map(i => i.json.name || '').filter(Boolean);

// '50CH12' ne doit pas matcher a l'interieur de '50CH120' : on borne le motif.
const borne = lot => new RegExp('(?:^|[^0-9A-Za-z])' + lot + '(?![0-9])');

const controle = {};
for (const lot of charge.codes_lots) {
  const ref = charge.refs[lot];
  // on cherche d'abord la reference datee ; a defaut, le code de lot borne
  const t = ref ? fichiers.filter(f => f.includes(ref))
                : fichiers.filter(f => borne(lot).test(f));
  controle[lot] = {
    pdf: t.filter(f => /\.pdf$/i.test(f)),
    xls: t.filter(f => /\.xls/i.test(f)),
  };
}
return [{ json: { controle_drive: controle, nb_fichiers_dossier: fichiers.length } }];"""

JS_PLAGES = r"""const b = (r => r.body || r)($input.first().json);
if (b.error) throw new Error('Lecture du classeur impossible : ' + b.error.message);
const onglets = (b.sheets || []).map(s => s.properties.title).filter(t => /^AA /.test(t));
const ranges = onglets.map(t => 'ranges=' + encodeURIComponent("'" + t + "'!A1:L2000")).join('&');
return [{ json: { onglets, nb_onglets: onglets.length, ranges } }];"""

JS_LOCALISER = r"""// Localiser la ligne de chaque lot dans les onglets AA.
// La colonne A ressemble a '09072026FR ATLAS III FID 50CH22' : on borne le motif
// pour que '50CH1' ne matche pas '50CH12'.
const charge = $('Charge utile locale').first().json;
const b = (r => r.body || r)($input.first().json);
if (b.error) throw new Error('batchGet a echoue : ' + b.error.message);

const eur = v => Math.round((Number(v) || 0) * 100) / 100;
const nb = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : eur(v);

const trouve = {};
for (const vr of (b.valueRanges || [])) {
  const onglet = (vr.range.match(/^'?(.*?)'?!/) || [])[1];
  const rows = vr.values || [];
  for (let i = 0; i < rows.length; i++) {
    const ref = String(rows[i][0] ?? '').trim();
    if (!ref) continue;
    for (const lot of charge.codes_lots) {
      const attendue = charge.refs[lot];
      // Comparaison sur la reference DATEE. Le code de lot seul ferait atterrir le
      // commentaire du 09/07 sur l'onglet du 10/07, qui porte le meme '50CH12'.
      const ok = attendue
        ? ref.replace(/\s+/g, ' ') === attendue.replace(/\s+/g, ' ')
        : new RegExp('(?:^|[^0-9A-Za-z])' + lot + '(?![0-9])').test(ref);
      if (!ok) continue;
      const E = nb(rows[i][4]), F = nb(rows[i][5]);
      // on retient la ligne porteuse des montants (les lots scindes en ont deux)
      if (trouve[lot] && !(E !== null && F !== null)) continue;
      trouve[lot] = { onglet, ligne: i + 1, reference: ref,
                      no_paiement: String(rows[i][3] ?? '').trim(),
                      E, F, G: nb(rows[i][6]),
                      commentaire_existant: String(rows[i][8] ?? '') };
    }
  }
}
return [{ json: { lignes_suivi: trouve } }];"""

JS_JOURNAL = r"""// Le classeur de SORTIE : un probleme par ligne, nomme, avec sa cause,
// la solution et ce qui reste a faire. La colonne I du suivi n'est plus touchee :
// elle est reservee aux notes de l'agent.
const charge = $('Charge utile locale').first().json;
const drive = $('Etape 3 - Verifier le dossier Drive').first().json.controle_drive;
const suivi = $input.first().json.lignes_suivi;
const jour = new Date().toISOString().slice(0, 10);
const n2 = v => (v === null || v === undefined || v === '') ? '' : Number(v).toFixed(2);
const SRC = 'AFM 3 - Reception du controle local';

const values = [], compte = [];
for (const lot of charge.lots) {
  const L = suivi[lot.lot] || {};
  const d = drive[lot.lot] || { pdf: [], xls: [] };
  const mien = charge.anomalies.filter(a => a.lot === lot.lot);
  const base = [jour, L.onglet || '', L.ligne || '', L.reference || lot.reference || '',
                L.no_paiement || ''];
  const ecartLC = Math.round((lot.lettres - lot.chiffres) * 100) / 100;

  // 1. une ligne de synthese par lot : ce que la lecture des cheques a donne
  values.push([...base, 'INFORMATION', 'Synthese de la lecture des cheques', '',
    n2(lot.lettres), '', n2(L.E), n2(L.F), n2(L.G),
    'Lecture des ' + lot.nb + ' cheques : ' + n2(lot.lettres) + ' EUR en lettres, '
      + n2(lot.chiffres) + ' EUR en chiffres.',
    (d.pdf.length ? 'Bon de commande present dans le dossier Drive'
                  : 'BON DE COMMANDE ABSENT du dossier Drive')
      + ' ; ' + (d.xls.length ? d.xls.length + ' export(s) SUSI present(s)'
                              : 'AUCUN export SUSI') + '. '
      + (ecartLC === 0 ? 'Lettres et chiffres concordent sur les ' + lot.nb + ' cheques.'
                       : 'Ecart lettres/chiffres de ' + n2(ecartLC) + ' EUR.'),
    'Lecture effectuee en local et rapprochee des exports SUSI.',
    mien.length ? mien.length + ' point(s) a traiter sur ce lot.' : '', SRC]);

  // 2. une ligne par probleme, avec le client nomme
  for (const a of mien) {
    const client = a.titulaire || a.client_susi || '';
    let probleme = a.detail || '', cause = '', solution = '', reste = '';

    if (a.type === 'MONTANT SUSI ERRONE') {
      probleme = 'Le montant saisi dans SUSI (' + n2(a.susi) + ' EUR) differe du cheque ('
               + n2(a.cheque) + ' EUR).';
      cause = 'Erreur de saisie : ' + (a.ecart > 0 ? 'sur-credit' : 'sous-credit') + ' de '
            + n2(Math.abs(a.ecart)) + ' EUR pour ce client.';
      solution = 'Signale. La correction se fait dans SUSI, hors de portee de l automatisation.';
      reste = 'Corriger la saisie SUSI de ' + client + ' : ' + n2(a.susi) + ' -> '
            + n2(a.cheque) + ' EUR.';
    } else if (a.type === 'CHEQUE INCOHERENT') {
      probleme = 'Le cheque porte deux montants differents : ' + n2(a.lettres)
               + ' EUR en lettres, ' + n2(a.chiffres) + ' EUR en chiffres.';
      cause = 'Erreur du client sur son propre cheque, pas une erreur de saisie. '
            + 'SUSI saisit les lettres, la banque endosse les chiffres : un ecart de '
            + n2(Math.abs(a.ecart)) + ' EUR nait mecaniquement.';
      solution = 'Signale sans arbitrage : l automatisation ne tranche pas lettres contre chiffres.';
      reste = 'Arbitrer avec la banque, puis aligner SUSI sur le montant retenu.';
    } else if (a.type === 'CHEQUE NON SAISI') {
      probleme = 'Cheque de ' + n2(a.montant) + ' EUR present dans le bon de commande, '
               + 'aucune ligne SUSI correspondante.';
      cause = 'Le paiement n a pas ete saisi.';
      solution = 'Signale.';
      reste = 'Saisir le paiement de ' + client + ' (' + n2(a.montant) + ' EUR) dans SUSI.';
    } else if (a.type === 'SAISI SANS CHEQUE') {
      probleme = 'Paiement de ' + n2(a.susi) + ' EUR saisi dans SUSI sans cheque correspondant.';
      cause = 'Soit le cheque manque au bon de commande, soit le paiement releve d un autre lot.';
      solution = 'Signale.';
      reste = 'Retrouver le cheque de ' + client + ', ou rattacher le paiement au bon lot.';
    } else if (a.type === 'PAIEMENT ANNULE') {
      probleme = 'Paiement de ' + n2(a.susi) + ' EUR saisi puis annule.';
      cause = 'Effet net nul : n explique aucun ecart.';
      solution = 'Aucune action : signale pour memoire.';
    } else {
      cause = 'Lecture du cheque peu fiable.';
      solution = 'Non tranche par l automatisation.';
      reste = 'Verifier le cheque n.' + (a.no_cheque || '?') + ' a l oeil.';
    }

    values.push([...base, a.gravite, a.type, client,
      n2(a.cheque !== undefined ? a.cheque : a.lettres), n2(a.susi),
      n2(L.E), n2(L.F), n2(L.G), probleme, cause, solution, reste, SRC]);
  }

  compte.push({ lot: lot.lot, onglet: L.onglet || null, ligne: L.ligne || null,
                reference: L.reference || null, anomalies: mien.length,
                localise: !!L.onglet });
}
return [{ json: { values, compte, nb: values.length } }];"""

JS_REPONSE = ('const SORTIE_ID = "%s";' % SORTIE) + r"""
const ajout = $input.first().json, A = ajout.body || ajout;
const prep = $('Journal - Construire les lignes').first().json;
const charge = $('Charge utile locale').first().json;
const g = n => charge.anomalies.filter(a => a.gravite === n).length;
return [{ json: {
  recu_le: new Date().toISOString(),
  verification_locale: charge.verification_locale,
  lots: charge.lots.length,
  cheques_lus: charge.cheques.length,
  anomalies: { bloquants: g('BLOQUANT'), a_arbitrer: g('A ARBITRER'),
               a_revoir: g('REVUE'), information: g('INFORMATION') },
  journal: { status: ajout.statusCode ?? '?',
             lignes_ajoutees: (A.updates && A.updates.updatedRows) || 0,
             erreur: A.error ? A.error.message : null,
             url: 'https://docs.google.com/spreadsheets/d/' + SORTIE_ID },
  detail: prep.compte,
} }];"""

nodes = [
    {'name': 'Webhook (declenche en local)', 'type': 'n8n-nodes-base.webhook', 'typeVersion': 2,
     'position': [-980, 300], 'webhookId': 'afm-controle-local-01',
     'parameters': {'httpMethod': 'POST', 'path': 'afm-controle-local',
                    'responseMode': 'responseNode', 'options': {'rawBody': False}}},

    code('Charge utile locale', [-760, 300], JS_CHARGE),

    {'name': 'Fichiers du dossier BDC', 'type': 'n8n-nodes-base.googleDrive', 'typeVersion': 3,
     'position': [-540, 300], 'credentials': CRED_DRIVE, 'executeOnce': True,
     'parameters': {'resource': 'fileFolder', 'searchMethod': 'query',
                    'queryString': "'%s' in parents and trashed = false" % DOSSIER,
                    'options': {}}},

    code('Etape 3 - Verifier le dossier Drive', [-320, 300], JS_DRIVE),

    http('Lister les onglets', [-100, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + GSHEET
         + '?fields=sheets.properties(title)', CRED_SHEET),
    code('Plages des onglets AA', [120, 300], JS_PLAGES),
    http('Lire les onglets AA', [340, 300],
         '=https://sheets.googleapis.com/v4/spreadsheets/' + GSHEET
         + '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&{{ $json.ranges }}', CRED_SHEET),

    code('Localiser les lots dans le suivi', [560, 300], JS_LOCALISER),
    code('Journal - Construire les lignes', [780, 300], JS_JOURNAL),

    http('Journal - Ajouter au classeur de sortie', [1000, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE
         + '/values/Journal!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
         CRED_SHEET, 'POST', '={{ JSON.stringify({values: $json.values}) }}'),

    code('Compte rendu', [1220, 300], JS_REPONSE),

    {'name': 'Reponse au script local', 'type': 'n8n-nodes-base.respondToWebhook',
     'typeVersion': 1, 'position': [1440, 300],
     'parameters': {'respondWith': 'allIncomingItems', 'options': {}}},
]

seq = ['Webhook (declenche en local)', 'Charge utile locale', 'Fichiers du dossier BDC',
       'Etape 3 - Verifier le dossier Drive', 'Lister les onglets', 'Plages des onglets AA',
       'Lire les onglets AA', 'Localiser les lots dans le suivi',
       'Journal - Construire les lignes', 'Journal - Ajouter au classeur de sortie',
       'Compte rendu', 'Reponse au script local']
conns = {seq[i]: {'main': [[{'node': seq[i + 1], 'type': 'main', 'index': 0}]]}
         for i in range(len(seq) - 1)}

payload = {'name': 'AFM 3 - Reception du controle local', 'nodes': nodes,
           'connections': conns, 'settings': {'executionOrder': 'v1'}}

ex = [w for w in call('/workflows?limit=200')['data'] if w['name'] == payload['name']]
if ex:
    call('/workflows/%s/deactivate' % ex[0]['id'], 'POST')
    r = call('/workflows/' + ex[0]['id'], 'PUT', payload); wid = ex[0]['id']
else:
    r = call('/workflows', 'POST', payload); wid = r['id']
call('/workflows/%s/activate' % wid, 'POST')
print('AFM 3 actif :', wid)
print('webhook : https://dev-ai.app.n8n.cloud/webhook/afm-controle-local')
