/* Функциональный тест интерфейса «Штамп-Контроль» в jsdom:
   смена → штампы → брак → отмена → пауза → завершение → история. */
import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', e => {
  if (/Could not parse CSS|Not implemented/.test(e.message)) return;
  errors.push('jsdomError: ' + e.message);
});
vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));

const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  url: 'https://stampcontrol.local/',
  pretendToBeVisual: true,
  virtualConsole: vc,
  beforeParse(window) {
    window.structuredClone ||= (o) => JSON.parse(JSON.stringify(o));
    window.HTMLCanvasElement.prototype.getContext = function () {
      const noop = () => {};
      const grad = { addColorStop: noop };
      return new Proxy({}, {
        get(t, k) {
          if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => grad;
          if (k in t) return t[k];
          return noop;
        },
        set(t, k, v) { t[k] = v; return true; }
      });
    };
    window.addEventListener('error', e => errors.push('onerror: ' + (e.error?.stack || e.message)));
  }
});

const { window } = dom;
const { document } = window;
const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log('  OK   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
function visible(id) { return !$(id).classList.contains('hidden'); }

/* --- старт: экран настройки --- */
check('загрузка: экран настройки', visible('viewSetup'));
check('план по умолчанию 600', $('inPlan').value === '600', $('inPlan').value);
check('темп связан с планом', $('inRate').value === '75', $('inRate').value);

/* меняем длительность на 12ч → темп пересчитался */
$('inDurH').value = '12';
$('inDurH').dispatchEvent(new window.Event('input', { bubbles: true }));
check('темп пересчитан для 12ч', $('inRate').value === '50', $('inRate').value);
$('inDurH').value = '8';
$('inDurH').dispatchEvent(new window.Event('input', { bubbles: true }));

/* --- начало смены --- */
$('btnStart').click();
check('после «Начать» экран смены', visible('viewShift'));
check('чип статуса: смена идёт', $('statusChip').textContent.includes('СМЕНА ИДЁТ'), $('statusChip').textContent);

/* --- 5 штампов (с паузой > 350 мс из-за дебаунса) --- */
for (let i = 0; i < 5; i++) { $('btnStamp').click(); await sleep(380); }
check('5 штампов → счётчик 5', $('goodCount').textContent.replace(/\s/g, '') === '5', $('goodCount').textContent);
check('осталось 595', $('leftCount').textContent.replace(/\s/g, '') === '595', $('leftCount').textContent);
check('прогноз: успеваю', $('forecastBadge').textContent.includes('УСПЕВАЮ') && !$('forecastBadge').textContent.includes('НЕ'), $('forecastBadge').textContent);

/* --- брак --- */
$('btnDefect').click(); await sleep(380);
check('брак 1 шт', $('badCount').textContent === '1', $('badCount').textContent);
check('всего 6', $('totalCount').textContent === '6', $('totalCount').textContent);
check('брак % = 16,7%', $('badPct').textContent.includes('16,7'), $('badPct').textContent);

/* --- отмена --- */
$('btnUndo').click();
check('undo убирает брак', $('badCount').textContent === '0' && $('totalCount').textContent === '5',
  $('badCount').textContent + '/' + $('totalCount').textContent);

/* --- пауза --- */
$('btnPause').click();
check('оверлей паузы открыт', visible('pauseOverlay'));
check('чип: перерыв', $('statusChip').textContent.includes('ПЕРЕРЫВ'), $('statusChip').textContent);
await sleep(400);
$('btnResume').click();
check('оверлей паузы закрыт', !visible('pauseOverlay'));

/* --- простой-баннер не должен быть виден сразу после штампа --- */
check('нет ложного баннера простоя', $('idleBanner').classList.contains('hidden'));

/* --- завершение смены --- */
$('btnFinish').click();
await sleep(30);
check('модалка подтверждения', visible('modal'));
$('modalOk').click();
await sleep(30);
check('итоги показаны', visible('viewSummary'));
check('процент выполнения на итогах', /%$/.test($('sumPct').textContent), $('sumPct').textContent);
check('в итогах 8 карточек', $('sumGrid').children.length === 8, String($('sumGrid').children.length));

/* --- история --- */
const raw = window.localStorage.getItem('stampcontrol_v1');
const state = JSON.parse(raw);
check('смена сохранена в истории', state.history.length === 1);
check('в истории 5 готово', state.history[0].good === 5, JSON.stringify(state.history[0]));
check('сдвиг сброшен', state.shift === null);

$('btnHistoryFromSum').click();
check('экран истории', visible('viewHistory'));
check('строка истории отрисована', $('histList').querySelectorAll('.hRow').length === 1);
check('итоги истории', $('histTotals').children.length === 5);

/* --- новая смена --- */
$('btnHistBack').click();
$('btnNewShift').click();
check('вернулись к настройке', visible('viewSetup'));

/* --- «как это работает» --- */
$('btnAbout').click();
check('справка открывается', visible('modal'));
$('modalCancel').click();

/* --- ошибки исполнения --- */
check('ошибок JS нет', errors.length === 0, errors.join(' | '));

window.close();
console.log(`\nИТОГ: ${passed} OK, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
