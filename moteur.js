/* moteur.js — Rapprochement bons de commande / chèques / SUSI.
 *
 * Logique pure : aucun acces au DOM, aucune dependance externe. Testable sous
 * Node (voir site/test_moteur.js) et utilisable tel quel dans le navigateur.
 *
 * Trois lecteurs de fichiers sont ecrits ici de zero, volontairement :
 *   - CSV  (la sortie de l'extracteur PDF)
 *   - XLS  (BIFF8 dans un conteneur OLE : le format des exports SUSI)
 *   - XLSX (zip + XML, decompresse par DecompressionStream du navigateur)
 * Aucune bibliotheque tierce n'est chargee : les fichiers ne quittent jamais le
 * poste de travail, et rien ne peut casser parce qu'un CDN a bouge.
 */
(function (racine) {
  'use strict';

  /* ================================================================
     1. Texte : decodage et normalisation
     ================================================================ */

  /** Decode des octets en texte. UTF-8 si valide, sinon Windows-1252.
   *  Les exports passent souvent d'un encodage a l'autre ; on ne devine pas,
   *  on essaie le strict d'abord. */
  function decoder(octets) {
    var vue = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
    try {
      var t = new TextDecoder('utf-8', { fatal: true }).decode(vue);
      return t.charCodeAt(0) === 0xFEFF ? t.slice(1) : t;
    } catch (e) {
      return new TextDecoder('windows-1252').decode(vue);
    }
  }

  var ACCENTS = { 'à': 'a', 'â': 'a', 'ä': 'a', 'á': 'a', 'ã': 'a', 'å': 'a',
    'ç': 'c', 'è': 'e', 'é': 'e', 'ê': 'e', 'ë': 'e', 'î': 'i', 'ï': 'i',
    'í': 'i', 'ì': 'i', 'ô': 'o', 'ö': 'o', 'ó': 'o', 'õ': 'o', 'ò': 'o',
    'ù': 'u', 'û': 'u', 'ü': 'u', 'ú': 'u', 'ÿ': 'y', 'ý': 'y', 'ñ': 'n',
    'œ': 'oe', 'æ': 'ae', 'ß': 'ss' };

  function sansAccent(s) {
    var out = '', bas = String(s == null ? '' : s).toLowerCase();
    for (var i = 0; i < bas.length; i++) {
      var c = bas[i];
      out += (ACCENTS[c] !== undefined ? ACCENTS[c] : c);
    }
    return out;
  }

  /* ================================================================
     2. CSV
     ================================================================ */

  /** Lecteur CSV tolerant : delimiteur devine, guillemets doubles, retours a la
   *  ligne dans les champs. */
  function lireCSV(texte) {
    var delim = devinerDelimiteur(texte);
    var lignes = [], champ = '', ligne = [], dansGuillemets = false;
    for (var i = 0; i < texte.length; i++) {
      var c = texte[i];
      if (dansGuillemets) {
        if (c === '"') {
          if (texte[i + 1] === '"') { champ += '"'; i++; }
          else dansGuillemets = false;
        } else champ += c;
      } else if (c === '"') {
        dansGuillemets = true;
      } else if (c === delim) {
        ligne.push(champ); champ = '';
      } else if (c === '\n') {
        ligne.push(champ); lignes.push(ligne); ligne = []; champ = '';
      } else if (c === '\r') {
        /* ignore : gere par le \n suivant */
      } else champ += c;
    }
    if (champ !== '' || ligne.length) { ligne.push(champ); lignes.push(ligne); }
    if (!lignes.length) return { entetes: [], lignes: [] };

    var entetes = lignes[0].map(function (h) { return String(h).trim(); });
    var out = [];
    for (var j = 1; j < lignes.length; j++) {
      var l = lignes[j];
      if (l.length === 1 && String(l[0]).trim() === '') continue;
      var o = {};
      for (var k = 0; k < entetes.length; k++) o[entetes[k]] = (l[k] === undefined ? '' : String(l[k]).trim());
      out.push(o);
    }
    return { entetes: entetes, lignes: out };
  }

  /** La grille BRUTE d'un CSV : les lignes telles quelles, sans traiter la
   *  premiere comme un en-tete. Un export SUSI commence par des lignes vides et le
   *  bloc du lot ; son vrai en-tete est plus bas, et lireSUSI sait le trouver. */
  function grilleCSV(texte) {
    var delim = devinerDelimiteur(texte);
    var lignes = [], champ = '', ligne = [], dansGuillemets = false;
    for (var i = 0; i < texte.length; i++) {
      var c = texte[i];
      if (dansGuillemets) {
        if (c === '"') {
          if (texte[i + 1] === '"') { champ += '"'; i++; }
          else dansGuillemets = false;
        } else champ += c;
      } else if (c === '"') {
        dansGuillemets = true;
      } else if (c === delim) {
        ligne.push(champ.trim()); champ = '';
      } else if (c === '\n') {
        ligne.push(champ.trim()); lignes.push(ligne); ligne = []; champ = '';
      } else if (c !== '\r') champ += c;
    }
    if (champ !== '' || ligne.length) { ligne.push(champ.trim()); lignes.push(ligne); }
    return lignes;
  }

  function devinerDelimiteur(texte) {
    var tete = texte.slice(0, 5000), meilleur = ';', score = -1;
    [';', ',', '\t', '|'].forEach(function (d) {
      var n = tete.split(d).length;
      if (n > score) { score = n; meilleur = d; }
    });
    return meilleur;
  }

  /* ================================================================
     3. XLS — conteneur OLE puis enregistrements BIFF8
     ================================================================ */

  var FIN_DE_CHAINE = 0xFFFFFFFE;

  function lireXLS(octets) {
    var o = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
    var dv = new DataView(o.buffer, o.byteOffset, o.byteLength);
    var sig = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    for (var s = 0; s < 8; s++) {
      if (o[s] !== sig[s]) throw new Error("Ce n'est pas un fichier .xls (en-tete OLE absent).");
    }
    var tailleSecteur = 1 << dv.getUint16(30, true);
    var tailleMini = 1 << dv.getUint16(32, true);
    var nbFAT = dv.getUint32(44, true);
    var premierRep = dv.getUint32(48, true);
    var seuilMini = dv.getUint32(56, true);
    var premierMiniFAT = dv.getUint32(60, true);
    var premierDIFAT = dv.getUint32(68, true);
    var nbDIFAT = dv.getUint32(72, true);

    function debut(n) { return 512 + n * tailleSecteur; }

    /* --- DIFAT : la liste des secteurs qui contiennent la FAT --- */
    var secteursFAT = [];
    for (var i = 0; i < 109 && secteursFAT.length < nbFAT; i++) {
      var v = dv.getUint32(76 + i * 4, true);
      if (v !== 0xFFFFFFFF) secteursFAT.push(v);
    }
    var suivantDIFAT = premierDIFAT, gardeFou = 0;
    while (suivantDIFAT !== FIN_DE_CHAINE && suivantDIFAT !== 0xFFFFFFFF
           && secteursFAT.length < nbFAT && gardeFou++ < 1e5) {
      var base = debut(suivantDIFAT), parSecteur = (tailleSecteur / 4) - 1;
      for (var d = 0; d < parSecteur; d++) {
        var f = dv.getUint32(base + d * 4, true);
        if (f !== 0xFFFFFFFF) secteursFAT.push(f);
      }
      suivantDIFAT = dv.getUint32(base + parSecteur * 4, true);
    }

    /* --- FAT --- */
    var fat = new Uint32Array(secteursFAT.length * (tailleSecteur / 4));
    var pos = 0;
    secteursFAT.forEach(function (sec) {
      var b = debut(sec);
      for (var k = 0; k < tailleSecteur / 4; k++) fat[pos++] = dv.getUint32(b + k * 4, true);
    });

    function chaine(premier) {
      var out = [], n = premier, g = 0;
      while (n !== FIN_DE_CHAINE && n !== 0xFFFFFFFF && n < fat.length && g++ < 1e6) {
        out.push(n); n = fat[n];
      }
      return out;
    }

    function octetsChaine(premier, taille) {
      var secs = chaine(premier), buf = new Uint8Array(secs.length * tailleSecteur), p = 0;
      secs.forEach(function (sec) {
        buf.set(o.subarray(debut(sec), debut(sec) + tailleSecteur), p); p += tailleSecteur;
      });
      return taille != null ? buf.subarray(0, taille) : buf;
    }

    /* --- Repertoire --- */
    var rep = octetsChaine(premierRep);
    var repDv = new DataView(rep.buffer, rep.byteOffset, rep.byteLength);
    var entrees = [];
    for (var e = 0; e + 128 <= rep.length; e++) {
      var b0 = e * 128;
      if (b0 + 128 > rep.length) break;
      var lgNom = repDv.getUint16(b0 + 64, true);
      var nom = '';
      for (var n2 = 0; n2 + 1 < lgNom; n2 += 2) {
        var cu = repDv.getUint16(b0 + n2, true);
        if (cu) nom += String.fromCharCode(cu);
      }
      entrees.push({
        nom: nom, type: rep[b0 + 66],
        premier: repDv.getUint32(b0 + 116, true),
        taille: repDv.getUint32(b0 + 120, true)
      });
      if ((e + 1) * 128 >= rep.length) break;
    }

    /* --- Mini-flux --- */
    var racineEntree = entrees.filter(function (x) { return x.type === 5; })[0];
    var miniFAT = null, miniFlux = null;
    function preparerMini() {
      if (miniFAT) return;
      var mf = octetsChaine(premierMiniFAT);
      var mfDv = new DataView(mf.buffer, mf.byteOffset, mf.byteLength);
      miniFAT = new Uint32Array(mf.length / 4);
      for (var k = 0; k < miniFAT.length; k++) miniFAT[k] = mfDv.getUint32(k * 4, true);
      miniFlux = octetsChaine(racineEntree.premier, racineEntree.taille);
    }

    function fluxDe(entree) {
      if (entree.taille >= seuilMini || entree === racineEntree) {
        return octetsChaine(entree.premier, entree.taille);
      }
      preparerMini();
      var buf = new Uint8Array(entree.taille), p = 0, n = entree.premier, g = 0;
      while (n !== FIN_DE_CHAINE && n !== 0xFFFFFFFF && p < entree.taille && g++ < 1e6) {
        var deb = n * tailleMini;
        var bout = Math.min(tailleMini, entree.taille - p);
        buf.set(miniFlux.subarray(deb, deb + bout), p);
        p += bout; n = miniFAT[n];
      }
      return buf;
    }

    var classeur = entrees.filter(function (x) {
      return x.type === 2 && (x.nom === 'Workbook' || x.nom === 'Book');
    })[0];
    if (!classeur) throw new Error("Flux 'Workbook' introuvable dans le fichier .xls.");
    return feuillesBIFF(fluxDe(classeur));
  }

  /* --- BIFF8 --- */
  function feuillesBIFF(flux) {
    var dv = new DataView(flux.buffer, flux.byteOffset, flux.byteLength);
    var enr = [], p = 0;
    while (p + 4 <= flux.length) {
      var type = dv.getUint16(p, true), lg = dv.getUint16(p + 2, true);
      if (p + 4 + lg > flux.length) break;
      enr.push({ type: type, deb: p + 4, lg: lg });
      p += 4 + lg;
    }

    /* Table des chaines partagees (SST), avec ses CONTINUE. */
    var sst = [];
    for (var i = 0; i < enr.length; i++) {
      if (enr[i].type !== 0x00FC) continue;
      var blocs = [enr[i]];
      for (var j = i + 1; j < enr.length && enr[j].type === 0x003C; j++) blocs.push(enr[j]);
      sst = lireSST(dv, blocs);
      break;
    }

    /* Feuilles declarees (BOUNDSHEET) : nom + position de leur sous-flux. */
    var feuilles = [];
    enr.forEach(function (r) {
      if (r.type !== 0x0085) return;
      var posBOF = dv.getUint32(r.deb, true);
      var lgNom = flux[r.deb + 6], grbit = flux[r.deb + 7], nom = '';
      if (grbit & 0x01) {
        for (var k = 0; k < lgNom; k++) nom += String.fromCharCode(dv.getUint16(r.deb + 8 + k * 2, true));
      } else {
        for (var k2 = 0; k2 < lgNom; k2++) nom += String.fromCharCode(flux[r.deb + 8 + k2]);
      }
      feuilles.push({ nom: nom, posBOF: posBOF, grille: [] });
    });
    if (!feuilles.length) feuilles.push({ nom: 'Feuille1', posBOF: -1, grille: [] });

    /* Cellules : on affecte chaque enregistrement au sous-flux ouvert. */
    var courante = null, indexFeuille = -1;
    var parPos = {};
    feuilles.forEach(function (f, idx) { parPos[f.posBOF] = idx; });

    function poser(f, ligne, col, valeur) {
      if (!f) return;
      while (f.grille.length <= ligne) f.grille.push([]);
      var r = f.grille[ligne];
      while (r.length <= col) r.push('');
      r[col] = valeur;
    }

    var attenteChaine = null;
    for (var q = 0; q < enr.length; q++) {
      var r2 = enr[q], deb = r2.deb;
      if (r2.type === 0x0809) {                       // BOF
        var idx = parPos[deb - 4];
        if (idx !== undefined) { indexFeuille = idx; courante = feuilles[idx]; }
        else if (indexFeuille < 0) courante = null;
        continue;
      }
      if (!courante) continue;
      switch (r2.type) {
        case 0x00FD: {                                // LABELSST
          var is = dv.getUint32(deb + 6, true);
          poser(courante, dv.getUint16(deb, true), dv.getUint16(deb + 2, true),
                sst[is] === undefined ? '' : sst[is]);
          break;
        }
        case 0x0204: case 0x00D6: {                   // LABEL / RSTRING
          var t = chaineUnicode(dv, flux, deb + 6, true).texte;
          poser(courante, dv.getUint16(deb, true), dv.getUint16(deb + 2, true), t);
          break;
        }
        case 0x0203:                                  // NUMBER
          poser(courante, dv.getUint16(deb, true), dv.getUint16(deb + 2, true),
                dv.getFloat64(deb + 6, true));
          break;
        case 0x027E:                                  // RK
          poser(courante, dv.getUint16(deb, true), dv.getUint16(deb + 2, true),
                decoderRK(dv.getUint32(deb + 6, true)));
          break;
        case 0x00BD: {                                // MULRK
          var li = dv.getUint16(deb, true), c1 = dv.getUint16(deb + 2, true);
          var n = (r2.lg - 6) / 6;
          for (var m = 0; m < n; m++) {
            poser(courante, li, c1 + m, decoderRK(dv.getUint32(deb + 4 + m * 6 + 2, true)));
          }
          break;
        }
        case 0x0006: {                                // FORMULA
          var li2 = dv.getUint16(deb, true), co2 = dv.getUint16(deb + 2, true);
          if (dv.getUint16(deb + 12, true) === 0xFFFF && flux[deb + 6] === 0x00) {
            attenteChaine = { ligne: li2, col: co2, feuille: courante };
          } else if (dv.getUint16(deb + 12, true) === 0xFFFF) {
            /* booleen, erreur ou vide : sans interet ici */
          } else {
            poser(courante, li2, co2, dv.getFloat64(deb + 6, true));
          }
          break;
        }
        case 0x0207:                                  // STRING (resultat texte)
          if (attenteChaine) {
            poser(attenteChaine.feuille, attenteChaine.ligne, attenteChaine.col,
                  chaineUnicode(dv, flux, deb, true).texte);
            attenteChaine = null;
          }
          break;
        case 0x000A:                                  // EOF
          courante = null;
          break;
      }
    }
    return feuilles;
  }

  function decoderRK(rk) {
    var val;
    if (rk & 0x02) {
      val = (rk | 0) >> 2;
    } else {
      var dv = new DataView(new ArrayBuffer(8));
      dv.setUint32(0, rk & 0xFFFFFFFC, false);
      val = dv.getFloat64(0, false);
    }
    return (rk & 0x01) ? val / 100 : val;
  }

  /** Chaine BIFF8 : longueur (1 ou 2 octets) + drapeaux + caracteres. */
  function chaineUnicode(dv, flux, deb, longueurSur2) {
    var cch = longueurSur2 ? dv.getUint16(deb, true) : flux[deb];
    var p = deb + (longueurSur2 ? 2 : 1);
    var grbit = flux[p++];
    var large = (grbit & 0x01) !== 0;
    var riche = (grbit & 0x08) !== 0, extra = (grbit & 0x04) !== 0;
    var cRun = 0, cbExt = 0;
    if (riche) { cRun = dv.getUint16(p, true); p += 2; }
    if (extra) { cbExt = dv.getUint32(p, true); p += 4; }
    var t = '';
    for (var i = 0; i < cch; i++) {
      if (large) { t += String.fromCharCode(dv.getUint16(p, true)); p += 2; }
      else { t += String.fromCharCode(flux[p]); p += 1; }
    }
    p += cRun * 4 + cbExt;
    return { texte: t, fin: p };
  }

  /** SST : les chaines peuvent etre coupees par un CONTINUE, qui reintroduit un
   *  octet de drapeaux pour la suite. C'est le seul endroit vraiment retors du
   *  format ; le reste en decoule. */
  function lireSST(dv, blocs) {
    var zones = blocs.map(function (b, i) {
      return { deb: b.deb + (i === 0 ? 8 : 0), fin: b.deb + b.lg };
    });
    var bloc = 0, p = zones[0].deb;

    function fin() { return p >= zones[bloc].fin; }
    function suivant() {
      if (bloc + 1 >= zones.length) return false;
      bloc++; p = zones[bloc].deb; return true;
    }
    function octet() {
      if (fin() && !suivant()) return 0;
      return dv.getUint8(p++);
    }
    function u16() { var a = octet(), b = octet(); return a | (b << 8); }
    function u32() { return (u16() | (u16() << 16)) >>> 0; }

    var total = blocs.length ? dv.getUint32(blocs[0].deb + 4, true) : 0;
    var out = [];
    for (var i = 0; i < total; i++) {
      if (fin() && !suivant()) break;
      var cch = u16(), grbit = octet();
      var large = (grbit & 0x01) !== 0;
      var riche = (grbit & 0x08) !== 0, extra = (grbit & 0x04) !== 0;
      var cRun = riche ? u16() : 0;
      var cbExt = extra ? u32() : 0;
      var t = '';
      for (var c = 0; c < cch; c++) {
        if (fin()) {
          if (!suivant()) break;
          large = (dv.getUint8(p++) & 0x01) !== 0;   // drapeaux repetes
        }
        if (large) { t += String.fromCharCode(dv.getUint16(p, true)); p += 2; }
        else { t += String.fromCharCode(dv.getUint8(p)); p += 1; }
      }
      for (var sk = 0; sk < cRun * 4 + cbExt; sk++) octet();
      out.push(t);
    }
    return out;
  }

  /* ================================================================
     4. XLSX — zip + XML (decompression native du navigateur)
     ================================================================ */

  function inflater(octets) {
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(new Error('Ce navigateur ne sait pas ouvrir les .xlsx. Enregistrez le fichier en .xls ou en .csv.'));
    }
    var flux = new Blob([octets]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(flux).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }

  function entreesZip(octets) {
    var dv = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
    var fin = -1;
    for (var i = octets.length - 22; i >= 0 && i > octets.length - 66000; i--) {
      if (dv.getUint32(i, true) === 0x06054B50) { fin = i; break; }
    }
    if (fin < 0) throw new Error("Ce n'est pas un fichier .xlsx (archive illisible).");
    var nb = dv.getUint16(fin + 10, true), debCD = dv.getUint32(fin + 16, true);
    var p = debCD, out = [];
    for (var k = 0; k < nb; k++) {
      if (dv.getUint32(p, true) !== 0x02014B50) break;
      var methode = dv.getUint16(p + 10, true);
      var tailleC = dv.getUint32(p + 20, true);
      var lgNom = dv.getUint16(p + 28, true);
      var lgExtra = dv.getUint16(p + 30, true);
      var lgComm = dv.getUint16(p + 32, true);
      var debLocal = dv.getUint32(p + 42, true);
      var nom = '';
      for (var n = 0; n < lgNom; n++) nom += String.fromCharCode(octets[p + 46 + n]);
      out.push({ nom: nom, methode: methode, tailleC: tailleC, debLocal: debLocal });
      p += 46 + lgNom + lgExtra + lgComm;
    }
    return out.map(function (e) {
      var lgNomL = dv.getUint16(e.debLocal + 26, true);
      var lgExtraL = dv.getUint16(e.debLocal + 28, true);
      var deb = e.debLocal + 30 + lgNomL + lgExtraL;
      e.donnees = octets.subarray(deb, deb + e.tailleC);
      return e;
    });
  }

  function lireXLSX(octets) {
    var o = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
    var entrees = entreesZip(o), parNom = {};
    entrees.forEach(function (e) { parNom[e.nom] = e; });

    function contenu(nom) {
      var e = parNom[nom];
      if (!e) return Promise.resolve('');
      if (e.methode === 0) return Promise.resolve(decoder(e.donnees));
      return inflater(e.donnees).then(decoder);
    }

    var feuilles = Object.keys(parNom).filter(function (n) {
      return /^xl\/worksheets\/sheet\d+\.xml$/.test(n);
    }).sort();
    if (!feuilles.length) throw new Error('Aucune feuille trouvee dans le .xlsx.');

    return contenu('xl/sharedStrings.xml').then(function (ss) {
      var partagees = [];
      (ss.match(/<si>[\s\S]*?<\/si>/g) || []).forEach(function (si) {
        var t = (si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [])
          .map(function (x) { return decodeXML(x.replace(/<[^>]+>/g, '')); }).join('');
        partagees.push(t);
      });
      return Promise.all(feuilles.map(contenu)).then(function (xmls) {
        return xmls.map(function (xml, i) {
          return { nom: 'Feuille' + (i + 1), grille: grilleDepuisXML(xml, partagees) };
        });
      });
    });
  }

  function decodeXML(s) {
    return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'").replace(/&#(\d+);/g, function (_, d) {
        return String.fromCharCode(+d);
      }).replace(/&amp;/g, '&');
  }

  function grilleDepuisXML(xml, partagees) {
    var grille = [];
    (xml.match(/<c [^>]*\/>|<c [^>]*>[\s\S]*?<\/c>/g) || []).forEach(function (c) {
      var ref = (c.match(/ r="([A-Z]+\d+)"/) || [])[1];
      if (!ref) return;
      var m = ref.match(/^([A-Z]+)(\d+)$/);
      var col = 0;
      for (var i = 0; i < m[1].length; i++) col = col * 26 + (m[1].charCodeAt(i) - 64);
      col -= 1;
      var ligne = +m[2] - 1;
      var type = (c.match(/ t="([^"]+)"/) || [])[1] || 'n';
      var brut = (c.match(/<v[^>]*>([\s\S]*?)<\/v>/) || [])[1];
      var valeur = '';
      if (type === 's') valeur = partagees[+brut] === undefined ? '' : partagees[+brut];
      else if (type === 'inlineStr') {
        valeur = decodeXML(((c.match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1]) || '');
      } else if (brut !== undefined) {
        valeur = type === 'str' ? decodeXML(brut) : (isFinite(+brut) ? +brut : brut);
      }
      while (grille.length <= ligne) grille.push([]);
      var r = grille[ligne];
      while (r.length <= col) r.push('');
      r[col] = valeur;
    });
    return grille;
  }

  /* ================================================================
     5. Montants
     ================================================================ */

  /** Un booleen tel qu'un CSV le transporte : « true », « TRUE », « 1 », « oui »,
   *  « vrai »... et `null` quand le champ est absent — ce qui ne veut pas dire
   *  `false`, mais « l'extracteur ne s'est pas prononce ». */
  function booleen(v) {
    if (v == null || v === '') return null;
    var t = sansAccent(String(v)).trim();
    if (/^(true|1|oui|vrai|yes|y|o|ok)$/.test(t)) return true;
    if (/^(false|0|non|faux|no|n|ko)$/.test(t)) return false;
    return null;
  }

  /** Lit un montant ecrit en chiffres, quel que soit l'usage du point et de la
   *  virgule : « 2,457.96 », « 31,83 € », « 33,87€ », « 59,77 ». */
  function montant(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    /* L'ESPACE AUSSI PEUT ETRE LE SEPARATEUR DECIMAL — « 568 98 ».
       On le teste AVANT de retirer les blancs, sinon il ne reste rien a voir.
       Deux chiffres a droite et aucun autre separateur : un groupe de milliers
       en compte toujours TROIS, jamais deux. « 6 487 » reste donc intact. */
    /* LE SYMBOLE MONETAIRE PEUT ENCADRER LE MONTANT AUTANT QUE LE COUPER.
       Un vrai lot rend « €144€83 », « 38 88€ », « € 73,86- » : le symbole est
       tantot en tete, tantot en queue, tantot les deux, et parfois suivi d'un
       tiret. Tant qu'il reste colle au nombre, les regles de separateur qui
       suivent ne le reconnaissent pas et les deux groupes se collent :
       « €144€83 » devenait 14 483. On degage donc le pourtour AVANT de chercher
       le separateur, sans toucher a ce qui est entre les chiffres. */
    var brut = String(v).trim()
      .replace(/^(?:EUR|€|â‚¬)\s*(?=[\d-])/i, '')
      .replace(/\s*(?:EUR|€|â‚¬)\s*$/i, '')
      .replace(/[-–—]\s*$/, '')
      .trim();
    if (!/[.,]/.test(brut)) {
      var espace = brut.match(/^(-?\d[\d\s  ]*?)[\s  ](\d{2})$/);
      if (espace) {
        var gauche = montant(espace[1]);
        if (gauche != null) {
          return (gauche < 0 ? -1 : 1)
            * (Math.abs(cts(gauche)) + parseInt(espace[2], 10)) / 100;
        }
      }
    }

    var s = brut.replace(/[\s  ]/g, '');

    /* LE SIGNE EURO PEUT ETRE LE SEPARATEUR DECIMAL.
       C'est ainsi qu'un montant s'ecrit sur un cheque — « 38€ 88c » — et
       l'extracteur le rend desormais tel quel. En retirant le symbole d'abord,
       on collait les deux groupes : « 38€ 88c » devenait 3888, et le controle
       proposait de corriger 38,88 en 3888,00 — quatre mille euros de moins pour
       le client, sur un seul chiffre de trop.

       Le symbole ne separe QUE s'il est entre deux groupes de chiffres et que
       celui de droite tient sur deux chiffres — des centimes. Ailleurs
       (« 126,72 € »), il reste une unite et se retire comme avant. */
    var coupe = s.match(/^(-?\d[\d.,]*)(?:EUR|€|â‚¬|E)(\d{1,2})(?:C|CT|CTS|CENT|CENTS)?$/i);
    if (coupe) {
      var entiers = montant(coupe[1]);
      if (entiers != null) {
        var cent = parseInt(coupe[2], 10);
        if (coupe[2].length === 1) cent *= 10;   /* « 19€5 » = 19,50 */
        var signe = entiers < 0 ? -1 : 1;
        return signe * (Math.abs(cts(entiers)) + cent) / 100;
      }
    }

    s = s.replace(/(EUR|€|â‚¬)/gi, '').replace(/[^0-9.,\-]/g, '');
    if (!s || !/\d/.test(s)) return null;
    var dernierPoint = s.lastIndexOf('.'), derniereVirgule = s.lastIndexOf(',');
    if (dernierPoint >= 0 && derniereVirgule >= 0) {
      if (derniereVirgule > dernierPoint) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (derniereVirgule >= 0) {
      var apres = s.length - derniereVirgule - 1;
      s = (apres === 3 && s.indexOf(',') !== derniereVirgule) || apres === 3
        ? s.replace(/,/g, '') : s.replace(',', '.');
    }
    var n = parseFloat(s);
    return isFinite(n) ? n : null;
  }

  /** Un nombre dont le separateur decimal a saute, decele par les euros ecrits
   *  en toutes lettres. Rend la valeur reparee, ou `null` s'il n'y a rien a
   *  reparer — c'est-a-dire dans tous les cas de simple desaccord. */
  /** La transcription ne portait-elle AUCUN separateur ? « 6487 » oui ;
   *  « 6 487,00 » et « 568 98 » non — ceux-la se lisent, ils ne se reparent pas.
   *  Sans ce verrou, un vrai montant de 6 487,00 EUR dont les lettres auraient ete
   *  mal lues « soixante quatre euros » serait ramene a 64,87. */
  function sansSeparateurVisible(brut) {
    if (brut == null || brut === '') return false;
    return /^-?\d+$/.test(String(brut).replace(/(EUR|€|â‚¬)/gi, '').trim());
  }

  /** Le meme separateur perdu, mais decele par un TEMOIN CHIFFRE plutot que par
   *  les lettres : le total du bon de commande, ou la ligne SUSI. Quand la case
   *  vaut exactement cent fois ce que dit le temoin et qu'elle ne portait aucun
   *  separateur, il n'y a pas d'ambiguite — personne ne paie cent fois sa commande.
   *
   *  C'est le cas que les lettres ne rattrapaient pas : sur un lot reel, 11
   *  cheques illisibles en toutes lettres portaient 60 266 EUR de faux doute, et
   *  le total affiche annoncait 62 855 EUR pour 50 cheques de catalogue. */
  function separateurPerduContre(valeur, temoin) {
    if (valeur == null || temoin == null || cts(temoin) === 0) return null;
    /* Pas de verrou sur la transcription ici, et c'est voulu. Ce verrou protege
       la reparation FONDEE SUR LES LETTRES, ou le temoin est faible : une lecture
       de cursive peut se tromper. Un total de bon de commande est un nombre, et
       le rapport de cent est exact. Un cheque de 5 487,00 EUR pour une commande
       de 54,87 EUR n'existe pas, que la case porte une virgule ou non — c'est
       d'ailleurs ce verrou, applique a tort ici, qui laissait dix cheques a cent
       fois leur valeur sur un lot reel. */
    return cts(valeur) === cts(temoin) * 100 ? temoin : null;
  }

  function separateurPerdu(valeur, lettres, brut) {
    if (brut !== undefined && !sansSeparateurVisible(brut)) return null;
    if (valeur == null || !lettres || !lettres.ok) return null;
    var eurosLettres = Math.trunc(cts(lettres.valeur) / 100);
    if (!eurosLettres) return null;
    if (Math.trunc(cts(valeur) / 100) === eurosLettres) return null;
    var divise = cts(valeur) / 10000;
    return Math.trunc(cts(divise) / 100) === eurosLettres ? divise : null;
  }

  /** Un montant en centimes entiers. Les sommes d'argent se comptent en
   *  centimes, pas en flottants : additionner cinquante montants a deux
   *  decimales en flottant finit par deplacer une decimale. */
  function cts(v) {
    return v == null ? null : Math.round(v * 100);
  }

  function eur(n) {
    if (n == null) return '';
    var c = cts(n);
    return (c < 0 ? '-' : '') + Math.floor(Math.abs(c) / 100) + '.'
      + String(Math.abs(c) % 100).padStart(2, '0');
  }

  /** Egalite EXACTE au centime : les decimales sont traitees telles qu'elles
   *  sont, sans arrondi ni tolerance. */
  function memeMontant(a, b) {
    return a != null && b != null && cts(a) === cts(b);
  }

  /* --- Montant ecrit en lettres --- */
  var CHIFFRES_MOTS = {
    zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6,
    sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13,
    quatorze: 14, quinze: 15, seize: 16, vingt: 20, trente: 30, quarante: 40,
    cinquante: 50, soixante: 60, septante: 70, octante: 80, huitante: 80,
    nonante: 90, cent: 100, mille: 1000, million: 1000000, milliard: 1000000000
  };
  var MOTS_EURO = ['euro', 'euros', 'eur', 'e', 'eu', 'furs', 'eros', 'euo'];
  var MOTS_CENT = ['centime', 'centimes', 'cts', 'ct', 'cent', 'cents', 'c',
    'contimes', 'centime', 'ccntimes', 'cent'];

  function distance(a, b) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > 2) return 9;
    var prec = [], cour = [];
    for (var j = 0; j <= b.length; j++) prec[j] = j;
    for (var i = 1; i <= a.length; i++) {
      cour = [i];
      for (var k = 1; k <= b.length; k++) {
        cour[k] = Math.min(prec[k] + 1, cour[k - 1] + 1,
                           prec[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
      }
      prec = cour;
    }
    return prec[b.length];
  }

  /** Associe un mot a une valeur, en tolerant les fautes de plume des clients :
   *  « quatres », « huits », « cing », « quarantes ». */
  function valeurMot(mot) {
    if (CHIFFRES_MOTS[mot] !== undefined) return CHIFFRES_MOTS[mot];
    var sing = mot.replace(/s$/, '');
    if (CHIFFRES_MOTS[sing] !== undefined) return CHIFFRES_MOTS[sing];
    var cles = Object.keys(CHIFFRES_MOTS), meilleur = null, best = 3;
    for (var i = 0; i < cles.length; i++) {
      var d = distance(sing, cles[i]);
      var tolere = cles[i].length >= 6 ? 2 : 1;
      if (d <= tolere && d < best) { best = d; meilleur = cles[i]; }
    }
    return meilleur ? CHIFFRES_MOTS[meilleur] : null;
  }

  function estMot(mot, liste) {
    if (liste.indexOf(mot) >= 0) return true;
    for (var i = 0; i < liste.length; i++) {
      if (liste[i].length >= 4 && distance(mot, liste[i]) <= 1) return true;
    }
    return false;
  }

  function composer(mots) {
    var total = 0, courant = 0, dernier = null, connus = 0, inconnus = [];
    mots.forEach(function (m) {
      if (!m || m === 'et' || m === 'e') return;
      var v = valeurMot(m);
      if (v === null) { inconnus.push(m); return; }
      connus++;
      if (v === 100) { courant = (courant || 1) * 100; dernier = 100; }
      else if (v >= 1000) { total += (courant || 1) * v; courant = 0; dernier = v; }
      else if (v === 20 && dernier === 4) { courant = courant - 4 + 80; dernier = 80; }
      else { courant += v; dernier = v; }
    });
    return { valeur: total + courant, connus: connus, inconnus: inconnus };
  }

  /** Lit « cinquante neuf euros et soixante dix sept » -> 59.77 */
  function montantEnLettres(texte) {
    if (!texte) return { ok: false, raison: 'aucune somme en lettres extraite' };
    var net = sansAccent(texte).replace(/[^a-z0-9\s\-\/]/g, ' ')
      .replace(/-/g, ' ').replace(/\//g, ' ').replace(/\s+/g, ' ').trim();
    if (!net) return { ok: false, raison: 'somme en lettres illisible' };
    var mots = net.split(' ');

    /* On coupe sur le mot « euro », en le cherchant a l'envers pour ne pas
       tomber sur un « euro » qui appartiendrait au libelle de la banque. */
    var coupe = -1;
    for (var i = mots.length - 1; i >= 0; i--) {
      if (estMot(mots[i], MOTS_EURO) && valeurMot(mots[i]) === null) { coupe = i; break; }
    }
    var gauche = coupe >= 0 ? mots.slice(0, coupe) : mots;
    var droite = coupe >= 0 ? mots.slice(coupe + 1) : [];

    var entier = composer(gauche);
    if (!entier.connus) return { ok: false, raison: 'partie en euros illisible', inconnus: entier.inconnus };

    /* CENTIMES : LES MOTS D'ABORD, LES CHIFFRES ENSUITE.
       Une somme en toutes lettres s'ecrit en mots ; les chiffres n'apparaissent a
       leur place que lorsque les mots manquent. Chercher les chiffres en premier
       faisait lire « quatre vingt cinq 05 » comme 05 — le « 05 » etant un parasite
       de l'OCR — alors que les mots disaient 85. */
    var cent = 0, centLu = false, incoCent = [];
    var motsCent = droite.filter(function (m) { return !estMot(m, MOTS_CENT); });
    var enMots = composer(motsCent);
    if (enMots.connus) {
      cent = enMots.valeur; centLu = true; incoCent = enMots.inconnus;
    } else {
      var chiffres = droite.join(' ').match(/\d{1,2}/);
      if (chiffres) { cent = +chiffres[0]; centLu = true; }
      /* Aucun mot connu, aucun chiffre : les centimes n'ont pas ete lus. Les mots
         illisibles comptent alors parmi les inconnus — c'est ce qui abaisse la
         confiance et empeche de presenter ce montant comme une lecture. */
      else incoCent = enMots.inconnus;
    }
    if (cent > 99) { cent = cent % 100; }

    var inconnus = entier.inconnus.concat(incoCent).filter(function (m) {
      return !estMot(m, MOTS_EURO) && !estMot(m, MOTS_CENT);
    });
    return {
      ok: true,
      valeur: entier.valeur + cent / 100,
      centimesLus: centLu,
      /* Les centimes lus en mots ou en chiffres : la nuance sert a expliquer. */
      centimesEnMots: centLu && enMots.connus > 0,
      inconnus: inconnus,
      confiance: inconnus.length === 0 ? (centLu ? 'haute' : 'moyenne') : 'basse'
    };
  }

  /* ================================================================
     6. Noms de clients
     ================================================================ */

  var CIVILITES = ['m', 'mr', 'mme', 'mle', 'mlle', 'monsieur', 'madame',
    'mademoiselle', 'messieurs', 'mesdames', 'me', 'mrs', 'ms', 'dr', 'et',
    'ou', 'a', 'l', 'the'];
  /* Le beneficiaire du cheque est Atlas : ce n'est jamais le nom du client. */
  var FAMILLE_ATLAS = /^(d?atlas|athas|atals|atlaas|diatlas|atlass)$/;
  var BENEFICIAIRE = ['formen', 'for', 'men', 'man', 'yen', 'hen', 'iii', 'ii',
    'ill', 'lll', 'll', 'il', '111', '11', 'w', 'kaa', 'hi', 'crews', 'wald'];

  function motsNom(s) {
    if (!s) return [];
    return sansAccent(s).replace(/[^a-z0-9\s\-']/g, ' ').replace(/[-']/g, ' ')
      .split(/\s+/).filter(function (m) {
        return m && m.length > 1 && CIVILITES.indexOf(m) < 0;
      });
  }

  /** Le cheque est libelle a l'ordre d'Atlas : ce nom-la n'est jamais celui du
   *  client. Un seul mot de la famille « Atlas » suffit a trancher, car l'OCR le
   *  deforme sans cesse (« Athas », « D'ATLAS », « Atlas for Men Ill »). */
  function estBeneficiaire(s) {
    var mots = motsNom(s);
    if (!mots.length) return true;
    if (mots.some(function (m) { return FAMILLE_ATLAS.test(m); })) return true;
    return mots.every(function (m) { return BENEFICIAIRE.indexOf(m) >= 0; });
  }

  function ensembleNom(s) {
    var o = {};
    motsNom(s).forEach(function (m) { o[m] = true; });
    return o;
  }
  function communs(a, b) {
    return Object.keys(a).filter(function (m) { return b[m]; });
  }

  /* ================================================================
     7. Lecture d'un export SUSI
     ================================================================ */

  var COLONNES_SUSI = {
    pays: ['pays'], date: ['date'], lot: ['lot'], operatrice: ['operatrice'],
    idClient: ['n client crm id', 'n client', 'crm id', 'no client'],
    nom: ['nom client', 'client'],
    paiement: ['montant paiement'], annulation: ['montant annulation'],
    net: ['montant net'], devise: ['devise'],
    mode: ['mode reglement', 'mode paiement'], id: ['id']
  };

  /* Les libelles de l'en-tete du lot, tels qu'ils apparaissent dans l'export. */
  var COLONNES_LOT = {
    pays: ['pays'], lot: ['lot'], operatrice: ['operatrice'],
    nbPaiement: ['nb paiement'], nbAnnulation: ['nb annulation'],
    montantLot: ['montant lot'], devise: ['devise'],
    mode: ['mode paiement', 'mode reglement']
  };

  function cleColonne(t) {
    return sansAccent(t).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function lireSUSI(feuilles, nomFichier) {
    var grille = (feuilles[0] || {}).grille || [];
    var ligneEntete = -1, index = {};
    for (var r = 0; r < grille.length && ligneEntete < 0; r++) {
      var cles = (grille[r] || []).map(cleColonne);
      if (cles.indexOf('nom client') < 0) continue;
      var trouve = {};
      Object.keys(COLONNES_SUSI).forEach(function (champ) {
        COLONNES_SUSI[champ].forEach(function (libelle) {
          var c = cles.indexOf(libelle);
          if (c >= 0 && trouve[champ] === undefined) trouve[champ] = c;
        });
      });
      if (trouve.nom !== undefined && trouve.paiement !== undefined) {
        ligneEntete = r; index = trouve;
      }
    }
    if (ligneEntete < 0) {
      throw new Error('Aucune ligne de détail client trouvée. Un export SUSI doit'
        + ' contenir les colonnes « Nom client » et « Montant paiement ».');
    }

    /* En-tete du lot, plus haut dans la feuille. On releve la carte de ses
       colonnes aussi, pour pouvoir plus tard reconstruire ce bloc a l'identique. */
    var enteteLot = {}, indexLot = {}, ligneLot = -1;
    for (var h = 0; h < ligneEntete; h++) {
      var cl = (grille[h] || []).map(cleColonne);
      if (cl.indexOf('montant lot') < 0) continue;
      var trouveL = {};
      Object.keys(COLONNES_LOT).forEach(function (champ) {
        COLONNES_LOT[champ].forEach(function (libelle) {
          var c = cl.indexOf(libelle);
          if (c >= 0 && trouveL[champ] === undefined) trouveL[champ] = c;
        });
      });
      var v = grille[h + 1] || [];
      var lu = function (champ) {
        return trouveL[champ] === undefined ? '' : String(v[trouveL[champ]] == null ? '' : v[trouveL[champ]]).trim();
      };
      enteteLot = {
        pays: lu('pays'), lot: lu('lot'), operatrice: lu('operatrice'),
        devise: lu('devise') || 'EUR', mode: lu('mode'),
        nbPaiement: montant(lu('nbPaiement')),
        nbAnnulation: montant(lu('nbAnnulation')),
        montantLot: montant(lu('montantLot'))
      };
      indexLot = trouveL; ligneLot = h;
      break;
    }

    var lignes = [];
    for (var d = ligneEntete + 1; d < grille.length; d++) {
      var l = grille[d] || [];
      var nom = String((l[index.nom] == null ? '' : l[index.nom])).trim();
      if (!nom) continue;
      if (/^total/i.test(nom)) continue;
      var net = montant(l[index.net]);
      var paiement = montant(l[index.paiement]);
      lignes.push({
        source: nomFichier || '',
        ligneFeuille: d + 1,
        pays: String((l[index.pays] == null ? '' : l[index.pays])).trim(),
        operatrice: String((l[index.operatrice] == null ? '' : l[index.operatrice])).trim(),
        devise: String((l[index.devise] == null ? '' : l[index.devise])).trim() || 'EUR',
        lot: String((l[index.lot] == null ? '' : l[index.lot])).trim(),
        date: String((l[index.date] == null ? '' : l[index.date])).trim(),
        idClient: normaliserId(l[index.idClient]),
        nom: nom,
        paiement: paiement,
        annulation: montant(l[index.annulation]),
        net: net == null ? paiement : net,
        mode: String((l[index.mode] == null ? '' : l[index.mode])).trim(),
        id: normaliserId(l[index.id]),
        motsNom: ensembleNom(nom)
      });
    }
    return {
      fichier: nomFichier || '', enteteLot: enteteLot, lignes: lignes,
      /* De quoi reconstruire l'export a l'identique */
      index: index, indexLot: indexLot,
      ligneEntete: ligneEntete, ligneLot: ligneLot,
      nbColonnes: grille.reduce(function (a, r) { return Math.max(a, (r || []).length); }, 0),
      entetesDetail: (grille[ligneEntete] || []).slice(),
      entetesLot: ligneLot >= 0 ? (grille[ligneLot] || []).slice() : []
    };
  }

  /** Les identifiants SUSI arrivent en flottant (« 14157479.0 ») et les bons de
   *  commande avec des zeros devant (« 0014154749 ») : on compare les chiffres. */
  function normaliserId(v) {
    if (v == null || v === '') return '';
    var s = String(v).trim().replace(/\.0+$/, '');
    s = s.replace(/[^0-9]/g, '').replace(/^0+/, '');
    return s;
  }

  /* ================================================================
     8. Lecture de l'extraction PDF (sortie de l'extracteur)
     ================================================================ */

  function champ(l, noms) {
    for (var i = 0; i < noms.length; i++) {
      if (l[noms[i]] !== undefined && String(l[noms[i]]).trim() !== '') return String(l[noms[i]]).trim();
    }
    return '';
  }

  /* Les colonnes que produit l'extracteur. On n'en exige pas la liste complete —
     elle evolue — mais assez pour distinguer un export d'un fichier quelconque. */
  var COLONNES_EXTRACTION = ['page_number', 'page', 'num_client', 'nom_client',
    'total_price', 'somme_en_toutes_lettres', 'montant_chiffres', 'montant_verifie',
    'check_number', 'amount', 'order_number', 'products', 'bank_name', 'type', 'error'];

  function lireExtraction(csv) {
    /* Un fichier vide, un .txt quelconque ou une image recevaient une coche verte
       et « N pages ». Un faux succes silencieux est pire qu'un echec : l'agent croit
       avoir depose le bon fichier. */
    var vues = (csv.entetes || []).map(function (h) { return sansAccent(h).trim(); });
    var reconnues = COLONNES_EXTRACTION.filter(function (c) { return vues.indexOf(c) >= 0; });
    if (reconnues.length < 3) {
      throw new Error('Ce fichier ne ressemble pas à un export de l’extracteur PDF. '
        + 'Il lui faut une ligne d’en-tête portant au moins « page_number », '
        + '« nom_client » et « somme_en_toutes_lettres » ou « montant_chiffres ». '
        + (vues.length && vues.join('')
           ? 'Colonnes lues : ' + vues.slice(0, 6).join(' · ')
           : 'Aucune colonne n’a été lue — le fichier est vide ou n’est pas un CSV.'));
    }

    var pages = [];
    csv.lignes.forEach(function (l, i) {
      var noPage = montant(champ(l, ['page_number', 'page'])) || (i + 1);
      var erreur = champ(l, ['error']);
      var typeBrut = sansAccent(champ(l, ['type']));
      var sommeLettres = champ(l, ['somme_en_toutes_lettres']);
      var noCheque = champ(l, ['check_number']);
      var mtCheque = montant(champ(l, ['amount']));
      var noCommande = champ(l, ['order_number']);
      var produits = champ(l, ['products']);
      var noClient = champ(l, ['num_client']);
      var totalBrut = champ(l, ['total_price']);
      var total = montant(totalBrut);
      /* Les trois colonnes ajoutees a l'extracteur. Absentes des anciens exports :
         tout doit continuer de fonctionner sans elles. */
      /* La transcription LITTERALE de la case, conservee telle quelle : c'est
         elle qui dit si un separateur etait ecrit, et donc si un nombre sans
         virgule est une virgule perdue ou un vrai montant rond. */
      var caseBrut = champ(l, ['montant_chiffres', 'montant_chiffre',
        'amount_figures', 'montant_case']);
      var mtCase = montant(champ(l, ['montant_chiffres', 'montant_chiffre',
        'amount_figures', 'montant_case']));
      var mtVerifie = montant(champ(l, ['montant_verifie', 'montant_verifié',
        'montant_confirme', 'amount_verified']));
      /* La lecture des lettres PAR L'EXTRACTEUR, en nombre. Ce n'est pas une
         reference de plus : c'est une SECONDE OPINION sur la meme source, faite
         par un lecteur independant du notre. Elle sert a savoir quand notre
         propre lecture merite d'etre crue. */
      var mtLettresIA = montant(champ(l, ['montant_lettres_valeur',
        'montant_lettres', 'somme_lettres_valeur', 'amount_words_value']));
      var concord = booleen(champ(l, ['montant_concordance', 'concordance',
        'amount_match', 'montants_concordent']));

      /* CLASSEMENT DE LA PAGE. Chaque camp est defini par ce qui n'existe QUE de
         son cote, et le numero de client n'arbitre plus : selon les versions,
         l'extracteur le lit sur l'une ou l'autre page, et s'y fier faisait passer
         un cheque pour un bon de commande — la paire se defaisait, et le « nom du
         bon de commande » affiche etait en realite celui du cheque.

         Ce qui n'existe QUE sur un bon de commande : des articles, un numero de
         commande, un code avantage, un montant d'articles, des frais d'envoi. */
      var indicesBDC = !!(noCommande || produits
        || champ(l, ['code_avantage']) || champ(l, ['montant_articles'])
        || champ(l, ['frais_envoi']));
      /* Ce qui n'existe QUE sur un cheque : son numero, une somme en toutes
         lettres, une case en chiffres, un compte, un code guichet. */
      var indicesCheque = !!(noCheque || sommeLettres || mtCase
        || champ(l, ['account_number']) || champ(l, ['branch_code']));
      var estBDC, estCheque;
      if (indicesBDC && !indicesCheque) { estBDC = true; estCheque = false; }
      else if (indicesCheque && !indicesBDC) { estCheque = true; estBDC = false; }
      else if (indicesBDC && indicesCheque) {
        /* Les deux jeux d'indices : les articles l'emportent, un cheque n'en a
           jamais. */
        estBDC = !!(produits || noCommande || champ(l, ['montant_articles']));
        estCheque = !estBDC;
      } else if (champ(l, ['bank_name'])) { estCheque = true; estBDC = false; }
      else if (noClient) {
        /* Le numero de client n'arbitre qu'a defaut de tout le reste : selon les
           versions, l'extracteur le lit sur l'une ou l'autre page. */
        estBDC = true; estCheque = false;
      } else {
        estCheque = /cheque|check/.test(typeBrut);
        estBDC = /commande|order|purchase/.test(typeBrut);
      }

      pages.push({
        page: noPage,
        erreur: erreur,
        /* L'extracteur signale desormais lui-meme les pages qu'il juge
           incompletes — un cheque sans bon de commande voisin, par exemple. Il
           voit la sequence des pages, que nous ne voyons plus une fois les paires
           formees : sa remarque vaut la peine d'etre reprise plutot que refaite. */
        alerte: champ(l, ['alerte_controle', 'alerte', 'control_alert']),
        vide: !erreur && !estCheque && !estBDC,
        nature: erreur ? 'erreur' : (estCheque ? 'cheque' : (estBDC ? 'bdc' : 'inconnu')),
        nomClient: champ(l, ['nom_client_complet', 'nom_complet', 'client_complet',
          'nom_client', 'customer_name', 'full_name', 'client']),
        beneficiaire: champ(l, ['beneficiary_name']),
        adresse: champ(l, ['address', 'shipping_address']),
        adresseBeneficiaire: champ(l, ['beneficiary_address']),
        numClient: normaliserId(noClient),
        codeAvantage: champ(l, ['code_avantage']),
        noCommande: noCommande,
        /* LA CASE EN CHIFFRES D'ABORD, ET NON LE RECOUPEMENT DE L'EXTRACTEUR.
           `montant_verifie` n'est pas une lecture, c'est un ARBITRAGE : l'extracteur
           y tranche entre la case et la somme en lettres. Or il ne dispose que de
           deux temoins, quand le controle en a quatre — il voit aussi le total du
           bon de commande et la ligne SUSI. Lui laisser le dernier mot, c'est jeter
           l'information avant de s'en servir, et sans recours : le champ ecrase.

           Le jour ou cet arbitrage a bascule sur « les lettres font foi », la mesure
           a montre ce qu'il en coutait sur un lot reel : 16 % des sommes en lettres
           illisibles ou porteuses de mots inconnus, 4 % sans centimes — « Cent un
           Euros 84 CT Euros » devenant 101,00 contre une case a 101,84.

           On retient donc la case, puis l'arbitrage en secours quand la case manque,
           puis l'ancien champ. Le desaccord avec les lettres n'est pas perdu pour
           autant : il est signale, parce que la banque paie sur les lettres. */
        montant: mtCase != null ? mtCase : (mtVerifie != null ? mtVerifie : mtCheque),
        montantCase: mtCase,
        montantVerifie: mtVerifie,
        montantLettresIA: mtLettresIA,
        caseBrut: caseBrut,
        montantBrut: mtCheque,
        concordance: concord,
        total: total,
        totalBrut: totalBrut,
        montantArticles: montant(champ(l, ['montant_articles'])),
        sommeLettresBDC: estBDC ? sommeLettres : '',
        fraisEnvoi: montant(champ(l, ['frais_envoi'])),
        sommeLettres: sommeLettres,
        banque: champ(l, ['bank_name']),
        noCheque: noCheque,
        compte: champ(l, ['account_number']),
        date: champ(l, ['date']),
        modePaiement: champ(l, ['payment_method'])
      });
    });
    pages.sort(function (a, b) { return a.page - b.page; });

    /* Nom du client porte par un cheque : ni le beneficiaire (Atlas), ni vide. */
    pages.forEach(function (p) {
      if (p.nature !== 'cheque') { p.nomRetenu = p.nomClient; return; }
      var candidats = [p.nomClient, p.beneficiaire].filter(function (n) {
        return n && !estBeneficiaire(n);
      });
      p.nomRetenu = candidats[0] || '';
      p.adresseRetenue = p.adresse && !estBeneficiaire(p.nomClient)
        ? p.adresse : (p.adresseBeneficiaire || p.adresse);
    });

    /* Appariement chèque -> bon de commande : le PDF alterne, mais une page
       ratee decale tout. On avance donc en gardant le dernier chèque orphelin. */
    var paires = [], enAttente = null, erreurs = [], muettes = [];
    pages.forEach(function (p) {
      if (p.nature === 'erreur') { erreurs.push(p); return; }
      /* UNE PAGE LUE DONT ON NE TIRE RIEN N'EST PAS UNE PAGE SANS PROBLEME.
         L'extracteur n'a pas echoue — il a rendu une ligne — mais elle ne porte
         ni cheque ni bon de commande reconnaissable. Cette page ne produit donc
         aucun rapprochement, et un controle par rapprochement ne peut pas
         signaler ce qu'il n'a jamais recu : elle passait en silence.

         Un lot reel l'a montre : la page 55 illisible, la 56 portant son bon de
         commande, et l'outil annoncait « chaque bon de commande extrait a trouve
         sa ligne de paiement ». Le paiement, lui, n'avait jamais ete saisi.

         Ce n'est pas la meme chose qu'une erreur d'extraction, et le remede
         differe : une erreur se relance, une page muette se regarde — c'est
         peut-etre un verso blanc, peut-etre un scan illisible. On la compte donc
         a part, mais on la compte. */
      if (p.vide) { muettes.push(p); return; }
      if (p.nature === 'cheque') {
        if (enAttente) paires.push({ cheque: enAttente, bdc: null });
        enAttente = p;
      } else if (p.nature === 'bdc') {
        if (enAttente) { paires.push({ cheque: enAttente, bdc: p }); enAttente = null; }
        else paires.push({ cheque: null, bdc: p });
      }
    });
    if (enAttente) paires.push({ cheque: enAttente, bdc: null });

    paires.forEach(function (pr, i) {
      pr.rang = i + 1;
      pr.pageCheque = pr.cheque ? pr.cheque.page : null;
      pr.pageBDC = pr.bdc ? pr.bdc.page : null;
      pr.pages = [pr.pageCheque, pr.pageBDC]
        .filter(function (x) { return x != null; });
      /* Le bon de commande porte le nom complet et exact : c'est celui-la qu'on
         retient. Le cheque ne sert que de secours, quand aucun bon n'a ete apparie. */
      pr.nomBDC = (pr.bdc && pr.bdc.nomClient) || '';
      pr.nomCheque = (pr.cheque && pr.cheque.nomRetenu) || '';
      pr.nom = pr.nomBDC || pr.nomCheque;
      /* `pr.nom` sert au rapprochement et aux messages internes ; le nom AFFICHE
         passe par nomClient(), qui n'accepte jamais celui du cheque. */
      /* Deux ensembles de mots, et la distinction compte :
           motsIdentite  ceux du BON DE COMMANDE — le client, quand il est connu
           motsNom       l'union avec ceux du cheque — le titulaire du compte,
                         souvent de la meme famille, parfois d'une autre
         Le rapprochement s'appuie sur l'identite ; l'union ne sert qu'en dernier
         recours, faute de mieux. */
      pr.motsIdentite = ensembleNom(pr.nomBDC || pr.nomCheque);
      pr.motsNom = ensembleNom(pr.nomBDC + ' ' + pr.nomCheque);
      pr.montantCheque = pr.cheque ? pr.cheque.montant : null;
      pr.montantCase = pr.cheque ? pr.cheque.montantCase : null;
      pr.montantVerifie = pr.cheque ? pr.cheque.montantVerifie : null;
      /* null quand l'extracteur ne s'est pas prononce : ne pas confondre avec false */
      pr.concordance = pr.cheque && pr.cheque.concordance !== undefined
        ? pr.cheque.concordance : null;
      pr.lettres = pr.cheque ? montantEnLettres(pr.cheque.sommeLettres) : { ok: false, raison: 'aucun chèque apparié' };
      pr.montantLettres = pr.lettres.ok ? pr.lettres.valeur : null;

      /* CONTRE-EXPERTISE DE NOTRE PROPRE LECTURE.
         L'extracteur rend desormais sa lecture des lettres en nombre. Deux
         lecteurs independants sur la meme source : quand ils divergent, l'un des
         deux se trompe, et rien ne dit lequel. Notre lecture cesse alors d'etre
         sure — elle ne peut plus servir de temoin, ni fonder un signalement.

         Mesure sur un lot reel de 45 cheques : trois divergences, et dans les
         TROIS c'est notre lecture qui etait fausse — les centimes perdus sur une
         graphie inattendue (« Cent un Euros 84 CT Euros » lu 101,00 au lieu de
         101,84). Sans ce garde-fou, ces pages fondaient un temoignage faux.

         Le sens est a sens unique : cette contre-expertise ne peut que RETIRER de
         la confiance. La lecture de l'extracteur ne devient jamais notre
         reference — les chiffres du cheque le restent. */
      /* LE SEPARATEUR DECIMAL PERDU.
         Un chèque de 64,87 € est ressorti a 6487,00 — et le bon de commande avec,
         puisque la meme graphie les traverse tous les deux. Les deux temoins
         disaient donc la meme betise, et le garde-fou ne pouvait pas jouer.

         Mais la somme en toutes lettres, elle, disait « Soixante quatre euros ».
         Les EUROS s'ecrivent en mots entiers : c'est la partie fiable de la
         lecture, meme quand les centimes sont illisibles. Un montant de
         6 487 euros s'ecrirait « six mille quatre cent quatre-vingt-sept ». Les
         lettres ne se contentent donc pas de diverger : elles designent l'erreur.

         On ne repare que si diviser par cent rend le nombre COHERENT AVEC LES
         EUROS EN LETTRES. Sur le cas miroir — lettres 20,88 contre une case a
         29,88 — 0,2988 ne donne pas 20 euros : rien n'est touche. La reparation
         ne peut donc pas se declencher sur un simple desaccord. */
      pr.separateurRepare = false;
      if (pr.lettres.ok) {
        var repare = function (v, brut) {
          var r = separateurPerdu(v, pr.lettres, brut);
          if (r != null) pr.separateurRepare = true;
          return r == null ? v : r;
        };
        var brutCase = pr.cheque ? pr.cheque.caseBrut : undefined;
        if (pr.cheque) {
          pr.cheque.montant = repare(pr.cheque.montant, brutCase);
          pr.cheque.montantCase = repare(pr.cheque.montantCase, brutCase);
        }
        if (pr.bdc) pr.bdc.total = repare(pr.bdc.total, pr.bdc.totalBrut);
        pr.montantCheque = pr.cheque ? pr.cheque.montant : null;
        pr.montantCase = pr.cheque ? pr.cheque.montantCase : null;
      }

      /* Quand les lettres sont illisibles, le total du bon de commande fait le
         temoin. Une case qui vaut exactement cent fois la commande, et qui ne
         portait aucun separateur, n'est pas un desaccord : c'est une virgule
         tombee. Personne ne paie cent fois sa commande. */
      if (pr.cheque && pr.bdc) {
        var contreBDC = separateurPerduContre(pr.cheque.montantCase, pr.bdc.total);
        if (contreBDC == null) {
          contreBDC = separateurPerduContre(pr.cheque.montant, pr.bdc.total);
        }
        if (contreBDC != null) {
          pr.separateurRepare = true;
          if (separateurPerduContre(pr.cheque.montantCase, pr.bdc.total,
              pr.cheque.caseBrut) != null) pr.cheque.montantCase = contreBDC;
          if (separateurPerduContre(pr.cheque.montant, pr.bdc.total,
              pr.cheque.caseBrut) != null) pr.cheque.montant = contreBDC;
          pr.montantCheque = pr.cheque.montant;
          pr.montantCase = pr.cheque.montantCase;
        }
      }

      pr.lettresIA = pr.cheque ? pr.cheque.montantLettresIA : null;
      pr.lettresContredites = !!(pr.lettresIA != null && pr.lettres.ok
        && !memeMontant(pr.lettres.valeur, pr.lettresIA));
      if (pr.lettresContredites) pr.lettres.contredite = true;
      pr.totalBDC = pr.bdc ? pr.bdc.total : null;
      pr.numClient = (pr.bdc && pr.bdc.numClient) || '';
    });

    if (!paires.length && !erreurs.length) {
      throw new Error('Aucune page exploitable dans ce fichier : ni chèque, ni bon de'
        + ' commande reconnu sur ' + pages.length + ' ligne(s). Vérifiez qu’il s’agit'
        + ' bien de l’export produit par l’extracteur PDF.');
    }
    return { pages: pages, paires: paires, erreurs: erreurs, muettes: muettes };
  }

  /** LE NOM DU CLIENT : LE BON DE COMMANDE, A DEFAUT SUSI, JAMAIS LE CHEQUE.
   *
   *  Un cheque porte le nom du TITULAIRE DU COMPTE — « M OU MME GERARD CYMERMAN »,
   *  « MME COFFIN ARLETTE OU MME CATHERINE DELACOTTE ». Ce n'est pas le client de
   *  la commande : ce peut etre le conjoint, ou deux personnes distinctes. Le
   *  presenter comme le client serait faux.
   *
   *  Quand ni le bon de commande ni SUSI ne livrent de nom, on ne bricole pas : on
   *  le dit, et on renvoie a la page a lire. */
  function nomClient(p, nomSusi) {
    if (p.nomBDC) return { nom: p.nomBDC, source: 'bon de commande' };
    if (nomSusi) return { nom: nomSusi, source: 'SUSI' };
    if (p.pageBDC != null) {
      return { nom: '(nom non lu sur le bon de commande — page ' + p.pageBDC + ')',
               source: '' };
    }
    if (p.pageCheque != null) {
      return { nom: '(bon de commande absent du PDF — chèque page ' + p.pageCheque + ')',
               source: '' };
    }
    return { nom: '(nom non lu)', source: '' };
  }

  /* ================================================================
     9. Rapprochement
     ================================================================ */

  /** Rapproche les paires du PDF et les lignes SUSI, en passes globales : on
   *  place d'abord les correspondances sûres (nom ET montant), puis on relâche.
   *  Une passe gloutonne, paire par paire, échange deux clients de même montant. */
  function rapprocher(extraction, susi) {
    var paires = extraction.paires.slice();
    var lignes = [].concat.apply([], susi.map(function (s) { return s.lignes; }));

    var prisP = {}, prisS = {}, liens = [];
    function patronyme(nomSusi) {
      var m = motsNom(nomSusi);
      return m.length ? m[0] : '';
    }
    /* On cherche le patronyme SUSI parmi les mots de l'IDENTITE — ceux du bon de
       commande. Se fier au nom du cheque ferait rapprocher un « ZOLTANESCU » d'une
       « BERTRAND ANNIE » parce que le compte est au nom de M. BERTRAND. */
    function memeFamille(paire, ligne, mots) {
      var ens = mots || paire.motsIdentite;
      var fam = patronyme(ligne.nom);
      if (!fam) return false;
      if (ens[fam]) return true;
      /* SUSI tronque les noms longs a une largeur de colonne fixe, si bien qu'un
         prenom compose y arrive coupe en plein milieu. On accepte donc qu'un mot
         soit le prefixe de l'autre, dans un sens comme dans l'autre. */
      /* SUSI COUPE les noms trop longs : son patronyme peut donc etre le DEBUT
         d'un mot du bon de commande, jamais l'inverse. Accepter l'autre sens
         laissait « Marc » se prefixer a « MARCHAND ». Cinq lettres au minimum :
         en deca, la coincidence est plus probable que la troncature. */
      if (fam.length < 5) return false;
      return Object.keys(ens).some(function (m) {
        return m.length > fam.length && m.indexOf(fam) === 0;
      });
    }
    function montantConcorde(paire, ligne) {
      return [paire.montantCheque, paire.totalBDC, paire.montantLettres].some(function (v) {
        return memeMontant(v, ligne.net) || memeMontant(v, ligne.paiement);
      });
    }
    function memeId(paire, ligne) {
      return paire.numClient && ligne.idClient && paire.numClient === ligne.idClient;
    }

    var criteres = [
      function (p, l) { return memeId(p, l); },
      function (p, l) { return memeFamille(p, l) && montantConcorde(p, l); },
      function (p, l) { return memeFamille(p, l); },
      /* Ici seulement le nom du TITULAIRE DU COMPTE entre en jeu, et jamais seul :
         il faut que le montant concorde. Sans cette exigence, un cheque au nom de
         M. BERTRAND rapprochait M. ZOLTANESCU d'une « BERTRAND ANNIE » a 691 EUR
         d'ecart. */
      function (p, l) { return memeFamille(p, l, p.motsNom) && montantConcorde(p, l); },
      function (p, l) { return montantConcorde(p, l) && communs(p.motsNom, l.motsNom).length > 0; },
      /* LE MONTANT SEUL NE RAPPROCHE QUE CE QUI N'A PAS DE NOM.
         Dernier recours, et le plus dangereux : sur un lot de cinquante cheques
         de catalogue, les montants se repetent — 24,89 revient trois fois. Un
         client absent de SUSI se trouvait alors apparie a la ligne d'un autre,
         au seul motif qu'ils portaient la meme somme. Il disparaissait de la
         liste des non-saisis, et la ligne SUSI de son voisin etait consommee.
         Deux clients perdus pour un rapprochement invente.

         Un lot reel l'a montre : la page 55/56 n'a jamais ete signalee non
         saisie, et l'onglet « Clients non saisis » annoncait « Aucun ».

         Quand le bon de commande donne un nom, ce nom doit peser. S'il ne
         partage RIEN avec celui de SUSI, ce n'est pas le meme client : on refuse
         le rapprochement, le client part en non-saisi et la ligne SUSI en saisie
         sans bon de commande. Deux constats visibles valent mieux qu'un
         appariement faux et silencieux.

         Le montant seul reste admis quand la paire ne livre aucune identite —
         cheque a l'ordre d'Atlas, bon de commande manquant : il n'y a alors rien
         qui puisse contredire, et refuser ne dirait rien de plus. */
      function (p, l) {
        return montantConcorde(p, l) && !Object.keys(p.motsIdentite).length;
      }
    ];

    criteres.forEach(function (critere, rang) {
      paires.forEach(function (p, ip) {
        if (prisP[ip]) return;
        for (var il = 0; il < lignes.length; il++) {
          if (prisS[il]) continue;
          if (critere(p, lignes[il])) {
            prisP[ip] = true; prisS[il] = true;
            liens.push({ paire: p, susi: lignes[il], critere: rang });
            return;
          }
        }
      });
    });

    var pdfSeuls = paires.filter(function (p, i) { return !prisP[i]; });
    var susiSeuls = lignes.filter(function (l, i) { return !prisS[i]; });
    return { liens: liens, pdfSeuls: pdfSeuls, susiSeuls: susiSeuls, lignesSusi: lignes };
  }

  /* ================================================================
     10. Contrôles et corrections proposées
     ================================================================ */

  /* « A ARBITRER » ne designe plus un desaccord lettres/chiffres — les lettres
     ne font pas reference — mais l'absence de tout montant en chiffres. */
  var GRAVITES = ['CORRECTION', 'NON SAISI', 'A ARBITRER', 'A VERIFIER', 'A REEXTRAIRE', 'CONFORME'];

  function controler(extraction, susi) {
    var rappro = rapprocher(extraction, susi);
    var constats = [];

    rappro.liens.forEach(function (lien) {
      var p = lien.paire, s = lien.susi;
      var anomalies = [];

      /* Le montant de reference : les CHIFFRES. La somme en lettres n'est
         qu'une indication ; on ne cree aucun constat quand elle diverge. */
      var valeurCheque = p.montantCheque;
      var reference = valeurRetenue(p);
      /* Comparer aux chiffres un montant dont les centimes n'ont pas ete lus, c'est
         afficher notre propre lacune comme un desaccord du client. */
      var lettresCompletes = p.lettres && p.lettres.ok && p.lettres.centimesLus;
      var lettresDivergentes = lettresCompletes && reference != null
        && !memeMontant(p.montantLettres, reference);

      if (reference == null) {
        anomalies.push({
          gravite: 'A ARBITRER', type: 'Aucun montant en chiffres',
          texte: 'Ni le chèque ni le bon de commande ne livrent de montant en chiffres.'
            + (p.montantLettres != null
               ? ' La somme en lettres se lit ' + eur(p.montantLettres)
                 + ' €, mais elle ne fait pas référence.' : ''),
          solution: 'Relire les pages ' + (p.pages.join(' / ') || '?')
            + ' du PDF et saisir le montant à la main.'
        });
      }

      /* Les garde-fous ont besoin de savoir qui s'accorde avec qui : on le calcule
         une fois, ici, avant tout usage. */
      var accordBDCSusi = p.totalBDC != null && s.net != null
        && memeMontant(p.totalBDC, s.net);

      /* LES LETTRES SONT UN TEMOIN, MEME SI ELLES NE FONT PAS REFERENCE.
         Un chiffre mal lu ne se corrige pas tout seul : il faut deux temoins pour
         le mettre en doute. Le bon de commande en est un — mais il manque parfois,
         et alors une case lue « 84,89 » quand la banque a paye 24,89 passait pour
         une erreur de saisie de SUSI. C'est le cas remonte par le service client :
         case « 24E89 », le 2 lu 8, bon de commande absent, correction proposee.

         Quand la somme en lettres se lit NETTEMENT et dit la meme chose que SUSI,
         cela fait deux sources contre une lecture : le meme compte que le bon de
         commande et SUSI. On ne corrige donc pas, on fait verifier.

         DEUX GARDE-FOUS : ce temoin ne vaut QUE lorsque le bon de commande est
         absent, et seulement si les lettres se lisent nettement.

         La restriction au bon de commande absent n'est pas de la prudence, c'est
         une necessite demontree. Un autre lot presente l'image miroir exacte :
         lettres 20,88 = SUSI 20,88 contre une case a 29,88 — et la, c'est la CASE
         qui a raison, les lettres ayant ete mal lues vers la meme valeur que la
         saisie fautive. Lettres et SUSI d'accord ne prouve donc rien par soi-meme.
         Ce qui separe les deux cas, c'est le bon de commande : present dans l'un
         (34,98) ou le controle doit continuer a corriger, absent dans l'autre ou
         rien ne contredisait la case. Les deux ont leur test de non-regression.

         `lettresNettes` — aucun mot inconnu, centimes lus — evite de rejouer
         « quarante huit E. quatres » : une lecture douteuse ne peut pas temoigner.
         Et ce temoin ne peut que BLOQUER une correction, jamais en creer une :
         les chiffres restent la reference. */
      /* « Nette » exige aussi que la seconde lecture ne la contredise pas : deux
         lecteurs qui divergent ne font pas une lecture sure. */
      var lettresNettes = p.lettres && p.lettres.ok && !p.lettres.contredite
        && p.lettres.centimesLus && p.lettres.confiance === 'haute';
      var accordLettresSusi = p.totalBDC == null && lettresNettes
        && p.montantLettres != null
        && s.net != null && memeMontant(p.montantLettres, s.net);

      var chiffreDouteux = (accordBDCSusi || accordLettresSusi) && reference != null
        && !memeMontant(reference, s.net);
      /* Le montant est-il confirme par deux autres sources que le cheque ? Cela
         sert aux deux garde-fous qui suivent, donc on le calcule ici — l'utiliser
         avant son `var` le laissait a `undefined`, et la condition passait
         toujours. */
      var confirmeAilleurs = reference != null
        && p.totalBDC != null && memeMontant(p.totalBDC, reference)
        && s.net != null && memeMontant(s.net, reference);

      /* LA BANQUE PAIE SUR LES LETTRES.
         Quand la somme en toutes lettres se lit NETTEMENT — aucun mot inconnu, les
         centimes lus — et qu'elle dit autre chose que les chiffres, ce n'est jamais
         « conforme », meme si le bon de commande et SUSI s'accordent avec les
         chiffres : c'est peut-etre la banque qui a credite autre chose. On ne
         corrige pas pour autant, les chiffres restent la reference ; on demande
         qu'un oeil aille voir la page. `lettresNettes` est calcule plus haut : les
         garde-fous en ont besoin avant. */
      var ecartLettres = (p.montantLettres != null && reference != null)
        ? (cts(p.montantLettres) - cts(reference)) / 100 : null;

      /* La partie EUROS s'ecrit en mots entiers : un mot different n'est pas une
         erreur de lecture, c'est un montant different. La partie CENTIMES est
         abregee, tronquee, tantot en chiffres tantot en mots — notre lecture y est
         fragile. On signale donc toujours un desaccord sur les euros, et un
         desaccord sur les seuls centimes uniquement si le montant n'est pas
         confirme par ailleurs. */
      var memeEuros = p.montantLettres != null && reference != null
        && Math.trunc(cts(p.montantLettres) / 100) === Math.trunc(cts(reference) / 100);
      var lettresAsignaler = lettresNettes && ecartLettres != null
        && cts(ecartLettres) !== 0 && (!memeEuros || !confirmeAilleurs);

      if (lettresAsignaler) {
        anomalies.push({
          gravite: 'A VERIFIER',
          type: memeEuros ? 'Centimes en lettres différents des chiffres'
                          : 'Somme en lettres différente des chiffres',
          texte: 'Le chèque porte ' + eur(reference) + ' € en chiffres, mais la somme'
            + ' en toutes lettres se lit nettement « '
            + ((p.cheque && p.cheque.sommeLettres) || '') + ' », soit '
            + eur(p.montantLettres) + ' €. La banque paie sur les lettres :'
            + ' un écart de ' + eur(Math.abs(ecartLettres)) + ' € est possible.',
          solution: 'Regarder la page ' + (p.pageCheque == null ? '?' : p.pageCheque)
            + ' du PDF. Si le chèque porte bien ' + eur(p.montantLettres)
            + ' € en lettres, la banque a crédité ce montant et c’est SUSI qu’il faut'
            + ' corriger ; si les lettres ont été mal lues, il n’y a rien à faire.'
        });
      }

      /* L'extracteur signale un desaccord entre les lettres et la case en
         chiffres, mais notre lecture des lettres est DOUTEUSE : c'est alors notre
         lecture qui est en cause, pas le client. On ne le releve que si le chiffre
         est la seule source — quand la case, le bon de commande et SUSI concordent,
         le montant est confirme trois fois. */
      if (p.concordance === false && !confirmeAilleurs && !chiffreDouteux
          && !lettresAsignaler) {
        anomalies.push({
          gravite: 'A VERIFIER', type: 'Lettres et chiffres discordants sur le chèque',
          texte: 'L’extracteur signale que la somme en toutes lettres ne recoupe pas la case'
            + ' en chiffres' + (reference != null ? ' (' + eur(reference) + ' €)' : '')
            + (p.montantLettres != null ? ', lue ' + eur(p.montantLettres) + ' € en lettres' : '')
            + '. Le chiffre fait référence, mais un œil humain est souhaitable.',
          solution: 'Regarder la page ' + (p.pageCheque == null ? '?' : p.pageCheque)
            + ' du PDF et confirmer le montant du chèque.'
        });
      }

      /* Le bon de commande colle-t-il au chèque ? Deux montants en chiffres :
         la comparaison est fiable, contrairement a celle des lettres. */
      if (p.totalBDC != null && valeurCheque != null && !chiffreDouteux
          && !memeMontant(p.totalBDC, valeurCheque)) {
        anomalies.push({
          gravite: 'A VERIFIER', type: 'Bon de commande ≠ chèque',
          texte: 'Total du bon de commande ' + eur(p.totalBDC) + ' €, chèque ' + eur(valeurCheque) + ' €.',
          solution: 'Vérifier le port et les options sur le bon de commande.'
        });
      }

      /* GARDE-FOU DU TEMOIN UNIQUE.
         Quand le bon de commande et SUSI s'accordent entre eux et que seule la
         case du cheque dit autre chose, c'est la LECTURE de la case qui est
         suspecte — un chiffre de trop est bien plus probable qu'une double erreur
         de saisie identique. On ne corrige donc pas : on fait verifier.
         « Les chiffres font foi » reste vrai ; cela ne dispense pas de compter
         les temoins. */
      /* Le pont a besoin de ce verdict : on le pose sur le lien plutot que de le
         recalculer de son cote — deux copies d'une meme regle finissent toujours
         par diverger. */
      lien.chiffreDouteux = chiffreDouteux;

      if (chiffreDouteux) {
        var appuiLettres = p.montantLettres != null
          && Math.abs(cts(p.montantLettres) - cts(s.net)) < Math.abs(cts(p.montantLettres) - cts(reference));
        anomalies.push({
          gravite: 'A VERIFIER', type: 'Montant en chiffres du chèque douteux',
          texte: 'La case du chèque est lue ' + eur(reference) + ' €, mais le bon de commande'
            + ' et SUSI portent tous deux ' + eur(s.net) + ' €'
            + (appuiLettres ? ', et la somme en lettres (' + eur(p.montantLettres)
               + ' €) va dans le même sens' : '')
            + '. Deux sources concordantes contre une lecture : c’est la lecture du'
            + ' chèque qui est probablement fautive.',
          solution: 'Regarder la page ' + (p.pageCheque == null ? '?' : p.pageCheque)
            + ' du PDF. Si le chèque porte bien ' + eur(s.net)
            + ' €, il n’y a rien à corriger dans SUSI.'
        });
      }

      /* Le cœur : la saisie SUSI, comparee au montant en chiffres. */
      var ecart = (reference != null && s.net != null && !chiffreDouteux)
        ? (cts(reference) - cts(s.net)) / 100 : null;
      var correction = null;
      if (ecart != null && cts(ecart) !== 0) {
        correction = reference;
        anomalies.push({
          gravite: 'CORRECTION', type: 'Montant saisi dans SUSI erroné',
          texte: 'SUSI a enregistré ' + eur(s.net) + ' € alors que le montant en chiffres vaut '
            + eur(reference) + ' €'
            + (ecart > 0 ? ' : le client est sous-crédité de ' : ' : le client est sur-crédité de ')
            + eur(Math.abs(ecart)) + ' €.',
          solution: 'Corriger la saisie SUSI : ' + eur(s.net) + ' → ' + eur(reference) + ' €.'
        });
      }

      /* Identité du client. */
      if (p.numClient && s.idClient && p.numClient !== s.idClient) {
        anomalies.push({
          gravite: 'A VERIFIER', type: 'N° client divergent',
          texte: 'Bon de commande n° ' + p.numClient + ', SUSI n° ' + s.idClient + '.',
          solution: 'Un chiffre a été mal lu d\'un côté ou de l\'autre : vérifier sur le bon de commande.'
        });
      }
      /* La divergence se juge sur l'identite du bon de commande : c'est elle qui
         doit correspondre a SUSI. */
      var enCommun = communs(p.motsIdentite, s.motsNom);
      if (!enCommun.length && Object.keys(p.motsIdentite).length) {
        anomalies.push({
          gravite: 'A VERIFIER', type: 'Nom divergent',
          /* On nomme la source du nom compare : ecrire « bon de commande » alors
             que le nom vient du cheque enverrait l'agent lire la mauvaise page. */
          texte: (p.nomBDC ? 'Bon de commande « ' + p.nomBDC + ' »'
                           : 'Chèque « ' + p.nomCheque + ' » (titulaire du compte)')
            + ', SUSI « ' + s.nom + ' ».',
          solution: 'Rapprochement fait sur le montant seul : confirmer qu\'il s\'agit du même client.'
        });
      }

      if (!anomalies.length) {
        anomalies.push({
          gravite: 'CONFORME', type: 'Conforme',
          texte: 'Chèque, bon de commande et SUSI concordent à ' + eur(reference) + ' €.'
            + (lettresDivergentes
               ? ' La somme en toutes lettres a été lue ' + eur(p.montantLettres)
                 + ' € : indication seulement, non retenue.'
               : (p.lettres && p.lettres.ok && !p.lettres.centimesLus
                  ? ' Les centimes de la somme en toutes lettres n’ont pas pu être lus.'
                  : '')),
          solution: ''
        });
      }

      /* LA DECISION, POSEE UNE FOIS. La feuille « SUSI corrige » et le pont la
         lisent au lieu de la refaire : c'est le seul moyen qu'ils ne se
         contredisent pas. */
      var rang = {};
      GRAVITES.forEach(function (g, i) { rang[g] = i; });
      var pire = anomalies.slice().sort(function (a, b) {
        return rang[a.gravite] - rang[b.gravite];
      })[0];
      lien.correction = correction;
      lien.gravite = pire ? pire.gravite : 'CONFORME';
      lien.type = pire ? pire.type : 'Conforme';
      lien.texte = pire ? pire.texte : '';
      lien.solution = pire ? pire.solution : '';

      anomalies.forEach(function (a) {
        constats.push(Object.assign({
          /* Le nom complet du bon de commande passe devant celui de SUSI, qui est
             tronque. Celui de SUSI reste a cote : c'est la clef pour retrouver la
             ligne dans le fichier d'origine. */
          client: nomClient(p, s.nom).nom,
          clientBDC: p.nomBDC, clientSusi: s.nom, clientCheque: p.nomCheque,
          clientSource: nomClient(p, s.nom).source,
          lot: s.lot, source: s.source, ligneSusi: s.ligneFeuille,
          pages: p.pages.join(' / '),
          pageCheque: p.pageCheque, pageBDC: p.pageBDC,
          noCommande: (p.bdc && p.bdc.noCommande) || '',
          numClient: p.numClient || s.idClient,
          montantCheque: p.montantCheque, montantLettres: p.montantLettres,
          montantCase: p.montantCase, concordance: p.concordance,
          /* La formulation de la concordance a besoin de savoir POURQUOI notre
             lecture a echoue — centimes non lus, mots inconnus, illisible. Sans
             cet objet, le constat et la feuille SUSI ne peuvent pas dire la meme
             chose, et l'un des deux finit par contredire l'autre. */
          lettres: p.lettres,
          sommeLettres: p.cheque ? p.cheque.sommeLettres : '',
          lettresDivergentes: lettresDivergentes,
          lettresCentimesLus: !!(p.lettres && p.lettres.centimesLus),
          reference: reference,
          totalBDC: p.totalBDC, susiNet: s.net,
          correction: correction, ecart: ecart,
          separateurRepare: p.separateurRepare,
          critere: lien.critere
        }, a, p.separateurRepare ? {
          /* Une valeur reparee ne doit jamais passer sans le dire : l'agent doit
             pouvoir aller verifier la page sur laquelle on a corrige une lecture. */
          texte: (a.texte || '') + ' Le montant en chiffres a été lu sans virgule'
            + ' et rétabli à ' + eur(reference) + ' € : la somme en toutes lettres'
            + ' annonce ' + Math.trunc(cts(p.montantLettres) / 100) + ' euros.'
        } : null));
      });
    });

    /* Clients presents dans le PDF mais absents de SUSI. */
    rappro.pdfSeuls.forEach(function (p) {
      var ref = valeurRetenue(p);
      constats.push({
        gravite: 'NON SAISI', type: 'Paiement non saisi dans SUSI',
        client: nomClient(p, '').nom,
        clientBDC: p.nomBDC, clientSusi: '', clientCheque: p.nomCheque,
        clientSource: nomClient(p, '').source,
        lot: '', source: '', ligneSusi: '',
        pages: p.pages.join(' / '),
        pageCheque: p.pageCheque, pageBDC: p.pageBDC,
        noCommande: (p.bdc && p.bdc.noCommande) || '',
        numClient: p.numClient,
        montantCheque: p.montantCheque, montantLettres: p.montantLettres,
        montantCase: p.montantCase, concordance: p.concordance,
        sommeLettres: p.cheque ? p.cheque.sommeLettres : '',
        lettresDivergentes: p.lettres && p.lettres.centimesLus && ref != null
          && !memeMontant(p.montantLettres, ref),
        lettresCentimesLus: !!(p.lettres && p.lettres.centimesLus),
        reference: ref,
        totalBDC: p.totalBDC, susiNet: null, correction: ref, ecart: null,
        texte: 'Ce client figure dans le PDF' + (ref != null ? ' pour ' + eur(ref) + ' €' : '')
          + ' mais aucune ligne SUSI ne lui correspond.',
        solution: ref != null
          ? 'Saisir le paiement de ' + eur(ref) + ' € dans SUSI, ou vérifier qu\'il est dans un lot complémentaire.'
          : 'Relire la page du PDF : le montant n\'a pas été extrait.'
      });
    });

    /* Lignes SUSI sans bon de commande en face. */
    var extractionIncomplete = extraction.erreurs.length > 0;
    /* TRENTE-DEUX ANOMALIES OU UNE SEULE ?
       Quand une poignee de lignes SUSI n'a pas de bon de commande, ce sont des
       cas a regarder un par un. Quand c'est le tiers du lot, ce n'est plus une
       liste d'anomalies : c'est un fait unique — l'extraction ne couvre pas ce
       lot — et les trente-deux lignes n'en sont que le symptome.

       Un agent l'a signale ainsi : « il me dit qu'il y a 32 cheques sans bon de
       commande alors qu'il y en a bien ». Il avait raison : les bons de commande
       existaient, c'est le PDF extrait qui s'arretait avant. L'outil enumerait
       le symptome sans jamais nommer la cause, et le laissait chercher.

       On pose donc le fait en tete de liste, avec les numeros de ligne concernes.
       Le detail reste dessous : il sert a savoir QUI manque, une fois qu'on sait
       POURQUOI. */
    var parFichier = {};
    rappro.susiSeuls.forEach(function (s) {
      var cle = s.source || '';
      (parFichier[cle] = parFichier[cle] || []).push(s);
    });
    Object.keys(parFichier).forEach(function (nom) {
      var orphelines = parFichier[nom];
      var fichier = susi.filter(function (f) { return f.fichier === nom; })[0];
      var total = fichier ? fichier.lignes.length : 0;
      if (orphelines.length < 5 || !total || orphelines.length < total / 4) return;
      var lignes = orphelines.map(function (s) { return s.ligneFeuille; })
        .filter(function (n) { return n != null; }).sort(function (a, b) { return a - b; });
      var manque = orphelines.reduce(function (a, s) { return a + cts(s.net || 0); }, 0);
      constats.push({
        gravite: 'A VERIFIER', type: 'L’extraction ne couvre pas tout le lot',
        client: '', clientBDC: '', clientSusi: '', clientCheque: '',
        clientSource: '', lot: (fichier && fichier.enteteLot && fichier.enteteLot.lot) || '',
        source: nom, ligneSusi: '',
        pages: '', pageCheque: null, pageBDC: null, noCommande: '', numClient: '',
        montantCheque: null, montantLettres: null, montantCase: null,
        concordance: null, sommeLettres: '',
        totalBDC: null, susiNet: null, correction: null, ecart: null,
        texte: orphelines.length + ' lignes de paiement sur ' + total + ' n’ont aucune'
          + ' page correspondante dans le PDF extrait'
          + (lignes.length ? ' (lignes ' + resumerPages(lignes) + ')' : '')
          + ', pour ' + eur(manque / 100) + ' €. Ce n’est pas '
          + orphelines.length + ' anomalies : c’est une extraction incomplète.',
        solution: 'Les bons de commande existent probablement — c’est le PDF'
          + ' extrait qui s’arrête avant. Vérifier que l’extraction a bien porté'
          + ' sur toutes les pages du document, puis relancer le contrôle. Ne pas'
          + ' traiter les lignes ci-dessous une par une avant cela.'
      });
    });

    rappro.susiSeuls.forEach(function (s) {
      var annule = s.annulation != null && Math.abs(s.annulation) >= 0.005;
      constats.push({
        gravite: annule ? 'CONFORME' : 'A VERIFIER',
        type: annule ? 'Paiement annulé' : 'Saisie sans bon de commande',
        client: s.nom, clientBDC: '', clientSusi: s.nom, clientCheque: '',
        clientSource: 'SUSI',
        lot: s.lot, source: s.source, ligneSusi: s.ligneFeuille,
        pages: '', pageCheque: null, pageBDC: null,
        noCommande: '', numClient: s.idClient,
        montantCheque: null, montantLettres: null, montantCase: null,
        concordance: null, sommeLettres: '',
        totalBDC: null, susiNet: s.net, correction: null, ecart: null,
        texte: annule
          ? 'Paiement de ' + eur(s.paiement) + ' € annulé (' + eur(s.annulation) + ' €), effet net ' + eur(s.net) + ' €.'
          : 'SUSI porte ' + eur(s.net) + ' € pour ce client, sans bon de commande correspondant dans le PDF.',
        solution: annule ? ''
          : (extractionIncomplete
             ? 'À reprendre après avoir réextrait les pages manquantes du PDF.'
             : 'Vérifier le bon de commande papier : ce paiement est sans justificatif.')
      });
    });

    /* L'EXPORT SUSI EST-IL COMPLET ?
       Tout le controle repose sur l'idee que le fichier recu contient bien toutes
       ses lignes. Un export tronque — une feuille copiee a moitie, un filtre
       laisse actif — ferait apparaitre des clients « non saisis » qui l'etaient
       parfaitement, et l'agent irait ressaisir des paiements deja enregistres.

       Le fichier porte lui-meme de quoi le verifier : l'en-tete du lot annonce un
       montant, et c'est le BRUT, avant annulations. On le recoupe.

       Sur les six exports connus, le controle passe — il ne sert donc a rien
       aujourd'hui. C'est exactement pour cela qu'il faut le poser maintenant : le
       jour ou il servira, personne ne l'aura vu venir. */
    susi.forEach(function (fichier) {
      if (!fichier.enteteLot || fichier.enteteLot.montantLot == null) return;
      var brut = fichier.lignes.reduce(function (a, l) {
        return a + cts(l.paiement != null ? l.paiement : l.net);
      }, 0);
      var annonce = cts(fichier.enteteLot.montantLot);
      if (brut === annonce) return;
      constats.push({
        gravite: 'A VERIFIER', type: 'Export SUSI incomplet',
        client: '', clientBDC: '', clientSusi: '', clientCheque: '',
        clientSource: '', lot: fichier.enteteLot.lot || '',
        source: fichier.fichier, ligneSusi: '',
        pages: '', pageCheque: null, pageBDC: null,
        noCommande: '', numClient: '',
        montantCheque: null, montantLettres: null, montantCase: null,
        concordance: null, sommeLettres: '',
        totalBDC: null, susiNet: null, correction: null, ecart: null,
        texte: 'Le fichier annonce ' + eur(annonce / 100) + ' € dans son en-tête de'
          + ' lot, mais ses ' + fichier.lignes.length + ' lignes de paiement en'
          + ' totalisent ' + eur(brut / 100) + ' € — soit '
          + eur(Math.abs(brut - annonce) / 100) + ' € d’écart.',
        solution: 'Ce fichier est probablement incomplet : une partie des lignes'
          + ' manque, ou un filtre était actif à l’export. Le récupérer en entier'
          + ' avant de traiter le lot — sans quoi des clients bien saisis'
          + ' apparaîtront comme non saisis.'
      });
    });

    /* Les alertes que l'extracteur a posees lui-meme. Il voit la SEQUENCE des
       pages — un cheque sans bon de commande voisin, un bon de commande orphelin
       — que nous ne voyons plus une fois les paires formees. Sa remarque se
       reprend telle quelle : la refaire de notre cote serait une deuxieme copie
       de la meme regle, et elles finiraient par diverger. */
    var alertees = (extraction.pages || []).filter(function (p) {
      return p.alerte && String(p.alerte).trim();
    });
    if (alertees.length) {
      constats.push({
        gravite: 'A VERIFIER', type: 'Page signalée par l’extracteur',
        client: '', clientBDC: '', clientSusi: '', clientCheque: '',
        clientSource: '', lot: '', source: '', ligneSusi: '',
        pages: resumerPages(alertees.map(function (p) { return p.page; })),
        pageCheque: null, pageBDC: null, noCommande: '', numClient: '',
        montantCheque: null, montantLettres: null, montantCase: null,
        concordance: null, sommeLettres: '',
        totalBDC: null, susiNet: null, correction: null, ecart: null,
        texte: 'L’extracteur signale ' + alertees.length + ' page(s) incomplète(s) : '
          + alertees.slice(0, 4).map(function (p) {
              return 'p' + p.page + ' — ' + String(p.alerte).trim();
            }).join(' ; ')
          + (alertees.length > 4 ? ' ; …' : '') + '.',
        solution: 'Ouvrir ces pages du PDF : l’extracteur y a vu un chèque ou un'
          + ' bon de commande sans son vis-à-vis. Un paiement peut s’y trouver'
          + ' sans qu’aucun rapprochement ne le révèle.'
      });
    }

    /* Pages lues dont rien n'a pu etre tire. Elles ne produisent aucun
       rapprochement : sans ce constat, elles n'existent nulle part. */
    var muettes = extraction.muettes || [];
    if (muettes.length) {
      var pagesMuettes = muettes.map(function (p) { return p.page; });
      constats.push({
        gravite: 'A REEXTRAIRE', type: 'Page sans donnée exploitable',
        client: '', clientBDC: '', clientSusi: '', clientCheque: '',
        clientSource: '', lot: '', source: '', ligneSusi: '',
        pages: resumerPages(pagesMuettes), pageCheque: null, pageBDC: null,
        noCommande: '', numClient: '',
        montantCheque: null, montantLettres: null, montantCase: null,
        concordance: null, sommeLettres: '',
        totalBDC: null, susiNet: null, correction: null, ecart: null,
        texte: muettes.length + ' page(s) ont été lues sans qu’aucun chèque ni bon'
          + ' de commande n’y soit reconnu : ' + resumerPages(pagesMuettes)
          + '. Elles ne peuvent donc être rapprochées d’aucune ligne SUSI, et un'
          + ' paiement peut s’y trouver sans que rien ne le signale.',
        solution: 'Ouvrir ces pages du PDF. Si l’une porte un chèque ou un bon de'
          + ' commande, le saisir à la main ou relancer l’extraction sur elle :'
          + ' c’est le seul endroit où un paiement peut disparaître sans trace.'
      });
    }

    /* Pages que l'extracteur n'a pas pu lire. */
    if (extraction.erreurs.length) {
      var pagesKO = extraction.erreurs.map(function (p) { return p.page; });
      constats.push({
        gravite: 'A REEXTRAIRE', type: 'Extraction incomplète',
        client: '', clientBDC: '', clientSusi: '', clientCheque: '', clientSource: '',
        lot: '', source: '', ligneSusi: '',
        pages: resumerPages(pagesKO), pageCheque: null, pageBDC: null,
        noCommande: '', numClient: '',
        montantCheque: null, montantLettres: null, montantCase: null,
        concordance: null, sommeLettres: '',
        totalBDC: null, susiNet: null, correction: null, ecart: null,
        texte: pagesKO.length + ' page(s) du PDF n\'ont pas été extraites : '
          + resumerPages(pagesKO) + '.',
        solution: 'Relancer l\'extraction sur ces pages. Tant qu\'elles manquent, les clients correspondants apparaissent comme « saisie sans bon de commande ».'
      });
    }

    var ordre = {};
    GRAVITES.forEach(function (g, i) { ordre[g] = i; });
    constats.sort(function (a, b) {
      return (ordre[a.gravite] - ordre[b.gravite])
        || String(a.client).localeCompare(String(b.client));
    });

    return {
      constats: constats, rapprochement: rappro,
      bilan: bilan(constats, extraction, susi),
      pont: pontTotaux(extraction, susi, rappro)
    };
  }

  function resumerPages(liste) {
    var t = liste.slice().sort(function (a, b) { return a - b; }), out = [], i = 0;
    while (i < t.length) {
      var j = i;
      while (j + 1 < t.length && t[j + 1] === t[j] + 1) j++;
      out.push(j > i ? t[i] + '–' + t[j] : String(t[i]));
      i = j + 1;
    }
    return out.join(', ');
  }

  /** LE MONTANT DE REFERENCE : LES CHIFFRES, JAMAIS LES LETTRES.
   *
   *  Le montant en chiffres du cheque, a defaut le total du bon de commande.
   *  La somme en toutes lettres reste lue et affichable, mais ne sert plus de
   *  reference : l'OCR la tronque et la deforme (« quarante huit E. quatres »),
   *  alors que le montant en chiffres de l'extraction est exact. Corriger une
   *  saisie juste d'apres une lecture approximative est la pire des erreurs. */
  function valeurRetenue(p) {
    if (p.montantCheque != null) return p.montantCheque;
    if (p.totalBDC != null) return p.totalBDC;
    return null;
  }


  /** LE PONT ENTRE LES DEUX TOTAUX.
   *
   * « Pourquoi 2 535,77 € d'un cote et 2 558,62 € de l'autre ? » Cette fonction
   * repond poste par poste, et l'identite se verifie au centime :
   *
   *   total des cheques lus
   *   + ce qui a ete mal saisi          (SUSI - cheque, client par client)
   *   + les cheques dont le montant n'a pas ete lu   (SUSI l'a, le PDF non)
   *   - les paiements oublies a la saisie            (le PDF l'a, SUSI non)
   *   + les saisies sans bon de commande retrouve
   *   = total saisi dans SUSI
   *
   * La demonstration : chaque ligne SUSI est comptee une fois et une seule, donc
   * la somme retombe forcement sur le total SUSI. Si elle n'y retombe pas, c'est
   * un defaut du programme, et on l'affiche au lieu de le cacher.
   */
  function pontTotaux(extraction, susi, rappro) {
    var departC = 0, lus = 0;
    extraction.paires.forEach(function (p) {
      var v = valeurRetenue(p);
      if (v != null) { departC += cts(v); lus++; }
    });
    var arriveeC = 0, nbLignes = 0;
    susi.forEach(function (s) {
      s.lignes.forEach(function (l) { arriveeC += (cts(l.net) || 0); nbLignes++; });
    });
    var depart = departC / 100, arrivee = arriveeC / 100;

    var postes = {
      malSaisi: { cle: 'malSaisi', libelle: 'Montants mal saisis',
        question: 'SUSI a enregistré autre chose que le chèque', entrees: [] },
      douteux: { cle: 'douteux', libelle: 'Lectures de chèque douteuses',
        question: 'la case du chèque contredit le bon de commande et SUSI, qui s’accordent'
          + ' — c’est la lecture qui est en cause, pas la saisie', entrees: [] },
      illisible: { cle: 'illisible', libelle: 'Chèques dont le montant n’a pas été lu',
        question: 'SUSI porte un montant, le PDF n’en a pas livré', entrees: [] },
      oublie: { cle: 'oublie', libelle: 'Clients non saisis dans SUSI',
        question: 'présents dans le PDF extrait, introuvables dans les exports SUSI',
        ouvertParDefaut: true, entrees: [] },
      sansBDC: { cle: 'sansBDC', libelle: 'Saisies sans bon de commande retrouvé',
        question: 'dans SUSI, mais aucun bon de commande en face', entrees: [] }
    };

    rappro.liens.forEach(function (lien) {
      var p = lien.paire, s = lien.susi, v = valeurRetenue(p);
      if (v == null) {
        postes.illisible.entrees.push({
          client: nomClient(p, s.nom).nom, nomSusi: s.nom, montant: s.net || 0,
          nomSource: nomClient(p, s.nom).source,
          pageCheque: p.pageCheque, pageBDC: p.pageBDC,
          detail: 'SUSI ' + eur(s.net) + ' €, montant du chèque non extrait'
            + (p.pages.length ? ' (pages ' + p.pages.join(' / ') + ')' : '')
        });
        return;
      }
      var d = ((cts(s.net) || 0) - cts(v)) / 100;
      if (cts(d) !== 0) {
        /* Quand la lecture du cheque est douteuse, l'ecart existe bien mais il
           n'incombe pas a la saisie : on ne le range pas sous « mal saisis ». */
        var poste = lien.chiffreDouteux ? postes.douteux : postes.malSaisi;
        poste.entrees.push({
          client: nomClient(p, s.nom).nom, nomSusi: s.nom, montant: d,
          nomSource: nomClient(p, s.nom).source,
          pageCheque: p.pageCheque, pageBDC: p.pageBDC,
          detail: 'chèque ' + eur(v) + ' €, SUSI ' + eur(s.net) + ' €'
            + (p.pageCheque != null ? ' — chèque page ' + p.pageCheque : '')
            + (p.pageBDC != null ? ', bon de commande page ' + p.pageBDC : '')
        });
      }
    });

    /* On liste TOUS les orphelins du PDF, y compris ceux dont le montant n'a pas
       ete extrait. Ceux-la pesent zero dans les deux totaux, donc ils etaient
       ecartes du pont sans un mot — alors qu'un paiement ni saisi ni chiffre est
       le cas le plus grave qui puisse sortir de ce controle. */
    rappro.pdfSeuls.forEach(function (p) {
      var v = valeurRetenue(p);
      var ou = [];
      if (p.pages.length) ou.push('pages ' + p.pages.join(' / '));
      if (p.numClient) ou.push('n° client ' + p.numClient);
      if (p.bdc && p.bdc.noCommande) ou.push('commande ' + p.bdc.noCommande);
      /* « cheque de X EUR » etait ecrit meme quand le montant venait du total du
         bon de commande : on nomme desormais la source du montant comme celle du
         nom. */
      var libelleMontant = v == null ? 'aucun montant en chiffres extrait'
        : (p.montantCheque != null ? 'chèque de ' + eur(v) + ' €'
                                   : 'bon de commande de ' + eur(v) + ' €');
      postes.oublie.entrees.push({
        client: nomClient(p, '').nom, nomSusi: '',
        nomSource: nomClient(p, '').source,
        montant: v != null ? -v : 0,
        sansMontant: v == null,
        pageCheque: p.pageCheque, pageBDC: p.pageBDC,
        detail: libelleMontant
          + (ou.length ? ' — ' + ou.join(', ') : '')
          + (p.nomCheque
             ? ' — le chèque porte « ' + p.nomCheque + ' », soit le titulaire du'
               + ' compte et non forcément le client'
             : '')
      });
    });

    rappro.susiSeuls.forEach(function (s) {
      postes.sansBDC.entrees.push({
        client: s.nom, nomSusi: s.nom, montant: s.net || 0, nomSource: 'SUSI',
        pageCheque: null, pageBDC: null,
        detail: 'SUSI ' + eur(s.net) + ' €, lot ' + (s.lot || '?')
          + (s.annulation && Math.abs(s.annulation) >= 0.005
             ? ' (paiement annulé de ' + eur(s.annulation) + ' €)' : '')
      });
    });

    var ordre = ['malSaisi', 'douteux', 'illisible', 'oublie', 'sansBDC'];
    var retenus = ordre.map(function (k) { return postes[k]; })
      .filter(function (po) { return po.entrees.length > 0; });
    retenus.forEach(function (po) {
      po.total = po.entrees.reduce(function (a, e) { return a + cts(e.montant); }, 0) / 100;
      po.sansMontant = po.entrees.filter(function (e) { return e.sansMontant; }).length;
      po.entrees.sort(function (a, b) {
        /* les montants manquants d'abord : c'est ce qui reclame une relecture */
        if (!!a.sansMontant !== !!b.sansMontant) return a.sansMontant ? -1 : 1;
        return Math.abs(b.montant) - Math.abs(a.montant);
      });
    });

    var sommeC = departC + retenus.reduce(function (a, po) { return a + cts(po.total); }, 0);
    return {
      depart: depart, chequesLus: lus,
      arrivee: arrivee, lignesSusi: nbLignes,
      postes: retenus,
      ecart: (arriveeC - departC) / 100,
      residu: (arriveeC - sommeC) / 100,
      equilibre: arriveeC === sommeC,
      nonSaisis: postes.oublie.entrees.length,
      fichiersSusi: susi.map(function (x) { return x.fichier; }).filter(Boolean)
    };
  }

  function bilan(constats, extraction, susi) {
    var n = function (g) {
      return constats.filter(function (c) { return c.gravite === g; }).length;
    };
    var corr = constats.filter(function (c) { return c.gravite === 'CORRECTION'; });
    var totalSusiC = 0, totalChequesC = 0, lus = 0;
    susi.forEach(function (s) {
      s.lignes.forEach(function (l) { totalSusiC += (cts(l.net) || 0); });
    });
    extraction.paires.forEach(function (p) {
      var v = valeurRetenue(p);
      if (v != null) { totalChequesC += cts(v); lus++; }
    });
    var totalSusi = totalSusiC / 100, totalCheques = totalChequesC / 100;

    /* Qualite de l'appariement : c'est ce qui explique un nombre de paires
       different du nombre de paiements. Un cheque dont le bon de commande n'a
       pas ete extrait forme sa propre paire, et gonfle le compte. */
    var completes = 0, chequesSeuls = 0, bdcSeuls = 0;
    extraction.paires.forEach(function (p) {
      if (p.cheque && p.bdc) completes++;
      else if (p.cheque) chequesSeuls++;
      else bdcSeuls++;
    });

    var lignesSusi = susi.reduce(function (a, s) { return a + s.lignes.length; }, 0);
    return {
      pages: extraction.pages.length,
      paires: extraction.paires.length,
      pairesCompletes: completes,
      chequesSeuls: chequesSeuls,
      bdcSeuls: bdcSeuls,
      chequesLus: lus,
      chequesIllisibles: extraction.paires.length - lus,
      pagesNonExtraites: extraction.erreurs.length,
      lignesSusi: lignesSusi,
      corrections: corr.length,
      montantCorrige: corr.reduce(function (a, c) {
        return a + Math.abs(cts(c.ecart) || 0);
      }, 0) / 100,
      nonSaisis: n('NON SAISI'),
      aArbitrer: n('A ARBITRER'),
      aVerifier: n('A VERIFIER'),
      aReextraire: n('A REEXTRAIRE'),
      conformes: n('CONFORME'),
      totalSusi: totalSusi,
      totalCheques: totalCheques,
      ecartTotaux: (totalChequesC - totalSusiC) / 100,
      /* Les deux totaux ne sont comparables que si TOUT a ete lu et apparie.
         Sinon le total des cheques est simplement incomplet, et l'ecart ne veut
         rien dire : il faut lire les constats client par client. */
      totauxComparables: extraction.erreurs.length === 0
        && (extraction.paires.length - lus) === 0
        && chequesSeuls === 0 && bdcSeuls === 0
    };
  }

  /* ================================================================
     11. Export
     ================================================================ */

  var COLONNES_EXPORT = [
    ['gravite', 'Gravité'], ['type', 'Problème rencontré'],
    ['client', 'Client — nom complet (bon de commande)'],
    ['clientSource', 'Origine du nom'],
    ['clientSusi', 'Nom client dans SUSI'],
    ['clientCheque', 'Nom porté par le chèque (titulaire du compte)'],
    ['lot', 'Lot SUSI'], ['ligneSusi', 'Ligne SUSI'], ['source', 'Fichier SUSI'],
    ['pageCheque', 'Page PDF — chèque'], ['pageBDC', 'Page PDF — bon de commande'],
    ['noCommande', 'N° commande'], ['numClient', 'N° client'],
    ['montantCheque', 'Chèque (chiffres) — RETENU'],
    ['montantCase', 'Chèque — case en chiffres'],
    ['sommeLettres', 'Chèque — somme en toutes lettres'],
    ['montantLettres', 'Chèque — lettres, converties en nombre'],
    ['concordanceTexte', 'Lettres = chiffres ?'],
    ['totalBDC', 'Total bon de commande'],
    ['susiNet', 'Montant saisi SUSI'], ['correction', 'Montant corrigé'],
    ['ecart', 'Écart (€)'], ['texte', 'Constat'], ['solution', 'Solution appliquée']
  ];

  function exporterCSV(constats) {
    var lignes = [COLONNES_EXPORT.map(function (c) { return c[1]; })];
    constats.forEach(function (c) {
      lignes.push(COLONNES_EXPORT.map(function (col) {
        var v = c[col[0]];
        if (v == null) return '';
        if (typeof v === 'number') return eur(v).replace('.', ',');
        return String(v);
      }));
    });
    return '﻿' + lignes.map(function (l) {
      return l.map(function (v) {
        return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(';');
    }).join('\r\n');
  }


  /* ================================================================
     11 bis. Ecriture d'un classeur Excel
     ----------------------------------------------------------------
     L'agent du service client doit pouvoir reprendre le resultat dans Excel :
     trier, filtrer, additionner. Un CSV ne porte ni type ni mise en forme, et
     les montants y arrivent parfois en texte. On ecrit donc un vrai .xlsx.

     Le zip est en methode « stocke » : sans compression, aucune dependance a un
     deflate n'est necessaire, et le fichier reste parfaitement valide. Un
     classeur de quelques centaines de lignes pese alors quelques centaines de
     kilo-octets, ce qui est sans consequence.
     ================================================================ */

  var TABLE_CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(octets) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < octets.length; i++) {
      c = TABLE_CRC[(c ^ octets[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function utf8(texte) {
    return new TextEncoder().encode(texte);
  }

  /** Zip en methode « stocke ». Renvoie un Uint8Array. */
  function zipStocke(entrees) {
    var d = new Date();
    var heure = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF;
    var jour = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;

    var morceaux = [], central = [], position = 0;

    entrees.forEach(function (e) {
      var nom = utf8(e.nom), contenu = e.contenu, somme = crc32(contenu);
      var tete = new Uint8Array(30 + nom.length);
      var vt = new DataView(tete.buffer);
      vt.setUint32(0, 0x04034B50, true);
      vt.setUint16(4, 20, true);
      vt.setUint16(6, 0x0800, true);          /* noms en UTF-8 */
      vt.setUint16(8, 0, true);               /* stocke */
      vt.setUint16(10, heure, true);
      vt.setUint16(12, jour, true);
      vt.setUint32(14, somme, true);
      vt.setUint32(18, contenu.length, true);
      vt.setUint32(22, contenu.length, true);
      vt.setUint16(26, nom.length, true);
      vt.setUint16(28, 0, true);
      tete.set(nom, 30);
      morceaux.push(tete, contenu);

      var ce = new Uint8Array(46 + nom.length);
      var vc = new DataView(ce.buffer);
      vc.setUint32(0, 0x02014B50, true);
      vc.setUint16(4, 20, true);
      vc.setUint16(6, 20, true);
      vc.setUint16(8, 0x0800, true);
      vc.setUint16(10, 0, true);
      vc.setUint16(12, heure, true);
      vc.setUint16(14, jour, true);
      vc.setUint32(16, somme, true);
      vc.setUint32(20, contenu.length, true);
      vc.setUint32(24, contenu.length, true);
      vc.setUint16(28, nom.length, true);
      vc.setUint32(42, position, true);
      ce.set(nom, 46);
      central.push(ce);

      position += tete.length + contenu.length;
    });

    var tailleCentral = central.reduce(function (a, x) { return a + x.length; }, 0);
    var fin = new Uint8Array(22);
    var vf = new DataView(fin.buffer);
    vf.setUint32(0, 0x06054B50, true);
    vf.setUint16(8, entrees.length, true);
    vf.setUint16(10, entrees.length, true);
    vf.setUint32(12, tailleCentral, true);
    vf.setUint32(16, position, true);

    var tout = morceaux.concat(central, [fin]);
    var total = tout.reduce(function (a, x) { return a + x.length; }, 0);
    var out = new Uint8Array(total), p = 0;
    tout.forEach(function (x) { out.set(x, p); p += x.length; });
    return out;
  }

  function echapXML(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
      /* Excel refuse les caracteres de controle */
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  }

  function colonneExcel(i) {
    var n = '', k = i + 1;
    while (k > 0) { var r = (k - 1) % 26; n = String.fromCharCode(65 + r) + n; k = (k - r - 1) / 26; }
    return n;
  }

  /** Une cellule : un nombre, ou du texte. `gras` pour un en-tete. */
  function cel(valeur, gras) {
    if (typeof valeur === 'number' && isFinite(valeur)) {
      return { nombre: valeur, style: 2 };
    }
    return { texte: valeur == null ? '' : String(valeur), style: gras ? 1 : 0 };
  }

  function feuilleXML(lignes, options) {
    var opt = options || {};
    var figer = opt.figer === undefined ? 1 : opt.figer;   /* 0 = ne rien figer */
    var nbCol = lignes.reduce(function (a, l) { return Math.max(a, l.length); }, 1);
    var largeurs = [];
    for (var c = 0; c < nbCol; c++) {
      var max = 10;
      lignes.forEach(function (l) {
        var v = l[c];
        var t = v == null ? '' : (v.texte !== undefined ? v.texte : String(v.nombre));
        max = Math.max(max, Math.min(58, t.length + 2));
      });
      largeurs.push('<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + max + '" customWidth="1"/>');
    }

    var corps = lignes.map(function (l, i) {
      var cellules = l.map(function (v, c) {
        if (v == null) return '';
        var ref = colonneExcel(c) + (i + 1);
        if (v.nombre !== undefined) {
          return '<c r="' + ref + '" s="' + v.style + '"><v>' + v.nombre + '</v></c>';
        }
        if (v.texte === '') return '';
        return '<c r="' + ref + '" s="' + v.style + '" t="inlineStr"><is><t xml:space="preserve">'
          + echapXML(v.texte) + '</t></is></c>';
      }).join('');
      return '<row r="' + (i + 1) + '">' + cellules + '</row>';
    }).join('');

    var derniere = Math.max(1, lignes.length);
    var etendue = 'A1:' + colonneExcel(nbCol - 1) + derniere;
    var plageFiltre = opt.filtre === false ? null
      : 'A' + (opt.entete || 1) + ':' + colonneExcel(nbCol - 1) + derniere;
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<dimension ref="' + etendue + '"/>'
      + '<sheetViews><sheetView workbookViewId="0">'
      + (figer > 0
         ? '<pane ySplit="' + figer + '" topLeftCell="A' + (figer + 1)
           + '" activePane="bottomLeft" state="frozen"/>' : '')
      + '</sheetView></sheetViews>'
      + '<cols>' + largeurs.join('') + '</cols>'
      + '<sheetData>' + corps + '</sheetData>'
      + (plageFiltre ? '<autoFilter ref="' + plageFiltre + '"/>' : '')
      + '</worksheet>';
  }

  /* Les styles du classeur. L'index d'un `xf` est ce que porte l'attribut `s`
     d'une cellule ; on les nomme pour ne pas ecrire des chiffres nus partout. */
  var ST = {
    texte: 0, gras: 1, nombre: 2, grasNombre: 3, entete: 4,
    rougeT: 5, rougeN: 6, vertT: 7, vertN: 8, totalT: 9, totalN: 10,
    ocreT: 11, ocreN: 12, bleuT: 13, bleuN: 14
  };
  var PAIRE = {
    '':       [ST.texte, ST.nombre],
    gras:     [ST.gras, ST.grasNombre],
    entete:   [ST.entete, ST.entete],
    rouge:    [ST.rougeT, ST.rougeN],
    vert:     [ST.vertT, ST.vertN],
    total:    [ST.totalT, ST.totalN],
    ocre:     [ST.ocreT, ST.ocreN],
    bleu:     [ST.bleuT, ST.bleuN]
  };

  /** La teinte d'une ligne selon sa gravite : la meme que dans la page, pour que
   *  l'agent reconnaisse d'un coup d'oeil ce qu'il a devant lui. */
  var TEINTE = {
    'CORRECTION': 'rouge', 'NON SAISI': 'rouge',
    'A ARBITRER': 'ocre', 'A REEXTRAIRE': 'ocre',
    'A VERIFIER': 'bleu', 'CONFORME': 'vert'
  };

  /** Une cellule qui porte un ENTIER — un numero de page, un compte. Les styles
   *  de texte portent le format General, donc « 41 » s'affiche « 41 » et reste
   *  triable comme un nombre. */
  function ce(valeur, couleur) {
    if (valeur == null || valeur === '') return cc('', couleur);
    var n = Number(valeur);
    if (!isFinite(n)) return cc(valeur, couleur);
    return { nombre: n, style: PAIRE[couleur || ''][0] };
  }

  /** Une cellule coloree : le style texte ou nombre est choisi tout seul. */
  function cc(valeur, couleur) {
    var pr = PAIRE[couleur || ''];
    if (typeof valeur === 'number' && isFinite(valeur)) {
      return { nombre: valeur, style: pr[1] };
    }
    return { texte: valeur == null ? '' : String(valeur), style: pr[0] };
  }

  var STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>'
    + '<fonts count="2">'
    + '<font><sz val="11"/><name val="Calibri"/></font>'
    + '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
    /* 0 aucun, 1 gray125 (exige par le format), 2 khaki d'en-tete,
       3 rouge pale, 4 vert pale, 5 orange de total */
    + '<fills count="8">'
    + '<fill><patternFill patternType="none"/></fill>'
    + '<fill><patternFill patternType="gray125"/></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFD8D0A0"/>'
    + '<bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFF4C7C3"/>'
    + '<bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFCDE8D3"/>'
    + '<bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFFFC000"/>'
    + '<bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFFBE8C8"/>'
    + '<bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFDDE9F7"/>'
    + '<bgColor indexed="64"/></patternFill></fill>'
    + '</fills>'
    + '<borders count="2"><border/>'
    + '<border><left style="thin"><color rgb="FFB0B0B0"/></left>'
    + '<right style="thin"><color rgb="FFB0B0B0"/></right>'
    + '<top style="thin"><color rgb="FFB0B0B0"/></top>'
    + '<bottom style="thin"><color rgb="FFB0B0B0"/></bottom></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="15">'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1"/>'
    + '<xf numFmtId="0" fontId="1" fillId="0" borderId="1" applyFont="1" applyBorder="1"/>'
    + '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"/>'
    + '<xf numFmtId="164" fontId="1" fillId="0" borderId="1" applyNumberFormat="1"'
    + ' applyFont="1" applyBorder="1"/>'
    + '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1"'
    + ' applyBorder="1" applyAlignment="1"><alignment horizontal="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="0" fillId="3" borderId="1" applyFill="1" applyBorder="1"/>'
    + '<xf numFmtId="164" fontId="0" fillId="3" borderId="1" applyNumberFormat="1"'
    + ' applyFill="1" applyBorder="1"/>'
    + '<xf numFmtId="0" fontId="0" fillId="4" borderId="1" applyFill="1" applyBorder="1"/>'
    + '<xf numFmtId="164" fontId="0" fillId="4" borderId="1" applyNumberFormat="1"'
    + ' applyFill="1" applyBorder="1"/>'
    + '<xf numFmtId="0" fontId="1" fillId="5" borderId="1" applyFont="1" applyFill="1"'
    + ' applyBorder="1"/>'
    + '<xf numFmtId="164" fontId="1" fillId="5" borderId="1" applyNumberFormat="1"'
    + ' applyFont="1" applyFill="1" applyBorder="1"/>'
    + '<xf numFmtId="0" fontId="0" fillId="6" borderId="1" applyFill="1" applyBorder="1"/>'
    + '<xf numFmtId="164" fontId="0" fillId="6" borderId="1" applyNumberFormat="1"'
    + ' applyFill="1" applyBorder="1"/>'
    + '<xf numFmtId="0" fontId="0" fillId="7" borderId="1" applyFill="1" applyBorder="1"/>'
    + '<xf numFmtId="164" fontId="0" fillId="7" borderId="1" applyNumberFormat="1"'
    + ' applyFill="1" applyBorder="1"/>'
    + '</cellXfs>'
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    + '</styleSheet>';

  function classeurXLSX(feuilles) {
    var TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + feuilles.map(function (f, i) {
          return '<Override PartName="/xl/worksheets/sheet' + (i + 1)
            + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
        }).join('')
      + '</Types>';

    var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="' + TYPE + 'officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>';

    var wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
      + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
      + feuilles.map(function (f, i) {
          return '<sheet name="' + echapXML(f.nom.slice(0, 31)) + '" sheetId="' + (i + 1)
            + '" r:id="rId' + (i + 1) + '"/>';
        }).join('')
      + '</sheets></workbook>';

    var wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + feuilles.map(function (f, i) {
          return '<Relationship Id="rId' + (i + 1) + '" Type="' + TYPE
            + 'worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
        }).join('')
      + '<Relationship Id="rId' + (feuilles.length + 1) + '" Type="' + TYPE
      + 'styles" Target="styles.xml"/></Relationships>';

    var entrees = [
      { nom: '[Content_Types].xml', contenu: utf8(ct) },
      { nom: '_rels/.rels', contenu: utf8(rels) },
      { nom: 'xl/workbook.xml', contenu: utf8(wb) },
      { nom: 'xl/_rels/workbook.xml.rels', contenu: utf8(wbRels) },
      { nom: 'xl/styles.xml', contenu: utf8(STYLES) }
    ];
    feuilles.forEach(function (f, i) {
      entrees.push({ nom: 'xl/worksheets/sheet' + (i + 1) + '.xml',
                     contenu: utf8(feuilleXML(f.lignes, f.options)) });
    });
    return zipStocke(entrees);
  }


  /* ================================================================
     11 ter. La feuille « SUSI corrige »
     ----------------------------------------------------------------
     Meme mise en page que l'export SUSI : le bloc d'en-tete du lot, une ligne
     vide, l'en-tete du detail, les paiements, la ligne Total. L'agent retrouve
     donc le fichier qu'il connait, corrige, et peut le comparer colonne par
     colonne avec l'original.

     Trois colonnes sont ajoutees APRES celles de SUSI — jamais au milieu, pour
     que les colonnes d'origine restent a leur place : le statut, le montant
     d'avant, l'ecart, et l'explication.

     Couleurs :
       vert  = montant corrige (il etait mal saisi)
       rouge = ligne AJOUTEE, client present dans le PDF mais absent de SUSI

     Les lignes ajoutees vont en FIN de tableau. Les inserer au milieu les ferait
     passer pour des lignes d'origine, ce qu'elles ne sont pas.
     ================================================================ */

  var IX_DEFAUT = { pays: 1, date: 3, lot: 5, operatrice: 6, idClient: 7, nom: 9,
    paiement: 12, annulation: 15, net: 16, devise: 17, mode: 18, id: 19 };
  var IXL_DEFAUT = { pays: 1, lot: 3, operatrice: 5, nbPaiement: 6,
    nbAnnulation: 7, montantLot: 8, devise: 10, mode: 11 };

  function grilleSusiCorrige(resultat, susi) {
    var modele = susi[0] || {};
    var ix = modele.index || IX_DEFAUT;
    var ixl = modele.indexLot || IXL_DEFAUT;
    var nbSusi = Math.max(modele.nbColonnes || 20, 20);
    /* L'ordre compte : l'agent lit le statut, puis va droit a la page. */
    /* L'ordre suit les questions de l'agent : qu'est-ce qui cloche, ou regarder,
       qui est-ce, que dit le cheque en chiffres, que dit-il en lettres, les deux
       s'accordent-ils, qu'avait SUSI, de combien, pourquoi. */
    var C = { statut: nbSusi, pageCheque: nbSusi + 1, pageBDC: nbSusi + 2,
      nomComplet: nbSusi + 3, nomCheque: nbSusi + 4, caseChiffres: nbSusi + 5,
      lettresTexte: nbSusi + 6, concordance: nbSusi + 7, avant: nbSusi + 8,
      ecart: nbSusi + 9, expl: nbSusi + 10 };
    var largeur = nbSusi + 11;

    var vide = function () {
      var l = [];
      for (var i = 0; i < largeur; i++) l.push(null);
      return l;
    };
    var pose = function (l, col, valeur, couleur) {
      if (col === undefined || col < 0) return;
      l[col] = cc(valeur, couleur);
    };

    /* Les trois colonnes du cheque, remplies des qu'un cheque a ete apparie —
       corrige ou non. Un agent doit pouvoir controler n'importe quelle ligne. */
    var poserCheque = function (l, paire, couleur) {
      if (!paire) return;
      if (paire.montantCase != null) {
        l[C.caseChiffres] = cc(cts(paire.montantCase) / 100, couleur);
      }
      var brut = paire.cheque ? paire.cheque.sommeLettres : '';
      if (brut) l[C.lettresTexte] = cc(brut, couleur);
      /* Une seule source de verite pour cette formulation : la dupliquer ici
         faisait dire au classeur « NON — a verifier » sur une ligne que la page
         declarait conforme. */
      var mots = concordanceEnMots(paire);
      if (mots) l[C.concordance] = cc(mots, couleur);
    };

    /* --- quel lien pour quelle ligne SUSI --- */
    var lienDe = new Map();
    resultat.rapprochement.liens.forEach(function (l) { lienDe.set(l.susi, l); });

    /* --- le detail, dans l'ordre du fichier d'origine --- */
    var detail = [], parLot = {};
    susi.forEach(function (f) {
      f.lignes.slice().sort(function (a, b) { return a.ligneFeuille - b.ligneFeuille; })
        .forEach(function (li) {
          var lien = lienDe.get(li);
          /* On LIT le verdict de controler(). Le recalculer ici a produit une
             fausse correction de +270 EUR sur un cheque declare douteux. */
          var corrige = !!(lien && lien.correction != null);
          var aVerifier = !!(lien && !corrige && lien.gravite
            && lien.gravite !== 'CONFORME');
          var finalMt = corrige ? lien.correction : li.net;
          var couleur = corrige ? 'vert' : (aVerifier ? 'bleu' : '');

          var l = vide();
          pose(l, ix.pays, li.pays, couleur);
          pose(l, ix.date, li.date, couleur);
          pose(l, ix.lot, li.lot, couleur);
          pose(l, ix.operatrice, li.operatrice, couleur);
          pose(l, ix.idClient, li.idClient, couleur);
          pose(l, ix.nom, li.nom, couleur);
          pose(l, ix.paiement, cts(finalMt) / 100, couleur);
          pose(l, ix.annulation, cts(li.annulation || 0) / 100, couleur);
          pose(l, ix.net, cts(finalMt) / 100, couleur);
          pose(l, ix.devise, li.devise || 'EUR', couleur);
          pose(l, ix.mode, li.mode, couleur);
          pose(l, ix.id, li.id, couleur);

          /* Les pages sont posees des qu'un bon de commande a ete rapproche,
             corrige ou non : l'agent doit pouvoir verifier n'importe quelle ligne,
             pas seulement celles qui clochent. */
          if (lien) {
            l[C.pageCheque] = ce(lien.paire.pageCheque, couleur);
            l[C.pageBDC] = ce(lien.paire.pageBDC, couleur);
            /* SUSI tronque les noms longs ; le bon de commande ne les tronque pas. */
            if (lien.paire.nomBDC) pose(l, C.nomComplet, lien.paire.nomBDC, couleur);
            /* Le titulaire du compte : une information, jamais le nom du client. */
            if (lien.paire.nomCheque) pose(l, C.nomCheque, lien.paire.nomCheque, couleur);
            poserCheque(l, lien.paire, couleur);
          }

          if (corrige) {
            pose(l, C.statut, 'CORRIGÉ', couleur);
            pose(l, C.avant, cts(li.net) / 100, couleur);
            pose(l, C.ecart, (cts(lien.correction) - cts(li.net)) / 100, couleur);
            pose(l, C.expl, lien.texte + (lien.solution ? ' ' + lien.solution : ''), couleur);
          } else if (aVerifier) {
            /* Rien n'est corrige, mais il y a quelque chose a regarder : le
               classeur doit le dire, sinon l'agent croit la ligne sans histoire. */
            pose(l, C.statut, 'À VÉRIFIER — ' + lien.type, couleur);
            pose(l, C.expl, lien.texte + (lien.solution ? ' ' + lien.solution : ''), couleur);
          } else if (!lien) {
            pose(l, C.statut, 'SANS BON DE COMMANDE', couleur);
            pose(l, C.expl, 'Aucun bon de commande ne correspond dans le PDF extrait.', couleur);
          }

          detail.push(l);
          var k = li.lot || (f.enteteLot || {}).lot || '?';
          parLot[k] = parLot[k] || { lot: k, fichier: f, nb: 0, cents: 0, annul: 0 };
          parLot[k].nb++;
          parLot[k].cents += cts(finalMt);
          parLot[k].annul += cts(li.annulation || 0);
        });
    });

    /* --- les clients absents de SUSI : lignes ajoutees, en rouge --- */
    var refLot = (modele.enteteLot || {});
    var premiere = (modele.lignes || [])[0] || {};
    var ajoutees = [];
    resultat.rapprochement.pdfSeuls.forEach(function (pr) {
      var v = valeurRetenue(pr);
      var l = vide();
      pose(l, ix.pays, premiere.pays || refLot.pays || '', 'rouge');
      pose(l, ix.date, premiere.date || '', 'rouge');
      pose(l, ix.lot, refLot.lot || '', 'rouge');
      pose(l, ix.operatrice, premiere.operatrice || refLot.operatrice || '', 'rouge');
      pose(l, ix.idClient, pr.numClient || '', 'rouge');
      pose(l, ix.nom, nomClient(pr, '').nom, 'rouge');
      if (v != null) {
        pose(l, ix.paiement, cts(v) / 100, 'rouge');
        pose(l, ix.net, cts(v) / 100, 'rouge');
      } else {
        pose(l, ix.paiement, 'à chiffrer', 'rouge');
        pose(l, ix.net, 'à chiffrer', 'rouge');
      }
      pose(l, ix.annulation, 0, 'rouge');
      pose(l, ix.devise, refLot.devise || 'EUR', 'rouge');
      pose(l, ix.mode, refLot.mode || 'Chèque', 'rouge');
      pose(l, C.statut, 'À SAISIR — absent de SUSI', 'rouge');
      l[C.pageCheque] = ce(pr.pageCheque, 'rouge');
      l[C.pageBDC] = ce(pr.pageBDC, 'rouge');
      pose(l, C.nomComplet, pr.nomBDC || '', 'rouge');
      pose(l, C.nomCheque, pr.nomCheque || '', 'rouge');
      poserCheque(l, pr, 'rouge');
      pose(l, C.ecart, v != null ? cts(v) / 100 : '', 'rouge');
      pose(l, C.expl, 'Présent dans le PDF extrait'
        + (pr.pages.length ? ' (pages ' + pr.pages.join(' / ') + ')' : '')
        + ', introuvable dans les exports SUSI.'
        + (v == null ? ' Montant non extrait : à relire sur le PDF.' : ''), 'rouge');
      ajoutees.push(l);
    });

    /* --- totaux, comptes en centimes --- */
    var centsDetail = 0, centsAnnul = 0, centsAjout = 0, nbAjoutChiffres = 0;
    detail.forEach(function (l) {
      var c = l[ix.paiement];
      if (c && c.nombre !== undefined) centsDetail += cts(c.nombre);
      var a = l[ix.annulation];
      if (a && a.nombre !== undefined) centsAnnul += cts(a.nombre);
    });
    ajoutees.forEach(function (l) {
      var c = l[ix.paiement];
      if (c && c.nombre !== undefined) { centsAjout += cts(c.nombre); nbAjoutChiffres++; }
    });
    var centsCorrige = centsDetail + centsAjout;
    var centsOrigine = 0;
    susi.forEach(function (f) {
      f.lignes.forEach(function (li) { centsOrigine += cts(li.net) || 0; });
    });

    /* ================= assemblage ================= */
    var g = [];
    var pousser = function (l) { g.push(l); };

    pousser(vide());  /* L1 */
    pousser(vide());  /* L2 */

    /* En-tete du lot */
    var eL = vide();
    var libelles = { pays: 'Pays', lot: 'Lot', operatrice: 'Opératrice',
      nbPaiement: 'Nb paiement', nbAnnulation: 'Nb annulation',
      montantLot: 'Montant lot', devise: 'Devise', mode: 'Mode paiement' };
    Object.keys(libelles).forEach(function (k) { pose(eL, ixl[k], libelles[k], 'entete'); });
    pousser(eL);

    var lots = Object.keys(parLot).map(function (k) { return parLot[k]; });
    lots.forEach(function (lo) {
      var l = vide();
      var f = lo.fichier.enteteLot || {};
      pose(l, ixl.pays, f.pays || '');
      pose(l, ixl.lot, lo.lot);
      pose(l, ixl.operatrice, f.operatrice || '');
      pose(l, ixl.nbPaiement, lo.nb);
      pose(l, ixl.nbAnnulation, f.nbAnnulation == null ? 0 : f.nbAnnulation);
      pose(l, ixl.montantLot, lo.cents / 100);
      pose(l, ixl.devise, f.devise || 'EUR');
      pose(l, ixl.mode, f.mode || 'Chèque');
      pousser(l);
    });
    if (ajoutees.length) {
      var lA = vide();
      pose(lA, ixl.lot, '(à saisir)', 'rouge');
      pose(lA, ixl.nbPaiement, ajoutees.length, 'rouge');
      pose(lA, ixl.nbAnnulation, 0, 'rouge');
      pose(lA, ixl.montantLot, centsAjout / 100, 'rouge');
      pose(lA, ixl.devise, refLot.devise || 'EUR', 'rouge');
      pousser(lA);
    }

    var lT = vide();
    pose(lT, ixl.lot, 'Total', 'total');
    pose(lT, ixl.nbPaiement, detail.length + ajoutees.length, 'total');
    pose(lT, ixl.nbAnnulation, 0, 'total');
    pose(lT, ixl.montantLot, centsCorrige / 100, 'total');
    pose(lT, ixl.devise, refLot.devise || 'EUR', 'total');
    pousser(lT);

    var lTT = vide();
    pose(lTT, ixl.pays, 'TOTAL', 'total');
    pose(lTT, ixl.lot, lots.length + (ajoutees.length ? 1 : 0), 'total');
    pose(lTT, ixl.nbPaiement, detail.length + ajoutees.length, 'total');
    pose(lTT, ixl.montantLot, centsCorrige / 100, 'total');
    pose(lTT, ixl.devise, refLot.devise || 'EUR', 'total');
    pousser(lTT);

    pousser(vide());
    pousser(vide());

    /* En-tete du detail */
    var eD = vide();
    var libD = { pays: 'Pays', date: 'Date', lot: 'Lot', operatrice: 'Opératrice',
      idClient: 'N° Client (CRM ID)', nom: 'Nom client',
      paiement: 'Montant paiement', annulation: 'Montant annulation',
      net: 'Montant Net', devise: 'Devise', mode: 'Mode règlement', id: 'ID' };
    Object.keys(libD).forEach(function (k) { pose(eD, ix[k], libD[k], 'entete'); });
    pose(eD, C.statut, 'Statut correction', 'entete');
    pose(eD, C.pageCheque, 'Page PDF — chèque', 'entete');
    pose(eD, C.pageBDC, 'Page PDF — bon de commande', 'entete');
    pose(eD, C.nomComplet, 'Nom complet (bon de commande)', 'entete');
    pose(eD, C.nomCheque, 'Nom porté par le chèque (titulaire du compte)', 'entete');
    pose(eD, C.caseChiffres, 'Chèque — case en chiffres', 'entete');
    pose(eD, C.lettresTexte, 'Chèque — somme en toutes lettres', 'entete');
    pose(eD, C.concordance, 'Lettres = chiffres ?', 'entete');
    pose(eD, C.avant, 'Montant SUSI d’origine', 'entete');
    pose(eD, C.ecart, 'Écart (€)', 'entete');
    pose(eD, C.expl, 'Explication', 'entete');
    var ligneEnteteDetail = g.length + 1;
    pousser(eD);

    detail.forEach(pousser);
    ajoutees.forEach(pousser);

    /* La ligne Total du detail : la somme EXACTE des montants corriges. */
    var lD = vide();
    pose(lD, ix.pays, 'Total', 'total');
    pose(lD, ix.lot, detail.length + ajoutees.length, 'total');
    pose(lD, ix.idClient, detail.length + ajoutees.length, 'total');
    pose(lD, ix.paiement, centsCorrige / 100, 'total');
    pose(lD, ix.annulation, centsAnnul / 100, 'total');
    pose(lD, ix.net, centsCorrige / 100, 'total');
    pose(lD, ix.devise, refLot.devise || 'EUR', 'total');
    pose(lD, C.statut, 'TOTAL CORRIGÉ', 'total');
    pousser(lD);

    /* Deux lignes de controle : d'ou l'on part, ce que la correction change. */
    var lO = vide();
    pose(lO, ix.nom, 'Total SUSI d’origine', 'gras');
    pose(lO, ix.paiement, centsOrigine / 100, 'gras');
    pose(lO, ix.net, centsOrigine / 100, 'gras');
    pose(lO, C.expl, susi.reduce(function (a, f) { return a + f.lignes.length; }, 0)
      + ' lignes lues dans ' + susi.length + ' fichier(s) SUSI', 'gras');
    pousser(lO);

    var lE = vide();
    pose(lE, ix.nom, 'Écart apporté par la correction', 'gras');
    pose(lE, ix.paiement, (centsCorrige - centsOrigine) / 100, 'gras');
    pose(lE, ix.net, (centsCorrige - centsOrigine) / 100, 'gras');
    pose(lE, C.expl, detail.filter(function (l) {
      return l[C.statut] && l[C.statut].texte === 'CORRIGÉ';
    }).length + ' montant(s) corrigé(s), ' + ajoutees.length + ' client(s) à saisir'
      + (ajoutees.length !== nbAjoutChiffres
         ? ' dont ' + (ajoutees.length - nbAjoutChiffres) + ' sans montant' : ''), 'gras');
    pousser(lE);

    return { grille: g, enteteDetail: ligneEnteteDetail, largeur: largeur,
             centsCorrige: centsCorrige, centsOrigine: centsOrigine };
  }

  /** Le meme tableau en CSV : les couleurs n'existent pas, la colonne « Statut
   *  correction » porte donc l'information a leur place. */
  function exporterSusiCSV(resultat, susi) {
    var r = grilleSusiCorrige(resultat, susi);
    var lignes = r.grille.map(function (l) {
      return l.map(function (c) {
        if (!c) return '';
        if (c.nombre !== undefined) return eur(c.nombre).replace('.', ',');
        return c.texte;
      });
    });
    return '﻿' + lignes.map(function (l) {
      return l.map(function (v) {
        return /[";\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v;
      }).join(';');
    }).join('\r\n');
  }


  /* ================================================================
     11 quater. L'onglet « Vérification » — la liste de travail
     ----------------------------------------------------------------
     Une ligne par constat a traiter, et tout ce que le panneau de detail affiche
     dans la page : ou regarder, quel est le probleme, comment le resoudre, et ce
     que dit chaque source. Les CONFORMES n'y figurent pas — une liste de travail
     qui contient ce qui n'a rien a faire n'est plus une liste de travail.
     ================================================================ */

  var COLONNES_VERIF = [
    ['gravite', 'Gravité'],
    ['type', 'Problème rencontré'],
    ['client', 'Client — nom complet (bon de commande)'],
    ['lot', 'Lot SUSI'],
    ['ligneSusi', 'Ligne SUSI'],
    ['pageCheque', 'Page PDF — chèque'],
    ['pageBDC', 'Page PDF — bon de commande'],
    ['reference', 'Montant de référence (€)'],
    ['texte', 'Constat'],
    ['solution', 'Comment le résoudre'],
    ['montantCase', 'Chèque — case en chiffres'],
    ['montantCheque', 'Chèque — en chiffres, retenu'],
    ['sommeLettres', 'Chèque — somme en toutes lettres'],
    ['montantLettres', 'Chèque — lettres converties (€)'],
    ['concordanceTexte', 'Lettres = chiffres ?'],
    ['totalBDC', 'Bon de commande — total (€)'],
    ['noCommande', 'N° commande'],
    ['numClient', 'N° client'],
    ['clientSusi', 'Nom dans SUSI'],
    ['clientCheque', 'Nom porté par le chèque (titulaire du compte)'],
    ['susiNet', 'Montant saisi dans SUSI (€)'],
    ['correction', 'Montant corrigé (€)'],
    ['ecart', 'Écart (€)'],
    ['source', 'Fichier SUSI']
  ];

  var VERIF_MONNAIE = ['reference', 'montantCase', 'montantCheque', 'montantLettres',
    'totalBDC', 'susiNet', 'correction', 'ecart'];
  var VERIF_ENTIERS = ['pageCheque', 'pageBDC', 'ligneSusi'];

  /** « true » et « false » ne disent rien a un agent : on ecrit ce que cela veut
   *  dire, et ce que cela lui demande.
   *
   *  Nuance qui compte : l'extracteur peut echouer a recouper une graphie abimee
   *  (« duapante trois euros ») alors que notre lecture floue la resout au meme
   *  montant que les chiffres. Ecrire « a verifier » dans ce cas contredirait un
   *  constat conforme — il n'y a rien a verifier. */
  function concordanceEnMots(c) {
    if (c.concordance === true) return 'oui';
    if (c.concordance !== false) return '';

    var ref = c.montantCheque != null ? c.montantCheque : c.reference;
    var lu = c.lettres || {};

    /* Notre lecture floue rattrape une graphie que l'extracteur a rendue :
       il n'y a alors rien a verifier. */
    if (c.montantLettres != null && ref != null && memeMontant(c.montantLettres, ref)) {
      return 'non recoupé par l’extracteur — notre lecture donne le même montant';
    }
    /* Les trois cas ou NOTRE lecture est en cause, pas le montant. Ecrire
       « a verifier » reviendrait a presenter notre lacune comme un desaccord du
       client — et a contredire un statut qui, lui, dit « conforme ». */
    if (!lu.ok) {
      return 'somme en lettres illisible — non retenue, les chiffres font foi';
    }
    if (lu.inconnus && lu.inconnus.length) {
      return 'somme en lettres mal lue (« ' + lu.inconnus.slice(0, 3).join(' ')
        + ' ») — non retenue, les chiffres font foi';
    }
    /* Deux lecteurs, deux resultats : on ne peut affirmer ni l'un ni l'autre. */
    if (lu.contredite) {
      return 'deux lectures divergentes de la somme en lettres — aucune retenue,'
        + ' les chiffres font foi';
    }
    if (!lu.centimesLus) {
      return 'centimes non lus dans les lettres — les chiffres font foi';
    }
    /* Ici la lecture est nette. La partie EUROS s'ecrit en mots entiers : un mot
       different est un montant different. Les CENTIMES sont abreges et fragiles ;
       le dire evite d'alarmer sur une ligne que le controle a jugee conforme. */
    if (ref != null && Math.trunc(cts(lu.valeur) / 100) === Math.trunc(cts(ref) / 100)) {
      return 'euros identiques, centimes différents dans les lettres ('
        + eur(lu.valeur) + ' €)';
    }
    return 'NON — les lettres disent ' + eur(lu.valeur) + ' €';
  }

  function feuilleVerification(resultat) {
    var lignes = [COLONNES_VERIF.map(function (c) { return cel(c[1], true); })];
    var aTraiter = resultat.constats.filter(function (c) {
      return c.gravite !== 'CONFORME';
    });
    aTraiter.forEach(function (c) {
      var teinte = TEINTE[c.gravite] || '';
      lignes.push(COLONNES_VERIF.map(function (col) {
        var v = col[0] === 'concordanceTexte' ? concordanceEnMots(c) : c[col[0]];
        if (VERIF_MONNAIE.indexOf(col[0]) >= 0) {
          return v == null || v === '' ? cc('', teinte) : cc(cts(v) / 100, teinte);
        }
        if (VERIF_ENTIERS.indexOf(col[0]) >= 0) return ce(v, teinte);
        return cc(v == null ? '' : v, teinte);
      }));
    });
    if (aTraiter.length === 0) {
      var l = COLONNES_VERIF.map(function () { return cc('', 'vert'); });
      l[0] = cc('RIEN À VÉRIFIER', 'vert');
      l[8] = cc('Toutes les lignes concordent : chèque, bon de commande et SUSI.', 'vert');
      lignes.push(l);
    }
    return lignes;
  }

  /* ================================================================
     11 quinquies. L'onglet « Correction » — ce que la plateforme a corrige
     ----------------------------------------------------------------
     La feuille « Verification » liste ce qu'il RESTE a faire ; celle-ci liste ce
     qui a DEJA ete tranche, et rend compte du raisonnement. Un agent qui reporte
     une correction dans SUSI engage de l'argent reel : il doit pouvoir lire
     pourquoi on la lui propose, sur quelles sources, et ce que la regle a ecarte.

     Elle ne redecide rien : elle retient les constats dont `controler()` a fixe
     la gravite a CORRECTION, et se contente d'en raconter les champs. C'est la
     meme discipline que pour « SUSI corrige » et le pont — une regle recopiee a
     un second endroit finit toujours par diverger.
     ================================================================ */

  /** D'ou vient le montant retenu. Purement descriptif : on relit les champs du
   *  constat, on ne rejoue aucun arbitrage. */
  function origineMontant(c) {
    var r = c.correction;
    if (r == null) return '';
    var page = c.pageCheque != null ? ', page ' + c.pageCheque + ' du PDF' : '';
    if (c.montantCase != null && memeMontant(c.montantCase, r)) {
      return 'la case en chiffres du chèque' + page;
    }
    if (c.montantCheque != null && memeMontant(c.montantCheque, r)) {
      return 'le montant en chiffres du chèque' + page;
    }
    if (c.totalBDC != null && memeMontant(c.totalBDC, r)) {
      return 'le total du bon de commande'
        + (c.pageBDC != null ? ', page ' + c.pageBDC + ' du PDF' : '')
        + ' — le chèque ne livrait aucun montant en chiffres exploitable';
    }
    return 'le montant en chiffres retenu par le contrôle';
  }

  /** Les sources qui recoupent — ou non — le montant retenu. */
  function appuisCorrection(c) {
    var r = c.correction, a = [];
    /* Une correction peut etre proposee sans qu'aucune autre source ne confirme
       le montant retenu — les chiffres du cheque font foi meme seuls. L'agent doit
       le lire noir sur blanc plutot qu'avoir a le deduire de l'absence de mention :
       c'est la correction sur laquelle il ira regarder la page avant de valider. */
    var recoupe = (c.totalBDC != null && memeMontant(c.totalBDC, r))
      || (c.montantLettres != null && memeMontant(c.montantLettres, r));
    if (!recoupe) a.push('AUCUNE autre source ne confirme ce montant');
    if (c.totalBDC != null && memeMontant(c.totalBDC, r)) {
      a.push('le bon de commande'
        + (c.pageBDC != null ? ' (page ' + c.pageBDC + ')' : '')
        + ' totalise le même montant');
    } else if (c.totalBDC != null) {
      a.push('le bon de commande porte ' + eur(c.totalBDC) + ' €');
    } else {
      a.push('le bon de commande ne livre pas de total');
    }
    if (c.montantLettres != null && memeMontant(c.montantLettres, r)) {
      a.push('la somme en toutes lettres dit la même chose');
    } else if (c.montantLettres != null) {
      a.push('la somme en toutes lettres se lit ' + eur(c.montantLettres)
        + ' € — indication seulement, jamais retenue');
    }
    return a.join(' ; ');
  }

  /** Pourquoi le garde-fou des deux temoins n'a pas bloque cette correction.
   *  Le cas « bon de commande et SUSI d'accord entre eux » ne peut pas se
   *  presenter ici : `controler()` l'aurait classe « chiffre douteux » et
   *  n'aurait pose aucune correction. On le dit quand meme, sans le supposer. */
  function gardeFouCorrection(c) {
    if (c.totalBDC == null) {
      return 'Le bon de commande ne livre pas de total : le chèque est la seule'
        + ' source en chiffres, et rien ne le contredit.';
    }
    if (c.susiNet != null && memeMontant(c.totalBDC, c.susiNet)) {
      return 'Le bon de commande et SUSI s’accordent : ce cas relève de la lecture'
        + ' douteuse, pas de la correction.';
    }
    return 'Le bon de commande (' + eur(c.totalBDC) + ' €) et SUSI ('
      + eur(c.susiNet) + ' €) ne disent pas la même chose : la règle « aucune'
      + ' source seule ne corrige contre deux sources concordantes » ne s’applique'
      + ' pas, et la correction peut être proposée.';
  }

  /** Le rang du critere qui a rapproche la paire de sa ligne SUSI. Ecrire « 0 »
   *  dans une colonne ne dit rien a un agent : on nomme le critere. L'ordre suit
   *  exactement celui de `criteres` dans `rapprocher()`. */
  var CRITERE_LIBELLE = [
    'n° client identique',
    'nom du bon de commande + montant concordant',
    'nom du bon de commande',
    'nom du titulaire du chèque + montant concordant',
    'montant concordant + un mot du nom en commun',
    'montant concordant seul'
  ];
  function critereEnMots(c) {
    return CRITERE_LIBELLE[c.critere] || '';
  }

  function effetCorrection(c) {
    if (c.ecart == null || cts(c.ecart) === 0) return '';
    return c.ecart > 0
      ? 'le client était sous-crédité de ' + eur(Math.abs(c.ecart))
        + ' € — la correction lui rend son dû'
      : 'le client était sur-crédité de ' + eur(Math.abs(c.ecart))
        + ' € — la correction ramène la saisie au montant du chèque';
  }

  /** Le raisonnement complet, en etapes numerotees : ce qu'un agent doit pouvoir
   *  relire avant de reporter la correction dans SUSI. */
  function explicationCorrection(c) {
    var ou = c.ligneSusi ? ' (ligne ' + c.ligneSusi + ' de ' + (c.source || 'l’export')
                         : ' (' + (c.source || 'l’export');
    return [
      '1. Montant retenu : ' + eur(c.correction) + ' €, lu sur ' + origineMontant(c)
        + '. Les chiffres font foi ; la somme en toutes lettres n’est qu’une indication.',
      '2. Recoupement : ' + appuisCorrection(c) + '.',
      '3. Comparaison : SUSI a enregistré ' + eur(c.susiNet) + ' €, soit '
        + eur(Math.abs(c.ecart)) + ' € ' + (c.ecart > 0 ? 'de moins' : 'de plus') + '.',
      '4. Garde-fou — ' + gardeFouCorrection(c),
      '5. Correction portée dans l’onglet « SUSI corrigé » : ' + eur(c.susiNet)
        + ' → ' + eur(c.correction) + ' €' + ou + ').',
      '6. Effet : ' + effetCorrection(c) + '.'
    ].join(' ');
  }

  var COLONNES_CORRECTION = [
    ['client', 'Client — nom complet (bon de commande)'],
    ['clientSusi', 'Nom dans SUSI'],
    ['numClient', 'N° client'],
    ['noCommande', 'N° commande'],
    ['lot', 'Lot SUSI'],
    ['ligneSusi', 'Ligne SUSI'],
    ['source', 'Fichier SUSI'],
    ['pageCheque', 'Page PDF — chèque'],
    ['pageBDC', 'Page PDF — bon de commande'],
    ['type', 'Problème rencontré'],
    ['susiNet', 'Montant saisi dans SUSI — faux (€)'],
    ['correction', 'Montant corrigé — retenu (€)'],
    ['ecart', 'Écart apporté (€)'],
    ['effet', 'Effet pour le client'],
    ['texte', 'Constat'],
    ['origine', 'Montant retenu — d’où il vient'],
    ['appuis', 'Ce qui recoupe ce montant'],
    ['gardeFou', 'Pourquoi la correction est proposée'],
    ['explication', 'Comment la plateforme l’a corrigé — le détail'],
    ['solution', 'Ce que l’agent doit faire'],
    ['montantCase', 'Chèque — case en chiffres (€)'],
    ['montantCheque', 'Chèque — en chiffres, retenu (€)'],
    ['sommeLettres', 'Chèque — somme en toutes lettres'],
    ['montantLettres', 'Chèque — lettres converties (€)'],
    ['concordanceTexte', 'Lettres = chiffres ?'],
    ['totalBDC', 'Bon de commande — total (€)'],
    ['clientCheque', 'Nom porté par le chèque (titulaire du compte)'],
    ['critere', 'Critère de rapprochement']
  ];

  var CORR_MONNAIE = ['susiNet', 'correction', 'ecart', 'montantCase',
    'montantCheque', 'montantLettres', 'totalBDC'];
  var CORR_ENTIERS = ['pageCheque', 'pageBDC', 'ligneSusi'];

  /** Les colonnes calculees de la feuille. Elles decrivent le constat, elles ne
   *  le rejugent pas : `correction` et `ecart` viennent tels quels de
   *  `controler()`. */
  var CORR_CALCULE = {
    effet: effetCorrection, origine: origineMontant, appuis: appuisCorrection,
    gardeFou: gardeFouCorrection, explication: explicationCorrection,
    concordanceTexte: concordanceEnMots, critere: critereEnMots
  };

  function feuilleCorrection(resultat) {
    var lignes = [COLONNES_CORRECTION.map(function (c) { return cel(c[1], true); })];
    /* On lit la decision de `controler()`. On ne recalcule pas « est-ce une
       correction ? » — c'est exactement l'erreur qui avait fait sortir un client
       corrige a tort dans « SUSI corrige ». */
    var corriges = resultat.constats.filter(function (c) {
      return c.gravite === 'CORRECTION';
    });
    corriges.forEach(function (c) {
      lignes.push(COLONNES_CORRECTION.map(function (col) {
        var calc = CORR_CALCULE[col[0]];
        var v = calc ? calc(c) : c[col[0]];
        if (CORR_MONNAIE.indexOf(col[0]) >= 0) {
          return v == null || v === '' ? cc('', 'vert') : cc(cts(v) / 100, 'vert');
        }
        if (CORR_ENTIERS.indexOf(col[0]) >= 0) return ce(v, 'vert');
        return cc(v == null ? '' : v, 'vert');
      }));
    });
    if (corriges.length === 0) {
      var l = COLONNES_CORRECTION.map(function () { return cc(''); });
      l[0] = cc('AUCUNE CORRECTION');
      l[14] = cc('Aucun montant saisi dans SUSI ne diverge du montant en chiffres'
        + ' du chèque. Les points restants, s’il y en a, sont dans l’onglet'
        + ' « Vérification ».');
      lignes.push(l);
    }
    return lignes;
  }

  /** Le classeur complet du controle : sept feuilles, tout le resultat. */
  function exporterXLSX(resultat, susi) {
    var b = resultat.bilan, po = resultat.pont;

    /* --- 1. Constats --- */
    var MONNAIE = ['montantCheque', 'montantCase', 'montantLettres', 'totalBDC',
      'susiNet', 'correction', 'ecart'];
    var PAGES = ['pageCheque', 'pageBDC', 'ligneSusi'];
    resultat.constats.forEach(function (c) { c.concordanceTexte = concordanceEnMots(c); });
    var constats = [COLONNES_EXPORT.map(function (c) { return cel(c[1], true); })];
    resultat.constats.forEach(function (c) {
      constats.push(COLONNES_EXPORT.map(function (col) {
        var v = c[col[0]];
        if (MONNAIE.indexOf(col[0]) >= 0) {
          return v == null || v === '' ? cel('') : cel(cts(v) / 100);
        }
        if (PAGES.indexOf(col[0]) >= 0) return ce(v, '');
        return cel(v == null ? '' : v);
      }));
    });

    /* --- 2. Ecart des totaux, poste par poste --- */
    var pont = [['Poste', 'Client', 'Page PDF — chèque', 'Page PDF — bon de commande',
                 'Détail', 'Montant (€)'].map(function (t) { return cel(t, true); })];
    pont.push([cel('Total des chèques lus', true), cel(''), cel(''), cel(''),
               cel(po.chequesLus + ' chèques'), cel(po.depart)]);
    po.postes.forEach(function (x) {
      pont.push([cel(x.libelle, true), cel(''), cel(''), cel(''),
                 cel(x.question + ' — ' + x.entrees.length + ' client(s)'), cel(x.total)]);
      x.entrees.forEach(function (e) {
        pont.push([cel(''), cel(e.client), ce(e.pageCheque, ''), ce(e.pageBDC, ''),
                   cel(e.detail), e.sansMontant ? cel('à chiffrer') : cel(e.montant)]);
      });
    });
    pont.push([cel('Total saisi SUSI', true), cel(''), cel(''), cel(''),
               cel(po.lignesSusi + ' lignes de paiement'), cel(po.arrivee)]);
    pont.push([cel('Contrôle', true), cel(''), cel(''), cel(''),
               cel(po.equilibre ? 'la somme des postes retombe exactement sur le total SUSI'
                                : 'résidu inexpliqué — à signaler'), cel(po.residu)]);

    /* --- 3. Clients non saisis : la liste que l'agent traite --- */
    var oublie = po.postes.filter(function (x) { return x.cle === 'oublie'; })[0];
    var nonSaisis = [['Client — nom complet (bon de commande)', 'Origine du nom',
                      'Montant (€)', 'Page PDF — chèque', 'Page PDF — bon de commande',
                      'Où le trouver dans le PDF']
      .map(function (t) { return cel(t, true); })];
    if (oublie) {
      oublie.entrees.forEach(function (e) {
        nonSaisis.push([cel(e.client), cel(e.nomSource || ''),
                        e.sansMontant ? cel('à chiffrer') : cel(Math.abs(e.montant)),
                        ce(e.pageCheque, ''), ce(e.pageBDC, ''),
                        cel(e.detail)]);
      });
    } else {
      nonSaisis.push([cel('Aucun'), cel(''), cel(''), cel(''), cel(''),
                      cel('chaque bon de commande extrait a trouvé sa ligne de paiement')]);
    }

    /* --- 4. Synthese --- */
    var synthese = [['Indicateur', 'Valeur'].map(function (t) { return cel(t, true); })];
    [['Pages lues dans le PDF', b.pages],
     ['Paires chèque + bon de commande', b.paires],
     ['dont paires complètes', b.pairesCompletes],
     ['Chèques avec montant lisible', b.chequesLus],
     ['Chèques sans montant lisible', b.chequesIllisibles],
     ['Pages non extraites', b.pagesNonExtraites],
     ['Lignes de paiement dans SUSI', b.lignesSusi],
     ['Corrections proposées', b.corrections],
     ['Montant corrigé (€)', b.montantCorrige],
     ['Clients non saisis', b.nonSaisis],
     ['À arbitrer', b.aArbitrer],
     ['À vérifier', b.aVerifier],
     ['Conformes', b.conformes],
     ['Total des chèques lus (€)', b.totalCheques],
     ['Total saisi SUSI (€)', b.totalSusi],
     ['Écart des totaux (€)', b.ecartTotaux]
    ].forEach(function (r) { synthese.push([cel(r[0]), cel(r[1])]); });

    var gs = grilleSusiCorrige(resultat, susi);
    return classeurXLSX([
      { nom: 'SUSI corrigé', lignes: gs.grille,
        options: { figer: gs.enteteDetail, entete: gs.enteteDetail } },
      /* Juste apres le livrable : ce qui a ete corrige, et pourquoi. */
      { nom: 'Correction', lignes: feuilleCorrection(resultat) },
      /* Puis la liste de ce qu'il reste a faire. */
      { nom: 'Vérification', lignes: feuilleVerification(resultat) },
      { nom: 'Constats', lignes: constats },
      { nom: 'Écart des totaux', lignes: pont },
      { nom: 'Clients non saisis', lignes: nonSaisis },
      { nom: 'Synthèse', lignes: synthese }
    ]);
  }

  /* ================================================================
     Façade
     ================================================================ */

  racine.AFM = {
    decoder: decoder, sansAccent: sansAccent,
    lireCSV: lireCSV, grilleCSV: grilleCSV, lireXLS: lireXLS, lireXLSX: lireXLSX,
    montant: montant, eur: eur, memeMontant: memeMontant, cts: cts,
    booleen: booleen,
    montantEnLettres: montantEnLettres,
    motsNom: motsNom, estBeneficiaire: estBeneficiaire, normaliserId: normaliserId,
    lireSUSI: lireSUSI, lireExtraction: lireExtraction, nomClient: nomClient,
    rapprocher: rapprocher, controler: controler,
    exporterCSV: exporterCSV, exporterXLSX: exporterXLSX,
    feuilleVerification: feuilleVerification, COLONNES_VERIF: COLONNES_VERIF,
    feuilleCorrection: feuilleCorrection, COLONNES_CORRECTION: COLONNES_CORRECTION,
    explicationCorrection: explicationCorrection,
    concordanceEnMots: concordanceEnMots,
    exporterSusiCSV: exporterSusiCSV, grilleSusiCorrige: grilleSusiCorrige,
    resumerPages: resumerPages,
    valeurRetenue: valeurRetenue,
    pontTotaux: pontTotaux,
    GRAVITES: GRAVITES, COLONNES_EXPORT: COLONNES_EXPORT
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);

if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.AFM;
