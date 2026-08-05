# -*- coding: utf-8 -*-
"""Redirige AFM 3 vers le classeur de sortie : la colonne I n'est plus touchee."""
import pathlib

SORTIE = '1ErwANd2tU6ONv_7DwlesLg62CuiQkKr4sjF2lX_aofA'

JS_JOURNAL = '''JS_JOURNAL = r"""// Le classeur de SORTIE : un probleme par ligne, nomme, avec sa cause,
// la solution et ce qui reste a faire. La colonne I du suivi n'est plus touchee :
// elle est reservee aux notes de l'agent.
const charge = $('Charge utile locale').first().json;
const drive = $('Etape 3 - Verifier le dossier Drive').first().json.controle_drive;
const suivi = $input.first().json.lignes_suivi;
const jour = new Date().toISOString().slice(0, 10);
const n2 = v => (v === null || v === undefined || v === '') ? '' : Number(v).toFixed(2);
const SRC = 'AFM 3 - Reception du controle local';

const values = [], compte = [];
for (const lot of charge.lots) {
  const L = suivi[lot.lot] || {};
  const d = drive[lot.lot] || { pdf: [], xls: [] };
  const mien = charge.anomalies.filter(a => a.lot === lot.lot);
  const base = [jour, L.onglet || '', L.ligne || '', L.reference || lot.reference || '',
                L.no_paiement || ''];
  const ecartLC = Math.round((lot.lettres - lot.chiffres) * 100) / 100;

  // 1. une ligne de synthese par lot : ce que la lecture des cheques a donne
  values.push([...base, 'INFORMATION', 'Synthese de la lecture des cheques', '',
    n2(lot.lettres), '', n2(L.E), n2(L.F), n2(L.G),
    'Lecture des ' + lot.nb + ' cheques : ' + n2(lot.lettres) + ' EUR en lettres, '
      + n2(lot.chiffres) + ' EUR en chiffres.',
    (d.pdf.length ? 'Bon de commande present dans le dossier Drive'
                  : 'BON DE COMMANDE ABSENT du dossier Drive')
      + ' ; ' + (d.xls.length ? d.xls.length + ' export(s) SUSI present(s)'
                              : 'AUCUN export SUSI') + '. '
      + (ecartLC === 0 ? 'Lettres et chiffres concordent sur les ' + lot.nb + ' cheques.'
                       : 'Ecart lettres/chiffres de ' + n2(ecartLC) + ' EUR.'),
    'Lecture effectuee en local et rapprochee des exports SUSI.',
    mien.length ? mien.length + ' point(s) a traiter sur ce lot.' : '', SRC]);

  // 2. une ligne par probleme, avec le client nomme
  for (const a of mien) {
    const client = a.titulaire || a.client_susi || '';
    let probleme = a.detail || '', cause = '', solution = '', reste = '';

    if (a.type === 'MONTANT SUSI ERRONE') {
      probleme = 'Le montant saisi dans SUSI (' + n2(a.susi) + ' EUR) differe du cheque ('
               + n2(a.cheque) + ' EUR).';
      cause = 'Erreur de saisie : ' + (a.ecart > 0 ? 'sur-credit' : 'sous-credit') + ' de '
            + n2(Math.abs(a.ecart)) + ' EUR pour ce client.';
      solution = 'Signale. La correction se fait dans SUSI, hors de portee de l automatisation.';
      reste = 'Corriger la saisie SUSI de ' + client + ' : ' + n2(a.susi) + ' -> '
            + n2(a.cheque) + ' EUR.';
    } else if (a.type === 'CHEQUE INCOHERENT') {
      probleme = 'Le cheque porte deux montants differents : ' + n2(a.lettres)
               + ' EUR en lettres, ' + n2(a.chiffres) + ' EUR en chiffres.';
      cause = 'Erreur du client sur son propre cheque, pas une erreur de saisie. '
            + 'SUSI saisit les lettres, la banque endosse les chiffres : un ecart de '
            + n2(Math.abs(a.ecart)) + ' EUR nait mecaniquement.';
      solution = 'Signale sans arbitrage : l automatisation ne tranche pas lettres contre chiffres.';
      reste = 'Arbitrer avec la banque, puis aligner SUSI sur le montant retenu.';
    } else if (a.type === 'CHEQUE NON SAISI') {
      probleme = 'Cheque de ' + n2(a.montant) + ' EUR present dans le bon de commande, '
               + 'aucune ligne SUSI correspondante.';
      cause = 'Le paiement n a pas ete saisi.';
      solution = 'Signale.';
      reste = 'Saisir le paiement de ' + client + ' (' + n2(a.montant) + ' EUR) dans SUSI.';
    } else if (a.type === 'SAISI SANS CHEQUE') {
      probleme = 'Paiement de ' + n2(a.susi) + ' EUR saisi dans SUSI sans cheque correspondant.';
      cause = 'Soit le cheque manque au bon de commande, soit le paiement releve d un autre lot.';
      solution = 'Signale.';
      reste = 'Retrouver le cheque de ' + client + ', ou rattacher le paiement au bon lot.';
    } else if (a.type === 'PAIEMENT ANNULE') {
      probleme = 'Paiement de ' + n2(a.susi) + ' EUR saisi puis annule.';
      cause = 'Effet net nul : n explique aucun ecart.';
      solution = 'Aucune action : signale pour memoire.';
    } else {
      cause = 'Lecture du cheque peu fiable.';
      solution = 'Non tranche par l automatisation.';
      reste = 'Verifier le cheque n.' + (a.no_cheque || '?') + ' a l oeil.';
    }

    values.push([...base, a.gravite, a.type, client,
      n2(a.cheque !== undefined ? a.cheque : a.lettres), n2(a.susi),
      n2(L.E), n2(L.F), n2(L.G), probleme, cause, solution, reste, SRC]);
  }

  compte.push({ lot: lot.lot, onglet: L.onglet || null, ligne: L.ligne || null,
                reference: L.reference || null, anomalies: mien.length,
                localise: !!L.onglet });
}
return [{ json: { values, compte, nb: values.length } }];"""

'''

p = pathlib.Path(__file__).with_name('n8n_reception.py')
s = p.read_text(encoding='utf-8')

if 'SORTIE =' not in s:
    s = s.replace("DOSSIER = '1uQ2FbmozWe9zRA4ABXIm49SIhgG4V-IQ'",
                  "DOSSIER = '1uQ2FbmozWe9zRA4ABXIm49SIhgG4V-IQ'\n"
                  "SORTIE = '%s'   # classeur de sortie (journal)" % SORTIE)

deb, fin = s.index('JS_REDIGER = r"""'), s.index('JS_REPONSE = r"""')
s = s[:deb] + JS_JOURNAL + s[fin:]

s = s.replace("const maj = $input.first().json, M = maj.body || maj;\n"
              "const prep = $('Etape 5+6 - Rediger la colonne I').first().json;",
              "const ajout = $input.first().json, A = ajout.body || ajout;\n"
              "const prep = $('Journal - Construire les lignes').first().json;")

s = s.replace("  ecriture: { status: maj.statusCode ?? '?', cellules: M.totalUpdatedCells ?? 0,\n"
              "              erreur: M.error ? M.error.message : null },",
              "  journal: { status: ajout.statusCode ?? '?',\n"
              "             lignes_ajoutees: (A.updates && A.updates.updatedRows) || 0,\n"
              "             erreur: A.error ? A.error.message : null,\n"
              "             url: 'https://docs.google.com/spreadsheets/d/' + SORTIE_ID },")

s = s.replace('JS_REPONSE = r"""',
              'JS_REPONSE = (\'const SORTIE_ID = "%s";\' % SORTIE) + r"""\n', 1)

s = s.replace("""    code('Etape 5+6 - Rediger la colonne I', [780, 300], JS_REDIGER),

    http('Etape 6 - Ecrire la colonne I', [1000, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + GSHEET + '/values:batchUpdate',
         CRED_SHEET, 'POST', '={{ JSON.stringify({ valueInputOption: $json.valueInputOption, data: $json.data }) }}'),""",
"""    code('Journal - Construire les lignes', [780, 300], JS_JOURNAL),

    http('Journal - Ajouter au classeur de sortie', [1000, 300],
         'https://sheets.googleapis.com/v4/spreadsheets/' + SORTIE
         + '/values/Journal!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
         CRED_SHEET, 'POST', '={{ JSON.stringify({values: $json.values}) }}'),""")

s = s.replace("""       'Etape 5+6 - Rediger la colonne I', 'Etape 6 - Ecrire la colonne I',
       'Compte rendu', 'Reponse au script local']""",
"""       'Journal - Construire les lignes', 'Journal - Ajouter au classeur de sortie',
       'Compte rendu', 'Reponse au script local']""")

p.write_text(s, encoding='utf-8')
print('AFM 3 : colonne I abandonnee, journal de sortie branche')
