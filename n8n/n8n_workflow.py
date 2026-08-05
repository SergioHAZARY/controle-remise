# -*- coding: utf-8 -*-
"""
Cree le workflow "AFM - Controle BDC (cheques) vs SUSI" sur dev-ai.app.n8n.cloud.

Le workflow est cree INACTIF et n'est PAS execute : il ecrit dans le Google Sheet
de suivi, on ne le declenche qu'apres relecture.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']

CRED_DRIVE = {'googleDriveOAuth2Api': {'id': 'ATsSwKqCTCsvXnGa', 'name': 'Google Drive account 10'}}
CRED_SHEET = {'googleSheetsOAuth2Api': {'id': 'UQsJBYlYRMVkoRa6', 'name': 'Google Sheets account 9'}}
CRED_ANTHR = {'anthropicApi': {'id': 'WEUBznmlueOuIdVm', 'name': 'Anthropic account'}}

# --- schema JSON impose a la reponse de Claude -------------------------------
SCHEMA = {
    "type": "object",
    "properties": {
        "titulaire": {"type": "string", "description": "Nom imprime du titulaire du compte, en majuscules"},
        "banque": {"type": "string", "description": "Nom de la banque"},
        "montant_lettres": {"type": "string", "description": "Montant ecrit en toutes lettres, converti au format 00.00 ; chaine vide si illisible"},
        "montant_chiffres": {"type": "string", "description": "Montant de la case chiffres, format 00.00 ; chaine vide si illisible"},
        "coherent": {"type": "boolean", "description": "true si lettres et chiffres designent le meme montant"},
        "confiance": {"type": "string", "enum": ["haute", "moyenne", "basse"]},
        "orientation": {"type": "string", "enum": ["droite", "renversee", "illisible"]},
        "commentaire": {"type": "string", "description": "Ce qui rend la lecture incertaine, en une phrase ; vide si tout est net"},
    },
    "required": ["titulaire", "banque", "montant_lettres", "montant_chiffres",
                 "coherent", "confiance", "orientation", "commentaire"],
    "additionalProperties": False,
}

PROMPT = (
    "Tu lis un cheque bancaire francais. Releve EXACTEMENT ce qui est ecrit, sans rien deviner.\n\n"
    "1. titulaire : le nom IMPRIME du titulaire du compte (pas la signature).\n"
    "2. montant_lettres : le montant en toutes lettres, converti en nombre. "
    "Exemple : \"cinquante neuf euros et soixante dix sept\" -> 59.77. "
    "Attention a \"vingt et un\" (21) souvent confondu avec \"vingt\" (20).\n"
    "3. montant_chiffres : le montant de la case chiffres a droite. "
    "Le 7 continental s'ecrit avec une boucle et se confond avec un 2 : un 2 a une base plate.\n"
    "4. coherent : false des que les deux montants different, meme d'un centime. "
    "C'est un cas metier reel (le client s'est trompe), PAS une erreur de lecture : signale-le, ne tranche pas.\n"
    "5. confiance : \"basse\" des qu'un chiffre est ambigu (8/9, 2/7, 0/6) ou l'ecriture douteuse. "
    "Mieux vaut declarer \"basse\" que deviner : ces cheques partiront en revue humaine.\n"
    "6. orientation : \"renversee\" si le scan est a 180 degres (lis-le quand meme et signale-le).\n\n"
    "Si un montant est illisible, renvoie une chaine vide plutot qu'une valeur inventee."
)


def n(nom, typ, ver, pos, params, creds=None, extra=None):
    d = {'parameters': params, 'name': nom, 'type': typ, 'typeVersion': ver, 'position': pos}
    if creds:
        d['credentials'] = creds
    if extra:
        d.update(extra)
    return d


nodes = [
    n('Declencheur manuel', 'n8n-nodes-base.manualTrigger', 1, [-460, 300], {}),

    n('Etape 1 - Parametres', 'n8n-nodes-base.set', 3.4, [-240, 300], {
        'assignments': {'assignments': [
            {'id': 'a1', 'name': 'dossier_bdc', 'type': 'string',
             'value': '1uQ2FbmozWe9zRA4ABXIm49SIhgG4V-IQ'},
            {'id': 'a2', 'name': 'dossier_images_preparees', 'type': 'string',
             'value': 'A_RENSEIGNER_id_du_sous_dossier_cheques_redresses'},
            {'id': 'a3', 'name': 'id_sheet_suivi', 'type': 'string',
             'value': 'A_RENSEIGNER_id_du_Google_Sheet_de_suivi'},
            {'id': 'a4', 'name': 'onglet_suivi', 'type': 'string', 'value': 'AA 09-07'},
            {'id': 'a5', 'name': 'modele', 'type': 'string', 'value': 'claude-opus-5'},
        ]},
        'options': {},
    }),

    # ---------- Branche A : controle des totaux (sans vision) ----------
    n('Etape 2 - Drive : exports SUSI', 'n8n-nodes-base.googleDrive', 3, [40, 120], {
        'resource': 'fileFolder',
        'searchMethod': 'query',
        'queryString': "name contains 'SUSI' and mimeType != 'application/vnd.google-apps.folder'",
        'filter': {'folderId': {'__rl': True, 'value': '={{ $json.dossier_bdc }}', 'mode': 'id'}},
        'options': {},
    }, CRED_DRIVE),

    n('Etape 3 - Telecharger export SUSI', 'n8n-nodes-base.googleDrive', 3, [260, 120], {
        'operation': 'download',
        'fileId': {'__rl': True, 'value': '={{ $json.id }}', 'mode': 'id'},
        'options': {},
    }, CRED_DRIVE),

    n('Etape 4 - Lire le .xls', 'n8n-nodes-base.extractFromFile', 1, [480, 120], {
        'operation': 'xls',
        'options': {'headerRow': False, 'rawData': True},
    }),

    n('Etape 5 - Totaux SUSI par lot', 'n8n-nodes-base.code', 2, [700, 120], {
        'jsCode': """// Somme des paiements SUSI, nette des annulations, par lot.
// C'est ce total qui doit figurer en colonne E du suivi - jamais le montant endosse.
const parLot = {};
for (const item of $input.all()) {
  const l = item.json;
  const lot = String(l.row_5 ?? l.Lot ?? '').trim();          // colonne "Lot"
  if (!/^P\\d+/.test(lot)) continue;                           // ignore les en-tetes
  const paiement   = parseFloat(String(l.row_12 ?? 0).replace(',', '')) || 0;
  const annulation = parseFloat(String(l.row_15 ?? 0).replace(',', '')) || 0;
  const crm        = String(l.row_7 ?? '').trim();
  const nom        = String(l.row_9 ?? '').trim();
  parLot[lot] = parLot[lot] || { lot, net: 0, nb: 0, lignes: [] };
  parLot[lot].net += paiement - annulation;
  parLot[lot].nb  += 1;
  parLot[lot].lignes.push({ crm, nom, paiement, annulation, net: paiement - annulation });
}
return Object.values(parLot).map(v => ({ json: { ...v, net: Math.round(v.net * 100) / 100 } }));""",
    }),

    n('Etape 6 - Lire le suivi (onglet AA)', 'n8n-nodes-base.googleSheets', 4.7, [920, 120], {
        'documentId': {'__rl': True, 'value': "={{ $('Etape 1 - Parametres').first().json.id_sheet_suivi }}", 'mode': 'id'},
        'sheetName': {'__rl': True, 'value': "={{ $('Etape 1 - Parametres').first().json.onglet_suivi }}", 'mode': 'name'},
        'options': {'dataLocationOnSheet': {'values': {'headerRow': 1, 'rangeDefinition': 'detectAutomatically'}}},
    }, CRED_SHEET),

    n('Etape 7 - CONTROLE 1 : colonne E vs SUSI', 'n8n-nodes-base.code', 2, [1140, 120], {
        'jsCode': """// LE controle qui aurait attrape les 4 lots du 09/07 : la colonne E doit valoir
// la saisie SUSI reelle. Quand on y recopie le montant endosse, G tombe a 0 et
// masque l'ecart. On compare donc E a la somme des exports, pas E a F.
const susi = {};
for (const it of $('Etape 5 - Totaux SUSI par lot').all()) susi[it.json.lot] = it.json;

const out = [];
for (const it of $input.all()) {
  const r = it.json;
  const lotNo = String(r['N° Paiement'] ?? '').trim();
  const ref = susi[lotNo];
  if (!ref) continue;

  const E = parseFloat(r['Montant Saisie SUSI']) || 0;
  const F = parseFloat(r['Montant endossé'])     || 0;
  const ecartE = Math.round((E - ref.net) * 100) / 100;

  out.push({ json: {
    lot: r['N° lot'], no_paiement: lotNo,
    E, F, susi_net: ref.net, nb_paiements: ref.nb,
    ecart_E_vs_SUSI: ecartE,
    anomalie: ecartE !== 0,
    diagnostic: ecartE === 0
      ? 'Colonne E conforme a la saisie SUSI.'
      : (Math.abs(ecartE - (E - F)) < 0.005
          ? 'Colonne E porte le montant ENDOSSE au lieu du montant saisi : G affiche 0 a tort.'
          : 'Colonne E (' + E.toFixed(2) + ') differe de la saisie SUSI reelle (' + ref.net.toFixed(2) + ').'),
    lignes: ref.lignes,
  }});
}
return out;""",
    }),

    # ---------- Branche B : lecture des cheques par vision ----------
    n('Etape 8 - Drive : images de cheques', 'n8n-nodes-base.googleDrive', 3, [40, 480], {
        'resource': 'fileFolder',
        'searchMethod': 'query',
        'queryString': "name contains 'chq_' and mimeType contains 'image/'",
        'filter': {'folderId': {'__rl': True, 'value': '={{ $json.dossier_images_preparees }}', 'mode': 'id'}},
        'options': {},
    }, CRED_DRIVE),

    n('Etape 9 - Boucle par cheque', 'n8n-nodes-base.splitInBatches', 3, [260, 480], {
        'batchSize': 1, 'options': {},
    }),

    n('Etape 10 - Telecharger l\'image', 'n8n-nodes-base.googleDrive', 3, [480, 560], {
        'operation': 'download',
        'fileId': {'__rl': True, 'value': '={{ $json.id }}', 'mode': 'id'},
        'options': {},
    }, CRED_DRIVE),

    n('Etape 11 - Image en base64', 'n8n-nodes-base.code', 2, [700, 560], {
        'jsCode': """// L'API Anthropic attend l'image en base64 dans le corps JSON.
const out = [];
for (let i = 0; i < $input.all().length; i++) {
  const item = $input.all()[i];
  const bin = item.binary.data;
  const buf = await this.helpers.getBinaryDataBuffer(i, 'data');
  out.push({ json: {
    fichier: bin.fileName,
    media_type: bin.mimeType || 'image/jpeg',
    b64: buf.toString('base64'),
  }});
}
return out;""",
    }),

    n('Etape 12 - Claude lit le cheque', 'n8n-nodes-base.httpRequest', 4.2, [920, 560], {
        'method': 'POST',
        'url': 'https://api.anthropic.com/v1/messages',
        'authentication': 'predefinedCredentialType',
        'nodeCredentialType': 'anthropicApi',
        'sendHeaders': True,
        'headerParameters': {'parameters': [
            {'name': 'anthropic-version', 'value': '2023-06-01'},
            {'name': 'anthropic-beta', 'value': 'server-side-fallback-2026-07-01'},
        ]},
        'sendBody': True,
        'specifyBody': 'json',
        'jsonBody': '={{ JSON.stringify({\n'
                    '  model: $(\'Etape 1 - Parametres\').first().json.modele,\n'
                    '  max_tokens: 8000,\n'
                    '  fallbacks: "default",\n'
                    '  output_config: { effort: "high", format: { type: "json_schema", schema: '
                    + json.dumps(SCHEMA) + ' } },\n'
                    '  messages: [ { role: "user", content: [\n'
                    '    { type: "image", source: { type: "base64", media_type: $json.media_type, data: $json.b64 } },\n'
                    '    { type: "text", text: ' + json.dumps(PROMPT) + ' }\n'
                    '  ] } ]\n'
                    '}) }}',
        'options': {'timeout': 180000, 'response': {'response': {'neverError': True}}},
    }, CRED_ANTHR),

    n('Etape 13 - Normaliser la lecture', 'n8n-nodes-base.code', 2, [1140, 560], {
        'jsCode': """// output_config.format garantit un premier bloc texte contenant du JSON valide.
// On verifie quand meme stop_reason : sur Opus 5 un refus renvoie HTTP 200.
const out = [];
const src = $('Etape 11 - Image en base64').all();
$input.all().forEach((item, i) => {
  const r = item.json;
  const fichier = src[i] ? src[i].json.fichier : '?';
  if (r.stop_reason === 'refusal' || !Array.isArray(r.content)) {
    out.push({ json: { fichier, erreur: true, motif: r.stop_reason || 'reponse inattendue',
                       revue_humaine: true } });
    return;
  }
  const bloc = r.content.find(b => b.type === 'text');
  let d = {};
  try { d = JSON.parse(bloc.text); } catch (e) {
    out.push({ json: { fichier, erreur: true, motif: 'JSON illisible', revue_humaine: true } });
    return;
  }
  const lettres  = parseFloat(d.montant_lettres)  || null;
  const chiffres = parseFloat(d.montant_chiffres) || null;
  const no = (fichier.match(/chq_(\\d+)/) || [])[1] || null;
  out.push({ json: {
    fichier, no_cheque: no ? parseInt(no, 10) : null,
    titulaire: d.titulaire, banque: d.banque,
    montant_lettres: lettres, montant_chiffres: chiffres,
    coherent: d.coherent, confiance: d.confiance, orientation: d.orientation,
    commentaire: d.commentaire,
    // Regle metier : SUSI saisit les LETTRES, la banque endosse les CHIFFRES.
    montant_a_saisir: lettres, montant_endosse: chiffres,
    revue_humaine: d.coherent === false || d.confiance === 'basse'
                   || lettres === null || chiffres === null,
  }});
});
return out;""",
    }),

    n('Etape 14 - CONTROLE 2 : cheques vs SUSI', 'n8n-nodes-base.code', 2, [1360, 560], {
        'jsCode': """// Rapprochement par montant puis par nom, et totaux de controle a trois sources.
const cheques = $input.all().map(i => i.json).filter(c => !c.erreur);
const lots = $('Etape 7 - CONTROLE 1 : colonne E vs SUSI').all().map(i => i.json);

const mots = s => new Set(String(s || '').toUpperCase()
  .replace(/[^A-Z ]/g, ' ').split(/\\s+/)
  .filter(w => w.length > 2 && !['MME','MLE','MLLE','MADAME','MONSIEUR'].includes(w)));

const anomalies = [];
for (const lot of lots) {
  const libres = [...(lot.lignes || [])];
  for (const c of cheques) {
    let idx = libres.findIndex(l => l.net === c.montant_a_saisir || l.net === c.montant_endosse);
    let via = 'montant';
    if (idx < 0) {
      idx = libres.findIndex(l => [...mots(l.nom)].some(w => mots(c.titulaire).has(w)));
      via = 'nom';
    }
    if (idx < 0) {
      anomalies.push({ gravite: 'BLOQUANT', type: 'CHEQUE NON SAISI', lot: lot.lot,
        no_cheque: c.no_cheque, titulaire: c.titulaire, montant: c.montant_a_saisir,
        detail: 'Cheque present dans le BDC, aucune ligne SUSI correspondante.' });
      continue;
    }
    const l = libres.splice(idx, 1)[0];
    if (l.net !== c.montant_a_saisir && l.net !== c.montant_endosse) {
      anomalies.push({ gravite: 'BLOQUANT', type: 'MONTANT SUSI ERRONE', lot: lot.lot,
        no_cheque: c.no_cheque, titulaire: c.titulaire, client_susi: l.nom,
        cheque: c.montant_a_saisir, susi: l.net,
        detail: 'Montant saisi different du cheque (chainage : ' + via + ').' });
    }
    if (c.coherent === false) {
      anomalies.push({ gravite: 'A ARBITRER', type: 'CHEQUE INCOHERENT', lot: lot.lot,
        no_cheque: c.no_cheque, titulaire: c.titulaire,
        lettres: c.montant_lettres, chiffres: c.montant_chiffres,
        detail: 'Le client a ecrit deux montants differents. SUSI saisit les lettres, '
              + 'la banque endosse les chiffres : arbitrer avec la banque.' });
    }
    if (c.revue_humaine && c.coherent !== false) {
      anomalies.push({ gravite: 'REVUE', type: 'LECTURE INCERTAINE', lot: lot.lot,
        no_cheque: c.no_cheque, titulaire: c.titulaire, detail: c.commentaire || 'confiance basse' });
    }
  }
  for (const l of libres) {
    anomalies.push({ gravite: 'BLOQUANT', type: 'SAISI SANS CHEQUE', lot: lot.lot,
      client_susi: l.nom, susi: l.net,
      detail: 'Paiement saisi sans cheque correspondant dans le BDC.' });
  }
}

const t = arr => Math.round(arr.reduce((a, b) => a + b, 0) * 100) / 100;
return [{ json: {
  nb_cheques_lus: cheques.length,
  total_lettres:  t(cheques.map(c => c.montant_a_saisir || 0)),
  total_chiffres: t(cheques.map(c => c.montant_endosse  || 0)),
  lots, anomalies,
  a_revoir: anomalies.filter(a => a.gravite !== 'REVUE').length,
}}];""",
    }),

    n('Etape 15 - Commentaire colonne I', 'n8n-nodes-base.code', 2, [1580, 560], {
        'jsCode': """// Une ligne par lot, dans le style des commentaires existants de la colonne I.
// La colonne J (Retour OUT) appartient au partenaire : on n'y touche jamais.
const d = $input.first().json;
const out = [];
for (const lot of d.lots) {
  const mien = d.anomalies.filter(a => a.lot === lot.lot);
  const lignes = [];
  if (lot.anomalie) lignes.push('ECART COLONNE E ' + lot.ecart_E_vs_SUSI.toFixed(2)
    + ' EUR - ' + lot.diagnostic);
  for (const a of mien) {
    if (a.type === 'MONTANT SUSI ERRONE')
      lignes.push(a.titulaire + ' : cheque de ' + a.cheque.toFixed(2)
        + ' EUR, saisi ' + a.susi.toFixed(2) + ' EUR dans SUSI. A CORRIGER.');
    else if (a.type === 'CHEQUE INCOHERENT')
      lignes.push(a.titulaire + ' a mis le montant en lettre ' + a.lettres
        + ' mais ' + a.chiffres + ' en chiffre. A arbitrer avec la banque.');
    else if (a.type === 'CHEQUE NON SAISI')
      lignes.push('Paiement non saisi : ' + a.titulaire + ' / ' + a.montant + ' EUR.');
    else if (a.type === 'SAISI SANS CHEQUE')
      lignes.push(a.client_susi + ' / ' + a.susi + ' EUR saisi sans cheque dans le BDC.');
    else if (a.type === 'LECTURE INCERTAINE')
      lignes.push('Cheque n.' + a.no_cheque + ' (' + a.titulaire + ') : lecture incertaine, a verifier a l\\'oeil.');
  }
  if (!lignes.length) lignes.push('Controle automatique : lot conforme, aucun ecart.');
  out.push({ json: {
    'N° Paiement': lot.no_paiement,
    'Montant Saisie SUSI': lot.susi_net,
    'Commentaire AA': 'CONTROLE AUTO ' + new Date().toISOString().slice(0, 10)
                      + ' - ' + lignes.join(' / '),
  }});
}
return out;""",
    }),

    n('Etape 16 - Ecrire colonne I + E', 'n8n-nodes-base.googleSheets', 4.7, [1800, 560], {
        'operation': 'update',
        'documentId': {'__rl': True, 'value': "={{ $('Etape 1 - Parametres').first().json.id_sheet_suivi }}", 'mode': 'id'},
        'sheetName': {'__rl': True, 'value': "={{ $('Etape 1 - Parametres').first().json.onglet_suivi }}", 'mode': 'name'},
        'columns': {
            'mappingMode': 'autoMapInputData',
            'matchingColumns': ['N° Paiement'],
            'value': {}, 'schema': [],
        },
        'options': {},
    }, CRED_SHEET),
]

connections = {
    'Declencheur manuel': {'main': [[{'node': 'Etape 1 - Parametres', 'type': 'main', 'index': 0}]]},
    'Etape 1 - Parametres': {'main': [[
        {'node': 'Etape 2 - Drive : exports SUSI', 'type': 'main', 'index': 0},
        {'node': 'Etape 8 - Drive : images de cheques', 'type': 'main', 'index': 0},
    ]]},
    'Etape 2 - Drive : exports SUSI': {'main': [[{'node': 'Etape 3 - Telecharger export SUSI', 'type': 'main', 'index': 0}]]},
    'Etape 3 - Telecharger export SUSI': {'main': [[{'node': 'Etape 4 - Lire le .xls', 'type': 'main', 'index': 0}]]},
    'Etape 4 - Lire le .xls': {'main': [[{'node': 'Etape 5 - Totaux SUSI par lot', 'type': 'main', 'index': 0}]]},
    'Etape 5 - Totaux SUSI par lot': {'main': [[{'node': 'Etape 6 - Lire le suivi (onglet AA)', 'type': 'main', 'index': 0}]]},
    'Etape 6 - Lire le suivi (onglet AA)': {'main': [[{'node': 'Etape 7 - CONTROLE 1 : colonne E vs SUSI', 'type': 'main', 'index': 0}]]},
    'Etape 8 - Drive : images de cheques': {'main': [[{'node': 'Etape 9 - Boucle par cheque', 'type': 'main', 'index': 0}]]},
    'Etape 9 - Boucle par cheque': {'main': [
        [{'node': 'Etape 13 - Normaliser la lecture', 'type': 'main', 'index': 0}],
        [{'node': "Etape 10 - Telecharger l'image", 'type': 'main', 'index': 0}],
    ]},
    "Etape 10 - Telecharger l'image": {'main': [[{'node': 'Etape 11 - Image en base64', 'type': 'main', 'index': 0}]]},
    'Etape 11 - Image en base64': {'main': [[{'node': 'Etape 12 - Claude lit le cheque', 'type': 'main', 'index': 0}]]},
    'Etape 12 - Claude lit le cheque': {'main': [[{'node': 'Etape 9 - Boucle par cheque', 'type': 'main', 'index': 0}]]},
    'Etape 13 - Normaliser la lecture': {'main': [[{'node': 'Etape 14 - CONTROLE 2 : cheques vs SUSI', 'type': 'main', 'index': 0}]]},
    'Etape 14 - CONTROLE 2 : cheques vs SUSI': {'main': [[{'node': 'Etape 15 - Commentaire colonne I', 'type': 'main', 'index': 0}]]},
    'Etape 15 - Commentaire colonne I': {'main': [[{'node': 'Etape 16 - Ecrire colonne I + E', 'type': 'main', 'index': 0}]]},
}

payload = {
    'name': 'AFM - Controle BDC (cheques) vs SUSI',
    'nodes': nodes,
    'connections': connections,
    'settings': {'executionOrder': 'v1'},
}

req = urllib.request.Request(BASE + '/workflows', method='POST',
                             data=json.dumps(payload).encode(),
                             headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
try:
    with urllib.request.urlopen(req, timeout=60) as r:
        res = json.load(r)
        print('CREE :', res['id'], '|', res['name'], '| actif =', res.get('active'))
        print('URL  : https://dev-ai.app.n8n.cloud/workflow/' + res['id'])
        print('Noeuds:', len(res['nodes']))
except urllib.error.HTTPError as e:
    print('HTTP', e.code)
    print(e.read().decode()[:2000])
