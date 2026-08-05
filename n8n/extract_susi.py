# -*- coding: utf-8 -*-
"""Extrait les lignes de paiement des fichiers SUSI (.xls) du dossier 'cp afm'."""
import xlrd, glob, os, json, re

OUT = os.path.join(os.path.dirname(__file__), 'susi_lignes.json')
BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'cp afm')

def norm(s):
    return re.sub(r'\s+', ' ', str(s)).strip()

rows = []
entetes = {}
for f in sorted(glob.glob(os.path.join(BASE, '*.xls'))):
    nom = os.path.basename(f)
    b = xlrd.open_workbook(f)
    s = b.sheet_by_index(0)
    # ligne 3 = entete lot, ligne 4 = valeurs lot, ligne 9 = entete detail
    hdr_lot = [norm(c.value) for c in s.row(3)]
    val_lot = [norm(c.value) for c in s.row(4)]
    entetes[nom] = dict(zip(hdr_lot, val_lot))
    hdr = [norm(c.value) for c in s.row(9)]
    idx = {h: i for i, h in enumerate(hdr) if h}
    for r in range(10, s.nrows):
        row = s.row(r)
        def get(k):
            i = idx.get(k)
            return row[i].value if i is not None else ''
        crm = get('N° Client (CRM ID)')
        if crm in ('', None):
            continue
        try:
            crm_i = int(float(crm))
        except (TypeError, ValueError):
            continue
        mp = get('Montant paiement')
        ma = get('Montant annulation')
        rows.append({
            'fichier': nom,
            'lot': norm(get('Lot')),
            'ligne_xls': r + 1,
            'date': norm(get('Date')),
            'crm': crm_i,
            'nom': norm(get('Nom client')),
            'montant': round(float(str(mp).replace(',', '')), 2) if mp not in ('', None) else None,
            'annulation': round(float(str(ma).replace(',', '')), 2) if ma not in ('', None) else 0.0,
            'id_paiement': norm(get('ID')),
        })

with open(OUT, 'w', encoding='utf-8') as fh:
    json.dump({'entetes': entetes, 'lignes': rows}, fh, ensure_ascii=False, indent=1)

for nom, e in entetes.items():
    print('%-48s lot=%-9s nb=%-4s montant=%s' % (nom[26:], e.get('Lot', '?'), e.get('Nb paiement'), e.get('Montant lot')))
print()
from collections import defaultdict
par = defaultdict(list)
for r in rows:
    par[(r['fichier'], r['lot'])].append(r)
for k, v in sorted(par.items()):
    tot = round(sum(x['montant'] or 0 for x in v), 2)
    ann = round(sum(x['annulation'] or 0 for x in v), 2)
    print('%-48s lot=%-9s lignes=%-3d somme=%9.2f annul=%.2f' % (k[0][26:], k[1], len(v), tot, ann))
print('\nTOTAL lignes extraites:', len(rows), '->', OUT)
