# -*- coding: utf-8 -*-
"""
ETAPE LOCALE 1/2 - Lecture des cheques dans les PDF de bons de commande.

Pourquoi pas un OCR classique : la couche OCR deja presente dans vos PDF lit le
texte IMPRIME (nom, banque, adresse) mais reste totalement aveugle au montant
MANUSCRIT. Verifie sur le cheque n.04 du lot 50CH22 : aucun des mots
"cinquante", "neuf", "euro", "soixante", "dix", "sept" n'apparait dans la couche
OCR, alors que le cheque porte bien "cinquante neuf euros et soixante dix sept".
Aucun reglage de Tesseract ne corrige cela : un OCR n'est pas entraine sur du
manuscrit. La lecture se fait donc par un modele de vision.

Ce que fait ce script, en local :
  1. decoupe chaque PDF (page paire = cheque, page impaire = bon de commande) ;
  2. detecte et corrige l'orientation - la ligne magnetique CMC7 du bas du cheque
     produit dans la couche OCR une signature de caracteres unique ; si elle est
     en haut de page, le scan est a 180 degres ;
  3. lit chaque cheque : titulaire, montant EN LETTRES, montant EN CHIFFRES,
     separement, avec un niveau de confiance ;
  4. met le resultat en cache : un cheque deja lu n'est jamais relu (relances
     gratuites, et on peut interrompre / reprendre).

Usage :
    set ANTHROPIC_API_KEY=sk-ant-...
    python ocr_bdc.py                      # tous les lots
    python ocr_bdc.py --lot 50CH22         # un seul lot
    python ocr_bdc.py --relire 50CH12:6    # forcer la relecture d'un cheque
    python ocr_bdc.py --etat               # ou en est-on, sans rien appeler
"""
import argparse, base64, glob, io, json, os, re, sys

RACINE = os.path.dirname(os.path.abspath(__file__))
DOSSIER_PDF = os.path.join(RACINE, 'cp afm')
TRAVAIL = os.path.join(RACINE, '_local')
CACHE = os.path.join(TRAVAIL, 'lecture_cheques.json')
MODELE = 'claude-opus-5'
SYM = set("|liI!:;.,'\"()[]{}1°/\\-_ ")

SCHEMA = {
    "type": "object",
    "properties": {
        "titulaire": {"type": "string",
                      "description": "Nom imprime du titulaire du compte, en majuscules. Pas la signature."},
        "banque": {"type": "string"},
        "montant_lettres": {"type": "string",
                            "description": "Montant en toutes lettres converti au format 00.00. Chaine vide si illisible."},
        "montant_chiffres": {"type": "string",
                             "description": "Montant de la case chiffres, format 00.00. Chaine vide si illisible."},
        "coherent": {"type": "boolean",
                     "description": "true si lettres et chiffres designent le meme montant"},
        "confiance": {"type": "string", "enum": ["haute", "moyenne", "basse"]},
        "orientation": {"type": "string", "enum": ["droite", "renversee", "illisible"]},
        "commentaire": {"type": "string",
                        "description": "Ce qui rend la lecture incertaine, en une phrase. Vide si tout est net."},
    },
    "required": ["titulaire", "banque", "montant_lettres", "montant_chiffres",
                 "coherent", "confiance", "orientation", "commentaire"],
    "additionalProperties": False,
}

PROMPT = """Tu lis un cheque bancaire francais. Releve EXACTEMENT ce qui est ecrit, sans rien deviner.

1. titulaire : le nom IMPRIME du titulaire du compte (pas la signature manuscrite).

2. montant_lettres : le montant en toutes lettres, converti en nombre.
   Exemple : "cinquante neuf euros et soixante dix sept" -> 59.77
   Piege verifie sur ce lot : "vingt et un" (21) se lit souvent "vingt" (20) quand
   le "un" est colle au mot suivant. Relis la ligne entiere avant de conclure.

3. montant_chiffres : le montant de la case chiffres, a droite.
   Piege verifie sur ce lot : le 7 continental s'ecrit avec une boucle et se
   confond avec un 2. Un 2 a une base plate horizontale, un 7 n'en a pas.

4. coherent : false des que les deux montants different, meme d'un centime.
   C'est un cas metier reel - le client s'est trompe sur son propre cheque -
   PAS une erreur de lecture. Signale-le, ne tranche pas : l'arbitrage lettres
   contre chiffres revient a la banque.

5. confiance : "basse" des qu'un chiffre est ambigu (8/9, 2/7, 0/6) ou l'ecriture
   douteuse. Mieux vaut "basse" que deviner : ces cheques partiront en revue humaine.

6. orientation : "renversee" si le scan est a 180 degres (lis-le quand meme et signale-le).

Si un montant est illisible, renvoie une chaine vide plutot qu'une valeur inventee."""


def lot_de(nom):
    m = re.search(r'(\d+CH\d+)', nom)
    return m.group(1) if m else nom


def y_cmc7(page):
    """Position verticale relative de la ligne magnetique CMC7, ou None."""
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
    """Repli quand la couche OCR ne livre pas la CMC7 : compare l'encrage des bandes extremes."""
    g = img.convert('L').resize((240, 120))
    hist, tot, cum, seuil = g.histogram(), 240 * 120, 0, 60
    for v, c in enumerate(hist):
        cum += c
        if cum >= tot * 0.12:
            seuil = max(v, 40)
            break
    px = g.load()
    dens = lambda a, b: sum(1 for y in range(a, b) for x in range(8, 232) if px[x, y] < seuil)
    return 0.85 if dens(100, 114) >= dens(6, 20) else 0.15


def preparer(pdf, dossier, dpi=200):
    """Decoupe le PDF et redresse les cheques. Retourne la liste des images produites."""
    import fitz
    from PIL import Image
    os.makedirs(dossier, exist_ok=True)
    d = fitz.open(pdf)
    produits = []
    for i in range(len(d)):
        if i % 2:                                    # page impaire = bon de commande
            continue
        no = i // 2 + 1
        chemin = os.path.join(dossier, 'chq_%02d.jpg' % no)
        if os.path.exists(chemin):
            produits.append((no, chemin, None))
            continue
        p = d[i]
        pm = p.get_pixmap(dpi=dpi)
        img = Image.frombytes('RGB', (pm.width, pm.height), pm.samples)
        rot = 0
        if img.height > img.width:                   # cheque en portrait -> paysage
            img = img.rotate(-90, expand=True); rot = 270
        y = y_cmc7(p)
        methode = 'cmc7'
        if y is None:
            y = ink_bandes(img); methode = 'encrage'
        if y < 0.5:                                  # CMC7 en haut -> scan a 180 degres
            img = img.rotate(180, expand=True); rot = (rot + 180) % 360
        img.convert('RGB').save(chemin, 'JPEG', quality=85, optimize=True)
        produits.append((no, chemin, {'rotation': rot, 'methode': methode}))
    d.close()
    return produits


def lire_cheque(client, chemin):
    """Un appel de vision, sortie contrainte par le schema JSON."""
    with open(chemin, 'rb') as f:
        b64 = base64.standard_b64encode(f.read()).decode()
    r = client.messages.create(
        model=MODELE, max_tokens=8000,
        output_config={"effort": "high", "format": {"type": "json_schema", "schema": SCHEMA}},
        messages=[{"role": "user", "content": [
            {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": b64}},
            {"type": "text", "text": PROMPT},
        ]}],
    )
    if r.stop_reason == 'refusal':
        raise RuntimeError('lecture refusee par les classificateurs (%s)' % r.stop_reason)
    texte = next(b.text for b in r.content if b.type == 'text')
    d = json.loads(texte)
    d['_usage'] = {'entree': r.usage.input_tokens, 'sortie': r.usage.output_tokens}
    return d


def charger_cache():
    if os.path.exists(CACHE):
        with open(CACHE, encoding='utf-8') as f:
            return json.load(f)
    return {}


def sauver_cache(c):
    os.makedirs(TRAVAIL, exist_ok=True)
    tmp = CACHE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(c, f, ensure_ascii=False, indent=1)
    os.replace(tmp, CACHE)


def main():
    ap = argparse.ArgumentParser(description='Lecture locale des cheques des PDF de bons de commande.')
    ap.add_argument('--lot', help='ne traiter qu un lot (ex. 50CH22)')
    ap.add_argument('--relire', action='append', default=[], metavar='LOT:NO',
                    help='forcer la relecture d un cheque (ex. 50CH12:6)')
    ap.add_argument('--etat', action='store_true', help='afficher l avancement sans appeler l API')
    ap.add_argument('--dossier', default=DOSSIER_PDF, help='dossier contenant les PDF')
    a = ap.parse_args()

    cache = charger_cache()
    for cle in a.relire:
        cache.pop(cle.replace(':', '/'), None)

    pdfs = sorted(glob.glob(os.path.join(a.dossier, '*BDC*.pdf'))) or \
           sorted(glob.glob(os.path.join(a.dossier, '*.pdf')))
    if a.lot:
        pdfs = [p for p in pdfs if a.lot in os.path.basename(p)]
    if not pdfs:
        sys.exit('Aucun PDF trouve dans %s' % a.dossier)

    # --- preparation : decoupe + redressement
    travail = {}
    rotations = 0
    for pdf in pdfs:
        lot = lot_de(os.path.basename(pdf))
        prod = preparer(pdf, os.path.join(TRAVAIL, 'cheques', lot))
        travail[lot] = prod
        rotations += sum(1 for _, _, m in prod if m and m['rotation'])
        print('%-8s %d cheques prets%s' % (lot, len(prod),
              '' if not rotations else ''), flush=True)

    total = sum(len(v) for v in travail.values())
    a_lire = [(lot, no, ch) for lot, prod in travail.items()
              for no, ch, _ in prod if '%s/%d' % (lot, no) not in cache]
    print('\n%d cheques au total, %d deja lus, %d a lire' % (total, total - len(a_lire), len(a_lire)))
    if rotations:
        print('%d scans redresses a 180 degres pendant la preparation' % rotations)

    if a.etat:
        return
    if not a_lire:
        print('Rien a lire. Lancez verifier_et_declencher.py')
        return

    cle_api = os.environ.get('ANTHROPIC_API_KEY')
    if not cle_api:
        sys.exit("\nANTHROPIC_API_KEY n'est pas defini.\n"
                 "  Windows :  set ANTHROPIC_API_KEY=sk-ant-...\n"
                 "  La cle se trouve dans console.anthropic.com, ou dans le credential\n"
                 "  'Anthropic account' de votre n8n.")

    import anthropic
    client = anthropic.Anthropic(api_key=cle_api)

    entree = sortie = 0
    for i, (lot, no, chemin) in enumerate(a_lire, 1):
        cle = '%s/%d' % (lot, no)
        try:
            d = lire_cheque(client, chemin)
        except Exception as e:
            print('  %-14s ECHEC : %s' % (cle, e), flush=True)
            continue
        u = d.pop('_usage')
        entree += u['entree']; sortie += u['sortie']
        d.update({'lot': lot, 'no': no, 'fichier': os.path.basename(chemin)})
        cache[cle] = d
        if i % 10 == 0 or i == len(a_lire):
            sauver_cache(cache)
        drapeau = '' if (d['coherent'] and d['confiance'] == 'haute') else '  <-- a revoir'
        print('  [%3d/%3d] %-12s %-34s %8s / %-8s %s%s' % (
            i, len(a_lire), cle, d['titulaire'][:34],
            d['montant_lettres'], d['montant_chiffres'], d['confiance'], drapeau), flush=True)

    sauver_cache(cache)
    cout = entree / 1e6 * 5 + sortie / 1e6 * 25          # tarif claude-opus-5
    print('\n%d cheques lus. %d tokens en entree, %d en sortie, soit environ %.2f EUR.'
          % (len(a_lire), entree, sortie, cout))
    print('Cache : %s' % CACHE)
    print('Etape suivante : python verifier_et_declencher.py')


if __name__ == '__main__':
    main()
