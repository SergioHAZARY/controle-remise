# -*- coding: utf-8 -*-
"""Reconstruit les PDF redresses en JPEG (taille comparable aux originaux)."""
import os, io, fitz
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = os.path.join(ROOT, '_auto', 'pages')
SORTIE = os.path.join(ROOT, 'cp afm redresse')
os.makedirs(SORTIE, exist_ok=True)
QUALITE = 72

for lot in sorted(os.listdir(PAGES)):
    d = os.path.join(PAGES, lot)
    if not os.path.isdir(d):
        continue
    out = fitz.open()
    for i in range(1, 51):
        for nom, etiq in (('chq_%02d.png' % i, 'chèque'), ('bdc_%02d.png' % i, 'bon de commande')):
            p = os.path.join(d, nom)
            if not os.path.exists(p):
                continue
            im = Image.open(p).convert('RGB')
            buf = io.BytesIO()
            im.save(buf, 'JPEG', quality=QUALITE, optimize=True)
            pg = out.new_page(width=im.width * 0.24, height=im.height * 0.24)
            pg.insert_image(pg.rect, stream=buf.getvalue())
            pg.insert_text((6, 11), '%s - %s n°%02d' % (lot, etiq, i),
                           fontsize=7, color=(0.8, 0, 0))
    f = os.path.join(SORTIE, '%s BDC redresse.pdf' % lot)
    out.save(f, deflate=True, garbage=3)
    out.close()
    print('%s  ->  %.0f Mo' % (os.path.basename(f), os.path.getsize(f) / 1e6))
