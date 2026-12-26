import { createStats, recordFrame, rows, addSample, summary } from './metrics.js';

const ID = 'st-lag-detective';
const STORE = 'st-lag-detective-baseline-v1';
const selfPath = new URL('.', import.meta.url).pathname;
const supported = globalThis.PerformanceObserver?.supportedEntryTypes || [];
let panel, active = null, last = null;
const ms = n => n == null ? '자료 없음' : `${Math.round(n)} ms`;
function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
}
function find(name) { return panel.querySelector(`[data-ld="${name}"]`); }
function status(text) { find('status').textContent = text; }
function inputTarget(target) { return target instanceof Element && target.matches('#send_textarea'); }
function observe(s, type, handle, extra = {}) {
    if (!supported.includes(type)) return false;
    try {
        const po = new PerformanceObserver(list => {
            if (active === s) for (const e of list.getEntries()) if (e.startTime >= s.start) handle(e);
        });
        po.observe({ type, buffered: false, ...extra });
        s.observers.push({ po, handle });
        return true;
    } catch { return false; }
}
function start() {
    if (active) return;
    const s = { start: performance.now(), stats: createStats(), inputQueue: [], nextFrame: [], eventDurations: [], inputCount: 0, observers: [], rafs: new Set(), capabilities: {}, mode: find('mode').value };
    active = s;
    // Never read target.value, event.data, event.key, chat or character state.
    s.onInput = event => {
        if (!inputTarget(event.target) || document.hidden) return;
        s.inputCount++;
        const now = performance.now();
        const stamp = event.timeStamp > 1e12 ? event.timeStamp - performance.timeOrigin : event.timeStamp;
        if (stamp > 0 && stamp <= now) addSample(s.inputQueue, now - stamp);
        if (s.rafs.size) return; // At most one pending timing callback.
        const id = requestAnimationFrame(() => {
            s.rafs.delete(id);
            if (active === s && !document.hidden) addSample(s.nextFrame, performance.now() - now);
        });
        s.rafs.add(id);
    };
    document.addEventListener('input', s.onInput, true);
    s.capabilities.loaf = observe(s, 'long-animation-frame', e => recordFrame(s.stats, e, location.href, selfPath));
    s.capabilities.longtask = observe(s, 'longtask', e => { s.stats.tasks++; s.stats.taskDuration += e.duration; });
    s.capabilities.event = observe(s, 'event', e => {
        if (inputTarget(e.target) && ['keydown', 'keyup', 'beforeinput', 'input', 'compositionstart', 'compositionend'].includes(e.name)) addSample(s.eventDurations, e.duration);
    }, { durationThreshold: 16 });
    s.onHidden = () => { if (document.hidden) stop('앱이 뒤로 이동해서 측정을 끝냈어.'); };
    document.addEventListener('visibilitychange', s.onHidden);
    s.timer = setTimeout(() => stop('60초 측정 완료'), 60000);
    find('start').disabled = true; find('stop').disabled = false;
    find('save').disabled = true; find('export').disabled = true; find('mode').disabled = true;
    const instructions = {
        '타이핑만': '평소 채팅 입력창에 글을 입력해 줘.',
        '스크롤·메뉴': '채팅을 스크롤하고 메뉴를 열고 닫아 줘.',
        '생성·번역 중': '평소처럼 답장 생성이나 번역을 사용해 줘.',
        '모두': '타이핑·스크롤·메뉴·생성·번역을 평소처럼 사용해 줘.',
    };
    status(`측정 중 · 60초 뒤 자동 종료. 패널을 접고 ${instructions[s.mode] || instructions['모두']}`);
}
function stop(reason = '측정 완료') {
    const s = active;
    if (!s) return;
    const end = performance.now();
    for (const { po, handle } of s.observers) {
        for (const e of po.takeRecords()) if (e.startTime >= s.start && e.startTime <= end) handle(e);
        po.disconnect();
    }
    active = null;
    clearTimeout(s.timer);
    for (const id of s.rafs) cancelAnimationFrame(id);
    document.removeEventListener('input', s.onInput, true);
    document.removeEventListener('visibilitychange', s.onHidden);
    last = {
        version: '1.0.0', measuredAt: new Date().toISOString(), seconds: (end - s.start) / 1000,
        mode: s.mode, capabilities: s.capabilities, inputCount: s.inputCount,
        inputQueue: summary(s.inputQueue), nextFrame: summary(s.nextFrame), eventDurations: summary(s.eventDurations),
        frames: s.stats.frames, frameDuration: s.stats.frameDuration, blocking: s.stats.blocking,
        renderDuration: s.stats.renderDuration, unattributedFrames: s.stats.unattributedFrames,
        tasks: s.stats.tasks, taskDuration: s.stats.taskDuration, groups: rows(s.stats),
        limitations: ['느린 프레임에서 공개된 스크립트만 집계. 전체 CPU 순위가 아님.', '공용 호출자에 시간이 귀속되거나 파일 출처가 누락될 수 있음.', '입력 이벤트 전달 지연과 다음 프레임 콜백 대기는 키보드부터 실제 픽셀 표시까지의 시간이 아님.', 'Event Timing은 16ms 이상 보고된 키보드 관련 이벤트만 포함. 한글 IME에서 누락 가능.', '대화·입력 내용·API 키 수집 없음. 확장 폴더명 및 스크립트 경로는 포함.']
    };
    find('start').disabled = false; find('stop').disabled = true;
    find('save').disabled = false; find('export').disabled = false; find('mode').disabled = false;
    status(`${reason} · ${last.seconds.toFixed(1)}초 / 입력 이벤트 ${last.inputCount}회`);
    render();
}
function readBaseline() {
    try {
        const b = JSON.parse(sessionStorage.getItem(STORE));
        return b?.version === '1.0.0' && Number.isFinite(b.seconds) && b.seconds > 0 && b.inputQueue && b.nextFrame ? b : null;
    } catch { return null; }
}
function renderComparison() {
    const host = find('comparison'); host.replaceChildren();
    const b = readBaseline();
    if (!b) { host.append(el('p', '첫 측정 후 기준 저장 → 의심 확장 하나 끄기 → 새로고침 → 같은 채팅에서 같은 길이로 다시 입력.')); return; }
    host.append(el('p', `저장된 기준: ${b.seconds.toFixed(1)}초 · 입력 ${b.inputCount}회. 이 탭에서 새로고침해도 유지돼.`));
    if (!last) return;
    if (last.mode !== b.mode) host.append(el('p', '기준과 측정 조건 표시가 달라. 같은 상황끼리 비교해 줘.'));
    const table = el('table');
    const head = el('tr'); for (const t of ['항목', '기준', '이번']) head.append(el('th', t)); table.append(head);
    for (const [label, old, now] of [
        ['입력 전달 p95', ms(b.inputQueue.p95), ms(last.inputQueue.p95)],
        ['다음 프레임 대기 p95', ms(b.nextFrame.p95), ms(last.nextFrame.p95)],
        ['느린 프레임/분', b.capabilities.loaf ? (b.frames / b.seconds * 60).toFixed(1) : '미지원', last.capabilities.loaf ? (last.frames / last.seconds * 60).toFixed(1) : '미지원']
    ]) { const tr = el('tr'); for (const v of [label, old, now]) tr.append(el('td', v)); table.append(tr); }
    host.append(table, el('p', '작은 차이는 오차일 수 있어. 같은 조건에서 2~3회 반복해 줘. 앱 전환·발열·생성 중 여부도 영향을 줘.'));
}
function render() {
    const host = find('results'); host.replaceChildren();
    if (!last) return;
    const cards = el('div', null, 'ld-cards');
    for (const [title, value] of [['입력 전달 p95', ms(last.inputQueue.p95)], ['다음 프레임 대기 p95', ms(last.nextFrame.p95)], ['느린 프레임', last.capabilities.loaf ? `${last.frames}회` : '미지원']]) {
        const card = el('div'); card.append(el('span', title), el('strong', value)); cards.append(card);
    }
    host.append(cards, el('p', 'p95는 측정값의 95%가 이 값 이내였다는 뜻이야. 입력 전달은 브라우저 이벤트 생성 이후, 다음 프레임 대기는 입력 처리 중부터 프레임 콜백까지의 참고값이야. 실제 화면 표시 시간과는 달라.'));
    if (!last.inputCount) host.append(el('p', '채팅 입력이 감지되지 않았어. 실리 기본 채팅 입력창에서 타이핑해 줘.'));
    if (!last.capabilities.loaf) host.append(el('p', '이 브라우저는 확장 파일별 성능 기록을 제공하지 않아. Chrome 최신 버전에서 열어 봐. 현재는 입력 지연과 긴 작업만 측정 가능해.'));
    host.append(el('h4', '느린 프레임에 기록된 코드'));
    host.append(el('p', '총 실행 시간 순서야. 이 확장이 단독 원인이라는 뜻은 아니야. 공용 코드 아래의 확장은 숨겨질 수 있고, 기록이 없다고 렉이 없다는 뜻도 아니야.'));
    if (!last.groups.length) host.append(el('p', '확장별 출처 기록 없음. 비교 측정으로 확인해 줘.'));
    for (const r of last.groups.slice(0, 30)) {
        const detail = el('details', null, 'ld-result');
        detail.append(el('summary', `${r.name} · ${ms(r.duration)}`));
        detail.append(el('p', `최장 ${ms(r.max)} · 보고 구간 ${r.calls}개 · 느린 프레임 ${r.frames}회 · 강제 레이아웃 ${ms(r.layout)}`));
        for (const f of r.files) detail.append(el('p', `${f.path} · ${ms(f.duration)}`, 'ld-path'));
        host.append(detail);
    }
    host.append(el('p', `출처 목록이 비어 있는 느린 프레임 ${last.unattributedFrames}회 · 렌더링 구간 합계 ${ms(last.renderDuration)} · 긴 작업 ${last.capabilities.longtask ? `${last.tasks}회` : '미지원'}. 렌더링 시간만으로 특정 CSS나 테마를 지목할 수 없어.`));
    renderComparison();
}
function download() {
    if (!last) return;
    const report = { ...last, baseline: readBaseline() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const a = el('a'); a.href = url; a.download = 'lag-detective-report.json';
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function mount() {
    if (document.getElementById(ID)) return true;
    const target = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!target) return false;
    panel = el('div', null, 'ld-panel'); panel.id = ID;
    // Use SillyTavern's drawer contract so extension organizers can discover
    // the title and content without moving a <summary> out of its <details>.
    const drawer = el('div', null, 'inline-drawer'); panel.append(drawer);
    const toggle = el('div', null, 'inline-drawer-toggle inline-drawer-header');
    toggle.setAttribute('role', 'button'); toggle.tabIndex = 0;
    toggle.setAttribute('aria-controls', `${ID}-body`);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.append(el('b', '렉 탐정'));
    const icon = el('div', null, 'inline-drawer-icon fa-solid fa-circle-chevron-down down');
    icon.setAttribute('aria-hidden', 'true'); toggle.append(icon);
    // Mouse/touch toggling belongs to SillyTavern's delegated drawer handler.
    toggle.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle.click(); }
    });
    toggle.addEventListener('click', () => {
        toggle.setAttribute('aria-expanded', String(getComputedStyle(body).display === 'none'));
    });
    drawer.append(toggle);
    const body = el('div', null, 'inline-drawer-content ld-body');
    body.id = `${ID}-body`; body.style.display = 'none'; drawer.append(body);
    body.append(el('p', '버벅이는 순간을 60초 동안 기록해. 렉을 자동으로 줄여주지는 않지만, 원인 후보를 비교하는 데 도움이 돼.'));
    const label = el('label', '측정 상황', 'ld-mode'); const mode = el('select', null, 'text_pole'); mode.dataset.ld = 'mode';
    for (const text of ['타이핑만', '스크롤·메뉴', '생성·번역 중', '모두']) { const o = el('option', text); o.value = text; mode.append(o); }
    label.append(mode); body.append(label);
    body.append(el('p', '모든 항목에서 같은 성능 지표를 기록해. 선택한 상황은 보고서와 전후 비교를 구분하는 데 쓰여. 여러 동작을 섞어서 확인하려면 모두를 골라 줘.'));
    const buttons = el('div', null, 'ld-buttons');
    for (const [name, text, fn] of [['start', '60초 측정', start], ['stop', '측정 끝내기', () => stop()], ['save', '기준 저장', () => {
        try { sessionStorage.setItem(STORE, JSON.stringify(last)); status('기준을 저장했어. 의심 확장 하나를 끄고 새로고침 후 다시 측정해 줘.'); renderComparison(); }
        catch { status('브라우저 저장소를 사용할 수 없어. 보고서를 내려받아 비교해 줘.'); }
    }], ['export', '결과 내려받기', download]]) {
        const b = el('button', text, 'menu_button'); b.type = 'button'; b.dataset.ld = name; b.disabled = name !== 'start'; b.addEventListener('click', fn); buttons.append(b);
    }
    body.append(buttons);
    const state = el('p', '대기 중 · 자동 측정은 꺼져 있어.', 'ld-status'); state.dataset.ld = 'status'; state.setAttribute('role', 'status'); body.append(state);
    const result = el('div'); result.dataset.ld = 'results'; body.append(result);
    body.append(el('h4', '확장 끄기 전후 비교'));
    const compare = el('div'); compare.dataset.ld = 'comparison'; body.append(compare);
    const clear = el('button', '저장한 기준 지우기', 'menu_button ld-clear'); clear.type = 'button'; clear.addEventListener('click', () => { try { sessionStorage.removeItem(STORE); renderComparison(); } catch { status('저장소에 접근할 수 없어.'); } }); body.append(clear);
    body.append(el('p', '확장을 끄는 작업은 실리 확장 관리에서 직접 해 줘. 진단기는 확장 설정이나 대화를 수정하지 않아. 입력 내용은 수집하지 않고 시간과 코드 경로만 기록해. 기준은 이 탭의 세션 저장소에 보관돼.'));
    target.append(panel); renderComparison(); return true;
}
// Finite initialization retry; no perpetual observer/timer while idle.
if (!mount()) {
    let retries = 0;
    const timer = setInterval(() => { if (mount() || ++retries >= 60) clearInterval(timer); }, 1000);
}

