// MEKA FIT CLUB V0.3 账务引擎测试（node tests/ledger.test.js）
// 使用 KL 时间构造测试；示例金额只用于隔离测试，不写入正式钱包
const assert = require('assert');
const L = require('../prototype/ledger.js');

const T = s => Date.parse(s + '+08:00');           // '2026-12-21 10:00' → 马来西亚时间毫秒
const OWNER = { role: 'owner', by: '阿明' };
const MEM = { role: 'member', by: '小李' };
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e.message || e)); }
}
function throwsMsg(fn, re) {
  let msg = null; try { fn(); } catch (e) { msg = e.userMessage || e.message; }
  assert.ok(msg !== null, '应该报错但没有报错');
  assert.ok(re.test(msg), '错误信息不符：' + msg);
}
// 记录：valid 训练记录
// 测试用：把个人余额设为指定值（通过正规流水：增加或扣除），保证守恒检查有效
function setBal(S, c, name, target) {
  const cur = L.ensureWallet(S, name).balance;
  if (target > cur) L.topUp(S, c, name, target - cur, '测试充值');
  else if (target < cur) L.adjustDeduct(S, c, name, cur - target, '测试扣除');
}
const rec = (member, date, type) => ({ member, date, type, status: 'valid' });
// 有记录才能结算：每位成员给一条有氧记录（力量仍缺席，扣罚不变）
const ANY = name => [rec(name, '2026-12-22', 'cardio')];
const ALL = ['阿明', '小李', '小王'].reduce((a, n) => a.concat(ANY(n)), []);

// 标准测试环境：周一 2026-12-21 至周日 12-27；两名正式成员
function setup(now = T('2026-12-23 10:00')) {
  const S = L.create({ now, members: [{ name: '阿明' }, { name: '小李' }, { name: '小王' }], startingBalance: 400 });
  S.startWeek = '2026-12-21';   // 测试从周一开始生成结算清单
  S.clubRules.penaltyPerMiss = 100;      // 测试用扣罚金额（不是默认值）
  const c = (by = OWNER) => Object.assign({ now }, by);
  return { S, c, now };
}
const WK = '2026-12-21';   // 周一
const NEXT = '2026-12-28';

console.log('周期与日期');
test('周日 23:59 属于本周，周一 00:00 属于下一周', () => {
  assert.strictEqual(L.curWeek(T('2026-12-27 23:59')), WK);
  assert.strictEqual(L.curWeek(T('2026-12-28 00:00')), NEXT);
});
test('周一 00:00 马来西亚时间不是 UTC 时间', () => {
  // 周一 00:00 KL = 周日 16:00 UTC，应归属下一周
  assert.strictEqual(L.curWeek(Date.parse('2026-12-27T16:00:00Z')), NEXT);
});

console.log('\n周目标与规则');
test('默认周目标为力量 4 次、有氧 1 次', () => {
  const { S } = setup();
  assert.deepStrictEqual(L.effTargets(S, '阿明'), { s: 4, c: 1 });
});
test('成员专属规则优先于俱乐部默认', () => {
  const { S, c } = setup();
  L.setRule(S, c(), '小李', 'strengthTarget', 3);
  assert.strictEqual(L.effTargets(S, '小李').s, 3);
  assert.strictEqual(L.effTargets(S, '阿明').s, 4);
});
test('普通成员不能修改规则', () => {
  const { S, c } = setup();
  throwsMsg(() => L.setRule(S, c(MEM), 'club', 'strengthTarget', 2), /仅 Owner/);
});
test('力量 + 有氧合计不能超过 7 天', () => {
  const { S, c } = setup();
  throwsMsg(() => L.setRule(S, c(), 'club', 'strengthTarget', 7), /不能超过每周 7 天/);
});
test('规则修改记录修改人、时间、前后值，历史不被覆盖', () => {
  const { S, c, now } = setup();
  L.setRule(S, c(), 'club', 'strengthTarget', 3);
  assert.strictEqual(S.ruleHistory.length, 1);
  const h = S.ruleHistory[0];
  assert.deepStrictEqual([h.by, h.t, h.from, h.to], ['阿明', now, 4, 3]);
});
test('规则修改立即影响未结算周的预计扣罚', () => {
  const { S, c, now } = setup();
  const recs = [rec('阿明', '2026-12-21', 'strength'), rec('阿明', '2026-12-22', 'strength')];
  assert.strictEqual(L.evaluate(S, '阿明', WK, recs).owed, 200);       // 4 次目标，缺 2 次
  L.setRule(S, c(), 'club', 'strengthTarget', 2);
  assert.strictEqual(L.evaluate(S, '阿明', WK, recs).owed, 0);         // 改成 2 次后不再缺席
});

console.log('\n考勤计算');
test('完成 4 次力量 + 1 次有氧：无扣罚，任务完成率 100%', () => {
  const { S } = setup();
  const recs = [1, 2, 3, 4].map(d => rec('阿明', `2026-12-2${d}`.replace('2026-12-25', '2026-12-25'), 'strength'));
  recs[0].date = '2026-12-21'; recs[1].date = '2026-12-22'; recs[2].date = '2026-12-23'; recs[3].date = '2026-12-24';
  recs.push(rec('阿明', '2026-12-25', 'cardio'));
  const ev = L.evaluate(S, '阿明', WK, recs);
  assert.strictEqual(ev.owed, 0); assert.strictEqual(ev.task, 1); assert.strictEqual(ev.attendance, 1);
});
test('力量达标但没有有氧：无扣罚，有氧缺口不扣罚', () => {
  const { S } = setup();
  const recs = ['21', '22', '23', '24'].map(d => rec('阿明', `2026-12-${d}`, 'strength'));
  const ev = L.evaluate(S, '阿明', WK, recs);
  assert.strictEqual(ev.owed, 0); assert.strictEqual(ev.cardioMissed, 1);
  assert.ok(ev.task < 1);
});
test('力量未达标：有效缺席 × 单次扣罚', () => {
  const { S } = setup();
  const recs = [rec('阿明', '2026-12-21', 'strength'), rec('阿明', '2026-12-22', 'strength')];
  const ev = L.evaluate(S, '阿明', WK, recs);
  assert.strictEqual(ev.absences, 2); assert.strictEqual(ev.owed, 200);
});
test('超额训练不结转到下一周', () => {
  const { S } = setup();
  const w1 = ['21', '22', '23', '24', '25', '26'].map(d => rec('阿明', `2026-12-${d}`, 'strength'));
  const w2 = [rec('阿明', '2026-12-28', 'strength')];
  assert.strictEqual(L.evaluate(S, '阿明', WK, w1).absences, 0);      // 6 次中只计 4 次，不多算
  assert.strictEqual(L.evaluate(S, '阿明', NEXT, w2).absences, 3);    // 下一周不会因上周超额而减少缺席
});
test('同一周外的记录不计入', () => {
  const { S } = setup();
  const recs = [rec('阿明', '2026-12-20', 'strength'), rec('阿明', '2026-12-28', 'strength')];
  assert.strictEqual(L.evaluate(S, '阿明', WK, recs).actS, 0);
});
test('本周没有任何训练或请假记录的成员不能结算（避免误扣）', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  throwsMsg(() => L.settleMember(S, c(), WK, '小王', []), /没有训练或请假记录/);
  const r = L.batchView(S, WK, []);
  assert.strictEqual(r.totals.owed, 0);                 // 无记录成员不计入应扣总额
  assert.strictEqual(r.totals.blockedCount, 3);
});
test('未设置扣罚金额时预计扣罚为 null，结算被阻止', () => {
  const { S, c, now } = setup();
  S.clubRules.penaltyPerMiss = null;
  const recs = [];
  assert.strictEqual(L.evaluate(S, '阿明', WK, recs).owed, null);
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  throwsMsg(() => L.settleMember(S, c(), WK, '阿明', recs), /尚未设置扣罚金额/);
});
test('新成员周中加入：按剩余天数调整目标（取整规则需确认）', () => {
  const { S } = setup();
  S.members['小王'].joinedDate = '2026-12-23';   // 周三加入，剩余 5 天
  const t = L.weekTargets(S, '小王', WK);
  assert.strictEqual(t.days, 5);
  assert.strictEqual(t.unconfirmed, true);       // 未确认取整方式，不写死
});
test('取整方式确认后，调整后力量 + 有氧不超过剩余天数', () => {
  const { S, c } = setup();
  S.members['小王'].joinedDate = '2026-12-23';
  L.setRule(S, c(), 'club', 'rounding', 'ceil');
  const t = L.weekTargets(S, '小王', WK);
  assert.ok(t.s + t.c <= t.days, `${t.s}+${t.c} 超过 ${t.days} 天`);
  assert.strictEqual(t.partial, true);
});
test('跨午夜训练按开始日期归属（沿用 V0.2 规则，由记录 date 决定）', () => {
  const { S } = setup();
  const recs = [rec('阿明', '2026-12-27', 'strength')];   // 周日 23:59 开始的训练记在 27 日
  assert.strictEqual(L.evaluate(S, '阿明', WK, recs).actS, 1);
  assert.strictEqual(L.evaluate(S, '阿明', NEXT, recs).actS, 0);
});

console.log('\n金币与扣罚');
test('初始金币只发放一次', () => {
  const { S, c, now } = setup();
  assert.strictEqual(L.grantInitial(S, { now, by: 'system' }, '阿明', 400), false);
  assert.strictEqual(S.wallets['阿明'].balance, 400);
});
test('正常扣款：个人扣除，全部进入 Vault', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  const recs = [rec('阿明', '2026-12-21', 'strength')];           // 缺 3 次 → 300
  setBal(S, c(), '阿明', 400);
  const item = L.settleMember(S, c(), WK, '阿明', recs);
  assert.strictEqual(item.owed, 300); assert.strictEqual(item.deducted, 300); assert.strictEqual(item.pending, 0);
  assert.strictEqual(S.wallets['阿明'].balance, 100); assert.strictEqual(S.vault.balance, 300);
});
test('余额不足：个人余额不为负，剩余登记待补扣款，Vault 只收到实扣部分', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 150);
  const item = L.settleMember(S, c(), WK, '阿明', ANY('阿明'));            // 缺 4 次 → 400
  assert.strictEqual(S.wallets['阿明'].balance, 0);
  assert.strictEqual(item.deducted, 150); assert.strictEqual(item.pending, 250);
  assert.strictEqual(S.vault.balance, 150);
  assert.strictEqual(L.pendingOf(S, '阿明'), 250);
});
test('余额不足不影响正常打卡：记录仍可添加（逻辑层不阻止训练）', () => {
  const { S, c } = setup();
  setBal(S, c(), '阿明', 0);
  const recs = [rec('阿明', '2026-12-28', 'strength')];
  assert.strictEqual(L.evaluate(S, '阿明', NEXT, recs).actS, 1);
});
test('Owner 增加金币：先显示预览，确认后优先补扣，剩余进入个人余额', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 0);
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));                          // 待补扣 400
  const pv = L.topUpPreview(S, '阿明', 150);
  assert.deepStrictEqual([pv.repay, pv.balanceAfter, pv.vaultAdd], [150, 0, 150]);
  L.topUp(S, c(), '阿明', 500, '小李私下结算');                    // 补扣 400，剩余 100 入余额
  assert.strictEqual(S.wallets['阿明'].balance, 100);
  assert.strictEqual(L.pendingOf(S, '阿明'), 0);
  assert.strictEqual(S.vault.balance, 400);                        // 增加的 500 中，400 补扣进入 Vault；100 进入个人余额
  assert.ok(L.checkConservation(S).ok);
});
test('普通金币调整不进入 Club Vault', () => {
  const { S, c } = setup();
  const before = S.vault.balance;
  L.topUp(S, c(), '阿明', 50, '私下结算');
  assert.strictEqual(S.vault.balance, before);
});
test('普通扣除不能超过余额，且不进入 Vault', () => {
  const { S, c } = setup();
  throwsMsg(() => L.adjustDeduct(S, c(), '阿明', 999, '纠正'), /余额不足/);
  const before = S.vault.balance;
  L.adjustDeduct(S, c(), '阿明', 50, '纠正');
  assert.strictEqual(S.vault.balance, before);
});
test('Owner 增加 / 扣除金币必须填写原因', () => {
  const { S, c } = setup();
  throwsMsg(() => L.topUp(S, c(), '阿明', 50, ''), /请填写原因/);
  throwsMsg(() => L.adjustDeduct(S, c(), '阿明', 50, '   '), /请填写原因/);
});
test('成员无法增加、扣除金币', () => {
  const { S, c } = setup();
  throwsMsg(() => L.topUp(S, c(MEM), '阿明', 50, 'x'), /仅 Owner/);
  throwsMsg(() => L.adjustDeduct(S, c(MEM), '阿明', 5, 'x'), /仅 Owner/);
});

console.log('\n退款与纠正');
test('错误考勤扣款通过关联退款流水纠正，不删除旧流水', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));                          // 扣 400（余额 400 全部扣）
  const pen = S.txs.find(t => t.type === 'penalty');
  const count = S.txs.length;
  L.refundPenaltyTx(S, c(), pen.id, '考勤记录漏登');
  assert.ok(S.txs.some(t => t.id === pen.id), '原流水必须保留');
  assert.strictEqual(S.txs.length > count, true);
  assert.strictEqual(S.wallets['阿明'].balance, 400);             // 从 Vault 退回
  assert.strictEqual(S.vault.balance, 0);
  throwsMsg(() => L.refundPenaltyTx(S, c(), pen.id, '重复'), /已全部退回/);   // 防止重复退款
});
test('Vault 余额不足时退款：只退已有储币，剩余登记待退款，不凭空生成', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 400);
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));                          // 扣 400 进 Vault
  L.vaultSpend(S, c(), 300, '团队聚餐', '预订');                    // Vault 剩 100
  const pen = S.txs.find(t => t.type === 'penalty');
  const r = L.refundPenaltyTx(S, c(), pen.id, '错误扣罚');
  assert.strictEqual(r.paid, 100);
  assert.strictEqual(r.pendingRefund, 300);
  assert.strictEqual(S.vault.balance, 0);
  assert.ok(L.checkConservation(S).ok);
  // Vault 之后有新收入，先补发待退款
  setBal(S, c(), '小王', 300);
  L.settleMember(S, c(), WK, '小王', ANY('小王'));                          // 小王缺 4 次 → 实扣 300，Vault 收到真实扣罚
  assert.strictEqual(S.pendingRefunds[0].remaining, 0);
  assert.strictEqual(S.wallets['阿明'].balance, 400);
  assert.ok(L.checkConservation(S).ok);
});
test('退款不会重复计入（已退 + 未退 不超过原扣款）', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 400);
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));
  const pen = S.txs.find(t => t.type === 'penalty');
  L.refundPenaltyTx(S, c(), pen.id, 'x');
  assert.strictEqual(L.refundedSoFar(S, pen.id), 400);
});

console.log('\nClub Vault');
test('Owner 无法直接增加储币（没有对应入口，且 vaultIn 仅由扣罚调用）', () => {
  const { S, c } = setup();
  assert.strictEqual(typeof L.topUp, 'function');
  assert.strictEqual(S.vault.balance, 0);
  assert.strictEqual(Object.keys(L).includes('addVault'), false);
});
test('正常支出：余额足够时扣减并记录', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 400);
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));
  const r = L.vaultSpend(S, c(), 120, '团队聚餐', '预订餐厅');
  assert.strictEqual(r.balanceAfter, 280);
  assert.ok(S.notices.some(n => n.to === 'ALL' && n.cat === 'currency'), '支出后应通知所有成员');
});
test('余额不足禁止支出', () => {
  const { S, c } = setup();
  throwsMsg(() => L.vaultSpend(S, c(), 1, '聚餐', 'x'), /禁止超过当前可用储币/);
});
test('成员无法执行 Vault 支出', () => {
  const { S, c } = setup();
  throwsMsg(() => L.vaultSpend(S, c(MEM), 1, '聚餐', 'x'), /仅 Owner/);
});
test('储币目标进度随余额正确更新，达成只显示状态', () => {
  const { S, c, now } = setup();
  L.setVaultGoal(S, c(), { name: '团队聚餐基金', target: 2000, note: '' });
  assert.strictEqual(L.vaultStats(S, now).goal.pct, 0);
  L.vaultIn(S, { now, by: 'system' }, 500, { type: 'penalty_in', reason: 'x' });
  assert.strictEqual(L.vaultStats(S, now).goal.pct, 0.25);
  assert.strictEqual(S.vault.balance, 500);                        // 目标达成不会自动使用储币
});

console.log('\n请假');
test('请假自动批准、通知 Owner，且不增加实际训练次数', () => {
  const { S, c } = setup();
  const recs = [];
  const l = L.createLeave(S, c(MEM), { member: '阿明', week: WK, type: 'strength', count: 2, reason: '出差' }, recs);
  assert.ok(l.active);
  assert.strictEqual(L.evaluate(S, '阿明', WK, recs).actS, 0);      // 未增加实际次数
  assert.ok(S.notices.some(n => n.to === 'OWNER' && /已请假/.test(n.title)));
});
test('豁免后训练目标立即减少，缺席重新计算', () => {
  const { S, c } = setup();
  const recs = [rec('阿明', '2026-12-21', 'strength')];
  assert.strictEqual(L.evaluate(S, '阿明', WK, recs).owed, 300);
  L.createLeave(S, c(MEM), { member: '阿明', week: WK, type: 'strength', count: 2, reason: '' }, recs);
  assert.strictEqual(L.evaluate(S, '阿明', WK, recs).owed, 100);
});
test('禁止超额豁免与重复豁免', () => {
  const { S, c } = setup();
  const recs = [rec('阿明', '2026-12-21', 'strength')];
  throwsMsg(() => L.createLeave(S, c(MEM), { member: '阿明', week: WK, type: 'strength', count: 4, reason: '' }, recs), /最多还可请假 3 次/);
  L.createLeave(S, c(MEM), { member: '阿明', week: WK, type: 'strength', count: 3, reason: '' }, recs);
  throwsMsg(() => L.createLeave(S, c(MEM), { member: '阿明', week: WK, type: 'strength', count: 1, reason: '' }, recs), /最多还可请假 0 次/);
});
test('同一提交键重复点击只生成一条请假', () => {
  const { S, c } = setup();
  const k = 'k-1';
  L.createLeave(S, c(MEM), { member: '阿明', week: WK, type: 'cardio', count: 1, reason: '', key: k }, []);
  L.createLeave(S, c(MEM), { member: '阿明', week: WK, type: 'cardio', count: 1, reason: '', key: k }, []);
  assert.strictEqual(S.leaves.length, 1);
});
test('请假不能超过未完成的目标次数（已完成的训练不能再请假）', () => {
  const { S, c } = setup();
  const recs = [rec('阿明', '2026-12-21', 'cardio')];
  throwsMsg(() => L.createLeave(S, c(MEM), { member: '阿明', week: WK, type: 'cardio', count: 1, reason: '' }, recs), /最多还可请假 0 次/);
});
test('Owner 可撤销错误请假，并保留记录与通知', () => {
  const { S, c } = setup();
  const l = L.createLeave(S, c(MEM), { member: '阿明', week: WK, type: 'strength', count: 1, reason: '' }, []);
  L.revokeLeave(S, c(), l.id, '误操作', []);
  assert.strictEqual(S.leaves.length, 1); assert.strictEqual(S.leaves[0].active, false);
  throwsMsg(() => L.revokeLeave(S, c(MEM), l.id, 'x', []), /仅 Owner/);
});

console.log('\n每周结算');
test('自动补生成上一周结算清单，且不重复生成', () => {
  const { S, c, now } = setup(T('2026-12-23 10:00'));
  const made = L.ensureBatches(S, { now });
  assert.deepStrictEqual(made, []);                                 // 启动周就是本周，上一周不属于本次启动
  const later = T('2026-12-29 10:00');
  const cc = { now: later, by: 'system', role: 'owner' };
  assert.deepStrictEqual(L.ensureBatches(S, cc), [WK]);
  assert.deepStrictEqual(L.ensureBatches(S, cc), []);
});
test('一键结算全部成员，并跳过已单独结算的成员', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 400);
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));
  const r = L.settleAll(S, c(), WK, ALL);
  assert.deepStrictEqual(r.skipped, ['阿明']);
  assert.deepStrictEqual(r.done.sort(), ['小李', '小王']);
  assert.strictEqual(L.batchView(S, WK, []).status, 'settled');
});
test('同一成员同一周不能重复结算', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  L.settleMember(S, c(), WK, '小李', ANY('小李'));
  throwsMsg(() => L.settleMember(S, c(), WK, '小李', ANY('小李')), /不能重复结算/);
});
test('部分结算状态正确，剩余成员仍可继续处理', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  L.settleMember(S, c(), WK, '小李', ANY('小李'));
  assert.strictEqual(L.batchView(S, WK, []).status, 'partial');
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));
  L.settleMember(S, c(), WK, '小王', ANY('小王'));
  assert.strictEqual(L.batchView(S, WK, []).status, 'settled');
});
test('余额不足的成员不影响其他成员结算', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '小李', 0);
  setBal(S, c(), '阿明', 1000);
  const r = L.settleAll(S, c(), WK, ALL);
  assert.deepStrictEqual(r.failed, []);
  assert.strictEqual(S.settlements[WK].items['小李'].pending, 400);
  assert.strictEqual(S.settlements[WK].items['阿明'].deducted, 400);
});
test('结算后发现错误：生成差额补扣流水，保留原结算金额', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 1000);
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));                           // 原应扣 400
  const recs = ['21', '22', '23'].map(d => rec('阿明', `2026-12-${d}`, 'strength'));
  // 训练记录被纠正为完成 3 次 → 新应扣 100
  L.correctSettlement(S, c(), WK, '阿明', recs, '记录漏登');
  const it = S.settlements[WK].items['阿明'];
  assert.strictEqual(it.owed, 400);                                 // 原结算保留
  assert.strictEqual(it.currentOwed, 100);
  assert.strictEqual(it.corrections.length, 1);
  assert.strictEqual(it.corrections[0].before, 400);                // 原来扣了 400
  assert.strictEqual(it.corrections[0].after, 100);
  assert.ok(L.checkConservation(S).ok);
});
test('结算纠正为退款时，先取消待补扣款，再退回', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 100);
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));                           // 扣 100，待补 300
  assert.strictEqual(L.pendingOf(S, '阿明'), 300);
  const recs = ['21', '22', '23'].map(d => rec('阿明', `2026-12-${d}`, 'strength'));
  L.correctSettlement(S, c(), WK, '阿明', recs, '误扣');            // 差额 -300
  assert.strictEqual(L.pendingOf(S, '阿明'), 0);
  assert.ok(L.checkConservation(S).ok);
});
test('结算报告发送给全部参与成员', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  L.settleAll(S, c(), WK, ALL);
  ['阿明', '小李', '小王'].forEach(n => assert.ok(S.notices.some(x => x.to === n && /结算报告/.test(x.title)), n));
});
test('未结算提醒每天只生成一次', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  const cc = { now: T('2026-12-29 10:00'), by: 'system', role: 'owner', records: [] };
  assert.deepStrictEqual(L.remindUnsettled(S, cc), [WK]);
  assert.deepStrictEqual(L.remindUnsettled(S, cc), []);             // 同一天不再生成
  const cc2 = Object.assign({}, cc, { now: T('2026-12-30 10:00') });
  assert.deepStrictEqual(L.remindUnsettled(S, cc2), [WK]);          // 第二天再提醒一次
});
test('跨午夜仍在进行的上周训练会话会阻止该成员结算', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  throwsMsg(() => L.settleMember(S, c(), WK, '阿明', ANY('阿明'), { openSession: { member: '阿明', week: WK } }), /仍在进行/);
});

console.log('\n通知与数据');
test('通知按分类与接收人过滤；全部已读可用', () => {
  const { S, c } = setup();
  L.addNotice(S, c(), { cat: 'training', title: 'a', to: '小李' });
  L.addNotice(S, c(), { cat: 'club', title: 'b', to: 'ALL' });
  assert.strictEqual(L.noticesFor(S, '小李', 'member').length, 2);
  assert.strictEqual(L.unreadCount(S, '小李', 'member'), 2);
  L.markAllRead(S, '小李', 'member');
  assert.strictEqual(L.unreadCount(S, '小李', 'member'), 0);
});
test('相同 key 的通知不重复生成', () => {
  const { S, c } = setup();
  L.addNotice(S, c(), { cat: 'system', title: 't', to: 'ALL', key: 'k' });
  L.addNotice(S, c(), { cat: 'system', title: 't', to: 'ALL', key: 'k' });
  assert.strictEqual(S.notices.filter(n => n.key === 'k').length, 1);
});
test('通知 90 天后清理，不影响货币流水与结算报告', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  L.settleAll(S, c(), WK, ALL);
  const txCount = S.txs.length;
  L.addNotice(S, { now: now - 100 * L.DAY, by: 'system' }, { cat: 'system', title: 'old', to: 'ALL' });
  L.purgeNotices(S, now);
  assert.ok(!S.notices.some(n => n.title === 'old'));
  assert.strictEqual(S.txs.length, txCount);
  assert.ok(S.notices.some(n => /结算报告/.test(n.title)));
});
test('已结算后修改规则不改变历史结算金额', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 1000);
  L.settleMember(S, c(), WK, '阿明', ANY('阿明'));
  L.setRule(S, c(), 'club', 'penaltyPerMiss', 50);
  assert.strictEqual(S.settlements[WK].items['阿明'].owed, 400);
});
test('守恒检查：多次扣罚、补扣、退款、支出后总额一致', () => {
  const { S, c, now } = setup();
  L.ensureBatches(S, { now: T('2026-12-29 10:00') });
  setBal(S, c(), '阿明', 150);
  L.settleAll(S, c(), WK, ALL);                                      // 扣罚 + 待补
  L.topUp(S, c(), '阿明', 300, '私下结算');
  L.vaultSpend(S, c(), 100, '聚餐', 'x');
  L.adjustDeduct(S, c(), '阿明', 10, '纠正');
  const pen = S.txs.find(t => t.type === 'penalty');
  if (pen) L.refundPenaltyTx(S, c(), pen.id, 'x');
  assert.ok(L.checkConservation(S).ok, JSON.stringify(L.checkConservation(S)));
});
test('标准化历史数据：migrate 不覆盖已有数据', () => {
  const { S } = setup();
  const m = L.migrate(JSON.parse(JSON.stringify(S)));
  assert.strictEqual(m.wallets['阿明'].balance, 400);
  assert.strictEqual(m.clubRules.strengthTarget, 4);
});

console.log(`\n${passed} 通过，${failed} 失败`);
if (failed) process.exit(1);
