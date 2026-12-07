const format = {
    type: 'object',
    additionalProperties: false,
    properties: {
        metric: { enum: ['browsers', 'operatingSystems', 'deviceVendors', 'searchEngines', 'unsupported'] },
        entities: { type: 'array', items: { type: 'string' }, maxItems: 5 },
        region: { type: 'string' },
        platform: { enum: ['all', 'desktop', 'mobile', 'tablet'] },
        month: { type: 'string' }
    },
    required: ['metric', 'entities', 'region', 'platform', 'month']
};
const instructions = 'Choose a measured web-usage share report only if the question can be answered with it. Supported metrics are web browsers, operating systems, mobile device vendors explicitly measured by web usage, and search engines. For example, comparing Apple and Samsung mobile web traffic is deviceVendors; comparing Chrome and Safari is browsers. For sales, shipments, general market share of products like phones or restaurants, or any other market, use unsupported. Copy up to five complete competitor names. Countries, dates, and platforms are separate fields and never entities. If asked for overall leaders, use an empty entities array. Use an uppercase ISO country code (PH for Philippines, GB for United Kingdom), or ww for worldwide or unspecified. Use an explicit YYYY-MM only for a named month and year; otherwise return empty for the latest completed calendar month. Set platform if the user specified it, otherwise all.';

function latestMonth() {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

async function answerUsageShare(question, generate, loadUsageShare) {
    const explicit = /\b(?:market|usage)\s+share\b/i.test(question);
    const usage = /\b(?:share|traffic|usage|used|use|popular|dominates|adoption)\b/i.test(question)
        && /\b(?:browsers?|browsing|chrome|firefox|safari|search engines?|mobile web|operating systems?)\b/i.test(question);
    if (!explicit && !usage) return null;

    const plan = await generate({ question }, instructions, format);
    const result = { sources: [], findings: [], recommendations: [], status: 'insufficient' };
    const vendorScope = /\bmobile\b/i.test(question) && /\b(?:brands?|vendors?|manufacturers?|phone makers?)\b/i.test(question)
        && /\b(?:web|traffic|browsing|page\s*views?)\b/i.test(question);
    const platform = vendorScope ? 'mobile' : plan.platform;
    const metric = vendorScope ? 'deviceVendors' : plan.metric;
    const incompatibleVendorRequest = metric === 'deviceVendors'
        && (platform === 'desktop' || !/\b(?:web|traffic|browsing|page\s*views?)\b/i.test(question));
    const salesRequest = /\b(?:shipments?|units sold|unit sales|revenue share|sales share)\b/i.test(question);
    if (salesRequest || incompatibleVendorRequest || !['browsers', 'operatingSystems', 'deviceVendors', 'searchEngines'].includes(metric)) {
        return explicit ? {
            ...result, marketNotice: 'No measured share source is connected for this market. Browser and device web usage are available.'
        } : null;
    }
    const requested = typeof plan.region === 'string' ? plan.region.trim() : '';
    const region = !requested || /^ww$/i.test(requested) ? 'ww' : requested.toUpperCase();
    const regionLabel = region === 'ww' ? 'Worldwide'
        : /^[A-Z]{2}$/.test(region) && new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' }).of(region);
    const month = plan.month || latestMonth();
    if (!regionLabel || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < '2008-07' || month > latestMonth()) {
        return { ...result, marketNotice: 'Choose a supported country and a completed calendar month.' };
    }
    const entities = Array.isArray(plan.entities) ? [...new Set(plan.entities.filter(name =>
        typeof name === 'string' && name.trim() && name.length <= 65
        && !/\b(?:19|20)\d{2}\b/.test(name)
        && ![regionLabel.toLowerCase(), region.toLowerCase()].includes(name.trim().toLowerCase()))
        .map(name => name.trim()))].slice(0, 5) : [];
    try {
        const marketShare = await loadUsageShare({ metric, entities, region, platform, month });
        return { ...result, status: marketShare.complete ? 'answered' : 'partial', marketShare: { ...marketShare, regionLabel } };
    } catch {
        return { ...result, marketNotice: 'The source did not return measured usage for the requested period, region and platform.' };
    }
}

module.exports = { answerUsageShare };
