/*
 * Интерфейс калькулятора ОСАГО: мастер из 5 шагов + результат.
 * Зависит от data.js (window.OSAGO_DATA) и calc.js (window.OSAGO_CALC).
 */
(function () {
  'use strict';

  const D = window.OSAGO_DATA;
  const C = window.OSAGO_CALC;

  const TOTAL_STEPS = 5;
  const LAST_INPUT_STEP = 4;
  const RESULT_STEP = 5;
  const MAX_DRIVERS = 8;
  const STEP_NAMES = ['Тип ТС', 'Детали', 'Регион', 'Водители', 'Период'];
  const PERIOD_LABELS = {
    3: '3 месяца', 4: '4 месяца', 5: '5 месяцев', 6: '6 месяцев',
    7: '7 месяцев', 8: '8 месяцев', 9: '9 месяцев', 12: '10–12 месяцев'
  };
  const DRIVER_PLURAL = ['водитель', 'водителя', 'водителей'];

  // ------------------------- Форматирование -------------------------

  const nfMoney = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
  const fmtMoney = (v) => nfMoney.format(Math.round(v));
  const fmtNum = (v, frac) => Number(v).toLocaleString('ru-RU', { maximumFractionDigits: frac == null ? 3 : frac });
  const fmtCoef = (v) => Number(v).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
  const plural = (n, forms) => {
    const n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return forms[1];
    return forms[2];
  };

  // ------------------------- Состояние -------------------------

  function newDriver() {
    return { age: '', exp: '', kbm: D.defaultKbmClass };
  }

  const state = {
    step: 0,
    maxStep: 0,
    vehicleType: null,
    owner: 'individual',
    brand: '',          // '' | 'other' | название марки
    model: 0,
    hp: '',
    regionId: '',
    territoryIndex: null,
    driverMode: 'limited', // 'limited' | 'unlimited'
    drivers: [newDriver()],
    unlimitedKbm: D.defaultKbmClass,
    months: 12
  };

  let uiErrors = { drivers: {}, detail: '', region: '' };
  let el = {};

  // ------------------------- Вспомогательные функции -------------------------

  function currentBrand() {
    if (!state.brand || state.brand === 'other') return null;
    return D.brands.find((b) => b.name === state.brand) || null;
  }

  function currentModelHp() {
    const b = currentBrand();
    if (!b) return null;
    const m = b.models[state.model] || b.models[0];
    return m ? m[1] : null;
  }

  function stepDone(i) {
    const vt = C.getVehicleType(state.vehicleType);
    if (i === 0) return !!vt;
    if (i === 1) {
      if (!vt) return false;
      if (vt.carChoice && !state.brand) return false;
      if (vt.kmType) {
        const hp = Number(String(state.hp).replace(',', '.'));
        if (state.hp === '' || state.hp == null || !Number.isFinite(hp) || hp <= 0 || hp > 1500) return false;
      }
      return true;
    }
    if (i === 2) {
      return !!(vt && state.regionId && C.getTerritory(state.regionId, state.territoryIndex, vt));
    }
    if (i === 3) {
      if (!vt) return false;
      if (state.driverMode === 'unlimited') {
        if (state.owner === 'legal') return C.getKbm(state.unlimitedKbm) != null;
        return true;
      }
      return state.drivers.length > 0 && state.drivers.every((d) => C.validateDriver(vt, d).ok);
    }
    if (i === 4) return !!C.getKs(state.months);
    return false;
  }

  // ------------------------- Навигация -------------------------

  function scrollToWizard() {
    if (!el.wizard) return;
    const top = el.wizard.getBoundingClientRect().top + window.scrollY - 14;
    if (Math.abs(window.scrollY - top) > 6) {
      window.scrollTo({ top, behavior: 'smooth' });
    }
  }

  function goTo(step) {
    if (step === state.step || step < 0 || step > RESULT_STEP) return;
    if (step !== RESULT_STEP && step > state.maxStep) return;
    state.step = step;
    renderAll();
    scrollToWizard();
  }

  function handleNext() {
    if (!validateStep(state.step)) return;
    if (state.step === LAST_INPUT_STEP) {
      state.step = RESULT_STEP;
    } else {
      state.step += 1;
      state.maxStep = Math.max(state.maxStep, state.step);
    }
    renderAll();
    scrollToWizard();
  }

  function restart() {
    if (!window.confirm('Начать новый расчёт? Введённые данные будут сброшены.')) return;
    state.step = 0;
    state.maxStep = 0;
    state.vehicleType = null;
    state.owner = 'individual';
    state.brand = '';
    state.model = 0;
    state.hp = '';
    state.regionId = '';
    state.territoryIndex = null;
    state.driverMode = 'limited';
    state.drivers = [newDriver()];
    state.unlimitedKbm = D.defaultKbmClass;
    state.months = 12;
    uiErrors = { drivers: {}, detail: '', region: '' };
    renderAll();
    scrollToWizard();
  }

  // ------------------------- Валидация шагов -------------------------

  function validateStep(step) {
    if (step === 0) return !!state.vehicleType;
    if (step === 1) return validateDetails();
    if (step === 2) return validateRegion();
    if (step === 3) return validateDriversStep();
    return !!C.getKs(state.months);
  }

  function validateDetails() {
    const vt = C.getVehicleType(state.vehicleType);
    if (!vt) return false;
    el.content.querySelectorAll('[aria-invalid="true"]').forEach((n) => n.removeAttribute('aria-invalid'));

    if (vt.carChoice && !state.brand) {
      setDetailError('Выберите марку автомобиля. Если вашей марки нет в списке, выберите «Другая марка / нет в списке».', '#brand');
      return false;
    }
    if (vt.kmType) {
      const raw = String(state.hp).replace(',', '.').trim();
      const hp = Number(raw);
      if (raw === '' || !Number.isFinite(hp)) {
        setDetailError('Укажите мощность двигателя в л.с.', '#hp');
        return false;
      }
      if (hp <= 0 || hp > 1500) {
        setDetailError('Проверьте мощность: укажите значение от 1 до 1500 л.с.', '#hp');
        return false;
      }
      state.hp = raw;
    }
    setDetailError('');
    return true;
  }

  function setDetailError(msg, focusSelector) {
    uiErrors.detail = msg || '';
    const box = document.getElementById('detailError');
    if (box) {
      box.textContent = msg || '';
      box.hidden = !msg;
    }
    el.content.querySelectorAll('#brand[aria-invalid], #hp[aria-invalid], #model[aria-invalid]')
      .forEach((n) => n.removeAttribute('aria-invalid'));
    if (msg && focusSelector) {
      const ctrl = el.content.querySelector(focusSelector);
      if (ctrl) {
        ctrl.setAttribute('aria-invalid', 'true');
        ctrl.focus();
      }
    }
  }

  function removeDetailErrorDom() {
    uiErrors.detail = '';
    const box = document.getElementById('detailError');
    if (box) { box.hidden = true; box.textContent = ''; }
    const hp = document.getElementById('hp');
    if (hp) hp.removeAttribute('aria-invalid');
  }

  function setRegionError(msg) {
    uiErrors.region = msg || '';
    const box = document.getElementById('regionError');
    if (box) { box.textContent = msg || ''; box.hidden = !msg; }
    const sel = document.getElementById('region');
    if (sel) {
      if (msg && !state.regionId) sel.setAttribute('aria-invalid', 'true');
      else sel.removeAttribute('aria-invalid');
    }
  }

  function validateRegion() {
    const vt = C.getVehicleType(state.vehicleType);
    let msg = '';
    if (!state.regionId) msg = 'Выберите регион регистрации транспортного средства.';
    else if (state.territoryIndex == null || !C.getTerritory(state.regionId, state.territoryIndex, vt)) {
      msg = 'Выберите город или территорию использования.';
    }
    setRegionError(msg);
    if (msg) {
      const target = el.content.querySelector(state.regionId ? 'input[name="territory"]' : '#region');
      if (target) target.focus();
      return false;
    }
    return true;
  }

  function validateDriversStep() {
    const vt = C.getVehicleType(state.vehicleType);
    if (state.driverMode === 'unlimited') {
      if (state.owner === 'legal' && C.getKbm(state.unlimitedKbm) == null) return false;
      return true;
    }
    const errs = {};
    state.drivers.forEach((d, i) => {
      const r = C.validateDriver(vt, d);
      if (!r.ok) errs[i] = { message: r.message, field: r.field };
    });
    uiErrors.drivers = errs;
    if (Object.keys(errs).length) {
      renderStep();
      const firstIdx = Number(Object.keys(errs)[0]);
      const field = errs[firstIdx].field;
      const target = el.content.querySelector(`[data-field="driver-${field}"][data-index="${firstIdx}"]`);
      if (target) target.focus();
      return false;
    }
    return true;
  }

  // ------------------------- Обработчики шагов -------------------------

  function restoreFocus(orig) {
    if (!orig) return;
    let target = null;
    if (orig.type === 'radio' && orig.name) {
      target = el.content.querySelector(`input[name="${orig.name}"]:checked`);
    } else if (orig.id) {
      target = document.getElementById(orig.id);
    }
    if (target) target.focus({ preventScroll: true });
  }

  function selectVehicle(id) {
    const prev = C.getVehicleType(state.vehicleType);
    const next = C.getVehicleType(id);
    if (!next) return;
    state.vehicleType = id;
    if (!prev || prev.kmType !== next.kmType) {
      if (next.kmType === 'moto') {
        state.hp = '';
      } else if (next.carChoice) {
        const hp = currentModelHp();
        state.hp = hp == null ? '' : String(hp);
      } else {
        state.hp = '';
      }
    }
    uiErrors.detail = '';
    renderStep();
    renderSidebar();
    renderActions();
    const radio = el.content.querySelector(`input[name="vtype"][value="${id}"]`);
    if (radio) radio.focus({ preventScroll: true });
  }

  function onBrandChange(val) {
    state.brand = val;
    state.model = 0;
    uiErrors.detail = '';
    if (val && val !== 'other') {
      const b = currentBrand();
      state.hp = b && b.models[0] ? String(b.models[0][1]) : '';
    } else {
      state.hp = '';
    }
    renderStep();
    renderSidebar();
    const node = document.getElementById('brand');
    if (node) node.focus({ preventScroll: true });
  }

  function onModelChange(idx) {
    const b = currentBrand();
    if (!b || !b.models[idx]) return;
    state.model = idx;
    state.hp = String(b.models[idx][1]);
    uiErrors.detail = '';
    renderStep();
    renderSidebar();
    const node = document.getElementById('model');
    if (node) node.focus({ preventScroll: true });
  }

  function onRegionChange(id) {
    state.regionId = id;
    uiErrors.region = '';
    const region = D.regions.find((r) => r.id === id);
    state.territoryIndex = region && region.rows.length === 1 ? 0 : null;
    renderStep();
    renderSidebar();
    const node = document.getElementById('region');
    if (node) node.focus({ preventScroll: true });
  }

  function onActionChange(t) {
    const action = t.dataset.action;
    switch (action) {
      case 'vehicle':
        selectVehicle(t.value);
        break;
      case 'brand':
        onBrandChange(t.value);
        break;
      case 'model':
        onModelChange(Number(t.value));
        break;
      case 'owner':
        state.owner = t.value === 'legal' ? 'legal' : 'individual';
        uiErrors.detail = '';
        renderStep();
        renderSidebar();
        restoreFocus(t);
        break;
      case 'region':
        onRegionChange(t.value);
        break;
      case 'territory':
        state.territoryIndex = Number(t.value);
        uiErrors.region = '';
        renderStep();
        renderSidebar();
        restoreFocus(t);
        break;
      case 'dmode':
        state.driverMode = t.value === 'unlimited' ? 'unlimited' : 'limited';
        uiErrors.drivers = {};
        renderStep();
        renderSidebar();
        restoreFocus(t);
        break;
      case 'unlimited-kbm':
        state.unlimitedKbm = t.value;
        renderSidebar();
        break;
      case 'months':
        state.months = Number(t.value);
        renderStep();
        renderSidebar();
        restoreFocus(t);
        break;
      default:
        break;
    }
  }

  function onFieldChange(f) {
    const field = f.dataset.field;
    if (!field) return;

    if (field === 'hp') {
      state.hp = f.value;
      removeDetailErrorDom();
      renderSidebar();
      return;
    }

    if (field.indexOf('driver-') === 0) {
      const i = Number(f.dataset.index);
      const d = state.drivers[i];
      if (!d) return;
      if (field === 'driver-age') d.age = f.value;
      else if (field === 'driver-exp') d.exp = f.value;
      else if (field === 'driver-kbm') d.kbm = f.value;

      delete uiErrors.drivers[i];
      const card = f.closest('.driver-card');
      if (card) {
        card.classList.remove('has-error');
        const errBox = card.querySelector('.field-error');
        if (errBox) { errBox.textContent = ''; errBox.hidden = true; }
        card.querySelectorAll('[aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
        const chips = card.querySelector('[data-driver-chips]');
        if (chips) chips.innerHTML = driverChipsHtml(C.getVehicleType(state.vehicleType), d);
      }
      const agg = document.getElementById('driverAggregate');
      if (agg) agg.innerHTML = aggregateHtml();
      renderSidebar();
    }
  }

  // ------------------------- События -------------------------

  function onContentInput(e) {
    const t = e.target;
    if (t.tagName === 'SELECT') return; // селекты обрабатываются в change
    const fieldEl = t.closest('[data-field]');
    if (fieldEl) onFieldChange(fieldEl);
  }

  function onContentChange(e) {
    const t = e.target;
    const actionEl = t.closest('[data-action]');
    if (actionEl) {
      onActionChange(actionEl);
      return;
    }
    const fieldEl = t.closest('[data-field]');
    if (fieldEl) onFieldChange(fieldEl);
  }

  function onContentClick(e) {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'add-driver') {
      if (state.drivers.length >= MAX_DRIVERS) return;
      state.drivers.push(newDriver());
      uiErrors.drivers = {};
      renderStep();
      renderSidebar();
      const idx = state.drivers.length - 1;
      const card = el.content.querySelector(`.driver-card[data-driver="${idx}"]`);
      const input = el.content.querySelector(`[data-field="driver-age"][data-index="${idx}"]`);
      if (input) input.focus({ preventScroll: true });
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (action === 'remove-driver') {
      const card = btn.closest('.driver-card');
      const idx = Number(card ? card.dataset.driver : -1);
      if (idx < 0 || state.drivers.length <= 1) return;
      state.drivers.splice(idx, 1);
      uiErrors.drivers = {};
      renderStep();
      renderSidebar();
    } else if (action === 'copy') {
      copyResult();
    } else if (action === 'edit') {
      goTo(LAST_INPUT_STEP);
    } else if (action === 'restart') {
      restart();
    }
  }

  function onStepperClick(e) {
    const btn = e.target.closest('.step-btn');
    if (!btn || btn.disabled) return;
    goTo(Number(btn.dataset.step));
  }

  function onActionsClick(e) {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'next') handleNext();
    else if (action === 'back') goTo(Math.max(0, state.step - 1));
    else if (action === 'edit') goTo(LAST_INPUT_STEP);
    else if (action === 'restart') restart();
  }

  // ------------------------- Запуск -------------------------

  function init() {
    if (!D || !C) {
      const content = document.getElementById('stepContent');
      if (content) content.innerHTML = '<p>Не удалось загрузить данные калькулятора. Обновите страницу.</p>';
      return;
    }
    el = {
      wizard: document.getElementById('wizardCard'),
      stepper: document.getElementById('stepper'),
      progress: document.getElementById('progress'),
      progressBar: document.getElementById('progressBar'),
      content: document.getElementById('stepContent'),
      actions: document.getElementById('stepActions'),
      sidebar: document.getElementById('sidebar'),
      toast: document.getElementById('toast')
    };
    el.content.addEventListener('input', onContentInput);
    el.content.addEventListener('change', onContentChange);
    el.content.addEventListener('click', onContentClick);
    el.stepper.addEventListener('click', onStepperClick);
    el.actions.addEventListener('click', onActionsClick);
    renderAll();
  }

  // ------------------------- Иконки типов ТС -------------------------

  const SVG_OPEN = '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  const ICONS = {
    car: SVG_OPEN + '<path d="M5 15.5l2.2-5.4a3 3 0 0 1 2.8-1.9h12a3 3 0 0 1 2.8 1.9l2.2 5.4"/><rect x="3" y="15.5" width="26" height="7.6" rx="2.6"/><path d="M9.5 15.5h13"/><circle cx="9.5" cy="23.2" r="2.3"/><circle cx="22.5" cy="23.2" r="2.3"/><path d="M6.2 19.3h2M23.8 19.3h2"/></svg>',
    taxi: SVG_OPEN + '<path d="M5 15.5l2.2-5.4a3 3 0 0 1 2.8-1.9h12a3 3 0 0 1 2.8 1.9l2.2 5.4"/><rect x="3" y="15.5" width="26" height="7.6" rx="2.6"/><rect x="11.5" y="4.2" width="9" height="3.2" rx="1"/><path d="M12 17.9h2v1.7h-2zM16 17.9h2v1.7h-2zM14 19.6h2v1.7h-2zM18 19.6h2v1.7h-2z" fill="currentColor" stroke="none"/><circle cx="9.5" cy="23.2" r="2.3"/><circle cx="22.5" cy="23.2" r="2.3"/></svg>',
    moto: SVG_OPEN + '<circle cx="7" cy="22" r="3.4"/><circle cx="25" cy="22" r="3.4"/><path d="M7 22l4.6-7.2h6.8l3.4 7.2"/><path d="M11.6 14.8l2.6-4.2h4.4"/><path d="M25 19.5l-2.2-7.5h3.2"/><path d="M12.8 18.8h7.6"/></svg>',
    tricycle: SVG_OPEN + '<circle cx="6.4" cy="22" r="3.2"/><circle cx="25.6" cy="22" r="3.2"/><circle cx="16" cy="23.2" r="2.7"/><path d="M6.4 22l5-7h8.2l6 7"/><path d="M11.4 15l2-3.4h4.6"/><path d="M16 20.4v-5.8"/></svg>',
    truckSmall: SVG_OPEN + '<rect x="3" y="8" width="15" height="12" rx="1.6"/><path d="M18 12h4.6l4.4 4.4V20h-9z"/><circle cx="8" cy="22" r="2.6"/><circle cx="23" cy="22" r="2.6"/><path d="M20.3 14.4h1.8l1.8 1.8h-3.6z" fill="currentColor" stroke="none" opacity=".3"/></svg>',
    truckHeavy: SVG_OPEN + '<rect x="2.5" y="6.5" width="14.5" height="13.5" rx="1.6"/><path d="M17 11.5h4.8l4.7 4.7V20H17z"/><circle cx="7" cy="22" r="2.5"/><circle cx="12" cy="22" r="2.5"/><circle cx="22.5" cy="22" r="2.5"/><path d="M5.5 10.5h8.5M5.5 13.5h8.5" opacity=".45"/><path d="M19.3 13.8h1.8l1.8 1.8h-3.6z" fill="currentColor" stroke="none" opacity=".3"/></svg>',
    busSmall: SVG_OPEN + '<rect x="4" y="6" width="24" height="15" rx="3.2"/><path d="M4 14.5h24M10 6v8.5M16 6v8.5M22 6v8.5"/><circle cx="9.5" cy="22.5" r="2.4"/><circle cx="22.5" cy="22.5" r="2.4"/></svg>',
    bus: SVG_OPEN + '<rect x="3" y="5" width="26" height="16" rx="3"/><path d="M3 13.5h26M9.2 5v8.5M16 5v8.5M22.8 5v8.5"/><circle cx="8.5" cy="22.5" r="2.5"/><circle cx="23.5" cy="22.5" r="2.5"/><path d="M6.5 17.5h1.5M24 17.5h1.5"/></svg>',
    busRoute: SVG_OPEN + '<rect x="3" y="9" width="26" height="13.6" rx="3"/><path d="M3 16.6h26M9.6 9v7.6M16 9v7.6M22.4 9v7.6"/><circle cx="8.5" cy="23.6" r="2.4"/><circle cx="23.5" cy="23.6" r="2.4"/><path d="M16 9V5.2"/><circle cx="16" cy="3.6" r="1.7"/></svg>',
    trolley: SVG_OPEN + '<rect x="4" y="10" width="24" height="13.6" rx="3"/><path d="M4 16.8h24M10 10v6.8M16 10v6.8M22 10v6.8"/><circle cx="9.5" cy="24.2" r="2.3"/><circle cx="22.5" cy="24.2" r="2.3"/><path d="M11.5 10L7.4 3.8M20.5 10l4.1-6.2"/></svg>',
    tram: SVG_OPEN + '<rect x="6" y="9.5" width="20" height="13.4" rx="2.6"/><path d="M6 15h20M11.4 9.5V15M16 9.5V5.6M20.6 9.5V15"/><path d="M16 5.6L11.6 2.6M16 5.6l4.4-3"/><circle cx="10.5" cy="23.6" r="2.1"/><circle cx="21.5" cy="23.6" r="2.1"/><path d="M10.5 26.2l-2.6 2.2M21.5 26.2l2.6 2.2"/></svg>',
    tractor: SVG_OPEN + '<circle cx="9" cy="21.5" r="4.6"/><circle cx="24" cy="23" r="2.4"/><path d="M13.6 21.5V9.8h5l3.1 7.5h4.3v5"/><path d="M5.6 15.8h8M18.6 12.6h3.3"/><circle cx="9" cy="21.5" r="1.2" fill="currentColor" stroke="none" opacity=".35"/></svg>'
  };

  // ------------------------- Каркас -------------------------

  function renderAll() {
    renderStepper();
    renderStep();
    renderActions();
    renderSidebar();
  }

  function renderStepper() {
    const check = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    el.stepper.innerHTML = STEP_NAMES.map((name, i) => {
      const done = state.step > i;
      const active = state.step === i;
      const reachable = i <= state.maxStep || state.step === RESULT_STEP;
      return `<li class="step-item${done ? ' is-done' : ''}${active ? ' is-active' : ''}">
        <button type="button" class="step-btn" data-step="${i}"${reachable ? '' : ' disabled'}${active ? ' aria-current="step"' : ''}>
          <span class="step-num">${done ? check : i + 1}</span>
          <span class="step-name">${esc(name)}</span>
        </button></li>`;
    }).join('');
    const pct = state.step === RESULT_STEP ? 100 : Math.round(((state.step + 1) / (TOTAL_STEPS + 1)) * 100);
    el.progressBar.style.width = pct + '%';
    el.progress.setAttribute('aria-valuenow', String(pct));
  }

  function renderStep() {
    let html = '';
    if (state.step === RESULT_STEP) html = renderResultView();
    else if (state.step === 0) html = renderTypeStep();
    else if (state.step === 1) html = renderDetailsStep();
    else if (state.step === 2) html = renderRegionStep();
    else if (state.step === 3) html = renderDriversStep();
    else html = renderPeriodStep();
    el.content.innerHTML = html;
    el.content.style.animation = 'none';
    void el.content.offsetWidth;
    el.content.style.animation = '';
  }

  function renderActions() {
    if (state.step === RESULT_STEP) {
      el.actions.innerHTML = `
        <button type="button" class="btn btn-ghost" data-action="edit"><span aria-hidden="true">←</span> Изменить данные</button>
        <button type="button" class="btn btn-primary" data-action="restart">Новый расчёт</button>`;
      return;
    }
    const isLast = state.step === LAST_INPUT_STEP;
    const nextDisabled = state.step === 0 && !state.vehicleType;
    el.actions.innerHTML = `
      <button type="button" class="btn btn-ghost" data-action="back"${state.step === 0 ? ' disabled' : ''}><span aria-hidden="true">←</span> Назад</button>
      <button type="button" class="btn btn-primary" data-action="next"${nextDisabled ? ' disabled' : ''}>${isLast ? 'Рассчитать стоимость' : 'Далее'} <span aria-hidden="true">→</span></button>`;
  }

  // ------------------------- Шаг 1. Тип ТС -------------------------

  function renderTypeStep() {
    const cards = D.vehicleTypes.map((vt) => `
      <label class="type-card">
        <input type="radio" name="vtype" value="${vt.id}" data-action="vehicle"${state.vehicleType === vt.id ? ' checked' : ''}>
        <span class="type-card-body">
          <span class="type-icon">${ICONS[vt.id] || ''}</span>
          <span class="type-name">${esc(vt.name)}</span>
          <span class="type-desc">${esc(vt.desc)}</span>
        </span>
      </label>`).join('');
    return `
      <div class="step-head">
        <span class="eyebrow">Шаг 1 из 5</span>
        <h2>Тип транспортного средства</h2>
        <p class="step-sub">От категории зависят базовый тариф и набор коэффициентов. Выберите подходящий вариант.</p>
      </div>
      <div class="type-grid" role="radiogroup" aria-label="Тип транспортного средства">${cards}</div>`;
  }

  // ------------------------- Шаг 2. Детали ТС -------------------------

  function segOption(name, value, title, sub, checked) {
    return `<label class="seg-opt">
      <input type="radio" name="${name}" value="${value}" data-action="${name}"${checked ? ' checked' : ''}>
      <span>${esc(title)}<small>${esc(sub)}</small></span>
    </label>`;
  }

  function ownerHint(vt) {
    if (vt.id === 'car') {
      return state.owner === 'legal'
        ? 'Для юрлиц на легковые автомобили B, BE действует базовый тариф 724 – 6 580 ₽; при ограниченном списке водителей КВС умножается на 1,8.'
        : 'Для физлиц и ИП на легковые автомобили B, BE действует базовый тариф 1 399 – 8 665 ₽. КВС при этом не умножается.';
    }
    if (vt.id === 'taxi') {
      return 'Для такси действует отдельный базовый тариф — 1 267 – 18 119 ₽, одинаковый для физлиц и юрлиц. Для юрлица при ограниченном списке водителей КВС умножается на 1,8.';
    }
    return 'Базовый тариф для этой категории ТС от типа собственника не зависит. Для юрлица при ограниченном списке водителей КВС умножается на 1,8.';
  }

  function hpFieldHtml(opts) {
    return `<div class="field" data-field-wrap="hp">
      <label for="hp">${esc(opts.label)}</label>
      <div class="input-unit">
        <input id="hp" type="number" inputmode="decimal" min="1" max="1500" step="0.1" data-field="hp" value="${esc(state.hp)}" placeholder="${esc(opts.placeholder || 'например, 150')}" autocomplete="off"${opts.disabled ? ' disabled' : ''}>
        <span class="unit">л.с.</span>
      </div>
      ${opts.hint ? `<span class="hint">${esc(opts.hint)}</span>` : ''}
    </div>`;
  }

  function carFieldsHtml() {
    const brand = state.brand;
    const b = currentBrand();
    const brandOpts = '<option value="">Выберите марку</option>' +
      D.brands.map((x) => `<option value="${esc(x.name)}"${brand === x.name ? ' selected' : ''}>${esc(x.name)}</option>`).join('') +
      `<option value="other"${brand === 'other' ? ' selected' : ''}>Другая марка / нет в списке</option>`;
    const modelOpts = b
      ? b.models.map((m, i) => `<option value="${i}"${state.model === i ? ' selected' : ''}>${esc(m[0])} — ${m[1]} л.с.</option>`).join('')
      : `<option value="">${brand === 'other' ? 'Модель не требуется' : 'Сначала выберите марку'}</option>`;
    return `<section class="form-section">
      <h3 class="form-section-title">Автомобиль</h3>
      <div class="field-grid">
        <div class="field">
          <label for="brand">Марка</label>
          <select id="brand" data-action="brand" autocomplete="off">${brandOpts}</select>
        </div>
        <div class="field">
          <label for="model">Модель</label>
          <select id="model" data-action="model"${b ? '' : ' disabled'} autocomplete="off">${modelOpts}</select>
        </div>
        ${hpFieldHtml({
          label: 'Мощность двигателя, л.с.',
          placeholder: 'например, 150',
          disabled: !state.brand,
          hint: 'Подставилась по модели — можно изменить по данным ПТС или СТС.'
        })}
      </div>
    </section>`;
  }

  function renderDetailsStep() {
    const vt = C.getVehicleType(state.vehicleType) || D.vehicleTypes[0];
    const base = C.getBaseRate(vt, state.owner);
    let body = '';

    if (vt.carChoice) {
      body = carFieldsHtml();
    } else if (vt.kmType === 'moto') {
      body = `<section class="form-section">
        <h3 class="form-section-title">Мощность двигателя</h3>
        <div class="field-grid field-grid--2">
          ${hpFieldHtml({
            label: 'Мощность двигателя, л.с.',
            placeholder: 'например, 150',
            disabled: false,
            hint: 'Для категорий A, M, A1, B1 действует своя шкала КМ: до 50 л.с. — 1,00, свыше 50 до 60 — 1,11, свыше 90 — 1,66.'
          })}
        </div>
      </section>`;
    } else {
      body = `<div class="info-panel">
        <strong>Мощность двигателя не запрашивается</strong>
        <p>Для этой категории ТС коэффициент КМ не применяется: стоимость определяют базовый тариф, территория, КБМ, КВС, КО и период использования.</p>
      </div>`;
    }

    const sub = vt.carChoice
      ? 'Укажите марку, модель и мощность двигателя. Если вашей марки нет в списке, выберите «Другая марка» и введите мощность вручную.'
      : (vt.kmType ? 'Для расчёта нужна только мощность двигателя.' : 'Для выбранной категории уточните тип собственника.');

    const err = uiErrors.detail;
    return `
      <div class="step-head">
        <span class="eyebrow">Шаг 2 из 5</span>
        <h2>Детали транспортного средства</h2>
        <p class="step-sub">${esc(sub)}</p>
      </div>
      <section class="form-section">
        <h3 class="form-section-title">Собственник транспортного средства</h3>
        <div class="seg" role="radiogroup" aria-label="Собственник транспортного средства">
          ${segOption('owner', 'individual', 'Физическое лицо', 'включая ИП', state.owner === 'individual')}
          ${segOption('owner', 'legal', 'Юридическое лицо', 'организация', state.owner === 'legal')}
        </div>
        <p class="hint seg-hint">${esc(ownerHint(vt))}</p>
      </section>
      ${body}
      <p class="form-error" id="detailError" role="alert"${err ? '' : ' hidden'}>${esc(err)}</p>
      ${base ? `<div class="base-preview"><span>Базовый тариф (ТБ):</span><strong>${fmtMoney(base.min)} – ${fmtMoney(base.max)} ₽</strong><small>${esc(base.label)}</small></div>` : ''}`;
  }

  // ------------------------- Шаг 3. Регион -------------------------

  function renderRegionStep() {
    const vt = C.getVehicleType(state.vehicleType) || D.vehicleTypes[0];
    const region = D.regions.find((r) => r.id === state.regionId) || null;
    const col = vt.ktColumn === 4 ? 'kt4' : 'kt3';
    const regionOpts = '<option value="">Выберите регион</option>' + D.regions.map((r) =>
      `<option value="${r.id}"${state.regionId === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('');

    let territoryHtml = '';
    if (!region) {
      territoryHtml = '<div class="info-panel info-panel--muted"><p>Сначала выберите регион — после этого появится список городов и территорий с коэффициентом КТ.</p></div>';
    } else {
      const rows = region.rows.map((row, i) => {
        const checked = state.territoryIndex === i;
        return `<label class="territory-opt${checked ? ' is-checked' : ''}">
          <input type="radio" name="territory" value="${i}" data-action="territory"${checked ? ' checked' : ''}>
          <span class="radio-dot" aria-hidden="true"></span>
          <span class="territory-name">${esc(row.label)}</span>
          <span class="territory-kt">КТ ${fmtCoef(row[col])}</span>
        </label>`;
      }).join('');
      territoryHtml = `<h3 class="territory-title" id="territoryTitle">Город или территория использования</h3>
        <div class="territory-list" role="radiogroup" aria-labelledby="territoryTitle">${rows}</div>`;
    }

    const err = uiErrors.region;
    const tractorNote = vt.ktColumn === 4
      ? ' Для тракторов и самоходных машин показан коэффициент из графы 4 приложения 2 — он отличается от КТ для остальных ТС.'
      : '';
    return `
      <div class="step-head">
        <span class="eyebrow">Шаг 3 из 5</span>
        <h2>Регион и территория использования</h2>
        <p class="step-sub">Территориальный коэффициент (КТ) зависит от региона регистрации и места преимущественного использования транспорта.</p>
      </div>
      <div class="field region-field">
        <label for="region">Регион</label>
        <select id="region" data-action="region" autocomplete="off">${regionOpts}</select>
      </div>
      <p class="form-error" id="regionError" role="alert"${err ? '' : ' hidden'}>${esc(err)}</p>
      ${territoryHtml}
      <p class="hint territory-note">Если населённого пункта нет в списке, выберите «Прочие города и населённые пункты».${tractorNote}</p>`;
  }

  // ------------------------- Шаг 4. Водители -------------------------

  function kbmOptionsHtml(selected) {
    return D.kbm.map((k) => {
      const label = k.cls === 'М'
        ? `М — ${fmtCoef(k.value)} (максимум)`
        : `Класс ${k.cls} — ${fmtCoef(k.value)}`;
      return `<option value="${esc(k.cls)}"${String(selected) === k.cls ? ' selected' : ''}>${esc(label)}</option>`;
    }).join('');
  }

  function driverChipsHtml(vt, driver) {
    const r = C.validateDriver(vt, driver);
    if (!r.ok) return '';
    return `<span class="mini-chip">КВС ${fmtCoef(r.kvs)}</span><span class="mini-chip">КБМ ${fmtCoef(r.kbm)}</span>`;
  }

  function driverAggregate() {
    const vt = C.getVehicleType(state.vehicleType);
    if (!vt || !state.drivers.length) return null;
    const results = state.drivers.map((d) => C.validateDriver(vt, d));
    if (results.some((r) => !r.ok)) return null;
    let maxKbm = -1, maxKvs = -1, kbmCls = null, kvsDriver = -1;
    results.forEach((r, i) => {
      if (r.kbm > maxKbm) { maxKbm = r.kbm; kbmCls = r.kbmClass; }
      if (r.kvs > maxKvs) { maxKvs = r.kvs; kvsDriver = i; }
    });
    const legalMul = state.owner === 'legal' ? D.kvs.legalEntityMultiplier : 1;
    return { maxKbm, maxKvs, kbmCls, kvsDriver, legalMul, kvsTotal: maxKvs * legalMul, count: results.length };
  }

  function aggregateHtml() {
    const agg = driverAggregate();
    if (!agg) return '';
    const kbmNote = agg.count > 1 ? `максимум среди водителей · класс ${agg.kbmCls}` : `класс ${agg.kbmCls}`;
    const kvsNote = agg.legalMul > 1
      ? `водитель ${agg.kvsDriver + 1}: ${fmtCoef(agg.maxKvs)} × 1,8 для юрлица`
      : (agg.count > 1 ? `максимум среди водителей · водитель ${agg.kvsDriver + 1}` : 'водитель 1');
    return `<div class="agg-item"><span class="agg-label">КБМ в расчёте</span><strong class="agg-value">${fmtCoef(agg.maxKbm)}</strong><span class="agg-note">${esc(kbmNote)}</span></div>
      <div class="agg-item"><span class="agg-label">КВС в расчёте</span><strong class="agg-value">${fmtCoef(agg.kvsTotal)}</strong><span class="agg-note">${esc(kvsNote)}</span></div>`;
  }

  function renderDriversStep() {
    const vt = C.getVehicleType(state.vehicleType) || D.vehicleTypes[0];
    const limited = state.driverMode !== 'unlimited';
    const expLabels = D.kvs.expLabels;
    const koUnlimited = state.owner === 'legal' ? D.ko.unlimitedLegal : D.ko.unlimitedIndividual;
    let body = '';

    if (limited) {
      const cards = state.drivers.map((d, i) => {
        const err = uiErrors.drivers[i];
        const invalid = (name) => (err && err.field === name ? ' aria-invalid="true"' : '');
        const expOpts = '<option value="">Выберите стаж</option>' + expLabels.map((lbl, idx) =>
          `<option value="${idx}"${d.exp !== '' && String(d.exp) === String(idx) ? ' selected' : ''}>${esc(lbl)}</option>`).join('');
        return `<div class="driver-card${err ? ' has-error' : ''}" data-driver="${i}">
          <div class="driver-head">
            <div class="driver-title">
              <span class="driver-badge">Водитель ${i + 1}</span>
              <span class="driver-chips" data-driver-chips>${driverChipsHtml(vt, d)}</span>
            </div>
            ${state.drivers.length > 1 ? `<button type="button" class="link-danger" data-action="remove-driver" data-index="${i}">Удалить</button>` : ''}
          </div>
          <div class="driver-grid">
            <div class="field">
              <label for="driver-age-${i}">Возраст, лет</label>
              <input id="driver-age-${i}" type="number" inputmode="numeric" min="${vt.minAge}" max="99" step="1" placeholder="например, 35" autocomplete="off" data-field="driver-age" data-index="${i}" value="${esc(d.age)}"${invalid('age')}>
            </div>
            <div class="field">
              <label for="driver-exp-${i}">Стаж вождения</label>
              <select id="driver-exp-${i}" data-field="driver-exp" data-index="${i}"${invalid('exp')}>${expOpts}</select>
            </div>
            <div class="field">
              <label for="driver-kbm-${i}">КБМ (класс)</label>
              <select id="driver-kbm-${i}" data-field="driver-kbm" data-index="${i}"${invalid('kbm')}>${kbmOptionsHtml(d.kbm)}</select>
            </div>
          </div>
          <p class="field-error"${err ? '' : ' hidden'}>${err ? esc(err.message) : ''}</p>
        </div>`;
      }).join('');

      const addDisabled = state.drivers.length >= MAX_DRIVERS;
      body = `<div class="driver-list" id="driverList">${cards}</div>
        <div class="add-driver-row">
          <button type="button" class="btn btn-add" data-action="add-driver"${addDisabled ? ' disabled' : ''}>+ Добавить водителя</button>
          <span class="hint">${addDisabled
            ? `Достигнут лимит: не более ${MAX_DRIVERS} водителей в расчёте.`
            : `Водителей в расчёте: ${state.drivers.length} из ${MAX_DRIVERS} · КБМ и КВС берутся по максимальному значению.`}</span>
        </div>
        <div class="aggregate" id="driverAggregate">${aggregateHtml()}</div>
        <p class="hint driver-note">Возраст и стаж указываются на дату начала срока страхования. Если данных о водителе нет в АИС ОСАГО, используется класс 3 (КБМ 1,17).</p>`;
    } else {
      const ind = state.owner !== 'legal';
      body = `<div class="info-panel">
          <strong>Полис без ограничения числа водителей</strong>
          <p>${ind
            ? 'Управлять транспортным средством сможет любой водитель с подходящей категорией. Возраст и стаж не учитываются: КВС не применяется, а КБМ принимается равным классу 3 (1,17).'
            : 'Управлять транспортным средством сможет любой водитель организации. Возраст и стаж не учитываются: КВС не применяется, КБМ определяется по классу юридического лица.'}
            Взамен увеличивается коэффициент КО: <b>${fmtCoef(koUnlimited)}</b>${ind ? ' вместо 1,00' : ''}.</p>
        </div>
        ${ind ? '' : `<div class="field field--narrow">
          <label for="unlimitedKbm">КБМ юридического лица</label>
          <select id="unlimitedKbm" data-action="unlimited-kbm">${kbmOptionsHtml(state.unlimitedKbm)}</select>
          <span class="hint">Если данных в АИС ОСАГО нет, оставьте класс 3 — коэффициент 1,17.</span>
        </div>`}`;
    }

    return `
      <div class="step-head">
        <span class="eyebrow">Шаг 4 из 5</span>
        <h2>Водители, допущенные к управлению</h2>
        <p class="step-sub">Укажите, кто сможет управлять транспортом: только вписанные в полис водители или любой водитель без ограничений.</p>
      </div>
      <div class="seg" role="radiogroup" aria-label="Ограничение числа водителей">
        <label class="seg-opt">
          <input type="radio" name="dmode" value="limited" data-action="dmode"${limited ? ' checked' : ''}>
          <span>Ограниченный список водителей<small>только водители, вписанные в полис</small></span>
        </label>
        <label class="seg-opt">
          <input type="radio" name="dmode" value="unlimited" data-action="dmode"${limited ? '' : ' checked'}>
          <span>Без ограничения числа водителей<small>полис на любого водителя · КО ${fmtCoef(koUnlimited)}</small></span>
        </label>
      </div>
      <div class="driver-body">${body}</div>`;
  }

  // ------------------------- Шаг 5. Период -------------------------

  function renderPeriodStep() {
    const cards = D.ks.map((k) => {
      const checked = state.months === k.months;
      const label = PERIOD_LABELS[k.months] || k.label;
      return `<label class="period-opt">
        <input type="radio" name="months" value="${k.months}" data-action="months"${checked ? ' checked' : ''}>
        <span class="period-body">
          <strong>${esc(label)}</strong>
          <small>КС ${fmtCoef(k.value)}${k.months === 12 ? ' · круглый год' : ''}</small>
        </span>
      </label>`;
    }).join('');
    const ks = C.getKs(state.months);
    return `
      <div class="step-head">
        <span class="eyebrow">Шаг 5 из 5</span>
        <h2>Период использования транспорта</h2>
        <p class="step-sub">Укажите, сколько месяцев в году вы планируете пользоваться транспортным средством. Чем короче период, тем ниже коэффициент КС.</p>
      </div>
      <div class="period-grid" role="radiogroup" aria-label="Период использования">${cards}</div>
      <div class="info-panel">
        <strong>КС в вашем расчёте: ${ks ? fmtCoef(ks.value) : '—'}</strong>
        <p>${state.months === 12
          ? 'Круглогодичное использование — коэффициент КС равен 1,00 и на итог не влияет. Нажмите «Рассчитать стоимость», чтобы увидеть результат.'
          : 'Понижающий коэффициент применяется, если период использования меньше года: например, для 3 месяцев КС составит 0,50. Нажмите «Рассчитать стоимость», чтобы увидеть результат.'}</p>
      </div>`;
  }

  // ------------------------- Боковая панель -------------------------

  function regionSummary() {
    const region = D.regions.find((r) => r.id === state.regionId);
    if (!region) return { region: '', territory: '' };
    const row = region.rows[state.territoryIndex];
    return { region: region.name, territory: row ? row.label : '' };
  }

  function renderSidebar() {
    const vt = C.getVehicleType(state.vehicleType);
    const quote = C.computeQuote(state);
    const rs = regionSummary();

    const rows = [];
    rows.push(['Тип ТС', vt ? vt.short : '', !!vt]);
    if (vt) {
      rows.push(['Собственник', state.owner === 'legal' ? 'Юридическое лицо' : 'Физическое лицо', true]);
      if (vt.kmType) {
        const hp = Number(String(state.hp).replace(',', '.'));
        const hpOk = state.hp !== '' && state.hp != null && Number.isFinite(hp) && hp > 0 && hp <= 1500;
        rows.push(['Мощность', hpOk ? `${fmtNum(hp, 2)} л.с.` : '', hpOk]);
      }
      rows.push(['Регион', state.regionId ? rs.region : '', !!state.regionId]);
      if (state.regionId) rows.push(['Территория', rs.territory, !!rs.territory]);
      if (state.driverMode === 'unlimited') {
        rows.push(['Водители', 'Без ограничений', true]);
      } else {
        const n = state.drivers.length;
        rows.push(['Водители', `${n} ${plural(n, DRIVER_PLURAL)}`, stepDone(3)]);
      }
      rows.push(['Период', PERIOD_LABELS[state.months] || '', !!C.getKs(state.months)]);
    }

    let priceHtml = '';
    if (quote) {
      priceHtml = `
        <div class="price-caption">Примерная стоимость полиса</div>
        <div class="price-range" id="sidebarPrice">${fmtMoney(quote.minRounded)} – ${fmtMoney(quote.maxRounded)} <span class="price-currency">₽</span></div>
        <div class="price-factors">
          <span class="factor-chip">КТ <b>${fmtCoef(quote.kt)}</b></span>
          <span class="factor-chip">КБМ <b>${fmtCoef(quote.kbm.value)}</b></span>
          ${quote.kvs.applied ? `<span class="factor-chip">КВС <b>${fmtCoef(quote.kvs.value)}</b></span>` : ''}
          <span class="factor-chip">КО <b>${fmtCoef(quote.koValue)}</b></span>
          ${quote.km.applied ? `<span class="factor-chip">КМ <b>${fmtCoef(quote.km.value)}</b></span>` : ''}
          <span class="factor-chip">КС <b>${fmtCoef(quote.ks.value)}</b></span>
        </div>
        <p class="price-note">Произведение коэффициентов — ${fmtNum(quote.product, 4)}. Диапазон округлён до 10 ₽; итоговую цену определяет страховщик.</p>`;
    } else {
      const doneCount = STEP_NAMES.filter((_, i) => stepDone(i)).length;
      const todo = STEP_NAMES.map((name, i) => {
        const done = stepDone(i);
        return `<li class="${done ? 'is-done' : ''}">${esc(name)}</li>`;
      }).join('');
      priceHtml = `
        <div class="price-empty">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.3 8.7-8 10-4.7-1.3-8-5-8-10V6l8-3z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 8v5M12 16h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
          <p>Заполните все шаги — здесь появится примерная стоимость полиса. Пройдено шагов: <b>${doneCount} из ${TOTAL_STEPS}</b>.</p>
        </div>
        <div class="todo-block">
          <div class="todo-title">Шаги расчёта</div>
          <ul class="todo-list">${todo}</ul>
        </div>`;
    }

    el.sidebar.innerHTML = `
      <div class="summary-card">
        <div class="summary-head${quote ? ' is-ready' : ''}"><span class="pulse" aria-hidden="true"></span>${quote ? 'Расчёт готов' : 'Предварительный расчёт'}</div>
        <div aria-live="polite">${priceHtml}</div>
        <div class="summary-divider"></div>
        <dl class="summary-list">
          ${rows.map(([k, v, ok]) => `<div class="summary-row"><dt>${esc(k)}</dt><dd class="${ok && v ? '' : 'is-empty'}" title="${esc(v || '—')}">${esc(v || '—')}</dd></div>`).join('')}
        </dl>
      </div>
      <div class="tip-card">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.3 8.7-8 10-4.7-1.3-8-5-8-10V6l8-3z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 12l2.2 2.2L15.2 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <div><strong>Совет</strong>Максимальная скидка по КБМ — 54% (класс 13, коэффициент 0,46). Проверьте свой класс в личном кабинете на сайте РСА.</div>
      </div>`;
  }

  // ------------------------- Результат -------------------------

  function renderResultView() {
    const q = C.computeQuote(state);
    if (!q) {
      return `<div class="result-fallback">
        <h2>Недостаточно данных для расчёта</h2>
        <p>Вернитесь к предыдущим шагам и заполните все поля.</p>
        <button type="button" class="btn btn-primary" data-action="edit">Изменить данные</button>
      </div>`;
    }

    const vt = q.vt;
    const base = q.base;
    const driverText = q.driverMode === 'unlimited'
      ? 'Без ограничения числа водителей'
      : `${q.driverCount} ${plural(q.driverCount, DRIVER_PLURAL)} в полисе`;

    const kbmText = q.driverMode === 'unlimited'
      ? (q.owner === 'legal'
        ? `Класс ${q.kbm.cls} (юридическое лицо${q.kbm.cls === '3' ? ' · нет данных в АИС' : ''})`
        : 'Класс 3 · полис без ограничения числа водителей')
      : (q.driverCount > 1
        ? `Максимум среди водителей: ${q.drivers.map((r) => 'класс ' + r.kbmClass).join(', ')}`
        : `Класс ${q.kbm.cls} водителя`);

    let kvsText;
    if (!q.kvs.applied) {
      kvsText = 'Не применяется: полис без ограничения числа водителей';
    } else {
      const exp = D.kvs.expLabels[q.kvs.expIndex];
      const mul = q.kvs.legalMultiplier > 1 ? ' · × 1,8 для юрлица' : '';
      const who = q.driverCount > 1 ? `Максимум, водитель ${q.kvs.driverIndex + 1}: ` : '';
      kvsText = `${who}${q.kvs.row.label}, стаж ${exp}${mul}`;
    }

    const koText = q.driverMode === 'limited'
      ? 'Ограниченный список водителей'
      : `Без ограничений · ${q.owner === 'legal' ? 'юридическое лицо' : 'физическое лицо'}`;

    const kmText = q.km.applied
      ? `${fmtNum(q.hp, 2)} л.с. · ${q.km.label}`
      : 'Не применяется для этой категории ТС';

    const notes = [];
    if (q.driverMode === 'limited' && q.driverCount > 1) {
      notes.push('КБМ и КВС взяты по максимальному значению среди всех водителей, допущенных к управлению.');
    }
    if (q.driverMode === 'limited' && q.owner === 'legal') {
      notes.push('КВС для юридического лица увеличен в 1,8 раза (п. 5.3 приложения 2).');
    }
    if (q.driverMode === 'unlimited' && q.owner === 'individual') {
      notes.push('При полисе без ограничения числа водителей КВС не применяется, а КБМ для собственника-физлица принимается равным 1,17 (класс 3).');
    }
    if (vt.id === 'car') {
      notes.push('Для легковых автомобилей B, BE физлиц и ИП базовый тариф составляет 1 399 – 8 665 ₽, для юрлиц — 724 – 6 580 ₽.');
    }
    if (vt.id === 'taxi') {
      notes.push('Для такси применяется отдельный базовый тариф — 1 267 – 18 119 ₽.');
    }
    if (vt.id === 'tractor') {
      notes.push('Для тракторов и самоходных машин использован территориальный коэффициент из графы 4 приложения 2.');
    }
    if (q.km.applied) {
      notes.push(`Мощность двигателя учтена через КМ: ${q.km.label} — коэффициент ${fmtCoef(q.km.value)}.`);
    }
    if (q.months < 12) {
      notes.push('КС применяется при периоде использования меньше года; срок действия договора ОСАГО определяется отдельно.');
    }
    if (q.region.id === 'novosibirsk') {
      notes.push('Коэффициенты КТ для Новосибирской области указаны с учётом изменений, вступивших в силу 22.06.2026 (Указание Банка России № 7349-У).');
    }
    notes.push('Не учтены индивидуальные скидки и надбавки страховщика, а также коэффициент за нарушения ПДД (в действующих тарифах он не предусмотрен).');

    const row = (name, data, coef, isNa) => `<tr>
      <td><strong>${esc(name)}</strong></td>
      <td>${data}</td>
      <td>${isNa ? '<span class="coef-na">не применяется</span>' : coef}</td>
    </tr>`;

    return `
      <div class="result" data-result>
        <div class="result-hero">
          <span class="eyebrow eyebrow--light">Расчёт готов</span>
          <h2>Примерная стоимость полиса ОСАГО</h2>
          <div class="result-price" id="resultPrice">${fmtMoney(q.minRounded)} – ${fmtMoney(q.maxRounded)} <span>₽</span></div>
          <p class="result-sub">Диапазон рассчитан по минимальному и максимальному значению базового тарифа. Страховщик выбирает конкретное значение внутри этого коридора, поэтому итоговая цена может отличаться.</p>
        </div>

        <div class="result-chips">
          <span>${esc(vt.name)}</span>
          <span>${q.owner === 'legal' ? 'Юридическое лицо' : 'Физическое лицо'}</span>
          <span>${esc(q.region.name)} · ${esc(q.territory.label)}</span>
          <span>${esc(driverText)}</span>
          <span>Период: ${esc(PERIOD_LABELS[q.months] || q.ks.label)}</span>
        </div>

        <h3 class="result-section-title">Из чего складывается стоимость</h3>
        <div class="table-wrap">
          <table class="coef-table">
            <thead><tr><th>Показатель</th><th>Ваши данные</th><th>Коэффициент</th></tr></thead>
            <tbody>
              ${row('Базовый тариф (ТБ)', `${esc(base.label)}<small>${fmtMoney(base.min)} – ${fmtMoney(base.max)} ₽</small>`, '—', false)}
              ${row('Территория (КТ)', `${esc(q.region.name)}<small>${esc(q.territory.label)}</small>`, fmtCoef(q.kt), false)}
              ${row('КБМ', esc(kbmText), fmtCoef(q.kbm.value), false)}
              ${row('Возраст и стаж (КВС)', esc(kvsText), q.kvs.applied ? fmtCoef(q.kvs.value) : '', !q.kvs.applied)}
              ${row('Ограничение водителей (КО)', esc(koText), fmtCoef(q.koValue), false)}
              ${row('Мощность двигателя (КМ)', esc(kmText), q.km.applied ? fmtCoef(q.km.value) : '', !q.km.applied)}
              ${row('Период использования (КС)', esc(q.ks.label), fmtCoef(q.ks.value), false)}
            </tbody>
          </table>
        </div>

        <div class="formula-box">
          <div class="formula-row">
            <span>Произведение коэффициентов (КТ × КБМ × КВС × КО × КМ × КС)</span>
            <strong>${fmtCoef(q.kt)} × ${fmtCoef(q.kbm.value)} × ${fmtCoef(q.kvs.value)} × ${fmtCoef(q.koValue)} × ${fmtCoef(q.km.value)} × ${fmtCoef(q.ks.value)} = ${fmtNum(q.product, 4)}</strong>
          </div>
          <div class="formula-row formula-row--total">
            <span>Минимум</span>
            <span>${fmtMoney(base.min)} × ${fmtNum(q.product, 4)} ≈ <strong>${fmtMoney(q.minRounded)} ₽</strong></span>
          </div>
          <div class="formula-row formula-row--total">
            <span>Максимум</span>
            <span>${fmtMoney(base.max)} × ${fmtNum(q.product, 4)} ≈ <strong>${fmtMoney(q.maxRounded)} ₽</strong></span>
          </div>
          <p class="formula-note">Стоимость округлена до 10 ₽.</p>
        </div>

        <div class="result-notes">
          <h3 class="result-section-title">Что важно учесть</h3>
          <ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
        </div>

        <div class="result-disclaimer">
          <strong>Расчёт примерный и не является офертой.</strong> Итоговую стоимость полиса определяет страховщик при оформлении договора: он вправе выбрать базовую ставку внутри коридора ЦБ РФ и применить собственные коэффициенты в рамках тарифного руководства.
        </div>

        <div class="result-toolbar">
          <button type="button" class="btn btn-soft btn-sm" data-action="copy">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5" stroke="currentColor" stroke-width="1.9"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>
            Скопировать расчёт
          </button>
        </div>
      </div>`;
  }

  // ------------------------- Копирование и уведомления -------------------------

  function buildResultText(q) {
    const lines = [
      'Примерный расчёт ОСАГО',
      `Транспортное средство: ${q.vt.name}`,
      `Собственник: ${q.owner === 'legal' ? 'юридическое лицо' : 'физическое лицо'}`,
      q.km.applied ? `Мощность двигателя: ${fmtNum(q.hp, 2)} л.с.` : null,
      `Регион: ${q.region.name}, ${q.territory.label}`,
      q.driverMode === 'unlimited'
        ? 'Водители: без ограничения числа водителей'
        : `Водители: ограниченный список, ${q.driverCount} ${plural(q.driverCount, DRIVER_PLURAL)}`,
      `Период использования: ${q.ks.label}`,
      '',
      `Примерная стоимость: от ${fmtMoney(q.minRounded)} до ${fmtMoney(q.maxRounded)} ₽ (округлено до 10 ₽)`,
      `Коэффициенты: КТ ${fmtCoef(q.kt)} × КБМ ${fmtCoef(q.kbm.value)} × КВС ${fmtCoef(q.kvs.value)} × КО ${fmtCoef(q.koValue)} × КМ ${fmtCoef(q.km.value)} × КС ${fmtCoef(q.ks.value)} = ${fmtNum(q.product, 4)}`,
      '',
      'Расчёт носит справочный характер и не является офертой. Итоговую стоимость определяет страховщик.',
      'Источник тарифов: Указание Банка России от 09.10.2025 № 7204-У (с изменениями от 04.05.2026 № 7349-У).'
    ];
    return lines.filter((l) => l !== null).join('\n');
  }

  let toastTimer = null;
  function showToast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), 2400);
  }

  function copyResult() {
    const q = C.computeQuote(state);
    if (!q) return;
    const text = buildResultText(q);
    const done = () => showToast('Расчёт скопирован в буфер обмена');
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (ok) done();
        else showToast('Не удалось скопировать — выделите текст вручную');
      } catch (err) {
        showToast('Не удалось скопировать — выделите текст вручную');
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
