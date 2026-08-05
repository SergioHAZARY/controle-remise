# -*- coding: utf-8 -*-
"""
Applique les corrections dans "Suivi saisie paiement SUSI.xlsx", feuille AA 09-07.

Ecriture CHIRURGICALE dans le XML de la seule feuille concernee : le classeur
contient 168 dessins et des commentaires modernes (xl/persons) qu'un aller-retour
openpyxl detruirait. Toutes les autres entrees du .xlsx sont recopiees octet
pour octet.

G (=E-F) et les totaux ligne 40 (=SUM) sont des formules : Excel les recalcule
a l'ouverture. On rafraichit tout de meme leur valeur en cache pour que les
lecteurs non-Excel (openpyxl, LibreOffice) affichent le bon montant.
"""
import os, re, shutil, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
XLSX = os.path.join(ROOT, 'Suivi saisie paiement SUSI.xlsx')
FEUILLE = 'xl/worksheets/sheet141.xml'          # AA 09-07

# cellule : (valeur attendue avant, valeur apres, motif)
CORR = {
    'E22': ('2443.31', '2443.51', "50CH12 - saisie SUSI reelle du lot P275031"),
    'E25': ('2452.81', '2451.81', "50CH15 - saisie SUSI reelle du lot P275039"),
    'E28': ('2169.96', '2170.96', "50CH18 - saisie SUSI reelle P275069 + P276255"),
    'E34': ('2557.96', '2558.62', "50CH22 - 2457,96 + 100,66 (et non + 100,00)"),
    'F34': ('2558.6',  '2558.62', "50CH22 - total endosse des 50 cheques"),
    # valeurs en cache des formules
    'G22': ('0',     '0.2',  "cache de =E22-F22"),
    'G25': ('0',     '-1',   "cache de =E25-F25"),
    'G28': ('0',     '1',    "cache de =E28-F28"),
    'G34': ('-0.64', '0',    "cache de =E34-F34"),
    'E40': ('69507.8',  '69508.66', "cache de =SUM(E2:E39)"),
    'F40': ('69508.44', '69508.46', "cache de =SUM(F2:F39)"),
}


def main():
    sauv = XLSX.replace('.xlsx', ' - AVANT CORRECTION.xlsx')
    if not os.path.exists(sauv):
        shutil.copy2(XLSX, sauv)
        print('Sauvegarde : %s' % os.path.basename(sauv))
    else:
        print('Sauvegarde deja presente : %s' % os.path.basename(sauv))

    z = zipfile.ZipFile(XLSX)
    entrees = [(i, z.read(i.filename)) for i in z.infolist()]
    z.close()

    x = None
    for i, data in entrees:
        if i.filename == FEUILLE:
            x = data.decode('utf-8')
    if x is None:
        raise SystemExit('feuille %s introuvable' % FEUILLE)

    for ref, (avant, apres, motif) in CORR.items():
        m = re.search(r'<c r="%s"(?:[^>]*/>|[^>]*>.*?</c>)' % ref, x, re.S)
        if not m:
            raise SystemExit('cellule %s introuvable' % ref)
        bloc = m.group(0)
        if '<v>%s</v>' % avant not in bloc:
            raise SystemExit('%s : valeur attendue %s absente -> %s' % (ref, avant, bloc[:120]))
        neuf = bloc.replace('<v>%s</v>' % avant, '<v>%s</v>' % apres)
        x = x.replace(bloc, neuf, 1)
        print('  %-4s %10s -> %-10s  %s' % (ref, avant, apres, motif))

    tmp = XLSX + '.tmp'
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as out:
        for i, data in entrees:
            out.writestr(i, x.encode('utf-8') if i.filename == FEUILLE else data,
                         compress_type=i.compress_type)
    os.replace(tmp, XLSX)
    print('\nEcrit : %s' % os.path.basename(XLSX))


main()
