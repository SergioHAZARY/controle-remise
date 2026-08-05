# -*- coding: utf-8 -*-
"""
Ecrit les constats du controle dans la colonne I (« Commentaire AA ») de la
feuille AA 09-07. La colonne J (« Retour OUT ») appartient au partenaire et
n'est jamais touchee.

Ecriture en chaine « inline » (t="inlineStr") : cela evite de toucher
sharedStrings.xml (61 423 entrees) et ses compteurs. Excel accepte ce format
en melange avec les chaines partagees.
"""
import os, re, shutil, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
XLSX = os.path.join(ROOT, 'Suivi saisie paiement SUSI.xlsx')
FEUILLE = 'xl/worksheets/sheet141.xml'
SS = 'xl/sharedStrings.xml'

NL = '&#10;'

TEXTES = {
    'I22': "Mr BARBIER MICHEL a mis le montant en lettre 22,99 mais 22,89 en chiffre / "
           "Mr DEGUEUR ERIC a mis 18,99 en lettre mais 18,89 en chiffre." + NL +
           "Ecart 0,20 € = SUSI saisit les lettres, la banque endosse les chiffres. "
           "A arbitrer avec la banque (remise 58911) puis aligner SUSI.",

    'I25': "Mr RICHER CLAUDE (client 17551169) : cheque de 21,89 € (lettres ET chiffres "
           "concordent), saisi 20,89 € dans SUSI - le \"un\" de \"vingt et un\" a ete omis." + NL +
           "Client sous-credite de 1,00 €. A CORRIGER DANS SUSI (lot P275039).",

    'I28': "Mr PLAT JEAN-MICHEL (client 16817507) : cheque de 48,87 € (lettres ET chiffres "
           "concordent), saisi 49,87 € dans le lot 674945 / P276255." + NL +
           "Client sur-credite de 1,00 €. A CORRIGER DANS SUSI.",
}

AJOUT_I34 = (NL + NL +
             "VERIFICATION DU 30/07/2026 - les 50 cheques du BDC ont ete relus un par un : "
             "ils totalisent 2 558,62 € et SUSI contient exactement 2 558,62 € net "
             "(2 457,96 + 100,66). Aucun paiement n'est en cause." + NL +
             "L'ecart de 0,64 venait du fichier de suivi : E portait 2 457,96 + 100,00 "
             "(les 66 centimes du complement avaient ete oublies) et F 2 558,60 au lieu de 2 558,62." + NL +
             "Mme DEUTSCH VERONIQUE n'est pas en cause : saisie 38,88 PUIS annulee 38,88, "
             "montant net 0,00 dans l'export SUSI (son cheque releve du lot 50CH21)." + NL +
             "CORRIGE : E = F = 2 558,62, G = 0,00.")


def echap(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('&amp;#10;', '&#10;')


def cellule(ref, style, texte):
    return '<c r="%s" s="%s" t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>' % (
        ref, style, echap(texte))


def main():
    sauv = XLSX.replace('.xlsx', ' - AVANT COMMENTAIRES.xlsx')
    if not os.path.exists(sauv):
        shutil.copy2(XLSX, sauv)
        print('Sauvegarde : %s' % os.path.basename(sauv))

    z = zipfile.ZipFile(XLSX)
    entrees = [(i, z.read(i.filename)) for i in z.infolist()]
    x = dict((i.filename, d) for i, d in entrees)[FEUILLE].decode('utf-8')
    ss = dict((i.filename, d) for i, d in entrees)[SS].decode('utf-8')
    z.close()

    # I22 / I25 / I28 : cellules vides -> ecriture directe
    for ref, txt in TEXTES.items():
        m = re.search(r'<c r="%s"([^>]*)/>' % ref, x)
        if not m:
            raise SystemExit('%s n\'est pas une cellule vide, verifier avant d\'ecrire' % ref)
        style = re.search(r's="(\d+)"', m.group(1)).group(1)
        x = x.replace(m.group(0), cellule(ref, style, txt), 1)
        print('  %-4s ecrit  (%d caracteres)' % (ref, len(txt)))

    # I34 : on conserve la note d'origine et on ajoute le constat a la suite
    m = re.search(r'<c r="I34"[^>]*t="s"[^>]*><v>(\d+)</v></c>', x)
    idx = int(m.group(1))
    sis = re.findall(r'<si>.*?</si>', ss, re.S)
    ancien = re.sub(r'<[^>]+>', '', sis[idx])
    ancien = (ancien.replace('&amp;', '&').replace('&lt;', '<')
                    .replace('&gt;', '>').replace('&#10;', NL))
    style = re.search(r's="(\d+)"', m.group(0)).group(1)
    x = x.replace(m.group(0), cellule('I34', style, ancien + AJOUT_I34), 1)
    print('  I34  note d\'origine conservee (%d car.) + constat ajoute (%d car.)'
          % (len(ancien), len(AJOUT_I34)))

    tmp = XLSX + '.tmp'
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as out:
        for i, data in entrees:
            out.writestr(i, x.encode('utf-8') if i.filename == FEUILLE else data,
                         compress_type=i.compress_type)
    os.replace(tmp, XLSX)
    print('\nEcrit : %s   (colonne J "Retour OUT" non modifiee)' % os.path.basename(XLSX))


main()
