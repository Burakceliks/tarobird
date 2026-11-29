// Documentation capture of 全览 (conversation overview): two disposable loopback Hubs paired to one App,
// synthetic conversations, and Bot state driven through the Hub store (streaming, finished, a question card).
// No model runs. Prerequisites: npm run build && npm --prefix client run build
// Usage: node scripts/capture-readme-conversation-overview.mjs [zh|en|ja ...]
import { chromium, expect } from '../client/node_modules/@playwright/test/index.mjs';
import { HubServer } from '../dist/src/hub/server.js';
import { BOT_AVATAR_DEFAULT_PREFIX } from '../dist/src/hub/bot-avatar-default.js';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { captureProvenance } from './readme-provenance.mjs';
import { recordReadmeMotion } from './readme-motion.mjs';
import { pairReadmeDevice, prepareReadmePairing } from './readme-pairing.mjs';
import { anyReadmeLabel, readmeAvatars, readmeBrowserLocale, readmeLocaleArgs, readmePreferences, readmeAppearance, readmeText, visibleReadmeAvatars } from './readme-appearance.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'assets/product');
const { version } = JSON.parse(await readFile(path.join(root, 'client/package.json'), 'utf8'));
const provenance = await captureProvenance(root);
// The seven README demo Bots: five on the first Host, two on the second.
const studioBots = [['codex', 'Codex', 'codex', 'gpt-6-astra'], ['claude', 'Claude', 'claude', 'claude-opus-5-5'], ['kimi', 'Kimi', 'kimi', 'kimi-code/k3'], ['deepseek', 'DeepSeek', 'deepseek', 'deepseek-chat'], ['studio', 'Claude · Studio', 'claude', 'claude-opus-5-5']];
const buildBots = [['gemini', 'Gemini', 'antigravity', 'gemini-3.8-flash-high'], ['agy', 'Antigravity', 'antigravity', 'gemini-4-argon']];
const copy = {
  zh: { studio: '工作室 Mac', build: '构建 PC',
    chats: { plan: '发布计划', copy: '网站文案', research: '用户研究', weekly: '周报整理', contract: '合同条款核对', notes: '阅读笔记', group: '产品工作室', build: '构建检查', deploy: '部署日志', tests: '测试报告' },
    text: { plan: '发布计划整理好了：先核对功能，再走一遍桌面和手机流程。', copy: '标题更清晰了，正文精简为三个部分。', research: '正在整理访谈记录…', researchDone: '三个反复出现的需求已整理好。', weekly: '正在汇总本周进展…', weeklyOld: '上周的周报已经发出。', notes: '要点已整理，保留了来源链接。', group: 'Claude：清单整理好了，一起过一遍。', build: '正在编译并运行测试…', deploy: '部署完成，日志已归档。', tests: '全部 128 项测试通过。' },
    ask: '把这份笔记整理成发布计划。', question: '按哪个版本核对？', decide: '决定', option: '最新版本', submit: '提交' },
  en: { studio: 'Studio Mac', build: 'Build PC',
    chats: { plan: 'Launch plan', copy: 'Web copy', research: 'User research', weekly: 'Weekly report', contract: 'Contract check', notes: 'Reading notes', group: 'Product studio', build: 'Build check', deploy: 'Deploy log', tests: 'Test report' },
    text: { plan: 'The launch plan is ready: check features, then walk through desktop and phone.', copy: 'A clearer headline and three short sections.', research: 'Sorting the interview notes…', researchDone: 'Here are the three recurring needs.', weekly: 'Summing up this week…', weeklyOld: 'Last week’s report has been sent.', notes: 'Key points, with source links.', group: 'Claude: The checklist is ready. Let’s review it.', build: 'Compiling and running tests…', deploy: 'Deployed. The log is archived.', tests: 'All 128 tests passed.' },
    ask: 'Turn these notes into a launch plan.', question: 'Which version should I check against?', decide: 'Decide', option: 'The latest version', submit: 'Submit' },
  ja: { studio: 'スタジオ Mac', build: 'ビルド PC',
    chats: { plan: 'リリース計画', copy: 'Web コピー', research: 'ユーザーリサーチ', weekly: '週報', contract: '契約条項の確認', notes: '読書メモ', group: 'プロダクトスタジオ', build: 'ビルド確認', deploy: 'デプロイログ', tests: 'テストレポート' },
    text: { plan: 'リリース計画ができました。機能を確認し、デスクトップとスマホの流れを試します。', copy: '見出しを明確にし、本文を短い 3 つのセクションにしました。', research: 'インタビューのメモを整理しています…', researchDone: '繰り返し出てくる 3 つのニーズをまとめました。', weekly: '今週の進捗をまとめています…', weeklyOld: '先週の週報を送りました。', notes: '要点を出典リンク付きでまとめました。', group: 'Claude：チェックリストができました。一緒に確認しましょう。', build: 'ビルドしてテストを実行しています…', deploy: 'デプロイしました。ログを保存済みです。', tests: '128 件のテストがすべて成功しました。' },
    ask: 'このメモをリリース計画にまとめてください。', question: 'どのバージョンと照合しますか？', decide: '決定', option: '最新バージョン', submit: '送信' },
};
const question = (data) => [{ type: 'card', title: data.question, elements: [{ type: 'form', extra: { tarocub_questions: { version: 1, requestId: 'demo-question', questions: [{ header: data.decide, question: data.question, multiSelect: false, required: true, allowFreeText: true, options: [{ label: data.option }] }] } },
  children: [{ type: 'button', name: 'askq_submit', actionId: 'askq_submit', text: data.submit, extra: { form_action_type: 'submit' } }] }] }];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

const locales = readmeLocaleArgs(process.argv.slice(2));
const browser = await chromium.launch({ headless: true });
const images = [], animations = [];
try {
  for (const locale of locales) {
    const data = copy[locale], label = (key, ...values) => readmeText(locale, key, ...values);
    const temporary = await mkdtemp(path.join(os.tmpdir(), 'tarobird-readme-overview-'));
    const studio = await HubServer.start({ stateDir: path.join(temporary, 'studio'), clientDir: path.join(root, 'client/dist') });
    const build = await HubServer.start({ stateDir: path.join(temporary, 'build'), origins: [studio.url] });
    const contexts = [], errors = [];
    try {
      await studio.profile.update({ name: data.studio, revision: (await studio.profile.read()).revision });
      await build.profile.update({ name: data.build, revision: (await build.profile.read()).revision });
      for (const [hub, bots] of [[studio, studioBots], [build, buildBots]]) for (const [role, name, engine, model] of bots) {
        await hub.store.db.run('INSERT INTO bots(id,name,secret_hash,engine,model,online) VALUES(?,?,?,?,?,1)', [`demo-${role}`, name, 'demo-only', engine, model]);
        await hub.store.db.run('INSERT INTO meta(key,value) VALUES(?,?)', [BOT_AVATAR_DEFAULT_PREFIX + `demo-${role}`, readmeAvatars[role]]);
      }
      const chat = async (hub, key, bots, options) => hub.store.createConversation('owner', bots.map(role => `demo-${role}`), data.chats[key], `demo-${key}`, options);
      const say = (hub, role, conversation, text, extra = {}) => hub.store.publishBotMessage(`demo-${role}`, { conversationId: conversation.id, blocks: [{ type: 'text', text }], ...extra });
      const c = {
        notes: await chat(studio, 'notes', ['codex']), group: await chat(studio, 'group', ['codex', 'claude', 'kimi'], { type: 'group' }),
        weekly: await chat(studio, 'weekly', ['deepseek']), plan: await chat(studio, 'plan', ['codex']), copy: await chat(studio, 'copy', ['claude']),
        research: await chat(studio, 'research', ['kimi']), contract: await chat(studio, 'contract', ['studio']),
        tests: await chat(build, 'tests', ['gemini']), deploy: await chat(build, 'deploy', ['agy']), build: await chat(build, 'build', ['gemini']),
      };
      // Read, finished conversations rest in 待机中.
      await say(studio, 'codex', c.notes, data.text.notes); await say(studio, 'claude', c.group, data.text.group);
      await say(studio, 'deepseek', c.weekly, data.text.weeklyOld); const planAsk = (await studio.store.sendMessage('owner', { conversationId: c.plan.id, clientMsgId: 'demo-plan-ask', text: data.ask, attachments: [] })).message;
      await say(studio, 'codex', c.plan, data.text.plan, { replyTo: planAsk.id });
      await studio.store.db.run("UPDATE deliveries SET status='accepted', dispatched=1 WHERE message_id=?", [planAsk.id]);
      await say(build, 'gemini', c.tests, data.text.tests);
      for (const [hub, list] of [[studio, [c.notes, c.group, c.weekly, c.plan]], [build, [c.tests]]]) for (const item of list) await hub.store.markRead('owner', item.id, Number.MAX_SAFE_INTEGER);
      // 工作中: a streaming reply and a question waiting for the owner; 已完成 · 未读: finished, not yet opened.
      // 工作中 (a streaming reply, a question for the owner) and 已完成 · 未读 are published once the App is open,
      // as live updates (the order the App's own overview test uses).
      let research;
      const liveStates = async () => {
        research = await say(studio, 'kimi', c.research, data.text.research, { status: 'streaming' });
        await studio.store.publishBotMessage('demo-studio', { conversationId: c.contract.id, blocks: question(data) });
        await say(studio, 'claude', c.copy, data.text.copy);
        await say(build, 'gemini', c.build, data.text.build, { status: 'streaming' });
        await say(build, 'agy', c.deploy, data.text.deploy);
      };

      const open = async (width, height, scale) => {
        const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, locale: readmeBrowserLocale(locale), timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
        contexts.push(context);
        const page = await context.newPage(); page.setDefaultTimeout(20_000);
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(studio.url);
        await page.getByLabel(anyReadmeLabel('主机名称')).fill(data.studio);
        await prepareReadmePairing(page, studio); await pairReadmeDevice(page, studio);
        await page.locator('.host-workspace:not([hidden]) .connection-pill.online').waitFor();
        await page.getByRole('button', { name: /^(?:工作台：|Workspace:|ワークスペース：)/ }).filter({ visible: true }).click();
        await page.getByRole('button', { name: anyReadmeLabel('连接另一台主机') }).click();
        await page.getByLabel(anyReadmeLabel('主机名称')).fill(data.build);
        await page.getByLabel(anyReadmeLabel('Hub 地址')).fill(build.url);
        await prepareReadmePairing(page, build); await pairReadmeDevice(page, build);
        await page.locator('.host-workspace:not([hidden]) .connection-pill.online').waitFor();
        await readmePreferences(page, locale, 'conversations'); await page.reload();
        await page.locator('.host-workspace:not([hidden]) .connection-pill.online').waitFor();
        // Start from the first Host's launch plan in the ordinary conversation list.
        await page.locator(`.sidebar [data-conversation-id="${c.plan.id}"]`).filter({ visible: true }).first().click();
        await page.getByRole('heading', { name: data.chats.plan, exact: true, level: 1 }).waitFor();
        return page;
      };
      const sidebar = page => page.locator('.host-workspace:not([hidden]) .sidebar');
      const views = page => sidebar(page).getByRole('group', { name: label('列表排列方式'), exact: true });
      const group = (page, host, key, scope = sidebar(page)) => scope.getByRole('group', { name: `${host} · ${label(key)}`, exact: true });
      const tile = (scope, title) => scope.getByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${label('{0}，{1}', '', '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
      const quiet = async page => {
        await page.evaluate(async () => { document.activeElement instanceof HTMLElement && document.activeElement.blur(); await document.fonts.ready;
          await Promise.all([...document.images].filter(img => img.getClientRects().length).map(img => img.decode().catch(() => {}))); });
        await page.mouse.move(0, 0);
      };
      const board = page => page.getByRole('main', { name: label('对话全览'), exact: true });

      // One page for the still and the motion: the states arrive live, then the board is captured, then the
      // list goes back to 按对话 for the recording.
      const page = await open(1280, 920, 2), still = page;
      await liveStates();
      await expect(page.locator(`.sidebar [data-conversation-id="${c.copy.id}"]`).filter({ visible: true }).first()).toBeVisible();
      // Still: the board view of both Hosts.
      await views(still).getByRole('button', { name: label('全览'), exact: true }).click();
      await expect(tile(group(still, data.studio, '工作中'), data.chats.contract)).toBeVisible();
      await sidebar(still).getByRole('button', { name: label('展开对话全览'), exact: true }).click();
      await expect(board(still)).toBeVisible();
      for (const [host, key, title] of [[data.studio, '工作中', data.chats.research], [data.studio, '已完成 · 未读', data.chats.copy], [data.studio, '待机中', data.chats.plan], [data.build, '工作中', data.chats.build], [data.build, '已完成 · 未读', data.chats.deploy], [data.build, '待机中', data.chats.tests]])
        await expect(tile(group(still, host, key, board(still)), title)).toBeVisible();
      await quiet(still); await still.waitForTimeout(600);
      expect(await still.evaluate(() => document.body.innerText)).not.toContain(os.hostname().split('.')[0]);
      // The 1.7.0 board overflows the window by a few pixels; anything more would clip a Host card.
      const overflow = await still.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(overflow).toBeLessThanOrEqual(8);
      // Both Host cards fit, whole, in the window.
      expect(await board(still).locator('.overview-host').evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().bottom <= innerHeight))).toBe(true);
      const stillAvatars = await visibleReadmeAvatars(still);
      expect(stillAvatars.sort()).toEqual(Object.values(readmeAvatars).sort());
      const file = `overview-${locale}.png`;
      await still.screenshot({ path: path.join(output, file), animations: 'disabled' });
      images.push({ file, locale, viewport: still.viewportSize(), scale: 2, view: 'board', hosts: [data.studio, data.build], documentOverflowPx: overflow, ...await readmeAppearance(still), visibleAvatars: stillAvatars, sha256: createHash('sha256').update(await readFile(path.join(output, file))).digest('hex') });
      console.log(`Captured ${file}`);

      // Motion: switch to 全览, a Bot starts, a reply finishes, 待机中 folds, the board opens and closes.
      await board(page).getByRole('button', { name: label('收起到侧栏'), exact: true }).click();
      await views(page).getByRole('button', { name: label('按对话'), exact: true }).click();
      await page.setViewportSize({ width: 1120, height: 820 });
      await expect(sidebar(page).locator('.conversation-overview')).toHaveCount(0);
      await quiet(page); await page.waitForTimeout(800);
      let weeklyStream;
      const motion = await recordReadmeMotion(page, path.join(temporary, 'motion'), path.join(output, `overview-demo-${locale}.gif`), async () => {
        await page.waitForTimeout(1100);
        await views(page).getByRole('button', { name: label('全览'), exact: true }).click();
        await expect(tile(group(page, data.studio, '工作中'), data.chats.research)).toBeVisible();
        await quiet(page); await page.waitForTimeout(1700);
        weeklyStream = await say(studio, 'deepseek', c.weekly, data.text.weekly, { status: 'streaming' });
        await expect(tile(group(page, data.studio, '工作中'), data.chats.weekly)).toBeVisible();
        await page.waitForTimeout(1700);
        await say(studio, 'kimi', c.research, data.text.researchDone, { id: research.id });
        await expect(tile(group(page, data.studio, '已完成 · 未读'), data.chats.research)).toBeVisible();
        await page.waitForTimeout(1700);
        const idle = group(page, data.studio, '待机中').getByRole('button', { name: new RegExp(`^${label('待机中')}`) });
        await idle.click(); await expect(idle).toHaveAttribute('aria-expanded', 'false');
        await quiet(page); await page.waitForTimeout(1400);
        await sidebar(page).getByRole('button', { name: label('展开对话全览'), exact: true }).click();
        await expect(board(page)).toBeVisible(); await quiet(page);
        expect(await board(page).locator('.overview-host').evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().bottom <= innerHeight))).toBe(true);
        await page.waitForTimeout(2600);
        await board(page).getByRole('button', { name: label('收起到侧栏'), exact: true }).click();
        await expect(board(page)).toHaveCount(0); await quiet(page);
        await page.waitForTimeout(1300);
      });
      expect(errors).toEqual([]);
      animations.push({ ...motion, locale, viewport: page.viewportSize(), scale: 2, hosts: [data.studio, data.build], ...await readmeAppearance(page),
        actions: [label('全览'), `${data.chats.weekly}: streaming → ${label('工作中')}`, `${data.chats.research}: finished → ${label('已完成 · 未读')}`, `${label('待机中')} folded`, label('展开对话全览'), label('收起到侧栏')] });
      console.log(`Captured ${motion.file} (${(motion.bytes / 1048576).toFixed(2)} MiB, ${motion.duration.toFixed(1)} s, ${motion.frames} frames)`);
      if (weeklyStream) await say(studio, 'deepseek', c.weekly, data.text.notes, { id: weeklyStream.id });
    } catch (error) {
      console.error(errors);
      for (const [i, context] of contexts.entries()) for (const page of context.pages()) await page.screenshot({ path: path.join(os.tmpdir(), `tarobird-readme-overview-failure-${locale}-${i}.png`) }).catch(() => {});
      throw error;
    } finally { for (const context of contexts) await context.close(); await build.close(); await studio.close(); await rm(temporary, { recursive: true, force: true }); }
  }
  // A single-locale run keeps the other locales' entries.
  const manifest = path.join(output, 'overview-capture.json');
  let previous = {};
  try { previous = JSON.parse(await readFile(manifest, 'utf8')); } catch {}
  const keep = items => (items ?? []).filter(item => !locales.includes(item.locale));
  await writeFile(manifest, JSON.stringify({ clientVersion: version, ...provenance, captured: new Date().toISOString(), source: 'Built shared desktop client paired to two disposable loopback Hubs through the visible pairing flow; synthetic Bots and conversations. Streaming, finished replies and a question card are published through the Hub store; no model runs. GIF recorded from the real renderer driven by Playwright clicks.', images: [...keep(previous.images), ...images], animations: [...keep(previous.animations), ...animations] }, null, 2) + '\n');
} finally { await browser.close(); }
