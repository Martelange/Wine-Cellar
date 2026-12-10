// ============================================================
//  CAMPAGNES DE VENTES PROGRAMMEES
//  Plusieurs ventes peuvent etre programmees a l'avance ; une seule
//  tourne a la fois (le lancement d'une campagne cloture la vente en cours).
//  Fonctions pures, testables (test/campagnes.test.js). L'envoi WhatsApp,
//  la persistance et le minuteur vivent dans bot_multi.js.
// ============================================================

// Une campagne due n'est lancee que si on est au plus 15 min apres son heure.
// Au-dela (bot arrete, redeploiement, WhatsApp deconnecte), elle est marquee
// "manquee" plutot que lancee en retard sans que l'operateur le sache.
const DELAI_GRACE_MS = 15 * 60 * 1000;
// Deux campagnes ne peuvent pas partir dans la meme minute.
const ECART_MIN_MS = 60 * 1000;
// Campagnes terminees (lancee / manquee / echec) conservees pour l'affichage.
const HISTORIQUE_MAX = 20;

// Lettres A, B, C... reattribuees dans l'ordre du formulaire (meme regle que le lancement manuel).
function preparerVins(vins) {
  return (vins || []).map((vin, i) => ({
    lettre: String.fromCharCode(65 + i),
    nom: vin.nom || '', prix: vin.prix || '', type: vin.type || '',
    contenant: vin.contenant || 'bouteille',
    stock: parseInt(vin.stock) || 0, stockRestant: parseInt(vin.stock) || 0,
    min: parseInt(vin.min) || 1, max: parseInt(vin.max) || null, odooId: vin.odooId || null
  }));
}

// Copie des vins telle que saisie dans le formulaire (pour pouvoir la recharger plus tard).
function nettoyerVinsFormulaire(vins) {
  return (vins || []).map(v => ({
    nom: String(v.nom || ''), type: String(v.type || ''), prix: v.prix == null ? '' : String(v.prix),
    contenant: String(v.contenant || 'bouteille'), stock: v.stock == null ? '' : String(v.stock),
    min: v.min == null ? '' : String(v.min), max: v.max == null ? '' : String(v.max),
    odooId: v.odooId == null ? '' : String(v.odooId)
  }));
}

function programmees(liste) {
  return (liste || []).filter(c => c.statut === 'programmee')
    .sort((a, b) => new Date(a.heureISO) - new Date(b.heureISO));
}

// Verifie une demande de programmation. Retourne { error } ou { ok: true }.
function validerNouvelleCampagne(demande, liste, groupesValides, maintenant) {
  const d = demande || {};
  if (!Array.isArray(d.vins) || d.vins.length === 0) return { error: 'Aucun vin défini' };
  if (d.vins.length > 26) return { error: 'Maximum 26 vins (A à Z)' };
  const t = new Date(d.heureISO).getTime();
  if (!d.heureISO || isNaN(t)) return { error: 'Date / heure invalide' };
  if (t <= maintenant) return { error: 'Cette date est déjà passée' };
  if (!groupesValides.includes(d.groupeId)) return { error: 'Groupe WhatsApp inconnu' };
  const conflit = programmees(liste).find(c => Math.abs(new Date(c.heureISO).getTime() - t) < ECART_MIN_MS);
  if (conflit) return { error: 'Une autre campagne est déjà programmée à cette heure-là' };
  return { ok: true };
}

function creerCampagne(demande, maintenant, id) {
  return {
    id,
    heureISO: new Date(demande.heureISO).toISOString(),
    groupeId: demande.groupeId,
    texteLibre: String(demande.texteLibre || ''),
    texteFin: typeof demande.texteFin === 'string' ? demande.texteFin : null,
    vins: nettoyerVinsFormulaire(demande.vins),
    statut: 'programmee',
    creeLe: new Date(maintenant).toISOString(),
    lanceLe: null,
    note: ''
  };
}

// Decide quoi faire des campagnes dont l'heure est arrivee.
//  - trop en retard (> grace) : ecartee comme "manquee"
//  - plusieurs dans la fenetre de grace (bot redemarre apres une coupure) : seule la plus
//    recente est lancee, les autres sont ecartees (sinon elles se clotureraient l'une l'autre)
// Retourne { aLancer: campagne | null, ecartees: [{ campagne, note }] }.
function choisirCampagnesDues(liste, maintenant, graceMs = DELAI_GRACE_MS) {
  const dues = programmees(liste).filter(c => new Date(c.heureISO).getTime() <= maintenant);
  const ecartees = [];
  const dansLaFenetre = [];
  for (const c of dues) {
    if (maintenant - new Date(c.heureISO).getTime() > graceMs) {
      ecartees.push({ campagne: c, note: 'Non lancée à temps (bot arrêté ou WhatsApp déconnecté)' });
    } else dansLaFenetre.push(c);
  }
  const aLancer = dansLaFenetre.length ? dansLaFenetre[dansLaFenetre.length - 1] : null;
  for (const c of dansLaFenetre.slice(0, -1)) {
    ecartees.push({ campagne: c, note: 'Remplacée par une campagne plus récente' });
  }
  return { aLancer, ecartees };
}

// Garde toutes les campagnes programmees + les HISTORIQUE_MAX dernieres terminees.
function elaguer(liste, max = HISTORIQUE_MAX) {
  const actives = programmees(liste);
  const terminees = (liste || []).filter(c => c.statut !== 'programmee')
    .sort((a, b) => new Date(b.heureISO) - new Date(a.heureISO))
    .slice(0, max);
  return [...actives, ...terminees];
}

// A la relecture du fichier : une campagne restee "en cours de lancement" (crash pendant
// l'envoi) n'est jamais relancee automatiquement.
function normaliserAuChargement(liste) {
  if (!Array.isArray(liste)) return [];
  return liste.filter(c => c && c.id && c.heureISO).map(c => (
    c.statut === 'lancement'
      ? { ...c, statut: 'echec', note: 'Bot redémarré pendant le lancement : vérifier le groupe' }
      : c
  ));
}

module.exports = {
  DELAI_GRACE_MS, ECART_MIN_MS, HISTORIQUE_MAX,
  preparerVins, nettoyerVinsFormulaire, programmees, validerNouvelleCampagne, creerCampagne,
  choisirCampagnesDues, elaguer, normaliserAuChargement
};
