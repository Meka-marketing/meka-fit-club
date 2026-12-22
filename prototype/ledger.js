/* MEKA FIT CLUB · 账务引擎 V0.3（纯逻辑，不操作页面）
 * - 金额一律为非负整数 GC；所有操作都要传入 ctx = { now, by, role }
 * - 时区固定 Asia/Kuala_Lumpur（UTC+8，无夏令时）；周一 00:00 至周日结束为一个考勤周期
 * - 原型阶段数据保存在 localStorage；正式版必须迁移到服务端权限校验与数据库事务
 * - 扣罚金额、取整方式未确认时不会使用默认值：未设置则阻止正式扣款
 */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const KL = 8 * 3600000;                 // 马来西亚时间 UTC+8
  const NOTICE_TTL = 90 * DAY;            // 通知保留 90 天；不影响货币流水与结算报告
  const SCHEMA = 3;

  // ---------- 日期工具（全部以马来西亚日期计算） ----------
  const ymd = ms => new Date(ms + KL).toISOString().slice(0, 10);
  const addDays = (ds, n) => { const d = new Date(ds + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const isoDow = ds => { const w = new Date(ds + 'T00:00:00Z').getUTCDay(); return w === 0 ? 7 : w; }; // 1=周一 … 7=周日
  const weekOf = ds => addDays(ds, 1 - isoDow(ds));                 // 该日期所在周的周一
  const weekEnd = wk => addDays(wk, 6);
  const curWeek = now => weekOf(ymd(now));
  const monthOf = now => ymd(now).slice(0, 7);

  // ---------- 基础工具 ----------
  function err(msg) { const e = new Error(msg); e.userMessage = msg; throw e; }
  const isInt = v => Number.isInteger(v);
  const isNonNegInt = v => isInt(v) && v >= 0;
  function needOwner(c) { if (!c || c.role !== 'owner') err('仅 Owner 可以执行此操作'); }
  function needReason(r) { if (!r || !String(r).trim()) err('请填写原因'); }
  function nid(S, p) { return p + (++S.seq).toString(36).toUpperCase(); }

  function txPush(S, c, o) {
    const t = Object.assign({ id: nid(S, 'T'), at: c.now, by: c.by || 'system' }, o);
    S.txs.push(t); return t;
  }
  function audit(S, c, action, detail) {
    S.audit.push({ id: nid(S, 'A'), t: c.now, by: c.by || 'system', action, detail });
  }
  function addNotice(S, c, o) {
    if (o.key && S.notices.some(n => n.key === o.key && c.now - n.t < NOTICE_TTL)) return null;   // 去重
    const n = { id: nid(S, 'N'), t: c.now, cat: o.cat, title: o.title, body: o.body || '', to: o.to, key: o.key || null, link: o.link || null, readBy: {} };
    S.notices.push(n); return n;
  }

  // ---------- 状态创建与迁移 ----------
  function ensureWallet(S, name) {
    if (!S.wallets[name]) S.wallets[name] = { balance: 0, granted: false };
    return S.wallets[name];
  }
  function grantInitial(S, c, name, amount) {
    const w = ensureWallet(S, name);
    if (w.granted) return false;               // 初始金币只发放一次
    w.granted = true;
    const before = w.balance; w.balance += amount;
    txPush(S, c, { cur: 'gold', member: name, type: 'initial_grant', amount, before, after: w.balance, reason: '新成员初始金币' });
    return true;
  }

  // opts: { members: [{name, joinedDate, active}], now, startingBalance }
  function create(opts) {
    const c = { now: opts.now, by: 'system', role: 'owner' };
    const S = {
      v: SCHEMA, seq: 0, startWeek: curWeek(opts.now),
      members: {}, clubRules: { strengthTarget: 4, cardioTarget: 1, penaltyPerMiss: null, rounding: null },
      memberRules: {}, ruleHistory: [], wallets: {}, vault: { balance: 0 }, vaultGoal: null,
      txs: [], pending: [], pendingRefunds: [], leaves: [], settlements: {}, notices: [], audit: [], opKeys: {},
    };
    (opts.members || []).forEach(m => {
      S.members[m.name] = { name: m.name, joinedDate: m.joinedDate || null, active: m.active !== false };
      grantInitial(S, c, m.name, opts.startingBalance == null ? 400 : opts.startingBalance);
    });
    return S;
  }
  // 补齐旧版本缺少的字段；已存在的数据不会被覆盖或清空
  function migrate(S, opts) {
    if (!S || !S.v) return null;
    S.seq = S.seq || 0; S.txs = S.txs || []; S.pending = S.pending || []; S.pendingRefunds = S.pendingRefunds || [];
    S.leaves = S.leaves || []; S.settlements = S.settlements || {}; S.notices = S.notices || []; S.audit = S.audit || [];
    S.opKeys = S.opKeys || {}; S.memberRules = S.memberRules || {}; S.ruleHistory = S.ruleHistory || [];
    S.wallets = S.wallets || {}; S.members = S.members || {}; S.vault = S.vault || { balance: 0 };
    S.clubRules = Object.assign({ strengthTarget: 4, cardioTarget: 1, penaltyPerMiss: null, rounding: null }, S.clubRules || {});
    return S;
  }

  // ---------- 规则 ----------
  function memberRule(S, name) { return S.memberRules[name] || {}; }
  function effTargets(S, name) {
    const r = memberRule(S, name);
    return { s: r.strengthTarget != null ? r.strengthTarget : S.clubRules.strengthTarget,
             c: r.cardioTarget != null ? r.cardioTarget : S.clubRules.cardioTarget };
  }
  function penaltyFor(S, name) {
    const r = memberRule(S, name);
    return r.penaltyPerMiss != null ? r.penaltyPerMiss : S.clubRules.penaltyPerMiss;   // null = 未设置
  }
  // scope: 'club' 或成员名；value 为 null 表示成员专属规则回到俱乐部默认
  function setRule(S, c, scope, field, value) {
    needOwner(c);
    const CLUB_FIELDS = ['strengthTarget', 'cardioTarget', 'penaltyPerMiss', 'rounding'];
    const MEM_FIELDS = ['strengthTarget', 'cardioTarget', 'penaltyPerMiss'];
    if (scope === 'club') { if (!CLUB_FIELDS.includes(field)) err('未知规则项'); }
    else { if (!S.members[scope]) err('成员不存在'); if (!MEM_FIELDS.includes(field)) err('未知规则项'); }
    const target = scope === 'club' ? S.clubRules : (S.memberRules[scope] = S.memberRules[scope] || {});
    if (field === 'strengthTarget' || field === 'cardioTarget') {
      if (value !== null && !(isNonNegInt(value) && value <= 7)) err('训练次数必须为 0–7 的整数');
    }
    if (field === 'penaltyPerMiss' && value !== null && !isNonNegInt(value)) err('扣罚金额必须为非负整数');
    if (field === 'rounding' && value !== null && !['floor', 'ceil', 'round'].includes(value)) err('取整方式无效');
    const from = target[field] === undefined ? null : target[field];
    if (from === value) err('没有需要保存的变更');
    target[field] = value;
    // 每周力量 + 有氧不能超过 7 天（每天最多一次有效训练）
    const eff = scope === 'club' ? { s: S.clubRules.strengthTarget, c: S.clubRules.cardioTarget } : effTargets(S, scope);
    if (eff.s + eff.c > 7) { target[field] = from; err('力量与有氧合计不能超过每周 7 天'); }
    S.ruleHistory.push({ id: nid(S, 'R'), t: c.now, by: c.by, scope, field, from, to: value, effect: '即时生效（未结算周按最新规则计算）' });
    audit(S, c, '规则修改', `${scope === 'club' ? '俱乐部' : scope} · ${field}：${from} → ${value}`);
    return { from, to: value };
  }

  // ---------- 周目标（含中途加入的按剩余天数调整） ----------
  function weekTargets(S, name, wk) {
    const base = effTargets(S, name);
    const m = S.members[name];
    if (!m || !m.active) return { s: 0, c: 0, participating: false, partial: false, unconfirmed: false, days: 0 };
    const jd = m.joinedDate;
    if (!jd || jd <= wk) return { s: base.s, c: base.c, participating: true, partial: false, unconfirmed: false, days: 7 };
    if (jd > weekEnd(wk)) return { s: 0, c: 0, participating: false, partial: false, unconfirmed: false, days: 0 };
    const days = 8 - isoDow(jd);                  // 加入当天至周日
    const rounding = S.clubRules.rounding;
    if (!rounding) return { s: base.s, c: base.c, participating: true, partial: true, unconfirmed: true, days };  // 取整规则未确认
    const f = x => rounding === 'floor' ? Math.floor(x) : rounding === 'ceil' ? Math.ceil(x) : Math.round(x);
    let s = f(base.s * days / 7), k = f(base.c * days / 7);
    while (s + k > days) { if (k > 0) k--; else s--; }      // 合计不超过剩余天数
    return { s, c: k, participating: true, partial: true, unconfirmed: false, days };
  }

  // ---------- 考勤计算 ----------
  const weekRecords = (records, name, wk, type) => records.filter(r => r.member === name && r.status === 'valid' && r.type === type && r.date >= wk && r.date <= weekEnd(wk)).length;
  const exemptOf = (S, name, wk, type) => S.leaves.filter(l => l.active && l.member === name && l.week === wk && l.type === type).reduce((a, l) => a + l.count, 0);

  // 有效缺席 = max(0, 力量目标 - 实际完成 - 已批准豁免)；超额训练不结转
  function evaluate(S, name, wk, records) {
    const t = weekTargets(S, name, wk);
    const actS = weekRecords(records, name, wk, 'strength');
    const actC = weekRecords(records, name, wk, 'cardio');
    const exS = exemptOf(S, name, wk, 'strength');
    const exC = exemptOf(S, name, wk, 'cardio');
    const effS = Math.max(0, t.s - exS), effC = Math.max(0, t.c - exC);
    const absences = Math.max(0, t.s - actS - exS);
    const perMiss = penaltyFor(S, name);
    const owed = perMiss === null ? null : absences * perMiss;
    const den = effS + effC, num = Math.min(actS, effS) + Math.min(actC, effC);
    return {
      member: name, week: wk, participating: t.participating, partial: t.partial, unconfirmed: t.unconfirmed,
      targetS: t.s, targetC: t.c, exS, exC, actS, actC,
      attendance: effS > 0 ? Math.min(actS, effS) / effS : null,    // 考勤达标率（仅力量）
      task: den > 0 ? num / den : null,                              // 每周任务完成率（力量 + 有氧，超额不计）
      absences, metAttendance: absences === 0, perMiss, owed,
      cardioMissed: Math.max(0, effC - actC),                        // 有氧未完成：不扣罚
      stillNeedS: Math.max(0, t.s - exS - actS),
    };
  }

  // ---------- 钱包 / Vault 基础操作 ----------
  function pendingOf(S, name) { return S.pending.filter(p => p.member === name).reduce((a, p) => a + p.remaining, 0); }
  function refundedSoFar(S, txId) {
    const paid = S.txs.filter(t => t.type === 'refund_in' && t.ref === txId).reduce((a, t) => a + t.amount, 0);
    const unpaid = S.pendingRefunds.filter(r => r.ref === txId).reduce((a, r) => a + r.remaining, 0);
    return paid + unpaid;
  }
  function vaultIn(S, c, amount, o) {
    if (amount <= 0) return;
    const before = S.vault.balance; S.vault.balance += amount;
    txPush(S, c, { cur: 'vault', member: o.member || null, type: o.type, amount, before, after: S.vault.balance, reason: o.reason || '', ref: o.ref || null });
    drainRefunds(S, c);      // Vault 有新收入后，先处理待退款
  }
  function drainRefunds(S, c) {
    for (const pr of S.pendingRefunds) {
      if (pr.remaining <= 0 || S.vault.balance <= 0) continue;
      const pay = Math.min(pr.remaining, S.vault.balance);
      const vb = S.vault.balance; S.vault.balance -= pay;
      txPush(S, c, { cur: 'vault', member: pr.member, type: 'refund_out', amount: -pay, before: vb, after: S.vault.balance, reason: '待退款补发', ref: pr.ref });
      const w = ensureWallet(S, pr.member); const wb = w.balance; w.balance += pay;
      txPush(S, c, { cur: 'gold', member: pr.member, type: 'refund_in', amount: pay, before: wb, after: w.balance, reason: '错误扣罚退款（待退款补发）', ref: pr.ref });
      pr.remaining -= pay;
      if (pr.remaining === 0) pr.doneAt = c.now;
    }
  }
  // 扣罚：先扣个人余额（不得为负），剩余记为待补扣款；实际扣除的部分进入 Vault
  function chargePenalty(S, c, name, owed, ref, reason) {
    const w = ensureWallet(S, name);
    const take = Math.min(w.balance, owed), rest = owed - take;
    let t1 = null;
    if (take > 0) {
      const before = w.balance; w.balance -= take;
      t1 = txPush(S, c, { cur: 'gold', member: name, type: 'penalty', amount: -take, before, after: w.balance, reason, ref });
      vaultIn(S, c, take, { member: name, type: 'penalty_in', ref: t1.id, reason: `${name} 扣罚入账` });
    }
    if (rest > 0) {
      S.pending.push({ id: nid(S, 'P'), member: name, amount: rest, remaining: rest, ref, createdAt: c.now });
      txPush(S, c, { cur: 'gold', member: name, type: 'pending_create', amount: 0, before: w.balance, after: w.balance, reason: `待补扣款 ${rest} GC（余额不足）`, ref, detail: { pending: rest } });
      addNotice(S, c, { cat: 'currency', title: '待补扣款已登记', body: `${name} 有 ${rest} GC 待补扣款`, to: 'OWNER', key: `pend|${ref}` });
    }
    return { deducted: take, pending: rest, tx: t1 };
  }
  // 退款：优先从 Vault 退回；Vault 不足的部分登记待退款，不凭空生成储币
  function refundAmount(S, c, name, amount, ref, reason) {
    const vpay = Math.min(amount, S.vault.balance), rest = amount - vpay;
    if (vpay > 0) {
      const vb = S.vault.balance; S.vault.balance -= vpay;
      const tv = txPush(S, c, { cur: 'vault', member: name, type: 'refund_out', amount: -vpay, before: vb, after: S.vault.balance, reason, ref });
      const w = ensureWallet(S, name); const wb = w.balance; w.balance += vpay;
      txPush(S, c, { cur: 'gold', member: name, type: 'refund_in', amount: vpay, before: wb, after: w.balance, reason, ref, link: tv.id });
    }
    if (rest > 0) {
      S.pendingRefunds.push({ id: nid(S, 'F'), member: name, amount: rest, remaining: rest, ref, createdAt: c.now });
      addNotice(S, c, { cat: 'currency', title: '待退款已登记', body: `Club Vault 余额不足，${name} 有 ${rest} GC 待退款`, to: 'OWNER', key: `pref|${ref}|${rest}` });
    }
    return { paid: vpay, pending: rest };
  }

  // ---------- Owner 钱包操作 ----------
  // 增加金币：若有待补扣款，先补扣（实际补扣进入 Vault），剩余进入个人余额
  function topUpPreview(S, name, amount) {
    const pendingTotal = pendingOf(S, name);
    const repay = Math.min(amount, pendingTotal);
    const bal = ensureWallet(S, name).balance;
    return { pendingTotal, repay, credited: amount, balanceAfter: bal + amount - repay, vaultAdd: repay };
  }
  function topUp(S, c, name, amount, reason) {
    needOwner(c); needReason(reason);
    if (!S.members[name]) err('成员不存在');
    if (!(isInt(amount) && amount > 0)) err('金额必须为正整数');
    const w = ensureWallet(S, name);
    const repay = Math.min(amount, pendingOf(S, name));
    const b0 = w.balance; w.balance += amount;
    const t1 = txPush(S, c, { cur: 'gold', member: name, type: 'topup', amount, before: b0, after: w.balance, reason });
    let repaid = 0;
    if (repay > 0) {
      let left = repay;
      const b1 = w.balance; w.balance -= repay;
      const t2 = txPush(S, c, { cur: 'gold', member: name, type: 'pending_repay', amount: -repay, before: b1, after: w.balance, reason: '优先处理历史待补扣款', ref: t1.id });
      for (const p of S.pending) {
        if (left <= 0) break;
        if (p.member !== name || p.remaining <= 0) continue;
        const x = Math.min(p.remaining, left); p.remaining -= x; left -= x; repaid += x;
      }
      vaultIn(S, c, repay, { member: name, type: 'pending_in', ref: t2.id, reason: `${name} 待补扣款入账` });
    }
    audit(S, c, '增加金币', `${name} +${amount} GC（补扣 ${repaid}）· ${reason}`);
    return { credited: amount, repaid, balance: w.balance };
  }
  // 普通扣除：不是考勤罚款，不进入 Vault；不得扣成负数
  function adjustDeduct(S, c, name, amount, reason) {
    needOwner(c); needReason(reason);
    if (!(isInt(amount) && amount > 0)) err('金额必须为正整数');
    const w = ensureWallet(S, name);
    if (amount > w.balance) err(`余额不足：当前余额 ${w.balance} GC，不能扣除 ${amount} GC`);
    const b0 = w.balance; w.balance -= amount;
    txPush(S, c, { cur: 'gold', member: name, type: 'adjust_deduct', amount: -amount, before: b0, after: w.balance, reason });
    audit(S, c, '扣除金币', `${name} -${amount} GC · ${reason}`);
    return { balance: w.balance };
  }

  // ---------- 结算 ----------
  // 自动补生成「上一个已结束周」的结算清单（原型阶段在启动或进入页面时调用）
  function ensureBatches(S, c) {
    const last = addDays(curWeek(c.now), -7);
    const made = [];
    for (let wk = S.startWeek; wk <= last; wk = addDays(wk, 7)) {
      if (S.settlements[wk]) continue;
      S.settlements[wk] = { week: wk, createdAt: c.now, items: {}, corrections: [] };
      made.push(wk);
      addNotice(S, c, { cat: 'currency', title: `${wk} 周结算待确认`, body: '请在 货币管理 → 每周结算 中检查并确认', to: 'OWNER', key: `ready|${wk}` });
    }
    return made;
  }
  // 每天最多提醒一次，直到该周全部成员完成结算
  function remindUnsettled(S, c) {
    const day = ymd(c.now); const out = [];
    for (const wk of Object.keys(S.settlements)) {
      const v = batchView(S, wk, c.records || []);
      if (v.status === 'settled') continue;
      if (addNotice(S, c, { cat: 'currency', title: `${wk} 周尚有未结算成员`, body: '请完成本周结算', to: 'OWNER', key: `remind|${wk}|${day}` })) out.push(wk);
    }
    return out;
  }

  // 可结算：有训练或请假记录、取整已确认、已设置扣罚金额
  const isSettleable = ev => ev.participating && !ev.unconfirmed && ev.owed != null && (ev.actS + ev.actC + ev.exS + ev.exC) > 0;
  function batchView(S, wk, records) {
    const b = S.settlements[wk];
    const rows = Object.keys(S.members).map(name => {
      const ev = evaluate(S, name, wk, records);
      const it = b ? b.items[name] : null;
      const settled = !!(it && it.status === 'settled');
      const bal = ensureWallet(S, name).balance;
      const canTake = ev.owed == null ? 0 : Math.min(bal, ev.owed);
      return { ev, item: it || null, settled, deductable: canTake, pendingAfter: ev.owed == null ? null : ev.owed - canTake };
    }).filter(r => r.ev.participating);
    const settledN = rows.filter(r => r.settled).length;
    const status = rows.length === 0 || settledN === rows.length ? 'settled' : settledN > 0 ? 'partial' : 'pending';
    // 汇总只统计「可以结算」的成员；无训练记录、未确认取整或未设置扣罚的成员单独列出
    const ok = rows.filter(r => isSettleable(r.ev));
    const sum = f => ok.reduce((a, r) => a + (f(r) || 0), 0);
    return {
      week: wk, status, rows,
      totals: {
        participants: rows.length,
        blockedCount: rows.length - ok.length,
        metCount: ok.filter(r => r.ev.metAttendance).length,
        needPenaltyCount: ok.filter(r => r.ev.absences > 0).length,
        owed: sum(r => r.ev.owed), deductable: sum(r => r.deductable), pendingAfter: sum(r => r.pendingAfter),
        vaultExpected: sum(r => r.deductable),
      },
    };
  }

  function settleMember(S, c, wk, name, records, opts) {
    needOwner(c);
    const b = S.settlements[wk]; if (!b) err('该周结算清单不存在');
    const it0 = b.items[name];
    if (it0 && it0.status === 'settled') err(`${name} 本周已结算，不能重复结算`);
    const ev = evaluate(S, name, wk, records);
    if (!ev.participating) err(`${name} 本周不参加考勤`);
    if (ev.unconfirmed) err('新成员中途加入的取整规则尚未确认，暂不能结算');
    if (ev.owed == null) err('尚未设置扣罚金额，不能执行扣款');
    if (!isSettleable(ev)) err('本周没有训练或请假记录，请先核对记录后再结算');
    if (opts && opts.openSession && opts.openSession.member === name && opts.openSession.week === wk) err('该成员的跨午夜训练仍在进行，请先完成或处理后再结算');
    const ref = `${wk}|${name}`;
    const r = ev.owed > 0 ? chargePenalty(S, c, name, ev.owed, ref, '每周考勤扣罚') : { deducted: 0, pending: 0 };
    const item = { status: 'settled', ref, owed: ev.owed, currentOwed: ev.owed, deducted: r.deducted, pending: r.pending, snapshot: ev, settledAt: c.now, by: c.by, corrections: [] };
    b.items[name] = item;
    audit(S, c, '结算', `${wk} · ${name} 应扣 ${ev.owed} GC，实扣 ${r.deducted}，待补 ${r.pending}`);
    addNotice(S, c, { cat: 'currency', title: `${wk} 周结算报告`, body: `应扣 ${ev.owed} GC · 实扣 ${r.deducted} GC · 待补扣款 ${r.pending} GC`, to: name, key: `report|${wk}|${name}` });
    return item;
  }
  // 一键结算：跳过已结算成员；单人失败不影响其他人
  function settleAll(S, c, wk, records, opts) {
    needOwner(c);
    const out = { done: [], skipped: [], failed: [] };
    Object.keys(S.members).forEach(name => {
      const b = S.settlements[wk];
      if (!b) err('该周结算清单不存在');
      if (b.items[name] && b.items[name].status === 'settled') { out.skipped.push(name); return; }
      if (!evaluate(S, name, wk, records).participating) return;
      try { settleMember(S, c, wk, name, records, opts); out.done.push(name); }
      catch (e) { out.failed.push({ name, reason: e.userMessage || e.message }); }
    });
    return out;
  }
  // 结算后发现错误：计算差额并生成补扣或退款流水，保留原结算记录
  function correctSettlement(S, c, wk, name, records, reason) {
    needOwner(c); needReason(reason);
    const b = S.settlements[wk]; const it = b && b.items[name];
    if (!it || it.status !== 'settled') err('该成员尚未结算，直接修改训练或请假记录即可');
    const ev = evaluate(S, name, wk, records);
    if (ev.owed == null) err('尚未设置扣罚金额');
    const prev = it.currentOwed;
    const diff = ev.owed - prev;
    if (diff === 0) return { diff: 0 };
    const ref = `${wk}|${name}|corr${it.corrections.length + 1}`;
    let res;
    if (diff > 0) res = chargePenalty(S, c, name, diff, ref, '结算纠正补扣');
    else {
      let need = -diff;
      S.pending.filter(p => p.member === name && p.ref === `${wk}|${name}` && p.remaining > 0).forEach(p => {
        const x = Math.min(p.remaining, need); p.remaining -= x; need -= x;
        if (x > 0) txPush(S, c, { cur: 'gold', member: name, type: 'pending_cancel', amount: 0, before: 0, after: 0, reason: '结算纠正取消待补扣款', ref, detail: { cancelled: x } });
      });
      res = need > 0 ? refundAmount(S, c, name, need, ref, '结算纠正退款') : { paid: 0, pending: 0 };
    }
    it.corrections.push({ t: c.now, by: c.by, reason, before: prev, after: ev.owed, delta: diff, ref });
    it.currentOwed = ev.owed;
    audit(S, c, '结算纠正', `${wk} · ${name} ${prev} → ${ev.owed} GC · ${reason}`);
    addNotice(S, c, { cat: 'currency', title: `${wk} 周结算已纠正`, body: `应扣由 ${prev} 调整为 ${ev.owed} GC`, to: name, key: `corr|${wk}|${name}|${it.corrections.length}` });
    return { diff, res };
  }

  // 纠正错误的考勤扣款：关联退款流水，不删除旧记录
  function refundPenaltyTx(S, c, txId, reason) {
    needOwner(c); needReason(reason);
    const o = S.txs.find(t => t.id === txId);
    if (!o || o.type !== 'penalty') err('只能纠正错误的考勤扣款');
    const refundable = -o.amount - refundedSoFar(S, o.id);
    if (refundable <= 0) err('该扣款已全部退回');
    let cancelled = 0;
    S.pending.filter(p => p.member === o.member && p.ref === o.ref && p.remaining > 0).forEach(p => { cancelled += p.remaining; p.remaining = 0; });
    const r = refundAmount(S, c, o.member, refundable, o.id, reason);
    audit(S, c, '扣款纠正', `${o.member} 退回 ${refundable} GC（原流水 ${o.id}）· ${reason}`);
    return { refunded: refundable, paid: r.paid, pendingRefund: r.pending, pendingCancelled: cancelled };
  }

  // ---------- Club Vault ----------
  function vaultSpend(S, c, amount, purpose, reason) {
    needOwner(c); needReason(reason);
    if (!(isInt(amount) && amount > 0)) err('金额必须为正整数');
    if (!purpose || !String(purpose).trim()) err('请填写支出用途');
    if (amount > S.vault.balance) err(`禁止超过当前可用储币：当前 ${S.vault.balance} GC`);
    const before = S.vault.balance; S.vault.balance -= amount;
    txPush(S, c, { cur: 'vault', member: null, type: 'spend', amount: -amount, before, after: S.vault.balance, reason: `${purpose} · ${reason}` });
    audit(S, c, 'Vault 支出', `${amount} GC · ${purpose} · ${reason}`);
    addNotice(S, c, { cat: 'currency', title: 'Club Vault 支出', body: `${purpose}：${amount} GC，支出后余额 ${S.vault.balance} GC`, to: 'ALL', key: `spend|${S.txs.length}` });
    return { balanceAfter: S.vault.balance };
  }
  function setVaultGoal(S, c, goal) {
    needOwner(c);
    if (!goal) { S.vaultGoal = null; audit(S, c, '储币目标', '关闭目标'); return null; }
    if (!goal.name || !String(goal.name).trim()) err('请填写目标名称');
    if (!(isInt(goal.target) && goal.target > 0)) err('目标金额必须为正整数');
    S.vaultGoal = { name: String(goal.name).trim(), target: goal.target, note: String(goal.note || '').trim(), updatedAt: c.now };
    audit(S, c, '储币目标', `${S.vaultGoal.name} · ${goal.target} GC`);
    return S.vaultGoal;
  }
  function vaultStats(S, now) {
    const vt = S.txs.filter(t => t.cur === 'vault');
    const m = monthOf(now);
    const inOf = arr => arr.filter(t => t.amount > 0).reduce((a, t) => a + t.amount, 0);
    const outOf = arr => arr.filter(t => t.amount < 0).reduce((a, t) => a + t.amount, 0);
    const mt = vt.filter(t => monthOf(t.at) === m);
    return {
      balance: S.vault.balance, income: inOf(vt), expense: -outOf(vt),
      monthIn: inOf(mt), monthOut: outOf(mt),
      goal: S.vaultGoal ? { name: S.vaultGoal.name, target: S.vaultGoal.target, note: S.vaultGoal.note, pct: Math.min(1, S.vault.balance / S.vaultGoal.target), reached: S.vault.balance >= S.vaultGoal.target } : null,
    };
  }

  // ---------- 请假（按次数豁免） ----------
  function createLeave(S, c, o, records) {
    if (o.key && S.opKeys[o.key]) return S.leaves.find(l => l.id === S.opKeys[o.key]);   // 防重复提交
    if (!['strength', 'cardio'].includes(o.type)) err('请选择训练类型');
    if (!(isInt(o.count) && o.count >= 1)) err('豁免次数必须为正整数');
    if (!S.members[o.member]) err('成员不存在');
    const b = S.settlements[o.week];
    if (b && b.items[o.member] && b.items[o.member].status === 'settled') err('该周已结算，成员不能自行修改；请 Owner 使用结算纠正');
    const t = weekTargets(S, o.member, o.week);
    if (!t.participating) err('该成员本周不参加考勤');
    const target = o.type === 'strength' ? t.s : t.c;
    const actual = weekRecords(records, o.member, o.week, o.type);
    const remaining = Math.max(0, target - actual - exemptOf(S, o.member, o.week, o.type));
    if (o.count > remaining) err(`超过可豁免次数：该类型最多还可请假 ${remaining} 次`);
    const leave = { id: nid(S, 'L'), member: o.member, week: o.week, type: o.type, count: o.count, reason: String(o.reason || '').trim(), createdAt: c.now, by: c.by, active: true };
    S.leaves.push(leave);
    if (o.key) S.opKeys[o.key] = leave.id;
    addNotice(S, c, { cat: 'training', title: `${o.member} 已请假`, body: `${o.type === 'strength' ? '力量' : '有氧'} ${o.count} 次${leave.reason ? ' · ' + leave.reason : ''}`, to: 'OWNER', key: `leave|${leave.id}` });
    return leave;
  }
  function revokeLeave(S, c, id, reason, records) {
    needOwner(c); needReason(reason);
    const l = S.leaves.find(x => x.id === id);
    if (!l || !l.active) err('请假记录不存在或已撤销');
    const b = S.settlements[l.week];
    if (b && b.items[l.member] && b.items[l.member].status === 'settled') err('该周已结算，请使用结算纠正');
    l.active = false; l.revokedAt = c.now; l.revokeReason = reason;
    audit(S, c, '撤销请假', `${l.member} ${l.week} ${l.type} ${l.count} 次 · ${reason}`);
    addNotice(S, c, { cat: 'training', title: '请假已被 Owner 撤销', body: `${l.week} 周 ${l.type === 'strength' ? '力量' : '有氧'} ${l.count} 次 · ${reason}`, to: l.member, key: `revoke|${l.id}` });
    return l;
  }

  // ---------- 通知 ----------
  function noticesFor(S, viewer, role) {
    const visible = S.notices.filter(n => n.to === viewer || n.to === 'ALL' || (n.to === 'OWNER' && role === 'owner'));
    return visible.slice().sort((a, b) => b.t - a.t);
  }
  const rkey = (viewer, role) => viewer + '|' + role;
  function markRead(S, id, viewer, role) { const n = S.notices.find(x => x.id === id); if (n) n.readBy[rkey(viewer, role)] = true; }
  function markAllRead(S, viewer, role) { noticesFor(S, viewer, role).forEach(n => { n.readBy[rkey(viewer, role)] = true; }); }
  function unreadCount(S, viewer, role) { return noticesFor(S, viewer, role).filter(n => !n.readBy[rkey(viewer, role)]).length; }
  function purgeNotices(S, now) { S.notices = S.notices.filter(n => now - n.t <= NOTICE_TTL); }

  // ---------- 余额视图 ----------
  function walletView(S, name, now) {
    const w = ensureWallet(S, name);
    const gt = S.txs.filter(t => t.cur === 'gold' && t.member === name);
    const m = monthOf(now) ;
    const mt = gt.filter(t => monthOf(t.at) === m);
    const inOf = arr => arr.filter(t => t.amount > 0).reduce((a, t) => a + t.amount, 0);
    const outOf = arr => arr.filter(t => t.amount < 0).reduce((a, t) => a + t.amount, 0);
    return { balance: w.balance, pending: pendingOf(S, name), income: inOf(gt), expense: -outOf(gt), monthIn: inOf(mt), monthOut: outOf(mt), txs: gt.slice().reverse() };
  }

  // 全部守恒检查：初始金币 + 充值 = 个人余额 + Vault 余额 + Vault 支出 + 普通扣除 - 退款到 Vault 之外的部分
  function checkConservation(S) {
    const sumW = Object.values(S.wallets).reduce((a, w) => a + w.balance, 0);
    const sumIn = S.txs.filter(t => t.type === 'initial_grant' || t.type === 'topup').reduce((a, t) => a + t.amount, 0);
    const spent = S.txs.filter(t => t.type === 'spend').reduce((a, t) => a - t.amount, 0);
    const adj = S.txs.filter(t => t.type === 'adjust_deduct').reduce((a, t) => a - t.amount, 0);
    return { ok: sumW + S.vault.balance + spent + adj === sumIn, wallets: sumW, vault: S.vault.balance, spent, adjusted: adj, injected: sumIn };
  }

  const api = {
    DAY, KL, NOTICE_TTL, SCHEMA,
    ymd, addDays, isoDow, weekOf, weekEnd, curWeek, monthOf,
    create, migrate, grantInitial, ensureWallet,
    setRule, effTargets, penaltyFor, weekTargets, evaluate, weekRecords, exemptOf,
    topUpPreview, topUp, adjustDeduct,
    ensureBatches, remindUnsettled, batchView, settleMember, settleAll, correctSettlement, refundPenaltyTx,
    vaultSpend, setVaultGoal, vaultStats, vaultIn, drainRefunds,
    createLeave, revokeLeave,
    noticesFor, markRead, markAllRead, unreadCount, purgeNotices, addNotice,
    walletView, pendingOf, refundedSoFar, checkConservation,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MekaLedger = api;
})(typeof window !== 'undefined' ? window : globalThis);
