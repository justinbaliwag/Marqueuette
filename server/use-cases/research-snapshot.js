const runIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validRunId(value) {
    return typeof value === 'string' && runIdPattern.test(value);
}

function captureResearch(result) {
    const sources = result.sources.map(({ id, provider, title, url, indexedAt, publishedAt }) =>
        ({ id, provider, title, url, indexedAt, publishedAt }));
    const comments = new Set(sources.filter(source => source.provider === 'Hacker News').map(source => source.id));
    const findings = result.findings.map(({ text, citations }) => ({
        text: citations.some(id => comments.has(id)) ? 'Retrieved Hacker News comment' : text,
        citations
    }));
    return {
        version: 1,
        result: {
            status: result.status,
            sources,
            findings,
            recommendations: result.recommendations.map(({ text, citations }) => ({ text, citations })),
            attention: result.attention,
            chart: result.chart,
            models: result.models,
            overviewSources: result.overviewSources?.map(({ title, url }) => ({ title, url })),
            marketShare: result.marketShare,
            notice: result.notice,
            subjectiveTerm: result.subjectiveTerm,
            entities: result.entities
        }
    };
}

function savedResearchResult(row) {
    return { ...row.snapshot.result, runId: row.runId, savedAt: row.at };
}

module.exports = { validRunId, captureResearch, savedResearchResult };
