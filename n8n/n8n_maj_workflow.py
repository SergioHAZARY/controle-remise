# -*- coding: utf-8 -*-
"""
Met a jour le workflow principal avec la structure REELLE relevee sur le Sheet de test :

  col_1 = nom du lot (colonne A, sans en-tete)   'N° Paiement'          = D
  col_2 = nb (B)                                  'Montant Saisie SUSI' = E (nombre)
  'N° lot' = C                                    'Montant endossé'     = F (nombre)
  'Cohérence' = G      'Commentaire AA' = I       'Retour OUT' = J (jamais touchee)
  row_number = numero de ligne reel -> cle d'ecriture (plus fiable qu'un libelle
  a espaces parasites comme 'P275031 ')
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
WF = 'SNIiQxuhmlamGO0H'
GSHEET = '1fywWRJK9c9Gj5X0UfFKd5EVIwrbRE-7NSezmF90q3E0'


def call(path, method='GET', data=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(data).encode() if data else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode()[:1200]); raise


w = call('/workflows/' + WF)
by = {n['name']: n for n in w['nodes']}

# ---- Etape 1 : brancher le Sheet de test converti ---------------------------
for a in by['Etape 1 - Parametres']['parameters']['assignments']['assignments']:
    if a['name'] == 'id_sheet_suivi':
        a['value'] = GSHEET

# ---- Etape 5 : lecture auto-configurante de l'export SUSI -------------------
by['Etape 5 - Totaux SUSI par lot']['parameters']['jsCode'] = r"""// L'export SUSI a des lignes vides en tete : on localise la ligne d'en-tete
// plutot que de coder en dur des index de colonnes.
const rows = $input.all().map(i => Object.values(i.json).map(v => v == null ? '' : v));

let h = -1;
for (let i = 0; i < rows.length; i++) {
  const s = rows[i].map(v => String(v).trim());
  if (s.includes('Lot') && s.some(x => x.startsWith('Montant paiement'))) { h = i; break; }
}
if (h < 0) throw new Error("Ligne d'en-tete introuvable dans l'export SUSI "
  + "(attendu : une ligne contenant 'Lot' et 'Montant paiement').");

const head = rows[h].map(v => String(v).trim());
const col = nom => head.findIndex(x => x === nom || x.startsWith(nom));
const iLot = col('Lot'), iPai = col('Montant paiement'),
      iAnn = col('Montant annulation'), iCrm = col('N° Client'), iNom = col('Nom client');

const num = v => {
  const n = parseFloat(String(v).replace(/[^\d.,-]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
};

const parLot = {};
for (let i = h + 1; i < rows.length; i++) {
  const r = rows[i];
  const lot = String(r[iLot] ?? '').trim();
  if (!/^P\d+/.test(lot)) continue;                     // ignore totaux et lignes vides
  const paiement = num(r[iPai]), annulation = iAnn >= 0 ? num(r[iAnn]) : 0;
  parLot[lot] = parLot[lot] || { lot, net: 0, nb: 0, lignes: [] };
  parLot[lot].net += paiement - annulation;
  parLot[lot].nb += 1;
  parLot[lot].lignes.push({
    crm: iCrm >= 0 ? String(r[iCrm]).trim() : '',
    nom: iNom >= 0 ? String(r[iNom]).trim() : '',
    paiement, annulation, net: Math.round((paiement - annulation) * 100) / 100,
  });
}
return Object.values(parLot).map(v => ({ json: { ...v, net: Math.round(v.net * 100) / 100 } }));"""

# ---- Etape 7 : cles reelles du Sheet ----------------------------------------
by['Etape 7 - CONTROLE 1 : colonne E vs SUSI']['parameters']['jsCode'] = r"""// LE controle qui aurait attrape les 4 lots du 09/07 : la colonne E doit valoir
// la saisie SUSI reelle. Quand on y recopie le montant endosse, G tombe a 0 et
// masque l'ecart. On compare donc E a la somme des exports, pas E a F.
// Cles reelles relevees sur le Sheet : col_1 = nom du lot (colonne A sans en-tete),
// E et F sont deja numeriques, row_number = ligne reelle (cle d'ecriture).
const susi = {};
for (const it of $('Etape 5 - Totaux SUSI par lot').all()) susi[it.json.lot] = it.json;

const eur = v => (Math.round((Number(v) || 0) * 100) / 100);

const out = [];
for (const it of $input.all()) {
  const r = it.json;
  const noPaiement = String(r['N° Paiement'] ?? '').trim();   // 'P275031 ' -> 'P275031'
  const ref = susi[noPaiement];
  if (!ref) continue;

  const E = eur(r['Montant Saisie SUSI']);
  const F = eur(r['Montant endossé']);
  const ecartE = eur(E - ref.net);

  out.push({ json: {
    row_number: r.row_number,
    lot: String(r.col_1 ?? '').trim(),
    no_paiement: noPaiement,
    E, F, susi_net: ref.net, nb_paiements: ref.nb,
    commentaire_existant: String(r['Commentaire AA'] ?? ''),
    ecart_E_vs_SUSI: ecartE,
    anomalie: ecartE !== 0,
    diagnostic: ecartE === 0
      ? 'Colonne E conforme a la saisie SUSI.'
      : (Math.abs(ecartE - eur(E - F)) < 0.005
          ? 'Colonne E porte le montant ENDOSSE au lieu du montant saisi : G affiche 0 a tort.'
          : 'Colonne E (' + E.toFixed(2) + ') differe de la saisie SUSI reelle ('
            + ref.net.toFixed(2) + ').'),
    lignes: ref.lignes,
  }});
}
return out;"""

# ---- Etape 15 : sortie calee sur row_number, conserve le commentaire existant --
by['Etape 15 - Commentaire colonne I']['parameters']['jsCode'] = r"""// Une ligne par lot, dans le style des commentaires existants de la colonne I.
// On PREFIXE le constat automatique au commentaire deja present : l'historique
// saisi par l'equipe n'est jamais ecrase.
// La colonne J (Retour OUT) appartient au partenaire : on n'y touche jamais.
const d = $input.first().json;
const jour = new Date().toISOString().slice(0, 10);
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
      lignes.push("Cheque n." + a.no_cheque + ' (' + a.titulaire
        + ") : lecture incertaine, a verifier a l'oeil.");
  }
  if (!lignes.length) lignes.push('Lot conforme, aucun ecart.');

  const constat = 'CONTROLE AUTO ' + jour + ' - ' + lignes.join(' / ');
  const ancien = (lot.commentaire_existant || '').trim();

  out.push({ json: {
    row_number: lot.row_number,                       // cle d'ecriture
    'Montant Saisie SUSI': lot.susi_net,              // colonne E = saisie SUSI reelle
    'Commentaire AA': ancien ? ancien + '\n\n' + constat : constat,
  }});
}
return out;"""

# ---- Etape 16 : ecriture calee sur row_number -------------------------------
by['Etape 16 - Ecrire colonne I + E']['parameters']['documentId'] = {
    '__rl': True, 'value': GSHEET, 'mode': 'id'}
by['Etape 16 - Ecrire colonne I + E']['parameters']['columns'] = {
    'mappingMode': 'autoMapInputData',
    'matchingColumns': ['row_number'],
    'value': {}, 'schema': [],
}

call('/workflows/' + WF, 'PUT', {'name': w['name'], 'nodes': w['nodes'],
                                 'connections': w['connections'],
                                 'settings': w.get('settings', {'executionOrder': 'v1'})})
print('workflow principal mis a jour')
print('  Sheet branche :', GSHEET)
print('  Cles corrigees : col_1 (lot), N° Paiement, E/F numeriques, row_number (ecriture)')
