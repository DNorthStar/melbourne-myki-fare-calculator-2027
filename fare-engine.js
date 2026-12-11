(() => {
  'use strict';

  const daysInForecast = 365;
  const millisecondsPerDay = 86_400_000;
  const legalLengths = [7, ...Array.from({ length: 338 }, (_, i) => i + 28)];
  const optimizedLengths = [...legalLengths.slice(0, 298), 365];
  const earlyBirdRoutes = [0, 1, 2];
  const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const passengers = { full: 'Full fare', concession: 'Concession', weekend: 'Eligible for free weekends', free: 'Youth or free pass' };
  const strategies = [
    ['money', 'myki Money only', 'Pay as you go on travel days.'],
    ['standard', 'Passes at standard prices', 'Buy standard-price passes when they save money and use myki Money for other days.'],
    ['one', 'Up to one discounted pass bought in advance', 'Allow one advance purchase. Use standard-price passes or myki Money for other days.'],
    ['two', 'Up to two discounted passes bought in advance', 'Allow two advance purchases. Use standard-price passes or myki Money for other days.'],
    ['annual', 'One 365-day myki Pass', 'Activate one annual pass on your first paid travel day.'],
    ['quote', 'Quoted annual pass', 'Use the equivalent 365-day offer entered in the calculator.'],
  ];

  function dayNumber(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return null;
    const ms = Date.parse(`${value}T00:00:00Z`);
    const day = ms / millisecondsPerDay;
    return Number.isInteger(day) && isoDate(day) === value ? day : null;
  }

  function isoDate(day) {
    return new Date(day * millisecondsPerDay).toISOString().slice(0, 10);
  }

  const round = value => Math.round((value + 1e-9) * 100) / 100;
  const dailyRound = value => Math.floor(Math.round(value * 1e8) / 1e6) / 100;

  function resolveProfile(settings, data, route = settings.route) {
    const profile = data.profiles.find(item => item.id === route);
    if (!profile?.custom) return profile;
    const fares = { ...settings.customFares };
    if (profile.custom === 'money') {
      fares.weekly = 0;
      fares.long = 0;
    }
    return { ...profile, ...fares };
  }

  function validate(settings, data) {
    const errors = [];
    const dateRange = dayNumber(settings.start);
    if (dateRange === null || settings.start < '2026-12-01' || settings.start > '2028-01-02') {
      errors.push('Choose a forecast start between 1 December 2026 and 2 January 2028.');
    }
    if (!resolveProfile(settings, data) || !Object.hasOwn(passengers, settings.passenger)) errors.push('Choose a fare profile and passenger type.');
    if (!Number.isInteger(settings.frequency) || settings.frequency < 1 || settings.frequency > 7) errors.push('Choose between one and seven travel days per week.');
    if (![0, 1, 2].includes(settings.advanceLimit)) errors.push('Choose a maximum of zero, one or two advance purchases.');
    if (settings.weekdays.length !== 7 || new Set(settings.weekdays.map(item => item.priority)).size !== 7 ||
      settings.weekdays.some(item => ![1, 2, 3, 4, 5, 6, 7].includes(item.priority) || !['daily', 'window', 'free'].includes(item.treatment))) {
      errors.push('Give each weekday a unique priority from 1 to 7.');
    }
    if (settings.mode === 'windows') {
      const rows = settings.windows.filter(item => item.start || item.end);
      if (!rows.length || rows.some(item => dayNumber(item.start) === null || dayNumber(item.end) === null || item.start > item.end)) {
        errors.push('Enter at least one travel window. Each used row needs a start date and an end date in order.');
      }
    }
    if (dayNumber(settings.promoStart) === null || dayNumber(settings.promoEnd) === null || settings.promoStart >= settings.promoEnd) {
      errors.push('Enter a valid promotion start and standard-price return date.');
    }
    if (!Number.isFinite(settings.standardRate) || settings.standardRate <= 0 || settings.promotionRate < 0 || settings.promotionRate > 1 || !Number.isFinite(settings.promotionRate)) {
      errors.push('Enter a positive standard fare percentage and a promotion price percentage between 0 and 100.');
    }
    if (settings.quote !== null && (!Number.isFinite(settings.quote) || settings.quote < 0)) errors.push('Enter a non-negative annual quote, or leave it blank.');
    const profile = resolveProfile(settings, data);
    if (profile?.custom && (['twoHour','weekday','weekend'].some(key => !Number.isFinite(profile[key]) || profile[key] < 0) ||
      (profile.custom === 'pass' && ['weekly','long'].some(key => !Number.isFinite(profile[key]) || profile[key] <= 0)))) {
      errors.push('Enter valid fares for your custom route.');
    }
    return errors;
  }

  function prepareCalendar(settings, data) {
    const start = dayNumber(settings.start);
    const windows = settings.windows.filter(item => item.start && item.end).map(item => [dayNumber(item.start), dayNumber(item.end)]);
    const exceptions = new Map();
    for (const item of settings.exceptions) if (item.date && !exceptions.has(item.date)) exceptions.set(item.date, item.treatment);
    const holidayOverrides = new Map(settings.holidayOverrides.filter(item => item.date).map(item => [item.date, item.isHoliday]));
    return Array.from({ length: daysInForecast }, (_, index) => {
      const day = start + index;
      const date = isoDate(day);
      const weekday = (day + 3) % 7;
      const weekend = weekday >= 5;
      const holiday = holidayOverrides.get(date) ?? Object.hasOwn(data.holidays, date);
      const treatment = exceptions.get(date) ?? settings.weekdays[weekday].treatment;
      const inScope = (settings.mode === 'year' || windows.some(([from, to]) => day >= from && day <= to)) &&
        treatment !== 'skip' && (settings.travelHolidays || !holiday);
      return { day, date, weekday, weekend, holiday, treatment, inScope, priority: settings.weekdays[weekday].priority,
        earlyBird: settings.earlyBird && !weekend && !exceptions.has(date),
        christmas: date.endsWith('-12-25'), promotional: date >= settings.promoStart && date < settings.promoEnd };
    });
  }

  function baseFare(day, profile, settings) {
    if (day.christmas || day.treatment === 'free' || day.treatment === 'skip' || settings.passenger === 'free' ||
      (day.weekend && settings.passenger === 'weekend')) return 0;
    const cap = day.weekend || day.holiday ? profile.weekend : profile.weekday;
    const earlyBirdReturn = day.earlyBird && earlyBirdRoutes.includes(profile.id) && profile.id === settings.route;
    const fare = day.treatment === 'window' || earlyBirdReturn ? Math.min(profile.twoHour, cap) : cap;
    return dailyRound(fare * passengerShare(settings) * (day.promotional ? settings.promotionRate : settings.standardRate));
  }

  function passengerShare(settings) {
    return settings.passenger === 'full' ? 1 : settings.passenger === 'free' ? 0 : 0.5;
  }

  function passPrices(profile, settings) {
    const share = passengerShare(settings);
    const standard = [profile.weekly, profile.long].map(value => value * share * settings.standardRate);
    const advance = [profile.weekly, profile.long].map(value => value * share * settings.promotionRate);
    const available = standard.every(value => value > 0);
    const purchase = dayNumber(settings.purchase);
    const date = new Date(purchase * millisecondsPerDay);
    const lastDayNextYear = new Date(Date.UTC(date.getUTCFullYear() + 1, date.getUTCMonth() + 1, 0)).getUTCDate();
    const expiry = purchase === null ? null : Date.UTC(date.getUTCFullYear() + 1, date.getUTCMonth(), Math.min(date.getUTCDate(), lastDayNextYear)) / millisecondsPerDay;
    const eligible = available && purchase !== null && settings.purchase >= settings.promoStart && settings.purchase < settings.promoEnd && settings.promotionRate < settings.standardRate;
    const contains = firstDay => eligible && firstDay >= purchase && firstDay < expiry;
    const price = (length, discounted = false) => {
      const pair = discounted ? advance : standard;
      return length === 7 ? pair[0] : Math.min(length, 325) * pair[1];
    };
    return { available, eligible, purchase, expiry, contains, price };
  }

  function prefixOf(costs) {
    const prefix = [0];
    for (const value of costs) prefix.push(prefix.at(-1) + value);
    return prefix;
  }

  function solve(costs, calendar, prices, maxAdvance) {
    const totals = Array.from({ length: maxAdvance + 1 }, () => new Float64Array(costs.length + 1));
    const choices = Array.from({ length: maxAdvance + 1 }, () => new Int16Array(costs.length));
    const passOptions = [false, true].map(discounted => optimizedLengths.map(length => [length, prices.price(length, discounted)]));

    for (let remaining = 0; remaining <= maxAdvance; remaining++) {
      for (let index = costs.length - 1; index >= 0; index--) {
        let best = costs[index] + totals[remaining][index + 1];
        let choice = 0;
        if (prices.available && costs[index] > 0) {
          const allowed = remaining > 0 && prices.contains(calendar[index].day) ? 2 : 1;
          for (let type = 0; type < allowed; type++) {
            for (const [length, price] of passOptions[type]) {
              const total = price + totals[remaining - type][Math.min(costs.length, index + length)];
              if (total < best - 1e-7) {
                best = total;
                choice = type ? -length : length;
              }
            }
          }
        }
        totals[remaining][index] = best;
        choices[remaining][index] = choice;
      }
    }
    return { totals, choices };
  }

  function singleAnnual(calendar, costs, prices, settings) {
    const first = costs.findIndex(value => value > 0);
    if (first < 0 || !prices.available) return null;
    const activation = calendar[first].day;
    const discounted = settings.advanceLimit > 0 && prices.contains(activation);
    return { activation, length: 365, expires: activation + 364, buy: discounted ? prices.purchase : activation,
      type: discounted ? 'discounted' : 'standard', price: prices.price(365, discounted) };
  }

  function trace(row, calendar, prices, settings) {
    const winner = row.ranked[0];
    let passes = [];
    if (winner.id === 'annual') passes = [row.annualPass];
    else if (winner.id === 'quote') {
      const activation = row.firstPaid;
      const buy = dayNumber(settings.quoteDate);
      passes = [{ activation, length: 365, expires: activation + 364,
        buy: buy !== null && buy <= activation ? buy : null, type: 'quote', price: settings.quote }];
    } else if (winner.id !== 'money') {
      let remaining = { standard: 0, one: 1, two: 2 }[winner.id];
      for (let index = 0; index < calendar.length;) {
        const choice = row.solution.choices[remaining][index];
        if (!choice) { index++; continue; }
        const length = Math.abs(choice);
        const discounted = choice < 0;
        const activation = calendar[index].day;
        passes.push({ activation, length, expires: activation + length - 1, buy: discounted ? prices.purchase : activation,
          type: discounted ? 'discounted' : 'standard', price: prices.price(length, discounted) });
        remaining -= Number(discounted);
        index += length;
      }
    }
    passes.sort((a, b) => (a.buy ?? a.activation) - (b.buy ?? b.activation) || a.activation - b.activation);
    let uncovered = 0;
    const breakdown = calendar.filter(day => day.inScope && day.priority <= row.frequency).map(day => {
      const cost = row.costs[day.day - calendar[0].day];
      const covered = passes.findIndex(pass => pass.activation <= day.day && day.day <= pass.expires);
      const paid = covered < 0 ? cost : 0;
      uncovered += paid;
      return { ...day, covered, paid, cost };
    });
    return { passes, uncovered: round(uncovered), breakdown };
  }

  function calculate(settings, data) {
    const errors = validate(settings, data);
    if (errors.length) return { errors };
    const profile = resolveProfile(settings, data);
    const prices = passPrices(profile, settings);
    const calendar = prepareCalendar(settings, data);
    const daily = calendar.map(day => baseFare(day, profile, settings));
    const rows = Array.from({ length: 7 }, (_, index) => {
      const frequency = index + 1;
      const travels = calendar.map(day => day.inScope && day.priority <= frequency);
      const costs = daily.map((fare, i) => travels[i] ? fare : 0);
      const prefix = prefixOf(costs);
      const baseline = round(prefix.at(-1));
      const solution = solve(costs, calendar, prices, settings.advanceLimit);
      const annualPass = singleAnnual(calendar, costs, prices, settings);
      const totals = [baseline, round(solution.totals[0][0]),
        settings.advanceLimit >= 1 ? round(solution.totals[1][0]) : null,
        settings.advanceLimit >= 2 ? round(solution.totals[2][0]) : null,
        annualPass ? round(annualPass.price) : null, baseline > 0 && settings.quote !== null ? round(settings.quote) : null];
      const ranked = strategies.map(([id, name, detail], i) => ({ id, name, detail, total: totals[i],
        saving: totals[i] === null ? null : round(baseline - totals[i]) })).filter(item => item.total !== null).sort((a, b) => a.total - b.total);
      const first = costs.findIndex(cost => cost > 0);
      return { frequency, travelDays: travels.filter(Boolean).length, firstPaid: calendar[first]?.day ?? null,
        baseline, costs, prefix, solution, annualPass, totals, ranked };
    });
    const selected = rows[settings.frequency - 1];
    return { errors: [], calendar, prices, profile, rows, selected, plan: trace(selected, calendar, prices, settings) };
  }

  function compareLengths(result, settings) {
    const { calendar, selected, prices } = result;
    const requested = dayNumber(settings.passStart) ?? calendar[0].day;
    const first = calendar.findIndex((day, index) => day.day >= requested && selected.costs[index] > 0);
    if (first < 0 || !prices.available) return { firstPaid: null, rows: [] };
    const firstPaid = calendar[first].day;
    const discounted = prices.contains(firstPaid);
    const rows = legalLengths.map(length => {
      const covered = selected.prefix[Math.min(first + length, calendar.length)] - selected.prefix[first];
      const outside = round(selected.baseline - covered);
      const standard = round(prices.price(length));
      const advance = discounted ? round(prices.price(length, true)) : null;
      const totalStandard = round(outside + standard);
      const totalAdvance = advance === null ? null : round(outside + advance);
      const lowest = Math.min(totalStandard, totalAdvance ?? Infinity);
      return { length, expires: firstPaid + length - 1, outside, standard, advance, totalStandard, totalAdvance, lowest,
        covered: round(covered), saving: round(selected.baseline - lowest) };
    }).sort((a, b) => a.lowest - b.lowest || b.length - a.length);
    return { firstPaid, rows };
  }

  function compareZones(result, settings, data) {
    return data.profiles.map(listed => {
      const profile = resolveProfile(settings, data, listed.id);
      const price = passPrices(profile, settings);
      const baseline = Array(7).fill(0);
      for (const day of result.calendar) {
        if (!day.inScope) continue;
        const fare = baseFare(day, profile, settings);
        for (let index = day.priority - 1; index < baseline.length; index++) baseline[index] += fare;
      }
      const annual = price.available ? round(price.price(365, price.contains(result.calendar[0].day))) : null;
      return { name: profile.name, baseline: baseline.map(round), annual,
        savings: baseline.map(amount => annual === null ? null : round(amount - annual)) };
    });
  }

  globalThis.MykiFareEngine = { calculate, compareLengths, compareZones, dayNumber, isoDate, weekdays, passengers, strategies, earlyBirdRoutes };
})();
