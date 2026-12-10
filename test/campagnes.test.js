// ============================================================
//  Tests des campagnes de ventes programmees (campagnes.js)
//    node --test
// ============================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../campagnes');

const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-10T18:00:00Z');
const GROUPES = ['test@g.us', 'principal@g.us'];
const VINS = [{ nom: 'Chablis', prix: '12', stock: '60', min: '', max: '6', contenant: 'magnum', odooId: '42' }];

function camp(id, minutes, statut = 'programmee') {
  return { id, heureISO: new Date(T0 + minutes * MIN).toISOString(), statut, groupeId: 'test@g.us', vins: VINS };
}

test('preparerVins attribue les lettres dans l\'ordre et convertit les nombres', () => {
  const v = C.preparerVins([{ nom: 'X', stock: '10', min: '', max: '3' }, { nom: 'Y', stock: '5' }]);
  assert.deepEqual(v.map(x => x.lettre), ['A', 'B']);
  assert.equal(v[0].stock, 10); assert.equal(v[0].stockRestant, 10);
  assert.equal(v[0].min, 1); assert.equal(v[0].max, 3);
  assert.equal(v[1].max, null); assert.equal(v[1].contenant, 'bouteille');
});

test('validation : campagne correcte acceptee', () => {
  const r = C.validerNouvelleCampagne({ heureISO: new Date(T0 + 60 * MIN).toISOString(), vins: VINS, groupeId: 'test@g.us' }, [], GROUPES, T0);
  assert.deepEqual(r, { ok: true });
});

test('validation : date passee, sans vins, groupe inconnu, date invalide', () => {
  const futur = new Date(T0 + 60 * MIN).toISOString();
  assert.ok(C.validerNouvelleCampagne({ heureISO: new Date(T0 - MIN).toISOString(), vins: VINS, groupeId: 'test@g.us' }, [], GROUPES, T0).error);
  assert.ok(C.validerNouvelleCampagne({ heureISO: futur, vins: [], groupeId: 'test@g.us' }, [], GROUPES, T0).error);
  assert.ok(C.validerNouvelleCampagne({ heureISO: futur, vins: VINS, groupeId: 'autre@g.us' }, [], GROUPES, T0).error);
  assert.ok(C.validerNouvelleCampagne({ heureISO: 'demain', vins: VINS, groupeId: 'test@g.us' }, [], GROUPES, T0).error);
});

test('validation : plusieurs campagnes a des heures differentes sont permises', () => {
  const liste = [camp('a', 60), camp('b', 60 * 24)];
  const r = C.validerNouvelleCampagne({ heureISO: new Date(T0 + 60 * 48 * MIN).toISOString(), vins: VINS, groupeId: 'test@g.us' }, liste, GROUPES, T0);
  assert.deepEqual(r, { ok: true });
});

test('validation : deux campagnes dans la meme minute refusees', () => {
  const liste = [camp('a', 60)];
  const r = C.validerNouvelleCampagne({ heureISO: new Date(T0 + 60 * MIN + 30000).toISOString(), vins: VINS, groupeId: 'test@g.us' }, liste, GROUPES, T0);
  assert.ok(r.error);
});

test('validation : une campagne annulee/terminee ne bloque pas le creneau', () => {
  const liste = [camp('a', 60, 'lancee')];
  const r = C.validerNouvelleCampagne({ heureISO: new Date(T0 + 60 * MIN).toISOString(), vins: VINS, groupeId: 'test@g.us' }, liste, GROUPES, T0);
  assert.deepEqual(r, { ok: true });
});

test('creerCampagne conserve le groupe, les textes et une copie des vins', () => {
  const c = C.creerCampagne({ heureISO: new Date(T0 + MIN).toISOString(), groupeId: 'principal@g.us', texteLibre: 'Hello', texteFin: '', vins: VINS }, T0, 'id1');
  assert.equal(c.statut, 'programmee');
  assert.equal(c.groupeId, 'principal@g.us');
  assert.equal(c.texteFin, '');
  assert.equal(c.vins[0].nom, 'Chablis');
  assert.equal(c.vins[0].odooId, '42');
  assert.notEqual(c.vins, VINS);
});

test('rien a lancer avant l\'heure', () => {
  const r = C.choisirCampagnesDues([camp('a', 10)], T0);
  assert.equal(r.aLancer, null);
  assert.equal(r.ecartees.length, 0);
});

test('campagne a l\'heure : lancee', () => {
  const r = C.choisirCampagnesDues([camp('a', 0), camp('b', 60)], T0 + 5000);
  assert.equal(r.aLancer.id, 'a');
  assert.equal(r.ecartees.length, 0);
});

test('campagne en retard au-dela de la grace : manquee, pas lancee', () => {
  const r = C.choisirCampagnesDues([camp('a', -20)], T0);
  assert.equal(r.aLancer, null);
  assert.equal(r.ecartees.length, 1);
  assert.equal(r.ecartees[0].campagne.id, 'a');
});

test('campagne un peu en retard (dans la grace) : lancee', () => {
  const r = C.choisirCampagnesDues([camp('a', -10)], T0);
  assert.equal(r.aLancer.id, 'a');
});

test('deux campagnes dues dans la fenetre : seule la plus recente est lancee', () => {
  const r = C.choisirCampagnesDues([camp('b', -2), camp('a', -8)], T0);
  assert.equal(r.aLancer.id, 'b');
  assert.deepEqual(r.ecartees.map(e => e.campagne.id), ['a']);
});

test('les campagnes deja lancees ou en echec sont ignorees', () => {
  const r = C.choisirCampagnesDues([camp('a', -1, 'lancee'), camp('b', -1, 'echec')], T0);
  assert.equal(r.aLancer, null);
  assert.equal(r.ecartees.length, 0);
});

test('programmees() trie par date croissante', () => {
  const liste = [camp('c', 300), camp('a', 10), camp('x', 5, 'lancee'), camp('b', 100)];
  assert.deepEqual(C.programmees(liste).map(c => c.id), ['a', 'b', 'c']);
});

test('elaguer garde toutes les programmees et limite l\'historique', () => {
  const liste = [camp('p', 100)];
  for (let i = 0; i < 30; i++) liste.push(camp('t' + i, -i, 'lancee'));
  const r = C.elaguer(liste, 5);
  assert.equal(r.length, 6);
  assert.equal(r[0].id, 'p');
  assert.deepEqual(r.slice(1).map(c => c.id), ['t0', 't1', 't2', 't3', 't4']);
});

test('normaliserAuChargement : un lancement interrompu devient echec, jamais relance', () => {
  const r = C.normaliserAuChargement([camp('a', -1, 'lancement'), camp('b', 10), null, { foo: 1 }]);
  assert.equal(r.length, 2);
  assert.equal(r[0].statut, 'echec');
  assert.equal(r[1].statut, 'programmee');
  assert.deepEqual(C.normaliserAuChargement('pas une liste'), []);
});
