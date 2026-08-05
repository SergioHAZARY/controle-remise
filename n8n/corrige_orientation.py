# -*- coding: utf-8 -*-
"""Corrige a la main les cheques que le detecteur CMC7 n'a pas su orienter
(controle visuel effectue sur les planches)."""
import os, json
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = os.path.join(ROOT, '_auto', 'pages')

# lot, no_cheque : encore a l'envers apres le repli 'encrage'
A_RETOURNER = [('50CH12', 32), ('50CH15', 50), ('50CH18', 40), ('50CH22', 9)]

j = os.path.join(ROOT, '_auto', 'orientation.json')
recap = json.load(open(j, encoding='utf-8'))

for lot, no in A_RETOURNER:
    f = os.path.join(PAGES, lot, 'chq_%02d.png' % no)
    Image.open(f).rotate(180, expand=True).save(f)
    for r in recap:
        if r['lot'] == lot and r['no'] == no and r['type'] == 'cheque':
            r['rotation'] = (r['rotation'] + 180) % 360
            r['methode'] = 'controle_visuel'
    print('retourne : %s cheque %02d' % (lot, no))

json.dump(recap, open(j, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

# regenere les PDF normalises avec les images corrigees
import glob, fitz
for lot in sorted(os.listdir(PAGES)):
    d = os.path.join(PAGES, lot)
    if not os.path.isdir(d):
        continue
    out = fitz.open()
    tmp = os.path.join(d, '_tmp.png')
    for i in range(1, 51):
        for nom in ('chq_%02d.png' % i, 'bdc_%02d.png' % i):
            p = os.path.join(d, nom)
            if not os.path.exists(p):
                continue
            im = Image.open(p)
            im.save(tmp)
            pg = out.new_page(width=im.width * 0.24, height=im.height * 0.24)
            pg.insert_image(pg.rect, filename=tmp)
    os.remove(tmp)
    out.save(os.path.join(d, 'normalise.pdf'), deflate=True, garbage=3)
    out.close()
    print('PDF normalise regenere :', lot)

from collections import Counter
print()
for lot in sorted(set(r['lot'] for r in recap)):
    c = [r for r in recap if r['lot'] == lot and r['type'] == 'cheque']
    print('%-8s chèques remis d\'aplomb : %d / 50' % (lot, sum(1 for r in c if r['rotation'])))
