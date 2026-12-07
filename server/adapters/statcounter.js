const reports = {
    browsers: ['browser', 'Browser', 'Browser usage share'],
    operatingSystems: ['os_combined', 'OS', 'Operating system usage share'],
    deviceVendors: ['vendor', 'Device Vendor', 'Mobile device vendor web usage share'],
    searchEngines: ['search_engine', 'Search Engine', 'Search engine usage share']
};
const platformCodes = { all: 'desktop+mobile+tablet+console', desktop: 'desktop', mobile: 'mobile', tablet: 'tablet' };
const aliases = new Map([
    ['googlechrome', 'chrome'], ['microsoftedge', 'edge'], ['mozillafirefox', 'firefox'],
    ['applesafari', 'safari'], ['microsoftbing', 'bing'], ['googleandroid', 'android'], ['appleios', 'ios']
]);
const key = name => name.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');

async function loadUsageShare({ metric, entities, region, platform, month }) {
    const [stat, header, title] = reports[metric];
    const slug = month.replace('-', '');
    const device = metric === 'deviceVendors' ? 'mobile' : platform;
    const url = new URL('https://gs.statcounter.com/chart.php');
    url.search = new URLSearchParams({
        device_hidden: platformCodes[device], 'multi-device': 'true', statType_hidden: stat, region_hidden: region,
        granularity: 'monthly', fromInt: slug, toInt: slug, fromMonthYear: month, toMonthYear: month, csv: '1'
    });
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12_000) });
    const filename = `${stat}-${region}-monthly-${slug}-${slug}-bar.csv`;
    if (!response.ok || !response.headers.get('content-disposition')?.includes(filename)) {
        throw new Error('Statcounter did not return the requested monthly report');
    }
    const [heading, ...lines] = (await response.text()).trim().split(/\r?\n/);
    if (!heading.startsWith('"' + header + '","Market Share Perc.')) throw new Error('Invalid usage share report');
    const values = new Map();
    for (const line of lines) {
        const match = /^"((?:[^"]|"")*)",([\d.]+)$/.exec(line.trim());
        if (!match || !Number.isFinite(Number(match[2])) || Number(match[2]) > 100) continue;
        const name = match[1].replaceAll('""', '"');
        values.set(key(name), { name, share: Number(match[2]) });
    }
    if (!values.size) throw new Error('Empty usage share report');
    const rows = entities.length
        ? entities.map(name => {
            const normalized = key(name);
            return values.get(aliases.get(normalized) || normalized) || { name, share: null };
        })
        : [...values.entries()].filter(([name]) => name !== 'other' && name !== 'unknown')
            .map(([, row]) => row).sort((a, b) => b.share - a.share).slice(0, 5);
    const distinct = new Set(rows.map(row => key(row.name))).size === rows.length;
    return { title, rows, complete: distinct && rows.every(row => row.share !== null), month, device, region, sourceUrl: url.href };
}

module.exports = { loadUsageShare };
