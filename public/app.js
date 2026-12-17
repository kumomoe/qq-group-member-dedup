(() => {
  'use strict';

  const STORAGE_KEY_COOKIE = 'qq_qun_dedup_cookie_v1';
  const PAGE_SIZE_FETCH = 40;
  const FETCH_DELAY_MS = 180;
  const UI_PAGE_SIZE = 50;
  const Q_BOT_UIN = '2854196310';

  const state = {
    groups: [], // { gc, gn, owner, category: 'create'|'manage'|'join' }
    selectedGcs: new Set(),
    membersByGroup: new Map(), // gc -> { gc, gn, count, max_count, fetchedAt, mems: [...] }
    activeCategory: 'all',
    groupSearch: '',
    activeTab: 'duplicates',
    isFetching: false,
    abortFetch: false,
    isDemoMode: false,

    // Selected (gc::uin) keys for batch kick
    kickSelections: new Set(),
    isKicking: false,

    // Duplicate tab state
    dupSearch: '',
    dupMinGroups: 2,
    dupSort: 'groups_desc',
    excludeManagers: false,
    excludeBot: true,
    dupPage: 1,

    // All members tab state
    memSearch: '',
    memGroupFilter: 'all',
    memRoleFilter: 'all',
    memSort: 'default',
    onlyDupMembers: false,
    memPage: 1,
    inactiveDays: 30,
    includeNeverSpoke: true,
    inactiveExcludeMgr: true,
    memFilterInactive: false,
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  const els = {
    cookieInput: $('cookieInput'),
    btnToggleCookie: $('btnToggleCookie'),
    btnClearCookie: $('btnClearCookie'),
    chkSaveCookie: $('chkSaveCookie'),
    btnToggleGuide: $('btnToggleGuide'),
    cookieGuide: $('cookieGuide'),
    copySnippet: $('copySnippet'),
    btnCopySnippet: $('btnCopySnippet'),
    btnFetchGroups: $('btnFetchGroups'),
    btnQrLogin: $('btnQrLogin'),
    qrModal: $('qrModal'),
    btnCloseQrModal: $('btnCloseQrModal'),
    qrImage: $('qrImage'),
    qrLoading: $('qrLoading'),
    qrMask: $('qrMask'),
    qrMaskText: $('qrMaskText'),
    btnRefreshQr: $('btnRefreshQr'),
    qrStatusText: $('qrStatusText'),
    btnDemo: $('btnDemo'),
    inputImportJson: $('inputImportJson'),
    btnExportJson: $('btnExportJson'),
    btnShutdown: $('btnShutdown'),

    groupSummaryText: $('groupSummaryText'),
    selectedCountBadge: $('selectedCountBadge'),
    categoryTabs: $('categoryTabs'),
    groupSearchInput: $('groupSearchInput'),
    btnSelectVisible: $('btnSelectVisible'),
    btnClearSelection: $('btnClearSelection'),
    btnSelectFetched: $('btnSelectFetched'),
    groupList: $('groupList'),
    fetchProgressWrap: $('fetchProgressWrap'),
    fetchProgressText: $('fetchProgressText'),
    fetchProgressPct: $('fetchProgressPct'),
    fetchProgressFill: $('fetchProgressFill'),
    btnFetchMembers: $('btnFetchMembers'),
    btnStopFetch: $('btnStopFetch'),
    chkForceRefresh: $('chkForceRefresh'),

    statGroups: $('statGroups'),
    statTotalRows: $('statTotalRows'),
    statUniqueUsers: $('statUniqueUsers'),
    statDupUsers: $('statDupUsers'),
    statDupRate: $('statDupRate'),
    statDupCard: $('statDupCard'),
    tabBadgeDup: $('tabBadgeDup'),
    tabBadgeAll: $('tabBadgeAll'),

    panelDuplicates: $('panelDuplicates'),
    panelMembers: $('panelMembers'),
    dupSearchInput: $('dupSearchInput'),
    dupMinGroupsSelect: $('dupMinGroupsSelect'),
    dupSortSelect: $('dupSortSelect'),
    chkExcludeManagers: $('chkExcludeManagers'),
    chkExcludeBot: $('chkExcludeBot'),
    btnDupSelectAllKickable: $('btnDupSelectAllKickable'),
    btnDupClearKick: $('btnDupClearKick'),
    btnDupKickSelected: $('btnDupKickSelected'),
    btnExportDupCsv: $('btnExportDupCsv'),
    dupListContainer: $('dupListContainer'),
    dupPagination: $('dupPagination'),

    memSearchInput: $('memSearchInput'),
    memGroupFilter: $('memGroupFilter'),
    memRoleFilter: $('memRoleFilter'),
    memSortSelect: $('memSortSelect'),
    chkOnlyDupMembers: $('chkOnlyDupMembers'),
    chkMemSelectPage: $('chkMemSelectPage'),
    btnMemClearKick: $('btnMemClearKick'),
    btnMemKickSelected: $('btnMemKickSelected'),
    btnExportAllCsv: $('btnExportAllCsv'),
    memInactiveDaysInput: $('memInactiveDaysInput'),
    presetDaysWrap: $('presetDaysWrap'),
    chkIncludeNeverSpoke: $('chkIncludeNeverSpoke'),
    chkInactiveExcludeMgr: $('chkInactiveExcludeMgr'),
    chkMemFilterInactive: $('chkMemFilterInactive'),
    btnMemSelectInactive: $('btnMemSelectInactive'),
    memTableBody: $('memTableBody'),
    memPagination: $('memPagination'),

    kickModal: $('kickModal'),
    btnCloseKickModal: $('btnCloseKickModal'),
    kickDemoBanner: $('kickDemoBanner'),
    kickSummaryText: $('kickSummaryText'),
    kickPreviewList: $('kickPreviewList'),
    chkKickRejectFuture: $('chkKickRejectFuture'),
    kickProgressText: $('kickProgressText'),
    btnCancelKick: $('btnCancelKick'),
    btnConfirmKick: $('btnConfirmKick'),

    toastContainer: $('toastContainer'),
  };

  function showToast(msg, type = 'info') {
    const div = document.createElement('div');
    div.className = `toast ${type === 'success' ? 'toast-success' : type === 'error' ? 'toast-error' : ''}`;
    div.textContent = msg;
    els.toastContainer.appendChild(div);
    setTimeout(() => {
      div.remove();
    }, 3200);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTimestamp(ts) {
    const n = Number(ts);
    if (!n || n <= 0) return '从未发言';
    const d = new Date(n * 1000);
    if (Number.isNaN(d.getTime())) return '-';
    const pad = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatJoinTimestamp(ts) {
    const n = Number(ts);
    if (!n || n <= 0) return '未知';
    return formatTimestamp(n);
  }

  function getInactiveSpeakDays(lastSpeakTime) {
    const n = Number(lastSpeakTime);
    if (!n || n <= 0) return Infinity;
    const diffSec = Math.floor(Date.now() / 1000) - n;
    if (diffSec < 0) return 0;
    return Math.floor(diffSec / 86400);
  }

  function isMemberInactiveMatch(row) {
    const days = Math.max(1, Number(state.inactiveDays) || 1);
    if (state.inactiveExcludeMgr) {
      if (row.role === 0 || row.role === 1 || row.uin === Q_BOT_UIN) return false;
    }
    const inactive = getInactiveSpeakDays(row.last_speak_time);
    if (!Number.isFinite(inactive)) {
      return state.includeNeverSpoke;
    }
    return inactive >= days;
  }

  function daysAgoText(ts, isSpeak = false) {
    const n = Number(ts);
    if (!n || n <= 0) return isSpeak ? '无发言记录' : '';
    const diffSec = Math.floor(Date.now() / 1000) - n;
    if (diffSec < 0) return '刚刚';
    const days = Math.floor(diffSec / 86400);
    if (days === 0) return isSpeak ? '今天发言' : '今天入群';
    return isSpeak ? `${days} 天未发言` : `已入群 ${days} 天`;
  }

  function roleLabel(role) {
    if (role === 0) return '群主';
    if (role === 1) return '管理员';
    return '成员';
  }

  function genderLabel(g) {
    if (g === 0) return '男';
    if (g === 1) return '女';
    return '未知';
  }

  function categoryLabel(cat) {
    if (cat === 'create') return '我创建';
    if (cat === 'manage') return '我管理';
    return '我加入';
  }

  function kickKey(gc, uin) {
    return `${gc}::${uin}`;
  }

  function getGroupCategory(gc) {
    const g = state.groups.find((item) => item.gc === gc);
    return g ? g.category : 'join';
  }

  /**
   * 判断当前账号是否有权限从指定群移除该成员
   * - 我创建的群(create)：可移除管理员(1)与普通成员(2)，不可移除群主(0)
   * - 我管理的群(manage)：仅可移除普通成员(2)，不可移除群主(0)与管理员(1)
   * - 我加入的群(join)：无踢人权限
   */
  function getKickPermission(gc, role) {
    const cat = getGroupCategory(gc);
    if (cat === 'join') {
      return { allowed: false, reason: '你在该群不是群主或管理员，无踢人权限' };
    }
    if (role === 0) {
      return { allowed: false, reason: '不能移除群主' };
    }
    if (cat === 'manage' && role === 1) {
      return { allowed: false, reason: '管理员不能移除其他管理员' };
    }
    return { allowed: true, reason: '勾选后可批量踢出该群' };
  }

  function updateKickButtons() {
    const cnt = state.kickSelections.size;
    els.btnDupKickSelected.disabled = cnt === 0 || state.isKicking;
    els.btnDupKickSelected.textContent = `一键踢出已选 (${cnt})`;
    els.btnDupClearKick.classList.toggle('hidden', cnt === 0);

    els.btnMemKickSelected.disabled = cnt === 0 || state.isKicking;
    els.btnMemKickSelected.textContent = `一键踢出已选 (${cnt})`;
    els.btnMemClearKick.classList.toggle('hidden', cnt === 0);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function copyText(text, label = '已复制') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label}：${text}`, 'success');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(`${label}：${text}`, 'success');
    }
  }

  // Filter visible groups in sidebar
  function getVisibleGroups() {
    const kw = state.groupSearch.trim().toLowerCase();
    return state.groups.filter((g) => {
      if (state.activeCategory !== 'all' && g.category !== state.activeCategory) {
        return false;
      }
      if (kw) {
        return g.gn.toLowerCase().includes(kw) || g.gc.includes(kw);
      }
      return true;
    });
  }

  // Compute analysis over selected & fetched groups
  function computeAnalysis() {
    const activeGroups = [];
    const allRows = [];
    const byUin = new Map();

    for (const g of state.groups) {
      if (!state.selectedGcs.has(g.gc)) continue;
      const cache = state.membersByGroup.get(g.gc);
      if (!cache) continue;
      activeGroups.push(g);

      for (const m of cache.mems) {
        const row = {
          ...m,
          gc: g.gc,
          gn: g.gn,
        };
        allRows.push(row);

        let entry = byUin.get(m.uin);
        if (!entry) {
          entry = {
            uin: m.uin,
            nick: m.nick,
            g: m.g,
            qage: m.qage,
            records: [],
          };
          byUin.set(m.uin, entry);
        }
        if (!entry.nick && m.nick) entry.nick = m.nick;
        entry.records.push(row);
      }
    }

    const dupCountMap = new Map();
    const duplicates = [];

    for (const entry of byUin.values()) {
      dupCountMap.set(entry.uin, entry.records.length);
      if (entry.records.length >= 2) {
        // Compute summary timestamps for sorting
        const speakTimes = entry.records.map((r) => r.last_speak_time || 0);
        const joinTimes = entry.records.map((r) => r.join_time || 0).filter((t) => t > 0);
        entry.maxLastSpeak = Math.max(0, ...speakTimes);
        entry.minJoinTime = joinTimes.length ? Math.min(...joinTimes) : 0;
        entry.maxJoinTime = joinTimes.length ? Math.max(...joinTimes) : 0;
        duplicates.push(entry);
      }
    }

    return {
      activeGroups,
      allRows,
      uniqueCount: byUin.size,
      duplicates,
      dupCountMap,
    };
  }

  function renderCategoryCounts() {
    const counts = { all: state.groups.length, create: 0, manage: 0, join: 0 };
    for (const g of state.groups) {
      if (counts[g.category] !== undefined) counts[g.category]++;
    }
    for (const key of Object.keys(counts)) {
      const span = els.categoryTabs.querySelector(`[data-cat-count="${key}"]`);
      if (span) span.textContent = String(counts[key]);
    }
  }

  function renderGroupList() {
    renderCategoryCounts();
    const visible = getVisibleGroups();
    els.selectedCountBadge.textContent = `已选 ${state.selectedGcs.size}`;
    els.groupSummaryText.textContent = state.groups.length
      ? `共 ${state.groups.length} 个群，已拉取 ${state.membersByGroup.size} 个`
      : '尚未加载群列表';

    els.btnFetchMembers.disabled = state.isFetching || state.selectedGcs.size === 0;
    els.btnFetchMembers.textContent = state.selectedGcs.size
      ? `拉取选中群成员 (${state.selectedGcs.size})`
      : '拉取选中群成员';

    if (!state.groups.length) {
      els.groupList.innerHTML = `
        <div class="empty-state compact">
          <p>暂无群列表</p>
          <span>请先粘贴 Cookie 获取群列表，或点击右上角「加载示例数据」体验。</span>
        </div>`;
      return;
    }

    if (!visible.length) {
      els.groupList.innerHTML = `
        <div class="empty-state compact">
          <p>没有匹配的群</p>
          <span>尝试更换关键词或切换群分类。</span>
        </div>`;
      return;
    }

    const html = visible
      .map((g) => {
        const checked = state.selectedGcs.has(g.gc);
        const fetched = state.membersByGroup.get(g.gc);
        return `
          <label class="group-item ${checked ? 'selected' : ''}" data-gc="${escapeHtml(g.gc)}">
            <input type="checkbox" ${checked ? 'checked' : ''} data-toggle-gc="${escapeHtml(g.gc)}" />
            <img
              class="group-avatar"
              src="https://p.qlogo.cn/gh/${encodeURIComponent(g.gc)}/${encodeURIComponent(g.gc)}/40"
              alt=""
              loading="lazy"
              onerror="this.style.visibility='hidden'"
            />
            <div class="group-info">
              <div class="group-name" title="${escapeHtml(g.gn)}">${escapeHtml(g.gn || '(未命名群)')}</div>
              <div class="group-meta">
                <span class="mono">${escapeHtml(g.gc)}</span>
                <span class="tag tag-${g.category}">${categoryLabel(g.category)}</span>
                ${fetched ? `<span class="tag tag-fetched">已拉取 ${fetched.mems.length}人</span>` : ''}
              </div>
            </div>
          </label>`;
      })
      .join('');

    els.groupList.innerHTML = html;
  }

  function renderAll() {
    renderGroupList();
    const analysis = computeAnalysis();

    els.statGroups.textContent = String(analysis.activeGroups.length);
    els.statTotalRows.textContent = String(analysis.allRows.length);
    els.statUniqueUsers.textContent = String(analysis.uniqueCount);
    els.statDupUsers.textContent = String(analysis.duplicates.length);

    const rate = analysis.uniqueCount
      ? ((analysis.duplicates.length / analysis.uniqueCount) * 100).toFixed(1)
      : '0.0';
    els.statDupRate.textContent = analysis.uniqueCount
      ? `占独立 QQ 的 ${rate}%（出现在 ≥2 群）`
      : '出现在 ≥2 个群中的 QQ';

    els.tabBadgeDup.textContent = String(analysis.duplicates.length);
    els.tabBadgeAll.textContent = String(analysis.allRows.length);

    const hasData = analysis.allRows.length > 0;
    els.btnExportJson.disabled = state.membersByGroup.size === 0;
    els.btnExportAllCsv.disabled = !hasData;

    // Update member group filter dropdown
    const prevVal = els.memGroupFilter.value;
    els.memGroupFilter.innerHTML =
      `<option value="all">全部已选已拉取群 (${analysis.activeGroups.length})</option>` +
      analysis.activeGroups
        .map((g) => `<option value="${escapeHtml(g.gc)}">${escapeHtml(g.gn)} (${escapeHtml(g.gc)})</option>`)
        .join('');
    if ([...els.memGroupFilter.options].some((o) => o.value === prevVal)) {
      els.memGroupFilter.value = prevVal;
      state.memGroupFilter = prevVal;
    } else {
      state.memGroupFilter = 'all';
    }

    renderDuplicatesTab(analysis);
    renderMembersTab(analysis);
    updateKickButtons();
  }

  function getFilteredDuplicates(analysis) {
    const kw = state.dupSearch.trim().toLowerCase();
    const minG = state.dupMinGroups;

    let list = analysis.duplicates.filter((entry) => {
      if (entry.records.length < minG) return false;
      if (state.excludeBot && entry.uin === Q_BOT_UIN) return false;
      if (state.excludeManagers && entry.records.some((r) => r.role === 0 || r.role === 1)) {
        return false;
      }
      if (kw) {
        const hitBase =
          entry.uin.includes(kw) ||
          (entry.nick || '').toLowerCase().includes(kw);
        const hitSub = entry.records.some(
          (r) =>
            (r.card || '').toLowerCase().includes(kw) ||
            (r.gn || '').toLowerCase().includes(kw) ||
            r.gc.includes(kw)
        );
        if (!hitBase && !hitSub) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (state.dupSort) {
        case 'groups_desc':
          return b.records.length - a.records.length || b.maxLastSpeak - a.maxLastSpeak;
        case 'last_speak_desc':
          return b.maxLastSpeak - a.maxLastSpeak;
        case 'last_speak_asc':
          return a.maxLastSpeak - b.maxLastSpeak;
        case 'join_desc':
          return b.minJoinTime - a.minJoinTime;
        case 'join_asc':
          return a.minJoinTime - b.minJoinTime;
        case 'uin_asc':
          return Number(a.uin) - Number(b.uin);
        default:
          return 0;
      }
    });

    return list;
  }

  function renderDuplicatesTab(analysis) {
    const filtered = getFilteredDuplicates(analysis);
    els.btnExportDupCsv.disabled = filtered.length === 0;

    if (analysis.activeGroups.length < 2) {
      els.dupListContainer.innerHTML = `
        <div class="empty-state">
          <p>${analysis.activeGroups.length === 0 ? '暂无查重数据' : '当前仅拉取了 1 个群'}</p>
          <span>请在左侧勾选至少 2 个群并点击「拉取选中群成员」，系统将自动列出重复成员及其在每个群的入群时间和最后发言时间。</span>
        </div>`;
      els.dupPagination.classList.add('hidden');
      return;
    }

    if (!filtered.length) {
      els.dupListContainer.innerHTML = `
        <div class="empty-state">
          <p>未发现符合条件的重复成员</p>
          <span>所选 ${analysis.activeGroups.length} 个群在当前筛选条件下没有重复 QQ，可尝试调低最低重复群数或取消排除项。</span>
        </div>`;
      els.dupPagination.classList.add('hidden');
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / UI_PAGE_SIZE));
    if (state.dupPage > totalPages) state.dupPage = totalPages;
    const start = (state.dupPage - 1) * UI_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + UI_PAGE_SIZE);

    els.dupListContainer.innerHTML = pageItems
      .map((entry) => {
        const sortedRecs = [...entry.records].sort(
          (a, b) => (b.last_speak_time || 0) - (a.last_speak_time || 0)
        );
        const rowsHtml = sortedRecs
          .map((r) => {
            const speakDiffDays = r.last_speak_time
              ? Math.floor((Date.now() / 1000 - r.last_speak_time) / 86400)
              : 9999;
            const speakClass = !r.last_speak_time || speakDiffDays >= 30
              ? 'time-inactive'
              : speakDiffDays <= 3
                ? 'time-active'
                : '';
            const key = kickKey(r.gc, r.uin);
            const perm = getKickPermission(r.gc, r.role);
            const isChecked = perm.allowed && state.kickSelections.has(key);
            return `
              <tr class="${isChecked ? 'row-kick-selected' : ''}">
                <td>
                  <input
                    type="checkbox"
                    class="kick-checkbox"
                    data-kick-key="${escapeHtml(key)}"
                    ${isChecked ? 'checked' : ''}
                    ${perm.allowed ? '' : 'disabled'}
                    title="${escapeHtml(perm.reason)}"
                  />
                </td>
                <td>
                  <strong>${escapeHtml(r.gn)}</strong>
                  <span class="muted-text mono">(${escapeHtml(r.gc)})</span>
                </td>
                <td><span class="role-badge role-${r.role}">${roleLabel(r.role)}</span></td>
                <td>${escapeHtml(r.card || '-')}</td>
                <td>
                  <span class="time-main mono">${escapeHtml(formatJoinTimestamp(r.join_time))}</span>
                  <span class="time-sub">${escapeHtml(daysAgoText(r.join_time, false))}</span>
                </td>
                <td>
                  <span class="time-main mono ${speakClass}">${escapeHtml(formatTimestamp(r.last_speak_time))}</span>
                  <span class="time-sub ${speakClass}">${escapeHtml(daysAgoText(r.last_speak_time, true))}</span>
                </td>
              </tr>`;
          })
          .join('');

        return `
          <div class="dup-card">
            <div class="dup-card-header">
              <div class="user-cell">
                <img
                  class="user-avatar"
                  src="https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(entry.uin)}&s=40"
                  alt=""
                  loading="lazy"
                  onerror="this.style.visibility='hidden'"
                />
                <div>
                  <div class="user-name-line">
                    <span class="user-nick">${escapeHtml(entry.nick || '(无昵称)')}</span>
                    <span class="copy-uin mono" data-copy-uin="${escapeHtml(entry.uin)}" title="点击复制 QQ 号">QQ: ${escapeHtml(entry.uin)}</span>
                    <span class="muted-text">${genderLabel(entry.g)} · Q龄 ${entry.qage}年</span>
                  </div>
                </div>
              </div>
              <span class="dup-count-badge">重复出现在 ${entry.records.length} 个群</span>
            </div>
            <table class="dup-subtable">
              <thead>
                <tr>
                  <th style="width: 36px">选</th>
                  <th style="width: 30%">所在群</th>
                  <th style="width: 10%">身份</th>
                  <th style="width: 17%">群名片</th>
                  <th style="width: 20%">入群时间</th>
                  <th style="width: 20%">最后发言时间</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>`;
      })
      .join('');

    renderPagination(els.dupPagination, filtered.length, state.dupPage, totalPages, (p) => {
      state.dupPage = p;
      renderDuplicatesTab(computeAnalysis());
    });
  }

  function getFilteredMembers(analysis, ignoreInactiveFilter = false) {
    const kw = state.memSearch.trim().toLowerCase();
    let list = analysis.allRows.filter((r) => {
      if (state.memGroupFilter !== 'all' && r.gc !== state.memGroupFilter) return false;
      if (state.memRoleFilter !== 'all' && String(r.role) !== state.memRoleFilter) return false;
      if (state.onlyDupMembers && (analysis.dupCountMap.get(r.uin) || 0) < 2) return false;
      if (!ignoreInactiveFilter && state.memFilterInactive && !isMemberInactiveMatch(r)) return false;
      if (kw) {
        return (
          r.uin.includes(kw) ||
          (r.nick || '').toLowerCase().includes(kw) ||
          (r.card || '').toLowerCase().includes(kw) ||
          (r.gn || '').toLowerCase().includes(kw)
        );
      }
      return true;
    });

    if (state.memSort !== 'default') {
      list = [...list].sort((a, b) => {
        switch (state.memSort) {
          case 'last_speak_desc':
            return (b.last_speak_time || 0) - (a.last_speak_time || 0);
          case 'last_speak_asc':
            return (a.last_speak_time || 0) - (b.last_speak_time || 0);
          case 'join_desc':
            return (b.join_time || 0) - (a.join_time || 0);
          case 'join_asc':
            return (a.join_time || 0) - (b.join_time || 0);
          case 'qage_desc':
            return (b.qage || 0) - (a.qage || 0);
          case 'uin_asc':
            return Number(a.uin) - Number(b.uin);
          default:
            return 0;
        }
      });
    }

    return list;
  }

  function updateInactiveSelectButton(analysis) {
    const baseList = getFilteredMembers(analysis, true);
    const matched = baseList.filter(
      (r) => isMemberInactiveMatch(r) && getKickPermission(r.gc, r.role).allowed
    );
    const days = Math.max(1, Number(state.inactiveDays) || 1);
    els.btnMemSelectInactive.disabled = matched.length === 0;
    els.btnMemSelectInactive.textContent = `一键勾选 ≥${days}天未发言 (${matched.length})`;
  }

  function syncPresetDayChips() {
    const cur = String(state.inactiveDays);
    els.presetDaysWrap.querySelectorAll('.preset-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.days === cur);
    });
  }

  function renderMembersTab(analysis) {
    updateInactiveSelectButton(analysis);
    const filtered = getFilteredMembers(analysis);

    if (!filtered.length) {
      els.memTableBody.innerHTML = `
        <tr>
          <td colspan="10">
            <div class="empty-state">
              <p>暂无匹配的成员数据</p>
              <span>${analysis.allRows.length ? '尝试放宽搜索或筛选条件。' : '请先在左侧选择群并拉取成员。'}</span>
            </div>
          </td>
        </tr>`;
      els.chkMemSelectPage.checked = false;
      els.memPagination.classList.add('hidden');
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / UI_PAGE_SIZE));
    if (state.memPage > totalPages) state.memPage = totalPages;
    const start = (state.memPage - 1) * UI_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + UI_PAGE_SIZE);

    const kickableOnPage = pageItems.filter((r) => getKickPermission(r.gc, r.role).allowed);
    els.chkMemSelectPage.checked =
      kickableOnPage.length > 0 &&
      kickableOnPage.every((r) => state.kickSelections.has(kickKey(r.gc, r.uin)));

    els.memTableBody.innerHTML = pageItems
      .map((r) => {
        const dupCnt = analysis.dupCountMap.get(r.uin) || 1;
        const key = kickKey(r.gc, r.uin);
        const perm = getKickPermission(r.gc, r.role);
        const isChecked = perm.allowed && state.kickSelections.has(key);
        return `
          <tr class="${isChecked ? 'row-kick-selected' : ''}">
            <td>
              <input
                type="checkbox"
                class="kick-checkbox"
                data-kick-key="${escapeHtml(key)}"
                ${isChecked ? 'checked' : ''}
                ${perm.allowed ? '' : 'disabled'}
                title="${escapeHtml(perm.reason)}"
              />
            </td>
            <td>
              <div class="user-cell">
                <img
                  class="user-avatar"
                  src="https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(r.uin)}&s=40"
                  alt=""
                  loading="lazy"
                  onerror="this.style.visibility='hidden'"
                />
                <div>
                  <div class="user-nick">${escapeHtml(r.nick || '-')}</div>
                  <span class="role-badge role-${r.role}">${roleLabel(r.role)}</span>
                </div>
              </div>
            </td>
            <td>${escapeHtml(r.card || '-')}</td>
            <td><span class="copy-uin mono" data-copy-uin="${escapeHtml(r.uin)}" title="点击复制 QQ 号">${escapeHtml(r.uin)}</span></td>
            <td>
              <div>${escapeHtml(r.gn)}</div>
              <div class="muted-text mono">${escapeHtml(r.gc)}</div>
            </td>
            <td>${genderLabel(r.g)} / ${r.qage}年</td>
            <td>${escapeHtml(r.level_name || '-')} (${r.point || 0})</td>
            <td>
              <span class="time-main mono">${escapeHtml(formatJoinTimestamp(r.join_time))}</span>
              <span class="time-sub">${escapeHtml(daysAgoText(r.join_time, false))}</span>
            </td>
            <td>
              <span class="time-main mono">${escapeHtml(formatTimestamp(r.last_speak_time))}</span>
              <span class="time-sub">${escapeHtml(daysAgoText(r.last_speak_time, true))}</span>
            </td>
            <td>
              ${
                dupCnt >= 2
                  ? `<button type="button" class="dup-jump-btn" data-jump-uin="${escapeHtml(r.uin)}">重复 ${dupCnt} 群</button>`
                  : `<span class="muted-text">唯一</span>`
              }
            </td>
          </tr>`;
      })
      .join('');

    renderPagination(els.memPagination, filtered.length, state.memPage, totalPages, (p) => {
      state.memPage = p;
      renderMembersTab(computeAnalysis());
    });
  }

  function renderPagination(container, total, current, totalPages, onChange) {
    if (totalPages <= 1) {
      container.classList.remove('hidden');
      container.innerHTML = `<span>共 ${total} 条记录</span><div></div>`;
      return;
    }
    container.classList.remove('hidden');
    container.innerHTML = `
      <span>共 ${total} 条记录 · 第 ${current} / ${totalPages} 页</span>
      <div class="pagination-controls">
        <button type="button" class="btn btn-xs btn-ghost" data-pg="1" ${current <= 1 ? 'disabled' : ''}>首页</button>
        <button type="button" class="btn btn-xs btn-ghost" data-pg="${current - 1}" ${current <= 1 ? 'disabled' : ''}>上一页</button>
        <button type="button" class="btn btn-xs btn-ghost" data-pg="${current + 1}" ${current >= totalPages ? 'disabled' : ''}>下一页</button>
        <button type="button" class="btn btn-xs btn-ghost" data-pg="${totalPages}" ${current >= totalPages ? 'disabled' : ''}>末页</button>
      </div>`;
    container.querySelectorAll('[data-pg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = Number(btn.getAttribute('data-pg'));
        if (p >= 1 && p <= totalPages) onChange(p);
      });
    });
  }

  // API calls
  async function fetchGroupList() {
    const cookie = els.cookieInput.value.trim();
    if (!cookie) {
      showToast('请先粘贴 qun.qq.com 的 Cookie', 'error');
      els.cookieInput.focus();
      return;
    }
    if (els.chkSaveCookie.checked) {
      localStorage.setItem(STORAGE_KEY_COOKIE, cookie);
    }

    els.btnFetchGroups.disabled = true;
    els.btnFetchGroups.textContent = '获取中...';
    try {
      const resp = await fetch('/api/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cookie }),
      });
      const data = await resp.json();
      if (!data.ok) {
        throw new Error(data.error || '获取群列表失败');
      }

      const all = [
        ...(data.groups.create || []),
        ...(data.groups.manage || []),
        ...(data.groups.join || []),
      ];
      state.isDemoMode = false;
      state.kickSelections.clear();
      state.groups = all;
      // Preserve selections that still exist
      const validGcs = new Set(all.map((g) => g.gc));
      for (const gc of [...state.selectedGcs]) {
        if (!validGcs.has(gc)) state.selectedGcs.delete(gc);
      }

      showToast(`成功获取 ${all.length} 个群（创建 ${data.groups.create.length} / 管理 ${data.groups.manage.length} / 加入 ${data.groups.join.length}）`, 'success');
      renderAll();
    } catch (err) {
      showToast(err.message || '获取群列表失败', 'error');
    } finally {
      els.btnFetchGroups.disabled = false;
      els.btnFetchGroups.textContent = '获取群列表';
    }
  }

  async function fetchSingleGroupMembers(cookie, group, onBatchProgress) {
    const collected = new Map();
    let st = 0;
    let total = null;

    while (!state.abortFetch) {
      const end = st + PAGE_SIZE_FETCH - 1;
      let data = null;
      let lastErr = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const resp = await fetch('/api/members', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cookie, gc: group.gc, st, end, sort: 0 }),
          });
          data = await resp.json();
          if (data.ok) break;
          lastErr = new Error(data.error || '拉取群成员失败');
        } catch (err) {
          lastErr = err;
        }
        await sleep(350);
      }

      if (!data || !data.ok) {
        throw lastErr || new Error(`群 ${group.gn} 拉取失败`);
      }

      total = data.search_count || data.count || 0;
      const batch = data.mems || [];
      for (const m of batch) {
        collected.set(m.uin, m);
      }

      if (onBatchProgress) {
        onBatchProgress(collected.size, Math.max(total, collected.size));
      }

      if (batch.length === 0 || end >= total - 1) {
        break;
      }

      st = end + 1;
      await sleep(FETCH_DELAY_MS);
    }

    return {
      gc: group.gc,
      gn: group.gn,
      count: collected.size,
      fetchedAt: Date.now(),
      mems: [...collected.values()],
    };
  }

  async function fetchSelectedGroupsMembers() {
    const cookie = els.cookieInput.value.trim();
    const forceRefresh = els.chkForceRefresh.checked;
    const targets = state.groups.filter((g) => state.selectedGcs.has(g.gc));

    if (!targets.length) {
      showToast('请先在左侧勾选至少一个群', 'error');
      return;
    }

    const needFetch = targets.filter((g) => forceRefresh || !state.membersByGroup.has(g.gc));
    if (!needFetch.length) {
      showToast('所选群均已缓存，已直接更新查重结果（如需重新拉取请勾选“强制重新拉取”）', 'success');
      renderAll();
      return;
    }

    if (!cookie) {
      showToast('请先粘贴 Cookie 再拉取群成员', 'error');
      els.cookieInput.focus();
      return;
    }

    state.isFetching = true;
    state.abortFetch = false;
    els.fetchProgressWrap.classList.remove('hidden');
    els.btnStopFetch.classList.remove('hidden');
    els.btnFetchMembers.disabled = true;

    let doneCount = 0;
    let errorCount = 0;

    try {
      for (let i = 0; i < needFetch.length; i++) {
        if (state.abortFetch) break;
        const g = needFetch[i];
        const basePct = Math.round((i / needFetch.length) * 100);
        els.fetchProgressText.textContent = `(${i + 1}/${needFetch.length}) 正在拉取：${g.gn}`;
        els.fetchProgressPct.textContent = `${basePct}%`;
        els.fetchProgressFill.style.width = `${basePct}%`;

        try {
          const result = await fetchSingleGroupMembers(cookie, g, (loaded, total) => {
            const groupFrac = total > 0 ? Math.min(1, loaded / total) : 0;
            const overallPct = Math.round(((i + groupFrac) / needFetch.length) * 100);
            els.fetchProgressText.textContent = `(${i + 1}/${needFetch.length}) ${g.gn} (${loaded}/${total})`;
            els.fetchProgressPct.textContent = `${overallPct}%`;
            els.fetchProgressFill.style.width = `${overallPct}%`;
          });

          if (!state.abortFetch) {
            state.membersByGroup.set(g.gc, result);
            doneCount++;
            renderAll();
          }
        } catch (err) {
          errorCount++;
          showToast(`群「${g.gn}」拉取失败：${err.message}`, 'error');
        }
      }

      if (state.abortFetch) {
        showToast(`已停止拉取，已完成 ${doneCount} 个群`, 'info');
      } else {
        els.fetchProgressPct.textContent = '100%';
        els.fetchProgressFill.style.width = '100%';
        showToast(
          errorCount
            ? `拉取完成：成功 ${doneCount} 个群，失败 ${errorCount} 个群`
            : `全部完成！已拉取 ${doneCount} 个群的成员并更新查重结果`,
          errorCount ? 'error' : 'success'
        );
      }
    } finally {
      state.isFetching = false;
      state.abortFetch = false;
      els.btnStopFetch.classList.add('hidden');
      setTimeout(() => {
        if (!state.isFetching) els.fetchProgressWrap.classList.add('hidden');
      }, 1200);
      renderAll();
    }
  }

  // Export CSV / JSON
  function csvCell(val) {
    const s = String(val ?? '');
    if (/[",\r\n]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportDuplicatesCsv() {
    const analysis = computeAnalysis();
    const list = getFilteredDuplicates(analysis);
    if (!list.length) return;

    const header = ['QQ号', 'QQ昵称', '重复群数', '所在群名称', '所在群号', '群内身份', '群名片', '入群时间', '最后发言时间', '距今发言状态'];
    const lines = [header.map(csvCell).join(',')];

    for (const entry of list) {
      for (const r of entry.records) {
        lines.push(
          [
            entry.uin,
            entry.nick,
            entry.records.length,
            r.gn,
            r.gc,
            roleLabel(r.role),
            r.card || '',
            formatJoinTimestamp(r.join_time),
            formatTimestamp(r.last_speak_time),
            daysAgoText(r.last_speak_time, true),
          ]
            .map(csvCell)
            .join(',')
        );
      }
    }

    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(`QQ群重复成员查重_${stamp}.csv`, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    showToast(`已导出 ${list.length} 位重复成员的 CSV 文件`, 'success');
  }

  function exportAllMembersCsv() {
    const analysis = computeAnalysis();
    const list = getFilteredMembers(analysis);
    if (!list.length) return;

    const header = ['QQ号', 'QQ昵称', '群名片', '身份', '所属群名称', '所属群号', '性别', 'Q龄', '等级', '积分', '入群时间', '最后发言时间', '重复群数'];
    const lines = [header.map(csvCell).join(',')];

    for (const r of list) {
      lines.push(
        [
          r.uin,
          r.nick,
          r.card || '',
          roleLabel(r.role),
          r.gn,
          r.gc,
          genderLabel(r.g),
          r.qage,
          r.level_name || '',
          r.point || 0,
          formatJoinTimestamp(r.join_time),
          formatTimestamp(r.last_speak_time),
          analysis.dupCountMap.get(r.uin) || 1,
        ]
          .map(csvCell)
          .join(',')
      );
    }

    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(`QQ群全部成员_${stamp}.csv`, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    showToast(`已导出 ${list.length} 条成员记录`, 'success');
  }

  function exportJsonSnapshot() {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      groups: state.groups,
      selectedGcs: [...state.selectedGcs],
      membersByGroup: Object.fromEntries(state.membersByGroup.entries()),
    };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(`QQ群成员快照_${stamp}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    showToast('已导出 JSON 快照，下次可直接离线导入查重', 'success');
  }

  async function importJsonSnapshot(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!Array.isArray(data.groups) || typeof data.membersByGroup !== 'object') {
        throw new Error('JSON 文件格式不正确');
      }
      state.isDemoMode = false;
      state.kickSelections.clear();
      state.groups = data.groups;
      state.membersByGroup = new Map(Object.entries(data.membersByGroup));
      state.selectedGcs = new Set(
        Array.isArray(data.selectedGcs) && data.selectedGcs.length
          ? data.selectedGcs
          : [...state.membersByGroup.keys()]
      );
      state.dupPage = 1;
      state.memPage = 1;
      renderAll();
      showToast(`已导入 ${state.groups.length} 个群（含 ${state.membersByGroup.size} 个群的成员快照）`, 'success');
    } catch (err) {
      showToast(`导入失败：${err.message}`, 'error');
    } finally {
      els.inputImportJson.value = '';
    }
  }

  // Built-in Demo Data so user can test immediately without Cookie
  function loadDemoData() {
    const now = Math.floor(Date.now() / 1000);
    const day = 86400;

    const demoGroups = [
      { gc: '10086001', gn: '示例交流群 1 群', owner: '10001', category: 'create' },
      { gc: '10086002', gn: '示例交流群 2 群', owner: '10001', category: 'manage' },
      { gc: '10086003', gn: '示例活动通知群', owner: '20002', category: 'join' },
    ];

    const g1Mems = [
      { uin: '10001', nick: '群主示例', card: '群主-1群', role: 0, g: 1, qage: 12, join_time: now - 400 * day, last_speak_time: now - 1 * day, level_name: '传说', point: 999 },
      { uin: '2854196310', nick: 'Q群管家', card: '', role: 1, g: -1, qage: 9, join_time: now - 399 * day, last_speak_time: now - 2 * day, level_name: '潜水', point: 0 },
      { uin: '55100234', nick: '星辰大海', card: '星辰#101', role: 2, g: 0, qage: 10, join_time: now - 120 * day, last_speak_time: now - 2 * day, level_name: '活跃', point: 320 },
      { uin: '66200456', nick: '摸鱼小分队', card: '小鱼', role: 2, g: 1, qage: 8, join_time: now - 90 * day, last_speak_time: now - 45 * day, level_name: '潜水', point: 12 },
      { uin: '77300888', nick: '风起云涌', card: '', role: 2, g: 0, qage: 15, join_time: now - 60 * day, last_speak_time: 0, level_name: '潜水', point: 0 },
      { uin: '88400111', nick: '只在一群', card: '一群专属', role: 2, g: 1, qage: 5, join_time: now - 30 * day, last_speak_time: now - 3 * day, level_name: '冒泡', point: 50 },
    ];

    const g2Mems = [
      { uin: '10001', nick: '群主示例', card: '管理-2群', role: 1, g: 1, qage: 12, join_time: now - 200 * day, last_speak_time: now - 5 * day, level_name: '活跃', point: 210 },
      { uin: '2854196310', nick: 'Q群管家', card: '', role: 1, g: -1, qage: 9, join_time: now - 199 * day, last_speak_time: now - 1 * day, level_name: '潜水', point: 0 },
      { uin: '55100234', nick: '星辰大海', card: '星辰#202', role: 2, g: 0, qage: 10, join_time: now - 55 * day, last_speak_time: now - 12 * day, level_name: '冒泡', point: 80 },
      { uin: '66200456', nick: '摸鱼小分队', card: '小鱼2号', role: 2, g: 1, qage: 8, join_time: now - 40 * day, last_speak_time: now - 38 * day, level_name: '潜水', point: 5 },
      { uin: '99500222', nick: '只在二群', card: '', role: 2, g: 0, qage: 7, join_time: now - 20 * day, last_speak_time: now - 1 * day, level_name: '活跃', point: 120 },
    ];

    const g3Mems = [
      { uin: '55100234', nick: '星辰大海', card: '星辰活动号', role: 2, g: 0, qage: 10, join_time: now - 15 * day, last_speak_time: now - 1 * day, level_name: '活跃', point: 66 },
      { uin: '77300888', nick: '风起云涌', card: '老玩家', role: 2, g: 0, qage: 15, join_time: now - 10 * day, last_speak_time: now - 9 * day, level_name: '潜水', point: 2 },
      { uin: '99600333', nick: '只在三群', card: '', role: 2, g: 1, qage: 4, join_time: now - 5 * day, last_speak_time: now - 2 * day, level_name: '冒泡', point: 18 },
    ];

    state.isDemoMode = true;
    state.kickSelections.clear();
    state.groups = demoGroups;
    state.selectedGcs = new Set(demoGroups.map((g) => g.gc));
    state.membersByGroup = new Map([
      ['10086001', { gc: '10086001', gn: '示例交流群 1 群', count: g1Mems.length, fetchedAt: Date.now(), mems: g1Mems }],
      ['10086002', { gc: '10086002', gn: '示例交流群 2 群', count: g2Mems.length, fetchedAt: Date.now(), mems: g2Mems }],
      ['10086003', { gc: '10086003', gn: '示例活动通知群', count: g3Mems.length, fetchedAt: Date.now(), mems: g3Mems }],
    ]);
    state.activeTab = 'duplicates';
    switchTab('duplicates');
    renderAll();
    showToast('已加载 3 个示例群数据，可直接查看多群查重效果', 'success');
  }

  // Batch Kick Modal & Execution
  function collectKickTargetsByGroup() {
    const byGroup = new Map();
    for (const key of state.kickSelections) {
      const [gc, uin] = key.split('::');
      const cache = state.membersByGroup.get(gc);
      if (!cache) continue;
      const member = cache.mems.find((m) => m.uin === uin);
      if (!member) continue;
      const perm = getKickPermission(gc, member.role);
      if (!perm.allowed) continue;

      if (!byGroup.has(gc)) {
        byGroup.set(gc, { gc, gn: cache.gn, members: [] });
      }
      byGroup.get(gc).members.push(member);
    }
    return [...byGroup.values()];
  }

  function openKickModal() {
    const groups = collectKickTargetsByGroup();
    const totalCount = groups.reduce((acc, g) => acc + g.members.length, 0);
    if (!totalCount) {
      showToast('请先勾选至少一名可移除的成员', 'error');
      return;
    }
    if (!state.isDemoMode && !els.cookieInput.value.trim()) {
      showToast('请先登录或填入 Cookie 再执行踢出操作', 'error');
      return;
    }

    els.kickDemoBanner.classList.toggle('hidden', !state.isDemoMode);
    els.kickSummaryText.textContent = `即将从 ${groups.length} 个群中移除共 ${totalCount} 人次，请仔细核对以下名单：`;
    els.chkKickRejectFuture.checked = false;
    els.kickProgressText.classList.add('hidden');
    els.btnConfirmKick.disabled = false;
    els.btnConfirmKick.textContent = `确认踢出 (${totalCount})`;

    els.kickPreviewList.innerHTML = groups
      .map(
        (g) => `
          <div class="kick-group-block">
            <div class="kick-group-title">
              <span>${escapeHtml(g.gn)} <span class="muted-text mono">(${escapeHtml(g.gc)})</span></span>
              <span class="muted-text">${g.members.length} 人</span>
            </div>
            <div class="kick-member-chips">
              ${g.members
                .map(
                  (m) =>
                    `<span class="kick-chip">${escapeHtml(m.card || m.nick || '(无名)')} <span class="mono">(${escapeHtml(m.uin)})</span></span>`
                )
                .join('')}
            </div>
          </div>`
      )
      .join('');

    els.kickModal.classList.remove('hidden');
  }

  function closeKickModal() {
    if (state.isKicking) return;
    els.kickModal.classList.add('hidden');
  }

  async function executeBatchKick() {
    const groups = collectKickTargetsByGroup();
    const totalCount = groups.reduce((acc, g) => acc + g.members.length, 0);
    if (!totalCount) return;

    const flag = els.chkKickRejectFuture.checked ? 1 : 0;
    const cookie = els.cookieInput.value.trim();

    state.isKicking = true;
    els.btnConfirmKick.disabled = true;
    els.btnCancelKick.disabled = true;
    els.btnConfirmKick.textContent = '正在执行...';
    els.kickProgressText.classList.remove('hidden');
    updateKickButtons();

    let successCount = 0;
    let failCount = 0;

    try {
      for (const g of groups) {
        const uins = g.members.map((m) => m.uin);
        // 每批最多 20 人，避免触发频控
        for (let i = 0; i < uins.length; i += 20) {
          const batch = uins.slice(i, i + 20);
          els.kickProgressText.textContent = `正在处理「${g.gn}」(${Math.min(i + batch.length, uins.length)}/${uins.length})...`;

          if (state.isDemoMode) {
            await sleep(220);
            removeMembersFromCache(g.gc, batch);
            successCount += batch.length;
          } else {
            try {
              const resp = await fetch('/api/kick', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ cookie, gc: g.gc, uins: batch, flag }),
              });
              const data = await resp.json();
              if (!data.ok) {
                throw new Error(data.error || '移除失败');
              }
              removeMembersFromCache(g.gc, batch);
              successCount += batch.length;
            } catch (err) {
              failCount += batch.length;
              showToast(`群「${g.gn}」部分成员踢出失败：${err.message}`, 'error');
            }
            await sleep(450);
          }
        }
      }

      if (failCount === 0) {
        showToast(
          state.isDemoMode
            ? `[示例演示] 已模拟踢出 ${successCount} 人次`
            : `成功踢出 ${successCount} 人次，已自动更新查重列表`,
          'success'
        );
      } else {
        showToast(`踢出完成：成功 ${successCount} 人次，失败 ${failCount} 人次`, 'error');
      }
    } finally {
      state.isKicking = false;
      els.btnCancelKick.disabled = false;
      els.kickModal.classList.add('hidden');
      renderAll();
    }
  }

  function removeMembersFromCache(gc, kickedUins) {
    const kickedSet = new Set(kickedUins);
    const cache = state.membersByGroup.get(gc);
    if (cache) {
      cache.mems = cache.mems.filter((m) => !kickedSet.has(m.uin));
      cache.count = cache.mems.length;
    }
    for (const uin of kickedUins) {
      state.kickSelections.delete(kickKey(gc, uin));
    }
  }

  // QQ QR Login
  let qrPollTimer = null;
  let qrSessionId = null;

  function stopQrPolling() {
    if (qrPollTimer) {
      clearTimeout(qrPollTimer);
      qrPollTimer = null;
    }
    qrSessionId = null;
  }

  function openQrLoginModal() {
    els.qrModal.classList.remove('hidden');
    startQrLoginSession();
  }

  function closeQrLoginModal() {
    stopQrPolling();
    els.qrModal.classList.add('hidden');
  }

  async function startQrLoginSession() {
    stopQrPolling();
    els.qrImage.classList.add('hidden');
    els.qrMask.classList.add('hidden');
    els.qrLoading.classList.remove('hidden');
    els.qrLoading.textContent = '正在获取二维码...';
    els.qrStatusText.className = 'qr-status';
    els.qrStatusText.textContent = '正在连接 QQ 登录服务...';

    try {
      const resp = await fetch('/api/qr/create', { method: 'POST' });
      const data = await resp.json();
      if (!data.ok || !data.sessionId) {
        throw new Error(data.error || '获取二维码失败');
      }
      qrSessionId = data.sessionId;
      els.qrImage.src = data.qrImage;
      els.qrLoading.classList.add('hidden');
      els.qrImage.classList.remove('hidden');
      els.qrStatusText.textContent = '请使用手机 QQ 扫描二维码';
      pollQrStatus(data.sessionId);
    } catch (err) {
      els.qrLoading.classList.add('hidden');
      els.qrMaskText.textContent = '获取二维码失败';
      els.qrMask.classList.remove('hidden');
      els.qrStatusText.className = 'qr-status qr-err';
      els.qrStatusText.textContent = err.message || '获取二维码失败';
    }
  }

  async function pollQrStatus(sid) {
    if (sid !== qrSessionId || els.qrModal.classList.contains('hidden')) return;
    try {
      const resp = await fetch(`/api/qr/status?sessionId=${encodeURIComponent(sid)}`);
      const data = await resp.json();
      if (sid !== qrSessionId) return;

      if (!data.ok) {
        els.qrStatusText.className = 'qr-status qr-err';
        els.qrStatusText.textContent = data.error || '查询登录状态失败';
        els.qrMaskText.textContent = '登录出错，请重试';
        els.qrMask.classList.remove('hidden');
        stopQrPolling();
        return;
      }

      if (data.status === 'waiting') {
        els.qrStatusText.className = 'qr-status';
        els.qrStatusText.textContent = '请使用手机 QQ 扫描二维码';
        qrPollTimer = setTimeout(() => pollQrStatus(sid), 1500);
      } else if (data.status === 'scanned') {
        els.qrStatusText.className = 'qr-status qr-ok';
        els.qrStatusText.textContent = '已扫码！请在手机 QQ 上点击确认登录';
        qrPollTimer = setTimeout(() => pollQrStatus(sid), 1200);
      } else if (data.status === 'expired') {
        els.qrStatusText.className = 'qr-status qr-err';
        els.qrStatusText.textContent = '二维码已失效，请点击刷新';
        els.qrMaskText.textContent = '二维码已失效';
        els.qrMask.classList.remove('hidden');
        stopQrPolling();
      } else if (data.status === 'success') {
        stopQrPolling();
        els.qrStatusText.className = 'qr-status qr-ok';
        els.qrStatusText.textContent = `登录成功${data.nickname ? `（${data.nickname}）` : ''}，正在拉取群列表...`;
        els.cookieInput.value = data.cookie || '';
        if (els.chkSaveCookie.checked && data.cookie) {
          localStorage.setItem(STORAGE_KEY_COOKIE, data.cookie);
        }
        showToast(`QQ 扫码登录成功${data.nickname ? `：${data.nickname}` : ''}`, 'success');
        setTimeout(() => {
          closeQrLoginModal();
          fetchGroupList();
        }, 500);
      } else {
        els.qrStatusText.className = 'qr-status qr-err';
        els.qrStatusText.textContent = data.message || '登录中断，请刷新重试';
        els.qrMaskText.textContent = '请刷新二维码重试';
        els.qrMask.classList.remove('hidden');
        stopQrPolling();
      }
    } catch {
      if (sid === qrSessionId) {
        qrPollTimer = setTimeout(() => pollQrStatus(sid), 2000);
      }
    }
  }

  async function shutdownServer() {
    if (!window.confirm('确定要关闭本地后台服务吗？\n关闭后可直接关掉此网页；下次使用时双击「启动.bat」即可。')) {
      return;
    }
    els.btnShutdown.disabled = true;
    els.btnShutdown.textContent = '正在关闭...';
    try {
      await fetch('/api/shutdown', { method: 'POST' });
    } catch {
      // 服务进程退出可能提前断开连接，属正常现象
    }
    const overlay = document.createElement('div');
    overlay.className = 'shutdown-overlay';
    overlay.innerHTML = `
      <div class="shutdown-box">
        <h2>本地服务已关闭</h2>
        <p>后台进程已安全退出（零占用），现在可以直接关闭此浏览器标签页。<br/>下次使用时双击项目目录中的「启动.bat」即可。</p>
      </div>`;
    document.body.appendChild(overlay);
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.view-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    els.panelDuplicates.classList.toggle('hidden', tabName !== 'duplicates');
    els.panelMembers.classList.toggle('hidden', tabName !== 'members');
  }

  // Event bindings
  function bindEvents() {
    // Load saved cookie if present
    const saved = localStorage.getItem(STORAGE_KEY_COOKIE);
    if (saved) {
      els.cookieInput.value = saved;
      els.chkSaveCookie.checked = true;
    }

    els.chkSaveCookie.addEventListener('change', () => {
      if (els.chkSaveCookie.checked) {
        if (els.cookieInput.value.trim()) {
          localStorage.setItem(STORAGE_KEY_COOKIE, els.cookieInput.value.trim());
        }
      } else {
        localStorage.removeItem(STORAGE_KEY_COOKIE);
      }
    });

    els.cookieInput.addEventListener('input', () => {
      if (els.chkSaveCookie.checked) {
        localStorage.setItem(STORAGE_KEY_COOKIE, els.cookieInput.value.trim());
      }
    });

    els.btnToggleCookie.addEventListener('click', () => {
      const isPwd = els.cookieInput.type === 'password';
      els.cookieInput.type = isPwd ? 'text' : 'password';
      els.btnToggleCookie.textContent = isPwd ? '隐藏' : '显示';
    });

    els.btnClearCookie.addEventListener('click', () => {
      els.cookieInput.value = '';
      localStorage.removeItem(STORAGE_KEY_COOKIE);
      showToast('已清空 Cookie');
    });

    els.btnToggleGuide.addEventListener('click', () => {
      els.cookieGuide.classList.toggle('hidden');
    });

    els.copySnippet.addEventListener('click', () => copyText('copy(document.cookie)', '已复制命令'));
    els.btnCopySnippet.addEventListener('click', () => copyText('copy(document.cookie)', '已复制命令'));

    els.btnFetchGroups.addEventListener('click', fetchGroupList);
    els.btnQrLogin.addEventListener('click', openQrLoginModal);
    els.btnCloseQrModal.addEventListener('click', closeQrLoginModal);
    els.btnRefreshQr.addEventListener('click', startQrLoginSession);
    els.qrModal.addEventListener('click', (e) => {
      if (e.target === els.qrModal) closeQrLoginModal();
    });
    els.btnDemo.addEventListener('click', loadDemoData);
    els.btnExportJson.addEventListener('click', exportJsonSnapshot);
    els.inputImportJson.addEventListener('change', (e) => importJsonSnapshot(e.target.files[0]));
    els.btnShutdown.addEventListener('click', shutdownServer);

    // Category tabs
    els.categoryTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.cat-tab');
      if (!btn) return;
      state.activeCategory = btn.dataset.cat;
      els.categoryTabs.querySelectorAll('.cat-tab').forEach((b) => b.classList.toggle('active', b === btn));
      renderGroupList();
    });

    els.groupSearchInput.addEventListener('input', () => {
      state.groupSearch = els.groupSearchInput.value;
      renderGroupList();
    });

    els.btnSelectVisible.addEventListener('click', () => {
      for (const g of getVisibleGroups()) state.selectedGcs.add(g.gc);
      renderAll();
    });

    els.btnClearSelection.addEventListener('click', () => {
      state.selectedGcs.clear();
      renderAll();
    });

    els.btnSelectFetched.addEventListener('click', () => {
      state.selectedGcs = new Set(state.membersByGroup.keys());
      renderAll();
    });

    els.groupList.addEventListener('change', (e) => {
      const cb = e.target.closest('[data-toggle-gc]');
      if (!cb) return;
      const gc = cb.getAttribute('data-toggle-gc');
      if (cb.checked) state.selectedGcs.add(gc);
      else state.selectedGcs.delete(gc);
      state.dupPage = 1;
      state.memPage = 1;
      renderAll();
    });

    els.btnFetchMembers.addEventListener('click', fetchSelectedGroupsMembers);
    els.btnStopFetch.addEventListener('click', () => {
      state.abortFetch = true;
      showToast('正在停止拉取...');
    });

    // View tabs
    document.querySelectorAll('.view-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    els.statDupCard.addEventListener('click', () => switchTab('duplicates'));

    // Duplicate filters
    els.dupSearchInput.addEventListener('input', () => {
      state.dupSearch = els.dupSearchInput.value;
      state.dupPage = 1;
      renderDuplicatesTab(computeAnalysis());
    });
    els.dupMinGroupsSelect.addEventListener('change', () => {
      state.dupMinGroups = Number(els.dupMinGroupsSelect.value) || 2;
      state.dupPage = 1;
      renderDuplicatesTab(computeAnalysis());
    });
    els.dupSortSelect.addEventListener('change', () => {
      state.dupSort = els.dupSortSelect.value;
      state.dupPage = 1;
      renderDuplicatesTab(computeAnalysis());
    });
    els.chkExcludeManagers.addEventListener('change', () => {
      state.excludeManagers = els.chkExcludeManagers.checked;
      state.dupPage = 1;
      renderDuplicatesTab(computeAnalysis());
    });
    els.chkExcludeBot.addEventListener('change', () => {
      state.excludeBot = els.chkExcludeBot.checked;
      state.dupPage = 1;
      renderDuplicatesTab(computeAnalysis());
    });
    els.btnDupSelectAllKickable.addEventListener('click', () => {
      const analysis = computeAnalysis();
      const filtered = getFilteredDuplicates(analysis);
      let added = 0;
      for (const entry of filtered) {
        for (const r of entry.records) {
          if (getKickPermission(r.gc, r.role).allowed) {
            state.kickSelections.add(kickKey(r.gc, r.uin));
            added++;
          }
        }
      }
      if (!added) {
        showToast('当前列表中没有可踢出的成员（仅可踢你创建/管理的群内低权限成员）');
      }
      renderAll();
    });
    els.btnDupClearKick.addEventListener('click', () => {
      state.kickSelections.clear();
      renderAll();
    });
    els.btnDupKickSelected.addEventListener('click', openKickModal);
    els.btnExportDupCsv.addEventListener('click', exportDuplicatesCsv);

    // Member filters
    els.memSearchInput.addEventListener('input', () => {
      state.memSearch = els.memSearchInput.value;
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.memGroupFilter.addEventListener('change', () => {
      state.memGroupFilter = els.memGroupFilter.value;
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.memRoleFilter.addEventListener('change', () => {
      state.memRoleFilter = els.memRoleFilter.value;
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.memSortSelect.addEventListener('change', () => {
      state.memSort = els.memSortSelect.value;
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.chkOnlyDupMembers.addEventListener('change', () => {
      state.onlyDupMembers = els.chkOnlyDupMembers.checked;
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.chkMemSelectPage.addEventListener('change', () => {
      const analysis = computeAnalysis();
      const filtered = getFilteredMembers(analysis);
      const start = (state.memPage - 1) * UI_PAGE_SIZE;
      const pageItems = filtered.slice(start, start + UI_PAGE_SIZE);
      for (const r of pageItems) {
        if (!getKickPermission(r.gc, r.role).allowed) continue;
        const key = kickKey(r.gc, r.uin);
        if (els.chkMemSelectPage.checked) state.kickSelections.add(key);
        else state.kickSelections.delete(key);
      }
      renderAll();
    });
    els.btnMemClearKick.addEventListener('click', () => {
      state.kickSelections.clear();
      renderAll();
    });
    els.btnMemKickSelected.addEventListener('click', openKickModal);
    els.btnExportAllCsv.addEventListener('click', exportAllMembersCsv);

    // Inactive days quick-select events
    els.memInactiveDaysInput.addEventListener('input', () => {
      const val = Math.max(1, Math.floor(Number(els.memInactiveDaysInput.value) || 1));
      state.inactiveDays = val;
      syncPresetDayChips();
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.presetDaysWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('.preset-chip');
      if (!btn) return;
      const val = Number(btn.dataset.days) || 30;
      state.inactiveDays = val;
      els.memInactiveDaysInput.value = String(val);
      syncPresetDayChips();
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.chkIncludeNeverSpoke.addEventListener('change', () => {
      state.includeNeverSpoke = els.chkIncludeNeverSpoke.checked;
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.chkInactiveExcludeMgr.addEventListener('change', () => {
      state.inactiveExcludeMgr = els.chkInactiveExcludeMgr.checked;
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.chkMemFilterInactive.addEventListener('change', () => {
      state.memFilterInactive = els.chkMemFilterInactive.checked;
      state.memPage = 1;
      renderMembersTab(computeAnalysis());
    });
    els.btnMemSelectInactive.addEventListener('click', () => {
      const analysis = computeAnalysis();
      const baseList = getFilteredMembers(analysis, true);
      const matched = baseList.filter(
        (r) => isMemberInactiveMatch(r) && getKickPermission(r.gc, r.role).allowed
      );
      if (!matched.length) {
        showToast('当前筛选范围内没有符合条件的可踢出成员');
        return;
      }
      for (const r of matched) {
        state.kickSelections.add(kickKey(r.gc, r.uin));
      }
      renderAll();
      showToast(`已勾选 ${matched.length} 位 ≥${state.inactiveDays} 天未发言的成员，可点击红色按钮确认踢出`, 'success');
    });

    // Kick modal events
    els.btnCloseKickModal.addEventListener('click', closeKickModal);
    els.btnCancelKick.addEventListener('click', closeKickModal);
    els.btnConfirmKick.addEventListener('click', executeBatchKick);
    els.kickModal.addEventListener('click', (e) => {
      if (e.target === els.kickModal) closeKickModal();
    });

    // Delegated checkbox toggle for kick selection
    document.body.addEventListener('change', (e) => {
      const cb = e.target.closest('[data-kick-key]');
      if (!cb) return;
      const key = cb.getAttribute('data-kick-key');
      if (cb.checked) state.kickSelections.add(key);
      else state.kickSelections.delete(key);
      const tr = cb.closest('tr');
      if (tr) tr.classList.toggle('row-kick-selected', cb.checked);
      updateKickButtons();
    });

    // Delegated click for copy UIN & jump to duplicate
    document.body.addEventListener('click', (e) => {
      const copyEl = e.target.closest('[data-copy-uin]');
      if (copyEl) {
        copyText(copyEl.getAttribute('data-copy-uin'), '已复制 QQ 号');
        return;
      }
      const jumpEl = e.target.closest('[data-jump-uin]');
      if (jumpEl) {
        const uin = jumpEl.getAttribute('data-jump-uin');
        state.dupSearch = uin;
        els.dupSearchInput.value = uin;
        state.dupPage = 1;
        switchTab('duplicates');
        renderDuplicatesTab(computeAnalysis());
      }
    });
  }

  bindEvents();
  renderAll();
})();
