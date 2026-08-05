# -*- coding: utf-8 -*-
"""
Deux bugs releves par le test reel :

1. Le noeud Google Sheets s'executait une fois par lot SUSI (6 fois) -> chaque
   ligne du suivi etait comparee 6 fois. Corrige par executeOnce.

2. Les lots SCINDES (50CH18 = P275069 + P276255, 50CH22 = P275075 + P276249)
   etaient controles ligne par ligne. Or dans le suivi, E/F/G sont FUSIONNEES
   sur les deux lignes du lot : la colonne E porte le total des deux sous-lots.
   Il faut donc regrouper par nom de lot (colonne A) et comparer E a la SOMME
   des sous-lots. C'est exactement l'arithmetique qui revele les 66 centimes
   oublies sur 50CH22.
"""
import json, os, urllib.request

BASE = 'https://dev-ai.app.n8n.cloud/api/v1'
KEY = os.environ['N8N_KEY']
WF = 'SNIiQxuhmlamGO0H'

CTRL1 = r"""// LE controle qui aurait attrape les 4 lots du 09/07 : la colonne E doit valoir
// la saisie SUSI reelle. Quand on y recopie le montant endosse, G tombe a 0 et
// masque l'ecart. On compare donc E a la somme des exports, pas E a F.
//
// Les lots scindes occupent DEUX lignes du suivi (lot initial + lot complementaire)
// avec E/F/G fusionnees sur les deux : la valeur vit sur une seule ligne et couvre
// les deux sous-lots. On regroupe donc par nom de lot (colonne A) avant de comparer.
const eur = v => Math.round((Number(v) || 0) * 100) / 100;

const susi = {};
for (const it of $('Etape 5 - Totaux SUSI par lot').all()) susi[it.json.lot] = it.json;

// 1. regrouper les lignes du suivi par nom de lot
const groupes = {};
for (const it of $input.all()) {
  const r = it.json;
  const nom = String(r.col_1 ?? '').trim();
  const code = String(r['N° Paiement'] ?? '').trim();
  if (!nom || !code) continue;
  (groupes[nom] = groupes[nom] || { lot: nom, lignes: [] }).lignes.push({
    row_number: r.row_number, code,
    E: eur(r['Montant Saisie SUSI']), F: eur(r['Montant endossé']),
    commentaire: String(r['Commentaire AA'] ?? ''),
  });
}

// 2. comparer, lot par lot
const out = [];
for (const g of Object.values(groupes)) {
  const codes = g.lignes.map(l => l.code).filter(c => susi[c]);
  if (!codes.length) continue;                       // lot sans export SUSI : hors perimetre

  // la cellule fusionnee vit sur la ligne qui porte une valeur ; sinon la premiere
  const porteuse = g.lignes.find(l => l.E !== 0 || l.F !== 0) || g.lignes[0];

  const susiNet = eur(codes.reduce((s, c) => s + susi[c].net, 0));
  const nbPaiements = codes.reduce((s, c) => s + susi[c].nb, 0);
  const ecartE = eur(porteuse.E - susiNet);
  const ecartEF = eur(porteuse.E - porteuse.F);

  out.push({ json: {
    row_number: porteuse.row_number,
    lot: g.lot,
    no_paiement: porteuse.code,
    sous_lots: codes,
    E: porteuse.E, F: porteuse.F,
    susi_net: susiNet, nb_paiements: nbPaiements,
    commentaire_existant: porteuse.commentaire,
    ecart_E_vs_SUSI: ecartE,
    ecart_E_moins_F: ecartEF,
    anomalie: ecartE !== 0,
    diagnostic: ecartE === 0
      ? 'Colonne E conforme a la saisie SUSI.'
      : (Math.abs(ecartE - ecartEF) < 0.005
          ? 'Colonne E porte le montant ENDOSSE au lieu du montant saisi : G affiche 0 a tort.'
          : (codes.length > 1
              ? 'Lot scinde : E (' + porteuse.E.toFixed(2) + ') != somme des sous-lots ('
                + codes.map(c => susi[c].net.toFixed(2)).join(' + ') + ' = '
                + susiNet.toFixed(2) + ').'
              : 'Colonne E (' + porteuse.E.toFixed(2) + ') differe de la saisie SUSI reelle ('
                + susiNet.toFixed(2) + ').')),
    lignes: codes.flatMap(c => susi[c].lignes),
  }});
}
return out;"""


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
by['Etape 6 - Lire le suivi (onglet AA)']['executeOnce'] = True      # bug 1
by['Etape 7 - CONTROLE 1 : colonne E vs SUSI']['parameters']['jsCode'] = CTRL1   # bug 2
call('/workflows/' + WF, 'PUT', {'name': w['name'], 'nodes': w['nodes'],
                                 'connections': w['connections'],
                                 'settings': w.get('settings', {'executionOrder': 'v1'})})
print('bug 1 corrige : etape 6 en executeOnce')
print('bug 2 corrige : etape 7 regroupe les lots scindes')
