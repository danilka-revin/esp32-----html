/* Функциональный тест «Штамп-Контроль» (jsdom):
   смена → штампы → брак → отмена → пауза → завершение → история
   + спектр темпа + проверка отсутствия эмодзи в интерфейсе. */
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

/* --- спектр темпа: чистая функция --- */
const PS = window.StampControl.paceState;
const DUR = 480 * 60000;
check('спектр: начало смены — в темпе', PS(0, DUR, 0, 600).key === 'green');
check('спектр: отстаёшь — красный', PS(DUR * 0.9, DUR, 10, 600).key === 'red');
check('спектр: ниже темпа — жёлтый', PS(DUR * 0.5, DUR, 270, 600).key === 'amber');
check('спектр: в темпе — зелёный', PS(DUR * 0.5, DUR, 310, 600).key === 'green');
check('спектр: перегоняешь — синий', PS(DUR * 0.1, DUR, 200, 600).key === 'blue');
check('спектр: план выполнен — зелёный', PS(DUR, DUR, 600, 600).key === 'green'
  && PS(DUR, DUR, 600, 600).label === 'План выполнен');

/* --- старт: экран настройки --- */
check('загрузка: экран настройки', visible('viewSetup'));
check('легенда спектра на экране настройки', !!document.querySelector('.spectrumLegend'));
check('план по умолчанию 600', $('inPlan').value === '600', $('inPlan').value);
check('темп связан с планом', $('inRate').value === '75', $('inRate').value);
check('смена задаётся в минутах (поле inDurMin)', $('inDurMin') && $('inDurMin').value === '480',
  $('inDurMin') ? $('inDurMin').value : 'нет поля');

$('inDurMin').value = '720';
$('inDurMin').dispatchEvent(new window.Event('input', { bubbles: true }));
check('темп пересчитан для 720 мин', $('inRate').value === '50', $('inRate').value);
document.querySelector('#durChips .chip[data-min="720"]').click();
check('чип выставляет минуты', $('inDurMin').value === '720', $('inDurMin').value);
document.querySelector('#durChips .chip[data-min="480"]').click();
check('возврат на 480 мин', $('inDurMin').value === '480' && $('inRate').value === '75',
  $('inDurMin').value + '/' + $('inRate').value);

check('нет вызовов structuredClone (совместимо со старыми браузерами)', !html.includes('structuredClone('));

/* --- начало смены --- */
$('btnStart').click();
check('после «Начать» экран смены', visible('viewShift'));
check('лампа шапки: зелёная, в темпе',
  $('statusChip').classList.contains('s-green') && $('statusChipTxt').textContent === 'В темпе',
  $('statusChip').className + '/' + $('statusChipTxt').textContent);
check('бейдж темпа зелёный', $('paceBadge').className.includes('p-green'), $('paceBadge').className);

/* --- 5 штампов (дебаунс 350 мс) --- */
for (let i = 0; i < 5; i++) { $('btnStamp').click(); await sleep(380); }
check('5 штампов → счётчик 5', $('goodCount').textContent.replace(/\s/g, '') === '5', $('goodCount').textContent);
check('осталось 595', $('leftCount').textContent.replace(/\s/g, '') === '595', $('leftCount').textContent);
check('прогноз: успеваю', $('forecastBadge').textContent.includes('Успеваю')
  && !$('forecastBadge').textContent.includes('Не успеваю'), $('forecastBadge').textContent);

/* --- брак --- */
$('btnDefect').click(); await sleep(380);
check('брак 1 шт', $('badCount').textContent === '1', $('badCount').textContent);
check('счётчик брака на кнопке', $('defCnt').textContent === '1' && $('defCnt').classList.contains('on'), $('defCnt').textContent);
check('время на брак на смене', /^\d{1,2}:\d{2}(:\d{2})?$/.test($('badTime').textContent), $('badTime').textContent);
check('badTimeMs: доля брака × время', window.StampControl.badTimeMs(6, 2, 60000) === 20000,
  String(window.StampControl.badTimeMs(6, 2, 60000)));
check('badTimeMs: без брака — 0', window.StampControl.badTimeMs(6, 0, 60000) === 0);
check('всего 6', $('totalCount').textContent === '6', $('totalCount').textContent);
check('брак % = 16,7%', $('badPct').textContent.includes('16,7'), $('badPct').textContent);

/* --- отмена --- */
$('btnUndo').click();
check('undo убирает брак', $('badCount').textContent === '0' && $('totalCount').textContent === '5',
  $('badCount').textContent + '/' + $('totalCount').textContent);

/* --- пауза --- */
$('btnPause').click();
check('оверлей паузы открыт', visible('pauseOverlay'));
check('чип: перерыв, янтарная лампа',
  $('statusChip').classList.contains('s-amber') && $('statusChipTxt').textContent === 'Перерыв',
  $('statusChip').className + '/' + $('statusChipTxt').textContent);
await sleep(400);
$('btnResume').click();
check('оверлей паузы закрыт', !visible('pauseOverlay'));
check('после паузы лампа снова зелёная', $('statusChip').classList.contains('s-green'));

check('нет ложного баннера простоя', $('idleBanner').classList.contains('hidden'));

/* --- завершение смены --- */
$('btnFinish').click();
await sleep(30);
check('модалка подтверждения', visible('modal'));
$('modalOk').click();
await sleep(30);
check('итоги показаны', visible('viewSummary'));
check('процент выполнения на итогах', /%$/.test($('sumPct').textContent), $('sumPct').textContent);
check('в итогах 9 карточек', $('sumGrid').children.length === 9, String($('sumGrid').children.length));
check('итоги: время на брак', $('sumGrid').textContent.includes('Время на брак'));

/* --- история --- */
const state = JSON.parse(window.localStorage.getItem('stampcontrol_v1'));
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

$('btnAbout').click();
check('справка открывается', visible('modal'));
$('modalCancel').click();

/* --- unslop: в интерфейсе нет эмодзи --- */
const EMOJI = ['🏭','📋','🔔','🎯','🔮','⏳','⚠️','▶','⏸','🏁','↩','📚','💡','🏆','📈','💪','🎉','🗑','⬇','⚙️','☕','⭐','🔥','⏱','✅','⛔','🍀','👋','⚒'];
const uiText = document.getElementById('app').textContent + document.getElementById('pauseOverlay').textContent;
const found = EMOJI.filter(e => uiText.includes(e));
check('эмодзи в интерфейсе нет', found.length === 0, found.join(' '));

/* --- unslop: нет восклицательных знаков в тексте --- */
check('нет восклицательных знаков', !uiText.includes('!'));

check('ошибок JS нет', errors.length === 0, errors.join(' | '));

window.close();
console.log(`\nИТОГ: ${passed} OK, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
