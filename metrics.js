export function identify(source, base, selfPath) {
    if (!source) return { group: '출처 미공개', file: '' };
    try {
        const url = new URL(source, base);
        if (url.origin !== new URL(base).origin) return { group: '외부 스크립트', file: '[외부 주소 생략]' };
        const p = url.pathname;
        if (p.startsWith(selfPath)) return { group: '렉 탐정 자체', file: p };
        const third = p.match(/\/scripts\/extensions\/third-party\/([^/]+)/);
        if (third) return { group: `확장 · ${decodeURIComponent(third[1])}`, file: p };
        const builtin = p.match(/\/scripts\/extensions\/([^/]+)/);
        if (builtin) return { group: `기본 확장 · ${decodeURIComponent(builtin[1])}`, file: p };
        if (p.startsWith('/scripts/') || p === '/script.js' || p.startsWith('/lib')) return { group: '실리 본체·공용 코드', file: p };
        return { group: '기타 코드', file: '[기타 경로 생략]' };
    } catch { return { group: '출처 미공개', file: '' }; }
}
export function percentile(values, p = .95) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
}
export function addSample(values, value) {
    if (Number.isFinite(value) && value >= 0 && values.length < 10000) values.push(value);
}
export function summary(values) {
    return { count: values.length, p95: percentile(values), max: values.length ? Math.max(...values) : null };
}
export function createStats() {
    return { frames: 0, frameDuration: 0, blocking: 0, renderDuration: 0, unattributedFrames: 0, groups: new Map(), tasks: 0, taskDuration: 0 };
}
export function recordFrame(stats, entry, base, selfPath) {
    stats.frames++;
    stats.frameDuration += entry.duration || 0;
    stats.blocking += entry.blockingDuration || 0;
    stats.renderDuration += entry.renderStart > 0 ? Math.max(0, entry.startTime + entry.duration - entry.renderStart) : 0;
    const seen = new Set();
    if (!entry.scripts?.length) stats.unattributedFrames++;
    for (const s of entry.scripts || []) {
        const origin = identify(s.sourceURL, base, selfPath);
        let key = origin.group;
        if (!stats.groups.has(key) && stats.groups.size >= 100) key = '그 외 (집계 한도)';
        if (!stats.groups.has(key)) stats.groups.set(key, { name: key, duration: 0, max: 0, calls: 0, frames: 0, layout: 0, files: new Map() });
        const row = stats.groups.get(key);
        const d = s.duration || 0;
        row.duration += d; row.max = Math.max(row.max, d); row.calls++;
        row.layout += s.forcedStyleAndLayoutDuration || 0;
        if (!seen.has(key)) { row.frames++; seen.add(key); }
        if (origin.file && (row.files.has(origin.file) || row.files.size < 30)) row.files.set(origin.file, (row.files.get(origin.file) || 0) + d);
    }
}
export function rows(stats) {
    return [...stats.groups.values()].sort((a, b) => b.duration - a.duration).map(r => ({ ...r, files: [...r.files].sort((a, b) => b[1] - a[1]).map(([path, duration]) => ({ path, duration })) }));
}
