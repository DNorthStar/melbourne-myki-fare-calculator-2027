(() => {
  'use strict';

  const data = globalThis.MykiFareData;
  const engine = globalThis.MykiFareEngine;
  const byId = id => document.getElementById(id);
  const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
  const calendarDate = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const dollars = value => value === null ? '—' : money.format(value);
  const dateLabel = day => day === null ? '—' : calendarDate.format(new Date(day * 86_400_000));
  const treatments = { daily: 'Day cap', window: 'One fare window', free: 'Free travel', skip: 'Skip travel' };
  let settings = structuredClone(data.initial);
  let result = null;
  let activeView = 'plan';
  let pending;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }

  function fill(select, choices) {
    select.replaceChildren(...choices.map(([value, label]) => {
      const option = element('option', label);
      option.value = value;
      return option;
    }));
  }

  function field(label, control) {
    const wrapper = element('label', label, 'field');
    wrapper.append(control);
    return wrapper;
  }

  function makeButton(text, action) {
    const button = element('button', text, 'small-button');
    button.type = 'button';
    button.addEventListener('click', action);
    return button;
  }

  function control(type, value, onInput) {
    const input = element('input');
    input.type = type;
    input.value = value;
    input.addEventListener('input', () => onInput(input.value));
    return input;
  }

  function scheduleCalculation() {
    clearTimeout(pending);
    pending = setTimeout(update, 140);
  }

  function addRow(listId, items, item) {
    items.push(item);
    renderRepeatLists();
    byId(listId).lastElementChild?.querySelector('input')?.focus();
    scheduleCalculation();
  }

  function renderRepeatLists() {
    function group(name, items, entry, fields) {
      byId(name).replaceChildren(...items.map((item, index) => {
        const row = element('div', undefined, 'repeat-row');
        const title = element('div', undefined, 'block-title');
        title.append(element('strong', `${entry} ${index + 1}`));
        const remove = makeButton('Remove', () => {
          items.splice(index, 1);
          renderRepeatLists();
          scheduleCalculation();
        });
        remove.setAttribute('aria-label', `Remove ${entry.toLowerCase()} ${index + 1}`);
        title.append(remove);
        row.append(title, ...fields(item));
        return row;
      }));
    }

    group('windows', settings.windows, 'Window', item => {
      const label = control('text', item.label, value => { item.label = value; });
      label.placeholder = 'Optional';
      const dates = element('div', undefined, 'pair');
      dates.append(field('First travel date', control('date', item.start, value => { item.start = value; })),
        field('Last travel date', control('date', item.end, value => { item.end = value; })));
      return [field('Period name', label), dates];
    });

    group('exceptions', settings.exceptions, 'Exception', item => {
      const choice = element('select');
      fill(choice, Object.entries(treatments));
      choice.value = item.treatment;
      choice.addEventListener('change', () => { item.treatment = choice.value; });
      const fields = element('div', undefined, 'pair');
      fields.append(field('Date', control('date', item.date, value => { item.date = value; })), field('Fare treatment', choice));
      return [fields];
    });

    group('holidays', settings.holidayOverrides, 'Holiday override', item => {
      const choice = element('select');
      fill(choice, [['yes', 'Treat as a holiday'], ['no', 'Treat as a normal day']]);
      choice.value = item.isHoliday ? 'yes' : 'no';
      choice.addEventListener('change', () => { item.isHoliday = choice.value === 'yes'; });
      const fields = element('div', undefined, 'pair');
      fields.append(field('Date', control('date', item.date, value => { item.date = value; })), field('Holiday treatment', choice));
      return [fields];
    });
  }

  function renderWeekdays() {
    const grid = byId('weekdays');
    grid.replaceChildren(...['Day', 'Priority', 'How to charge'].map(title => element('span', title, 'column-label')));
    settings.weekdays.forEach((item, index) => {
      const day = engine.weekdays[index];
      const priority = element('select');
      fill(priority, Array.from({ length: 7 }, (_, n) => [n + 1, n + 1]));
      priority.value = item.priority;
      priority.setAttribute('aria-label', `${day} priority`);
      priority.addEventListener('change', () => {
        const next = Number(priority.value);
        const other = settings.weekdays.find(entry => entry.priority === next);
        if (other && other !== item) other.priority = item.priority;
        item.priority = next;
        renderWeekdays();
        grid.querySelectorAll('select')[index * 2].focus();
      });
      const timing = element('select');
      fill(timing, Object.entries(treatments).filter(([key]) => key !== 'skip'));
      timing.value = item.treatment;
      timing.setAttribute('aria-label', `${day} fare treatment`);
      timing.addEventListener('change', () => { item.treatment = timing.value; });
      grid.append(element('span', day, 'day-name'), priority, timing);
    });
  }

  const dateFields = {
    start: 'start', purchase: 'purchase', quoteDate: 'quote-date', promoStart: 'promo-start', promoEnd: 'promo-end', passStart: 'pass-start',
  };
  const customLabels = { twoHour: 'Two-hour fare', weekday: 'Weekday cap', weekend: 'Weekend and holiday cap',
    weekly: '7-day pass', long: 'Long pass per day', zones: 'Number of zones' };

  function populate() {
    fill(byId('route'), data.profiles.map(profile => [profile.id, profile.name]));
    fill(byId('passenger'), Object.entries(engine.passengers));
    fill(byId('frequency'), Array.from({ length: 7 }, (_, i) => [i + 1, `${i + 1} ${i === 0 ? 'day' : 'days'} per week`]));
    byId('route').value = settings.route;
    byId('passenger').value = settings.passenger;
    byId('frequency').value = settings.frequency;
    byId('mode').value = settings.mode;
    byId('advance-limit').value = settings.advanceLimit;
    byId('travel-holidays').checked = settings.travelHolidays;
    byId('early-bird').checked = Boolean(settings.earlyBird);
    byId('standard-rate').value = settings.standardRate * 100;
    byId('promotion-rate').value = settings.promotionRate * 100;
    byId('quote').value = settings.quote ?? '';
    for (const [name, id] of Object.entries(dateFields)) byId(id).value = settings[name];
    byId('custom-fields').replaceChildren(...Object.entries(customLabels).map(([key, label]) => {
      const input = control('number', settings.customFares[key], value => { settings.customFares[key] = value === '' ? NaN : Number(value); });
      input.min = key === 'zones' ? '1' : '0';
      input.step = key === 'zones' ? '1' : 'any';
      const wrapper = field(label, input);
      wrapper.dataset.customField = key;
      return wrapper;
    }));
    renderWeekdays();
    renderRepeatLists();
  }

  function readSettings() {
    const numeric = id => byId(id).value === '' ? NaN : Number(byId(id).value);
    const previousRoute = settings.route;
    settings.route = numeric('route');
    const earlyBird = byId('early-bird');
    earlyBird.disabled = !engine.earlyBirdRoutes.includes(settings.route);
    if (earlyBird.disabled || settings.route !== previousRoute) earlyBird.checked = false;
    settings.earlyBird = earlyBird.checked;
    settings.passenger = byId('passenger').value;
    settings.frequency = numeric('frequency');
    settings.advanceLimit = numeric('advance-limit');
    settings.mode = byId('mode').value;
    settings.travelHolidays = byId('travel-holidays').checked;
    settings.standardRate = numeric('standard-rate') / 100;
    settings.promotionRate = numeric('promotion-rate') / 100;
    settings.quote = byId('quote').value === '' ? null : numeric('quote');
    for (const [name, id] of Object.entries(dateFields)) settings[name] = byId(id).value;
  }

  function table(headers, rows, { numeric = [], wide = false, scroll = false, label, selected } = {}) {
    const container = element('div', undefined, `table-shell${scroll ? ' scroll-tall' : ''}`);
    container.setAttribute('role', 'region');
    container.setAttribute('aria-label', label);
    container.tabIndex = 0;
    const grid = element('table', undefined, wide ? 'wide-table' : '');
    const head = element('thead');
    const top = element('tr');
    headers.forEach((value, index) => {
      const cell = element('th', value, numeric.includes(index) ? 'numeric' : '');
      cell.scope = 'col';
      top.append(cell);
    });
    head.append(top);
    const body = element('tbody');
    rows.forEach((row, i) => {
      const line = element('tr', undefined, i === selected ? 'selected' : '');
      row.forEach((value, index) => line.append(element('td', value, numeric.includes(index) ? 'numeric' : '')));
      body.append(line);
    });
    grid.append(head, body);
    container.append(grid);
    return container;
  }

  function planTitle(passes, winner) {
    if (passes.length === 0) return winner.total === 0 ? 'No pass needed' : 'Use myki Money only';
    if (winner.id === 'quote') return 'Buy the quoted annual pass';
    if (passes.length === 1) return `Buy one ${passes[0].length}-day ${passes[0].type === 'discounted' ? 'discounted' : 'standard-price'} myki Pass`;
    if (passes.length === 2 && passes.every(pass => pass.type === 'discounted' && pass.length === passes[0].length)) {
      return `Buy two ${passes[0].length}-day discounted myki Passes`;
    }
    return `Buy ${passes.length} myki Passes in the order shown`;
  }

  function passType(type) {
    return { discounted: 'Discounted myki Pass', standard: 'Standard-price myki Pass', quote: 'Quoted annual pass' }[type];
  }

  function settingsSummary() {
    const chosen = engine.weekdays.filter((_, i) => settings.weekdays[i].priority <= settings.frequency);
    const list = new Intl.ListFormat('en-AU').format(chosen);
    const start = dateLabel(result.calendar[0].day);
    const end = dateLabel(result.calendar.at(-1).day);
    return `${result.profile.name} · ${engine.passengers[settings.passenger]} · ${list} · ${start} to ${end}${settings.mode === 'windows' ? ' · Travel windows' : ''}`;
  }

  function renderPlan() {
    const { selected, plan, profile, prices } = result;
    const winner = selected.ranked[0];
    const panel = element('section', undefined, 'recommendation');
    panel.append(element('p', 'Rank 1', 'eyebrow'), element('h2', planTitle(plan.passes, winner)));
    const dates = element('p', settingsSummary(), 'context-line');
    panel.append(dates);
    const totals = element('div', undefined, 'totals');
    for (const [label, value] of [['Estimated cost', winner.total], ['Saving vs myki Money', winner.saving]]) {
      const metric = element('div');
      metric.append(element('span', label), element('strong', dollars(value)));
      totals.append(metric);
    }
    panel.append(totals);
    const pieces = [panel];
    const schedule = element('section', undefined, 'box');
    schedule.append(element('h2', plan.passes.length ? 'Purchase and activation schedule' : 'Travel payment plan'));
    if (plan.passes.length) {
      schedule.append(element('p', `Pass coverage: ${profile.coverage}.`, 'supporting'));
      const names = ['Order', 'Buy on', 'Pass', 'Duration', 'Activate on', 'Last day covered', 'Price'];
      const rows = plan.passes.map((pass, i) => [i + 1, pass.buy === null ? 'Confirm with provider' : dateLabel(pass.buy),
        passType(pass.type), `${pass.length} days`, dateLabel(pass.activation), dateLabel(pass.expires), dollars(pass.price)]);
      schedule.append(table(names, rows, { numeric: [6], wide: true, label: 'Pass purchase and activation schedule' }));
      if (plan.passes.some(pass => pass.type === 'discounted')) {
        schedule.append(element('p', `If you’ve already loaded the pass, use a different myki for trips before you want it to start. Activate the pass before ${dateLabel(prices.expiry)}.`, 'note'));
      }
      if (plan.passes.some(pass => pass.type === 'quote' && pass.buy === null)) {
        schedule.append(element('p', 'Ask the provider to confirm the purchase date and the assumed activation window.', 'note'));
      }
    }
    const outside = plan.uncovered > 0 ? `${dollars(plan.uncovered)} of the estimated total is paid with myki Money on uncovered days.` :
      plan.passes.length ? 'These passes cover all your paid trips for the year.' : 'You have no paid travel days in this period.';
    schedule.append(element('p', outside, 'note'));
    pieces.push(schedule);

    const alternatives = element('section', undefined, 'box');
    alternatives.append(element('h2', 'Next-ranked options'));
    const alternativeList = element('div', undefined, 'alternatives');
    selected.ranked.slice(1, 3).forEach((option, i) => {
      const item = element('div', undefined, 'alternative');
      item.append(element('strong', `Rank ${i + 2}. ${option.name}`), element('strong', dollars(option.total), 'price'),
        element('span', option.total === winner.total ? `Same estimated cost as Rank 1. ${option.detail}` : `${dollars(option.saving)} saving. ${option.detail}`));
      alternativeList.append(item);
    });
    alternatives.append(alternativeList);
    pieces.push(alternatives);
    byId('panel-plan').replaceChildren(...pieces);
    byId('status').textContent = `Updated recommendation. ${planTitle(plan.passes, winner)}. Estimated cost ${dollars(winner.total)}.`;
  }

  function renderFrequencies() {
    const names = ['Days per week', 'Travel days', 'myki Money', 'Standard-price passes', 'Up to one advance pass', 'Up to two advance passes',
      'One 365-day pass', 'Other quote', 'Lowest cost', 'Saving'];
    const rows = result.rows.map(row => [row.frequency, row.travelDays, ...row.totals.map(dollars), dollars(row.ranked[0].total), dollars(row.ranked[0].saving)]);
    byId('frequency-table').replaceChildren(table(names, rows, { numeric: [1,2,3,4,5,6,7,8,9], wide: true,
      label: 'Costs by travel frequency', selected: settings.frequency - 1 }));
    drawChart();
  }

  function drawChart() {
    if (!result || activeView !== 'frequencies') return;
    const canvas = byId('fare-chart');
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const density = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    const ctx = canvas.getContext('2d');
    ctx.scale(density, density);
    ctx.font = '12px system-ui';
    const left = 55, right = width - 12, top = 12, bottom = height - 32;
    const maximum = Math.max(...result.rows.map(row => row.baseline));
    const tick = Math.max(1, Math.ceil(maximum / 4 / 25) * 25);
    const x = index => left + (right - left) * index / 6;
    const y = value => bottom - (bottom - top) * value / (tick * 4);
    for (let i = 0; i <= 4; i++) {
      ctx.strokeStyle = '#dce8e2';
      ctx.beginPath(); ctx.moveTo(left, y(i * tick)); ctx.lineTo(right, y(i * tick)); ctx.stroke();
      ctx.textAlign = 'right'; ctx.fillStyle = '#385e53';
      ctx.fillText(`$${(i * tick).toLocaleString('en-AU')}`, left - 7, y(i * tick) + 4);
    }
    ctx.textAlign = 'center';
    for (let index = 0; index < 7; index++) ctx.fillText(index + 1, x(index), bottom + 21);
    function line(values, color, dashed) {
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = color;
      ctx.setLineDash(dashed ? [5, 4] : []);
      ctx.beginPath();
      values.forEach((value, i) => (i ? ctx.lineTo(x(i), y(value)) : ctx.moveTo(x(i), y(value))));
      ctx.stroke();
      ctx.fillStyle = color;
      values.forEach((value, i) => { ctx.beginPath(); ctx.arc(x(i), y(value), 3.2, 0, 2 * Math.PI); ctx.fill(); });
    }
    line(result.rows.map(row => row.baseline), '#547879', true);
    line(result.rows.map(row => row.ranked[0].total), '#087d5d', false);
  }

  function renderLengths() {
    const lengthComparison = engine.compareLengths(result, settings);
    if (!lengthComparison.rows.length) {
      byId('pass-start-note').textContent = 'No eligible paid trip on or after this date for the selected fare profile.';
      byId('lengths-table').replaceChildren();
      return;
    }
    byId('pass-start-note').textContent = `First paid travel day for this comparison: ${dateLabel(lengthComparison.firstPaid)}. ${lengthComparison.rows.length} durations ranked by total cost.`;
    const names = ['Rank', 'Duration', 'Last day covered', 'myki Money outside pass', 'Standard pass price', 'Discounted pass price',
      'Total at standard price', 'Total with discount', 'Lowest total', 'Saving'];
    const rows = lengthComparison.rows.map((row, i) => [i + 1, `${row.length} days`, dateLabel(row.expires), dollars(row.outside), dollars(row.standard),
      dollars(row.advance), dollars(row.totalStandard), dollars(row.totalAdvance), dollars(row.lowest), dollars(row.saving)]);
    byId('lengths-table').replaceChildren(table(names, rows, { numeric: [0,3,4,5,6,7,8,9], wide: true, scroll: true, label: 'All 339 valid pass lengths', selected: 0 }));
  }

  function renderZones() {
    const metric = byId('zone-metric').value === 'savings' ? 'savings' : 'baseline';
    const header = ['Fare profile', ...Array.from({ length: 7 }, (_, i) => `${i + 1} ${i ? 'days' : 'day'}`), 'Annual pass price'];
    const rows = engine.compareZones(result, settings, data).map(row => [row.name, ...row[metric].map(dollars), dollars(row.annual)]);
    byId('zone-table').replaceChildren(table(header, rows, { numeric: [1,2,3,4,5,6,7,8], wide: true, scroll: true, label: 'Fare profiles by zone', selected: settings.route }));
  }

  function renderDaily() {
    const showOnlyUncovered = byId('uncovered-only').checked;
    const dates = result.plan.breakdown.filter(day => !showOnlyUncovered || day.paid > 0);
    byId('daily-detail').textContent = `${dates.length} ${dates.length === 1 ? 'travel date' : 'travel dates'} shown. ${dollars(result.plan.uncovered)} is paid with myki Money in the full forecast.`;
    const rows = dates.map(day => [dateLabel(day.day), engine.weekdays[day.weekday], day.covered >= 0 ? `Pass ${day.covered + 1}` : day.cost === 0 ? 'Free travel' : 'myki Money', dollars(day.paid)]);
    byId('daily-table').replaceChildren(rows.length ? table(['Travel date', 'Day', 'How to pay', 'myki Money'], rows,
      { numeric: [3], scroll: true, label: 'Daily travel payments' }) : element('p', 'No travel dates match this selection.', 'note'));
  }

  const views = { plan: renderPlan, frequencies: renderFrequencies, lengths: renderLengths, zones: renderZones, daily: renderDaily };
  const tabButtons = Array.from(document.querySelectorAll('[data-view]'));

  function showView(name) {
    activeView = name;
    for (const tab of tabButtons) {
      const isActive = tab.dataset.view === name;
      tab.setAttribute('aria-selected', String(isActive));
      tab.tabIndex = isActive ? 0 : -1;
      byId(tab.getAttribute('aria-controls')).hidden = !isActive || !result;
    }
    if (result) views[name]();
  }

  function update() {
    readSettings();
    const profile = data.profiles[settings.route];
    byId('route-detail').textContent = profile ? profile.service : '';
    byId('custom-panel').hidden = !profile?.custom;
    document.querySelectorAll('[data-custom-field="weekly"], [data-custom-field="long"]').forEach(node => { node.hidden = profile?.custom === 'money'; });
    byId('windows-panel').hidden = settings.mode !== 'windows';
    const chosen = engine.weekdays.filter((_, i) => settings.weekdays[i].priority <= settings.frequency);
    byId('weekly-detail').textContent = `Travel days: ${new Intl.ListFormat('en-AU').format(chosen)}.`;
    const computed = engine.calculate(settings, data);
    const errors = byId('errors');
    if (computed.errors.length) {
      result = null;
      const list = element('ul');
      list.append(...computed.errors.map(message => element('li', message)));
      errors.replaceChildren(element('strong', 'Check your travel settings'), list);
      errors.hidden = false;
    } else {
      errors.hidden = true;
      result = computed;
    }
    showView(activeView);
  }

  tabButtons.forEach((tab, index) => {
    tab.addEventListener('click', () => showView(tab.dataset.view));
    tab.addEventListener('keydown', event => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      let next = (index + (event.key === 'ArrowLeft' ? -1 : 1) + tabButtons.length) % tabButtons.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabButtons.length - 1;
      tabButtons[next].focus();
      showView(tabButtons[next].dataset.view);
    });
  });

  const planner = byId('planner');
  planner.addEventListener('input', scheduleCalculation);
  planner.addEventListener('change', scheduleCalculation);
  planner.addEventListener('submit', event => {
    event.preventDefault();
    clearTimeout(pending);
    activeView = 'plan';
    update();
    if (matchMedia('(max-width: 760px)').matches) byId('results').scrollIntoView({ block: 'start' });
  });
  byId('pass-start').addEventListener('input', scheduleCalculation);
  byId('zone-metric').addEventListener('change', () => { if (result) renderZones(); });
  byId('uncovered-only').addEventListener('change', () => { if (result) renderDaily(); });
  byId('add-window').addEventListener('click', () => addRow('windows', settings.windows, { label: '', start: '', end: '' }));
  byId('add-exception').addEventListener('click', () => addRow('exceptions', settings.exceptions, { date: '', treatment: 'skip' }));
  byId('add-holiday').addEventListener('click', () => addRow('holidays', settings.holidayOverrides, { date: '', isHoliday: true }));
  byId('reset').addEventListener('click', () => {
    settings = structuredClone(data.initial);
    populate();
    activeView = 'plan';
    update();
  });
  window.addEventListener('resize', drawChart);

  const referenceRows = data.profiles.filter(profile => !profile.custom).map(profile => [profile.name, dollars(profile.twoHour),
    dollars(profile.weekday), dollars(profile.weekend), dollars(profile.weekly), dollars(profile.long)]);
  byId('fare-source-table').append(table(['Fare profile', 'Two-hour fare', 'Weekday cap', 'Weekend cap', '7-day pass', 'Long pass per day'],
    referenceRows, { numeric: [1,2,3,4,5], wide: true, label: 'Standard full-fare prices' }));
  for (const source of data.sources) {
    const item = element('li');
    const link = element('a', source.label.replace(/^(.*?) \| /, '$1. '));
    link.href = source.url;
    item.append(link);
    byId('source-list').append(item);
  }
  populate();
  update();
})();
