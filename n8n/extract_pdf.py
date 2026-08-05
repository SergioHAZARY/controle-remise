# -*- coding: utf-8 -*-
"""
Redresse les scans des PDF BDC et produit :
  - _auto/pages/<LOT>/chq_<NN>.png     cheque redresse (paysage, lisible)
  - _auto/pages/<LOT>/bdc_<NN>.png     bon de commande redresse (portrait)
  - _auto/pages/<LOT>/normalise.pdf    PDF entierement redresse
  - _auto/orientation.json             journal des rotations appliquees

Detection du sens : la ligne magnetique CMC7 du bas du cheque produit dans la
couche OCR une ligne longue composee presque uniquement de |, l, i, I, !, :, .
On localise cette ligne : en bas => cheque droit ; en haut => cheque a 180 deg.
"""
import fitz, glob, os, json, re
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = os.path.join(ROOT, 'cp afm')
OUTD = os.path.join(ROOT, '_auto', 'pages')
DPI = 200
SYM = set("|liI!:;.,'\"()[]{}1�/\\-_ ")


def y_cmc7(page):
    """Position verticale relative de la ligne CMC7, ou None."""
    h = page.rect.height
    best = None
    for b in page.get_text('blocks'):
        y0, y1, txt = b[1], b[3], b[4]
        for ln in txt.split('\n'):
            s = ln.strip()
            if len(s) < 22:
                continue
            r = sum(1 for c in s if c in SYM) / len(s)
            if r > 0.62:
                sc = r * len(s)
                if best is None or sc > best[0]:
                    best = (sc, (y0 + y1) / 2 / h)
    return None if best is None else best[1]


def ink_bandes(img):
    """Repli : compare l'encrage des bandes extremes (seuil adaptatif)."""
    g = img.convert('L').resize((240, 120))
    hist = g.histogram()
    tot = sum(hist)
    cum, seuil = 0, 60
    for v, c in enumerate(hist):          # seuil = 12e percentile de luminance
        cum += c
        if cum >= tot * 0.12:
            seuil = max(v, 40)
            break
    px = g.load()
    def dens(y0, y1):
        return sum(1 for y in range(y0, y1) for x in range(8, 232) if px[x, y] < seuil)
    haut, bas = dens(6, 20), dens(100, 114)
    return 0.85 if bas >= haut else 0.15   # imite la sortie de y_cmc7


def main():
    recap = []
    for f in sorted(glob.glob(os.path.join(BASE, '*.pdf'))):
        lot = re.search(r'(\d+CH\d+)', os.path.basename(f)).group(1)
        d = fitz.open(f)
        od = os.path.join(OUTD, lot)
        os.makedirs(od, exist_ok=True)
        out = fitz.open()
        tmp = os.path.join(od, '_tmp.png')
        print('== %s : %d pages' % (lot, len(d)), flush=True)
        for i in range(len(d)):
            p = d[i]
            pm = p.get_pixmap(dpi=DPI)
            img = Image.frombytes('RGB', (pm.width, pm.height), pm.samples)
            idx, est_chq = i // 2 + 1, (i % 2 == 0)
            rot = 0
            if img.height > img.width and est_chq:      # cheque en portrait -> paysage
                img = img.rotate(-90, expand=True); rot = 270
            if not est_chq and img.width > img.height:  # bdc en paysage -> portrait
                img = img.rotate(-90, expand=True); rot = 270

            y = y_cmc7(p) if est_chq else None
            methode = 'cmc7'
            if est_chq:
                if y is None:
                    y = ink_bandes(img); methode = 'encrage'
                if y < 0.5:
                    img = img.rotate(180, expand=True)
                    rot = (rot + 180) % 360

            nom_png = ('chq_%02d.png' if est_chq else 'bdc_%02d.png') % idx
            img.save(os.path.join(od, nom_png))
            recap.append({'lot': lot, 'page': i, 'no': idx,
                          'type': 'cheque' if est_chq else 'bdc',
                          'rotation': rot, 'fichier': nom_png,
                          'y_cmc7': None if y is None else round(y, 3),
                          'methode': methode if est_chq else '-'})
            img.save(tmp)
            pg = out.new_page(width=img.width * 0.24, height=img.height * 0.24)
            pg.insert_image(pg.rect, filename=tmp)
        os.remove(tmp)
        out.save(os.path.join(od, 'normalise.pdf'), deflate=True, garbage=3)
        out.close(); d.close()

    with open(os.path.join(ROOT, '_auto', 'orientation.json'), 'w', encoding='utf-8') as fh:
        json.dump(recap, fh, ensure_ascii=False, indent=1)

    from collections import Counter
    print()
    for lot in sorted(set(r['lot'] for r in recap)):
        c = [r for r in recap if r['lot'] == lot and r['type'] == 'cheque']
        cnt = Counter(r['rotation'] for r in c)
        rep = [r['no'] for r in c if r['methode'] == 'encrage']
        print('%-8s cheques redresses a 180deg : %-3d / 50   (repli encrage sur no %s)'
              % (lot, cnt.get(180, 0) + cnt.get(90, 0), rep))
    print('\nTotal pages traitees :', len(recap))

main()
