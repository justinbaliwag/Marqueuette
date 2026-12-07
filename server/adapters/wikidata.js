/* ====================================================================
   WIKIDATA (driven adapter) - structured facts for any kind of entity
   --------------------------------------------------------------------
   Free, keyless, CC0. Given the Wikidata ids that Wikipedia pages already
   report, returns one source per entity whose excerpt lists plain facts
   ("Inception: 1978. Headquarters location: Pasig."). The facts come from
   a fixed list of properties that apply across domains: companies, products,
   places, teams and people. Numbers without a reference are left out.
   ==================================================================== */

const API = 'https://www.wikidata.org/w/api.php';
const USER_AGENT = 'MarqueuetteRAG/0.1 (https://github.com/justinbaliwag/Marqueuette)';

/* Property id -> label shown in the fact line. */
const PROPERTIES = {
    P31: 'Instance of', P571: 'Inception', P577: 'Publication date', P159: 'Headquarters location',
    P17: 'Country', P131: 'Located in', P127: 'Owned by', P749: 'Parent organization',
    P112: 'Founded by', P169: 'Chief executive officer', P286: 'Head coach', P176: 'Manufacturer',
    P178: 'Developer', P452: 'Industry', P1056: 'Product or material produced', P279: 'Subclass of',
    P1128: 'Employees', P2139: 'Total revenue', P1082: 'Population', P2046: 'Area', P856: 'Official website'
};
const NUMERIC = new Set(['P1128', 'P2139', 'P1082', 'P2046']);
const MAX_VALUES = 3;

async function wikidataJson(params, fetchImpl = fetch) {
    const url = new URL(API);
    url.search = new URLSearchParams({ format: 'json', ...params });
    const response = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'error',
        signal: AbortSignal.timeout(8_000)
    });
    if (!response.ok) throw new Error('Wikidata request failed');
    return response.json();
}

function referenced(claim) {
    return Array.isArray(claim.references) && claim.references.length > 0;
}

function year(time) {
    const match = /^[+-]?(\d{1,4})-(\d{2})-(\d{2})/.exec(time || '');
    if (!match) return null;
    return match[2] === '00' ? match[1] : `${match[1]}-${match[2]}${match[3] === '00' ? '' : '-' + match[3]}`;
}

/* One claim value as text, or an entity id still to be labelled. */
function readValue(claim) {
    const value = claim.mainsnak?.datavalue?.value;
    if (value == null) return null;
    if (typeof value === 'string') return { text: value };
    if (value.id) return { entity: value.id };
    if (value.time) return { text: year(value.time) };
    if (value.amount) {
        const amount = Number(value.amount);
        if (!Number.isFinite(amount)) return null;
        const pointInTime = year(claim.qualifiers?.P585?.[0]?.datavalue?.value?.time);
        return { text: amount.toLocaleString('en-US') + (pointInTime ? ` (${pointInTime})` : '') };
    }
    return null;
}

/* Pure: entity JSON plus labels -> fact lines. Exported for tests. */
function factLines(entity, labels) {
    const lines = [];
    for (const [property, label] of Object.entries(PROPERTIES)) {
        const claims = (entity.claims?.[property] || [])
            .filter(claim => claim.rank !== 'deprecated')
            .filter(claim => !NUMERIC.has(property) || referenced(claim));
        const preferred = claims.filter(claim => claim.rank === 'preferred');
        const values = (preferred.length ? preferred : claims).map(readValue)
            .map(value => value?.entity ? labels.get(value.entity) : value?.text)
            .filter(Boolean);
        const unique = [...new Set(values)].slice(0, MAX_VALUES);
        if (unique.length) lines.push(`${label}: ${unique.join(', ')}.`);
    }
    return lines;
}

/* sources: Wikipedia sources that carry wikibaseItem. Returns one Wikidata
   source per entity with at least one fact; failures return nothing. */
async function loadEntityFacts(sources, { fetchImpl = fetch } = {}) {
    const byId = new Map();
    for (const source of sources) {
        if (/^Q\d+$/.test(source.wikibaseItem || '') && !byId.has(source.wikibaseItem)) byId.set(source.wikibaseItem, source);
    }
    if (!byId.size) return [];
    const ids = [...byId.keys()].slice(0, 10);
    const { entities = {} } = await wikidataJson({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels', languages: 'en' }, fetchImpl);
    const wanted = new Set();
    for (const id of ids) {
        for (const property of Object.keys(PROPERTIES)) {
            for (const claim of entities[id]?.claims?.[property] || []) {
                const value = claim.mainsnak?.datavalue?.value;
                if (value?.id) wanted.add(value.id);
            }
        }
    }
    const labels = new Map();
    const pending = [...wanted];
    while (pending.length) {
        const batch = pending.splice(0, 50);
        const data = await wikidataJson({ action: 'wbgetentities', ids: batch.join('|'), props: 'labels', languages: 'en' }, fetchImpl)
            .catch(() => ({ entities: {} }));
        for (const [id, item] of Object.entries(data.entities || {})) {
            if (item.labels?.en?.value) labels.set(id, item.labels.en.value);
        }
    }
    return ids.flatMap(id => {
        const entity = entities[id];
        const lines = entity ? factLines(entity, labels) : [];
        if (!lines.length) return [];
        const page = byId.get(id);
        return [{
            id: 'wd-' + id,
            provider: 'Wikidata',
            title: entity.labels?.en?.value || page.title,
            url: 'https://www.wikidata.org/wiki/' + id,
            excerpt: lines.join(' '),
            searchTerm: page.searchTerm
        }];
    });
}

module.exports = { loadEntityFacts, factLines, PROPERTIES };
