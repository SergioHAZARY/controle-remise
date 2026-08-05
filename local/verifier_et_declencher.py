# -*- coding: utf-8 -*-
"""
ETAPE LOCALE 2/2 - Verification locale, puis declenchement de n8n.

Rapproche trois sources, toutes en local :
  1. les cheques lus par ocr_bdc.py        (montant en LETTRES et en CHIFFRES)
  2. les exports SUSI .xls                 (ce qui a ete SAISI, par client)
  3. rien d'autre : le controle E/F et l'ecriture dans le Sheet restent a n8n

Regle metier etablie sur le lot du 09/07 : SUSI saisit le montant en LETTRES,
la banque endosse le montant en CHIFFRES. Quand un cheque porte deux montants
differents, un ecart nait mecaniquement - c'est un cas a arbitrer, pas a corriger.

Le declenchement de n8n est CONDITIONNEL : si la verification locale echoue
(cheque manquant, lecture peu fiable), on n'envoie rien et on explique pourquoi.

Usage :
    python verifier_et_declencher.py                    # verifie, n'envoie rien
    python verifier_et_declencher.py --envoyer          # verifie puis declenche n8n
    python verifier_et_declencher.py --forcer --envoyer # envoie malgre les reserves
"""
import argparse, glob, json, os, re, sys, unicodedata, urllib.request

RACINE = os.path.dirname(os.path.abspath(__file__))
DOSSIER = os.path.join(RACINE, 'cp afm')
TRAVAIL = os.path.join(RACINE, '_local')
CACHE = os.path.join(TRAVAIL, 'lecture_cheques.json')
RAPPORT = os.path.join(TRAVAIL, 'rapport_verification.json')
WEBHOOK = os.environ.get('AFM_WEBHOOK_N8N',
                         'https://dev-ai.app.n8n.cloud/webhook/afm-controle-local')


def eur(v):
    return round(float(v or 0) + 0.0, 2)


def mots(s):
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode()
    s = re.sub(r'[^A-Za-z ]', ' ', s.upper())
    stop = {'M', 'MR', 'MME', 'ME', 'MLE', 'MLLE', 'MADAME', 'MONSIEUR', 'OU', 'ET', 'MELLE'}
    return {w for w in s.split() if w and w not in stop and len(w) > 2}


def references_pdf():
    """lot de cheques -> reference complete du bon de commande.

    Le code de lot seul ('50CH12') n'est PAS unique : il reapparait a chaque date.
    Seule la reference datee ('09072026FR ATLAS III FID 50CH12') identifie la ligne
    du suivi sans ambiguite - sinon le commentaire part sur l'onglet d'un autre jour.
    """
    refs = {}
    for f in glob.glob(os.path.join(DOSSIER, '*BDC*.pdf')):
        base = re.sub(r'\s*BDC\.pdf$', '', os.path.basename(f), flags=re.I)
        m = re.search(r'(\d+CH\d+)', base)
        if m:
            refs[m.group(1)] = base.strip()
    return refs


def lire_susi():
    """Detail client des exports SUSI locaux, indexe par code de lot.

    Le nom du fichier porte le lot de cheques ('... FID 50CH18 SUSI 1.xls'), ce qui
    rattache chaque code de paiement a son lot. Sans ce rattachement, l'appariement
    puiserait dans tous les lots et fabriquerait des faux positifs.
    """
    import xlrd
    par_lot = {}
    for f in sorted(glob.glob(os.path.join(DOSSIER, '*SUSI*.xls'))):
        m = re.search(r'(\d+CH\d+)', os.path.basename(f))
        lot_cheques = m.group(1) if m else None
        b = xlrd.open_workbook(f)
        s = b.sheet_by_index(0)
        # la ligne d'en-tete se trouve d'elle-meme : elle contient 'Lot' et 'Montant paiement'
        head = None
        for r in range(min(20, s.nrows)):
            vals = [str(c.value).strip() for c in s.row(r)]
            if 'Lot' in vals and any(v.startswith('Montant paiement') for v in vals):
                head = (r, vals); break
        if not head:
            print('  ! en-tete introuvable dans %s' % os.path.basename(f))
            continue
        r0, vals = head
        col = lambda n: next((i for i, v in enumerate(vals) if v == n or v.startswith(n)), None)
        iL, iP, iA = col('Lot'), col('Montant paiement'), col('Montant annulation')
        iC, iN = col('N° Client'), col('Nom client')
        for r in range(r0 + 1, s.nrows):
            row = s.row(r)
            lot = str(row[iL].value).strip()
            if not re.match(r'^P\d+', lot):
                continue
            pai = eur(row[iP].value) if iP is not None else 0.0
            ann = eur(row[iA].value) if iA is not None else 0.0
            g = par_lot.setdefault(lot, {'lot': lot, 'lot_cheques': lot_cheques,
                                         'net': 0.0, 'nb': 0, 'lignes': [],
                                         'fichier': os.path.basename(f)})
            g['net'] = eur(g['net'] + pai - ann)
            g['nb'] += 1
            g['lignes'].append({
                'crm': str(int(row[iC].value)) if iC is not None and row[iC].value not in ('', None) else '',
                'nom': str(row[iN].value).strip() if iN is not None else '',
                'paiement': pai, 'annulation': ann, 'net': eur(pai - ann),
            })
    return par_lot


def rapprocher(cheques, susi):
    """Apparie chaque cheque a une ligne SUSI DU MEME LOT : montant + nom, puis montant, puis nom.

    L'appariement reste enferme dans le lot. Un pool global fabriquerait des faux
    positifs : un cheque de 50CH18 se marierait avec un paiement de 50CH12 du meme
    montant, et deux clients sans rapport seraient signales a tort.
    """
    anomalies = []
    libres_par_lot, annules = {}, []
    for code, g in susi.items():
        lot = g.get('lot_cheques') or code
        for l in g['lignes']:
            if l['annulation'] > 0:
                annules.append(dict(l, _lot=lot, _code=code))
            else:
                libres_par_lot.setdefault(lot, []).append(dict(l, _lot=lot, _code=code))

    # Appariement en PASSES sur tout le lot, du critere le plus sur au plus faible.
    # Un glouton cheque par cheque se piege : deux clients d'un meme lot peuvent
    # porter le meme montant (LAVESQUE 21,89 et RICHER 21,89), le premier servi
    # capte la ligne de l'autre, et les deux ressortent en anomalie a tort.
    for c in cheques:
        c['susi'] = None
    # Le nom SUSI est "NOM Prenom" : le premier mot est le nom de famille. Exiger ce
    # nom-la, et non un mot quelconque, evite la confusion prenom/patronyme : sans
    # cela le cheque de "CLAUDE RICHER" capte la ligne de "DABIER JEAN CLAUDE" sur
    # le mot CLAUDE, et les deux clients ressortent en anomalie a tort.
    famille = lambda nom: next(iter(str(nom).strip().split()), '').upper()
    memeFamille = lambda c, l: famille(l['nom']) in mots(c['titulaire'])
    memeMontant = lambda c, l: l['net'] in (c['lettres'], c['chiffres'])
    criteres = [
        lambda c, l: memeMontant(c, l) and memeFamille(c, l),           # montant ET patronyme
        lambda c, l: memeMontant(c, l),                                 # montant seul
        memeFamille,                                                    # patronyme seul
        lambda c, l: bool(mots(l['nom']) & mots(c['titulaire'])),       # dernier recours
    ]
    for critere in criteres:
        for c in cheques:
            if c['susi'] is not None:
                continue
            libres = libres_par_lot.setdefault(c['lot'], [])
            for i, l in enumerate(libres):
                if critere(c, l):
                    c['susi'] = libres.pop(i)
                    break

    for c in cheques:
        m = c['susi']
        L, C = c['lettres'], c['chiffres']

        if c['lettres'] is None or c['chiffres'] is None:
            anomalies.append({'gravite': 'REVUE', 'type': 'LECTURE INCOMPLETE', 'lot': c['lot'],
                              'no_cheque': c['no'], 'titulaire': c['titulaire'],
                              'detail': c.get('commentaire') or 'un montant n a pas pu etre lu'})
        elif not c['coherent']:
            anomalies.append({'gravite': 'A ARBITRER', 'type': 'CHEQUE INCOHERENT', 'lot': c['lot'],
                              'no_cheque': c['no'], 'titulaire': c['titulaire'],
                              'lettres': L, 'chiffres': C, 'ecart': eur(L - C),
                              'detail': "Le client a ecrit deux montants differents sur son cheque. "
                                        "SUSI saisit les lettres, la banque endosse les chiffres : "
                                        "l'arbitrage revient a la banque."})
        elif c['confiance'] == 'basse':
            anomalies.append({'gravite': 'REVUE', 'type': 'LECTURE INCERTAINE', 'lot': c['lot'],
                              'no_cheque': c['no'], 'titulaire': c['titulaire'],
                              'detail': c.get('commentaire') or 'confiance de lecture basse'})

        if m is None:
            anomalies.append({'gravite': 'BLOQUANT', 'type': 'CHEQUE NON SAISI', 'lot': c['lot'],
                              'no_cheque': c['no'], 'titulaire': c['titulaire'], 'montant': L,
                              'detail': 'Cheque present dans le BDC, aucune ligne SUSI correspondante.'})
        elif L is not None and m['net'] not in (L, C):
            anomalies.append({'gravite': 'BLOQUANT', 'type': 'MONTANT SUSI ERRONE', 'lot': c['lot'],
                              'no_cheque': c['no'], 'titulaire': c['titulaire'],
                              'client_susi': m['nom'], 'cheque': L, 'susi': m['net'],
                              'ecart': eur(m['net'] - L),
                              'detail': 'Le montant saisi dans SUSI differe du cheque.'})

    for l in [x for v in libres_par_lot.values() for x in v]:
        anomalies.append({'gravite': 'BLOQUANT', 'type': 'SAISI SANS CHEQUE', 'lot': l['_lot'],
                          'client_susi': l['nom'], 'susi': l['net'],
                          'detail': 'Paiement saisi sans cheque correspondant dans le BDC.'})
    for l in annules:
        anomalies.append({'gravite': 'INFORMATION', 'type': 'PAIEMENT ANNULE', 'lot': l['_lot'],
                          'client_susi': l['nom'], 'susi': l['paiement'],
                          'detail': 'Saisi puis annule : effet net nul.'})
    return anomalies


def main():
    ap = argparse.ArgumentParser(description='Verification locale puis declenchement de n8n.')
    ap.add_argument('--envoyer', action='store_true', help='declencher n8n si la verification passe')
    ap.add_argument('--forcer', action='store_true', help='envoyer malgre les reserves')
    ap.add_argument('--webhook', default=WEBHOOK)
    a = ap.parse_args()

    if not os.path.exists(CACHE):
        sys.exit('Aucune lecture en cache. Lancez d abord : python ocr_bdc.py')
    with open(CACHE, encoding='utf-8') as f:
        brut = json.load(f)

    num = lambda v: (None if str(v).strip() == '' else eur(v))
    cheques = []
    for v in brut.values():
        cheques.append({'lot': v['lot'], 'no': v['no'], 'titulaire': v['titulaire'],
                        'lettres': num(v['montant_lettres']), 'chiffres': num(v['montant_chiffres']),
                        'coherent': bool(v['coherent']), 'confiance': v['confiance'],
                        'commentaire': v.get('commentaire', '')})
    cheques.sort(key=lambda c: (c['lot'], c['no']))

    print('=' * 88)
    print('VERIFICATION LOCALE')
    print('=' * 88)
    refs = references_pdf()
    susi = lire_susi()
    print('%d cheques lus  |  %d lots SUSI (%d paiements)'
          % (len(cheques), len(susi), sum(g['nb'] for g in susi.values())))

    anomalies = rapprocher(cheques, susi)

    par_lot = {}
    for c in cheques:
        g = par_lot.setdefault(c['lot'], {'lot': c['lot'], 'reference': refs.get(c['lot'], ''),
                                          'nb': 0, 'lettres': 0.0, 'chiffres': 0.0})
        g['nb'] += 1
        g['lettres'] = eur(g['lettres'] + (c['lettres'] or 0))
        g['chiffres'] = eur(g['chiffres'] + (c['chiffres'] or 0))

    print()
    manquantes = [g['lot'] for g in par_lot.values() if not g['reference']]
    if manquantes:
        print('  ! reference PDF introuvable pour : %s' % ', '.join(manquantes))
    print('%-8s %5s %14s %14s   %s' % ('LOT', 'NB', 'EN LETTRES', 'EN CHIFFRES', 'ecart'))
    for g in sorted(par_lot.values(), key=lambda x: x['lot']):
        d = eur(g['lettres'] - g['chiffres'])
        print('%-8s %5d %14.2f %14.2f   %+.2f%s'
              % (g['lot'], g['nb'], g['lettres'], g['chiffres'], d, '' if d == 0 else '  <--'))

    ordre = {'BLOQUANT': 0, 'A ARBITRER': 1, 'REVUE': 2, 'INFORMATION': 3}
    print()
    print('ANOMALIES : %d' % len(anomalies))
    for x in sorted(anomalies, key=lambda x: (ordre[x['gravite']], x['lot'])):
        qui = x.get('titulaire') or x.get('client_susi') or ''
        print('  [%-11s] %-8s %-20s %-34s %s'
              % (x['gravite'], x['lot'], x['type'], qui[:34],
                 ('ecart %+.2f' % x['ecart']) if 'ecart' in x else ''))
        print('               %s' % x['detail'])

    bloquants = [x for x in anomalies if x['gravite'] == 'BLOQUANT']
    revues = [x for x in anomalies if x['gravite'] == 'REVUE']
    ok = not bloquants and not revues

    charge = {
        'source': 'verification locale AFM',
        'lots': sorted(par_lot.values(), key=lambda x: x['lot']),
        'cheques': [{k: c[k] for k in ('lot', 'no', 'titulaire', 'lettres', 'chiffres',
                                       'coherent', 'confiance')} for c in cheques],
        'susi': [{'lot': g['lot'], 'net': g['net'], 'nb': g['nb'], 'fichier': g['fichier']}
                 for g in susi.values()],
        'anomalies': anomalies,
        'verification_locale': {
            'passee': ok, 'bloquants': len(bloquants), 'a_revoir': len(revues),
            'a_arbitrer': len([x for x in anomalies if x['gravite'] == 'A ARBITRER']),
        },
    }
    os.makedirs(TRAVAIL, exist_ok=True)
    with open(RAPPORT, 'w', encoding='utf-8') as f:
        json.dump(charge, f, ensure_ascii=False, indent=1)

    print()
    print('=' * 88)
    print('VERIFICATION %s  (%d bloquants, %d a revoir, %d a arbitrer)'
          % ('PASSEE' if ok else 'AVEC RESERVES', len(bloquants), len(revues),
             charge['verification_locale']['a_arbitrer']))
    print('Rapport : %s' % RAPPORT)

    if not a.envoyer:
        print('\nRien envoye a n8n. Ajoutez --envoyer pour declencher.')
        return
    if not ok and not a.forcer:
        print('\nn8n N EST PAS declenche : la verification locale a des reserves.')
        print('Traitez-les, ou passez --forcer si vous assumez.')
        return

    print('\nDeclenchement de n8n : %s' % a.webhook)
    req = urllib.request.Request(a.webhook, method='POST',
                                 data=json.dumps(charge).encode(),
                                 headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=600) as r:
            rep = r.read().decode()
        print('n8n a repondu (%d octets) :' % len(rep))
        try:
            print(json.dumps(json.loads(rep), ensure_ascii=False, indent=1)[:3000])
        except ValueError:
            print(rep[:1500])
    except urllib.error.HTTPError as e:
        print('n8n a renvoye HTTP %d : %s' % (e.code, e.read().decode()[:600]))
    except Exception as e:
        print('Echec de l appel : %s' % e)


if __name__ == '__main__':
    main()
