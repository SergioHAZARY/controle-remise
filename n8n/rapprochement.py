# -*- coding: utf-8 -*-
"""
Rapprochement chèques (PDF) <-> lignes saisies SUSI (.xls) <-> colonnes E/F du suivi.

Chaînage utilise, par ordre de fiabilite decroissante :
  1. le N° Client imprime sur le bon de commande (page impaire du PDF), quand
     la couche OCR le restitue et qu'il existe dans le lot SUSI ;
  2. la concordance du nom du titulaire du chèque avec le nom client ;
  3. la concordance du montant.
Le titulaire du chèque est souvent un tiers (conjoint, enfant), d'ou le
recours au montant en dernier ressort.

Sorties : _auto/RAPPORT_ECARTS.csv  +  _auto/RAPPROCHEMENT_DETAIL.csv
"""
import csv, json, os, re, unicodedata, glob
from collections import defaultdict

import fitz

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A = os.path.join(ROOT, '_auto')
BASE = os.path.join(ROOT, 'cp afm')

SUIVI = {
    '50CH12': {'ligne': 22, 'E': 2443.31, 'F': 2443.31, 'K': 'Correction faite'},
    '50CH15': {'ligne': 25, 'E': 2452.81, 'F': 2452.81, 'K': ''},
    '50CH18': {'ligne': 28, 'E': 2169.96, 'F': 2169.96, 'K': 'Correction faite'},
    '50CH22': {'ligne': 34, 'E': 2557.96, 'F': 2558.60, 'K': 'Lot vérifié 5 fois, écart de 0,64 introuvable'},
}
LOTS_SUSI = {'50CH12': ['P275031'], '50CH15': ['P275039'],
             '50CH18': ['P275069', 'P276255'], '50CH22': ['P275075', 'P276249']}


def mots(s):
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode()
    s = re.sub(r'[^A-Za-z ]', ' ', s.upper())
    stop = {'M', 'MR', 'MME', 'ME', 'MLE', 'MLLE', 'MADAME', 'MONSIEUR', 'OU', 'ET', 'MELLE'}
    return {w for w in s.split() if w and w not in stop and len(w) > 2}


def crm_des_bdc():
    """N° client lu sur chaque bon de commande, par (lot, no_cheque)."""
    out = {}
    for f in sorted(glob.glob(os.path.join(BASE, '*.pdf'))):
        lot = re.search(r'(\d+CH\d+)', os.path.basename(f)).group(1)
        d = fitz.open(f)
        for i in range(1, len(d), 2):
            m = re.search(r'(?:Client|Cllent|Cl.ent)\s*[:;]?\s*0*(\d{6,10})', d[i].get_text())
            if m:
                out[(lot, i // 2 + 1)] = int(m.group(1))
        d.close()
    return out


def main():
    chq = defaultdict(list)
    for r in csv.DictReader(open(os.path.join(A, 'releve_cheques.csv'), encoding='utf-8'), delimiter=';'):
        chq[r['lot']].append({'no': int(r['no']), 'titulaire': r['titulaire_cheque'],
                              'lettres': round(float(r['montant_lettres']), 2),
                              'chiffres': round(float(r['montant_chiffres']), 2)})

    toutes = json.load(open(os.path.join(A, 'susi_lignes.json'), encoding='utf-8'))['lignes']
    susi = defaultdict(list)
    for r in toutes:
        for lot, codes in LOTS_SUSI.items():
            if r['lot'] in codes:
                susi[lot].append(dict(r))

    bdc = crm_des_bdc()
    anomalies, detail = [], []

    print('=' * 112)
    print('%-8s %12s %12s %11s %10s %10s %8s %8s' %
          ('LOT', 'CHQ lettres', 'CHQ chiffres', 'SUSI net', 'suivi E', 'suivi F', 'E-SUSI', 'F-CHQ'))
    print('=' * 112)
    for lot in sorted(chq):
        c, s = chq[lot], susi[lot]
        libres = [x for x in s if x['annulation'] == 0]

        def prendre(pred):
            for x in libres:
                if pred(x):
                    libres.remove(x)
                    return x
            return None

        # Appariement en PASSES GLOBALES, du critere le plus sur au plus faible.
        # Un glouton dans l'ordre des chèques apparierait a tort les homonymes
        # de prenom (« FITAMANT MICHEL » capte par « MICHEL BARBIER »).
        for x in c:
            x['susi'], x['source'] = None, '-'
        passes = [
            ('n° client BDC', lambda x, y: bdc.get((lot, x['no'])) == y['crm']),
            ('montant + nom', lambda x, y: y['montant'] in (x['lettres'], x['chiffres'])
                                           and bool(mots(y['nom']) & mots(x['titulaire']))),
            ('montant', lambda x, y: y['montant'] in (x['lettres'], x['chiffres'])),
            ('nom titulaire', lambda x, y: bool(mots(y['nom']) & mots(x['titulaire']))),
        ]
        for src, ok in passes:
            for x in c:
                if x['susi'] is not None:
                    continue
                m = prendre(lambda y: ok(x, y))
                if m is not None:
                    x['susi'], x['source'] = m, src

        for x in c:
            m = x['susi']
            detail.append({'lot': lot, 'no_chq': x['no'], 'titulaire': x['titulaire'],
                           'chq_lettres': x['lettres'], 'chq_chiffres': x['chiffres'],
                           'client_susi': m['nom'] if m else '', 'crm': m['crm'] if m else '',
                           'montant_susi': m['montant'] if m else '', 'chainage': x['source']})

            if x['lettres'] != x['chiffres']:
                anomalies.append({'lot': lot, 'gravite': 'A surveiller', 'type': 'CHEQUE INCOHERENT',
                                  'no_chq': x['no'], 'titulaire': x['titulaire'],
                                  'client_susi': m['nom'] if m else '', 'chq_lettres': x['lettres'],
                                  'chq_chiffres': x['chiffres'], 'montant_susi': m['montant'] if m else '',
                                  'ecart': round(x['lettres'] - x['chiffres'], 2),
                                  'commentaire': "montant en lettres != montant en chiffres SUR LE CHEQUE ; "
                                                 "SUSI a retenu les lettres, la banque a endossé les chiffres"})
            if m is None:
                anomalies.append({'lot': lot, 'gravite': 'BLOQUANT', 'type': 'CHEQUE NON SAISI',
                                  'no_chq': x['no'], 'titulaire': x['titulaire'], 'client_susi': '',
                                  'chq_lettres': x['lettres'], 'chq_chiffres': x['chiffres'],
                                  'montant_susi': '', 'ecart': x['lettres'],
                                  'commentaire': 'chèque présent dans le BDC, aucune ligne SUSI correspondante'})
            elif m['montant'] not in (x['lettres'], x['chiffres']):
                anomalies.append({'lot': lot, 'gravite': 'BLOQUANT', 'type': 'MONTANT SUSI ERRONE',
                                  'no_chq': x['no'], 'titulaire': x['titulaire'], 'client_susi': m['nom'],
                                  'chq_lettres': x['lettres'], 'chq_chiffres': x['chiffres'],
                                  'montant_susi': m['montant'],
                                  'ecart': round(m['montant'] - x['lettres'], 2),
                                  'commentaire': 'montant saisi dans SUSI différent du chèque (chaînage : %s)' % x['source']})

        for y in libres:
            anomalies.append({'lot': lot, 'gravite': 'BLOQUANT', 'type': 'SAISI SANS CHEQUE',
                              'no_chq': '', 'titulaire': '', 'client_susi': y['nom'],
                              'chq_lettres': '', 'chq_chiffres': '', 'montant_susi': y['montant'],
                              'ecart': -y['montant'],
                              'commentaire': 'paiement saisi dans SUSI sans chèque correspondant dans le BDC'})
        for y in s:
            if y['annulation'] > 0:
                anomalies.append({'lot': lot, 'gravite': 'Information', 'type': 'PAIEMENT ANNULE',
                                  'no_chq': '', 'titulaire': '', 'client_susi': y['nom'],
                                  'chq_lettres': '', 'chq_chiffres': '', 'montant_susi': y['montant'],
                                  'ecart': 0,
                                  'commentaire': 'saisi puis annulé - absent du BDC de ce lot'})

        tl = round(sum(x['lettres'] for x in c), 2)
        tc = round(sum(x['chiffres'] for x in c), 2)
        ts = round(sum(x['montant'] for x in s) - sum(x['annulation'] for x in s), 2)
        E, F = SUIVI[lot]['E'], SUIVI[lot]['F']
        print('%-8s %12.2f %12.2f %11.2f %10.2f %10.2f %+8.2f %+8.2f'
              % (lot, tl, tc, ts, E, F, round(E - ts, 2), round(F - tc, 2)))
    print('=' * 112)
    print('  CHQ lettres/chiffres = somme des 50 chèques du PDF ; SUSI net = saisie réelle ; E/F = fichier de suivi')

    for nom, rows, champs in [
        ('RAPPORT_ECARTS.csv', anomalies,
         ['lot', 'gravite', 'type', 'no_chq', 'titulaire', 'client_susi', 'chq_lettres',
          'chq_chiffres', 'montant_susi', 'ecart', 'commentaire']),
        ('RAPPROCHEMENT_DETAIL.csv', detail,
         ['lot', 'no_chq', 'titulaire', 'chq_lettres', 'chq_chiffres', 'client_susi',
          'crm', 'montant_susi', 'chainage'])]:
        with open(os.path.join(A, nom), 'w', encoding='utf-8-sig', newline='') as fh:
            w = csv.DictWriter(fh, fieldnames=champs, delimiter=';')
            w.writeheader(); w.writerows(rows)

    ordre = {'BLOQUANT': 0, 'A surveiller': 1, 'Information': 2}
    print('\nANOMALIES (%d)' % len(anomalies))
    print('-' * 112)
    for r in sorted(anomalies, key=lambda r: (ordre[r['gravite']], r['lot'])):
        print('[%-12s] %-8s %-20s chq %-4s %-34s' %
              (r['gravite'], r['lot'], r['type'], r['no_chq'] or '-',
               (r['titulaire'] or r['client_susi'])[:34]))
        print('               chèque lettres=%-8s chiffres=%-8s | SUSI=%-8s | écart=%+.2f'
              % (r['chq_lettres'], r['chq_chiffres'], r['montant_susi'], r['ecart']))
        print('               %s' % r['commentaire'])
    from collections import Counter
    print('\nFiabilité du chaînage : %s' % dict(Counter(d['chainage'] for d in detail)))

main()
