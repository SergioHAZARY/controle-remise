# -*- coding: utf-8 -*-
"""Assemble les cheques redresses en planches de 4 pour lecture visuelle."""
import os, glob, sys
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = os.path.join(ROOT, '_auto', 'pages')
OUT = os.path.join(ROOT, '_auto', 'planches')
os.makedirs(OUT, exist_ok=True)

LARGEUR = 1000      # largeur cible d'un cheque (planche <=1568px de haut)
HAUT_REL = 0.78     # on garde le haut du cheque (montant en lettres + case chiffres)
PAR_PLANCHE = 4
BANDE = 34          # bandeau d'etiquette

lots = sys.argv[1:] or sorted(os.listdir(PAGES))
for lot in lots:
    fics = sorted(glob.glob(os.path.join(PAGES, lot, 'chq_*.png')))
    for d in range(0, len(fics), PAR_PLANCHE):
        grp = fics[d:d + PAR_PLANCHE]
        vign = []
        for f in grp:
            im = Image.open(f)
            im = im.crop((0, 0, im.width, int(im.height * HAUT_REL)))
            h = int(im.height * LARGEUR / im.width)
            im = im.resize((LARGEUR, h), Image.LANCZOS).convert('RGB')
            b = Image.new('RGB', (LARGEUR, h + BANDE), 'white')
            b.paste(im, (0, BANDE))
            dr = ImageDraw.Draw(b)
            dr.rectangle([0, 0, LARGEUR, BANDE - 1], fill='black')
            no = os.path.basename(f).replace('chq_', '').replace('.png', '')
            dr.text((10, 9), 'LOT %s  ---  CHEQUE No %s' % (lot, no), fill='white')
            vign.append(b)
        H = sum(v.height for v in vign)
        pl = Image.new('RGB', (LARGEUR, H), 'white')
        y = 0
        for v in vign:
            pl.paste(v, (0, y)); y += v.height
        n1 = os.path.basename(grp[0])[4:6]
        n2 = os.basename if False else os.path.basename(grp[-1])[4:6]
        pl.save(os.path.join(OUT, '%s_%s-%s.png' % (lot, n1, n2)))
    print(lot, '->', (len(fics) + PAR_PLANCHE - 1) // PAR_PLANCHE, 'planches')
