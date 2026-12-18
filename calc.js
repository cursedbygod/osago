/*
 * Чистая логика расчёта ОСАГО (без привязки к DOM).
 * Требует window.OSAGO_DATA (data.js).
 * Источник: Указание Банка России от 09.10.2025 № 7204-У (приложения 1, 2, 4)
 * с изменениями по Указанию от 04.05.2026 № 7349-У.
 */
(function () {
  'use strict';

  const D = window.OSAGO_DATA;

  const getVehicleType = (id) => D.vehicleTypes.find((v) => v.id === id) || null;

  const getBaseRate = (vt, owner) => {
    if (!vt || !vt.baseByOwner) return null;
    const key = vt.baseByOwner[owner];
    if (!key) return null;
    const rate = D.baseRates[key];
    return rate ? { key, ...rate } : null;
  };

  const getKbm = (cls) => {
    const item = D.kbm.find((k) => k.cls === String(cls));
    return item ? item.value : null;
  };

  const kbmNote = (cls) => {
    const item = D.kbm.find((k) => k.cls === String(cls));
    return item ? item.note : '';
  };

  // Таблица КВС: для A, M, A1, B1 — своя (kvs.moto), для остальных — kvs.main
  const getKvsTable = (vt) => (vt && vt.kmType === 'moto' ? D.kvs.moto : D.kvs.main);

  const getKvs = (vt, age, expIndex) => {
    const table = getKvsTable(vt);
    const ageNum = Number(age);
    const idx = Number(expIndex);
    if (!vt || !Number.isFinite(ageNum) || !Number.isInteger(idx) ||
        idx < 0 || idx >= D.kvs.expLabels.length) {
      return { ok: false, value: null, row: null, reason: 'unknown' };
    }
    const row = table.find((r) => ageNum >= r.minAge && ageNum <= r.maxAge);
    if (!row) return { ok: false, value: null, row: null, reason: 'age' };
    const value = row.values[idx];
    if (value == null) return { ok: false, value: null, row, reason: 'combo' };
    return { ok: true, value, row, expIndex: idx, reason: null };
  };

  const getKvsRow = (vt, age) => {
    const table = getKvsTable(vt);
    const ageNum = Number(age);
    if (!Number.isFinite(ageNum)) return null;
    return table.find((r) => ageNum >= r.minAge && ageNum <= r.maxAge) || null;
  };

  // Проверка данных одного водителя (ограниченный список)
  const validateDriver = (vt, driver) => {
    if (!vt || !driver) return { ok: false, field: 'age', message: 'Заполните данные водителя.' };
    const minAge = vt.minAge;
    if (driver.age === '' || driver.age == null) {
      return { ok: false, field: 'age', message: 'Укажите возраст водителя.' };
    }
    const age = Number(driver.age);
    if (!Number.isFinite(age) || !Number.isInteger(age)) {
      return { ok: false, field: 'age', message: 'Возраст указывается целым числом.' };
    }
    if (age < minAge) {
      return {
        ok: false, field: 'age',
        message: vt.minAge === 16
          ? 'Для мототранспорта возраст водителя — не менее 16 лет.'
          : 'Возраст водителя — не менее 18 лет.'
      };
    }
    if (age > 99) return { ok: false, field: 'age', message: 'Проверьте возраст: максимум 99 лет.' };
    if (driver.exp === '' || driver.exp == null) {
      return { ok: false, field: 'exp', message: 'Выберите стаж вождения.' };
    }
    const kvs = getKvs(vt, age, driver.exp);
    if (!kvs.ok) {
      if (kvs.reason === 'combo') {
        return {
          ok: false, field: 'exp', row: kvs.row,
          message: 'Такое сочетание возраста и стажа не предусмотрено тарифом — проверьте данные.'
        };
      }
      return { ok: false, field: 'age', message: 'Возраст вне диапазона тарифной таблицы.' };
    }
    const kbmValue = getKbm(driver.kbm);
    if (kbmValue == null) return { ok: false, field: 'kbm', message: 'Выберите класс КБМ.' };
    return {
      ok: true, kvs: kvs.value, kbm: kbmValue, row: kvs.row, expIndex: kvs.expIndex,
      kbmClass: String(driver.kbm)
    };
  };

  // КМ: для категорий без КМ (грузовики, автобусы, электротранспорт, тракторы) не применяется
  const getKm = (vt, hp) => {
    if (!vt || !vt.kmType) return { applied: false, value: 1, label: 'не применяется' };
    const power = Number(hp);
    if (hp === '' || hp == null || !Number.isFinite(power) || power <= 0) {
      return { applied: true, value: null, label: '' };
    }
    const list = D.km[vt.kmType];
    const item = list.find((r) => power <= r.max) || list[list.length - 1];
    return { applied: true, value: item.value, label: item.label };
  };

  const getKs = (months) => {
    const m = Number(months);
    if (!Number.isFinite(m)) return null;
    if (m >= 10 && m <= 12) return D.ks.find((k) => k.months === 12) || null;
    return D.ks.find((k) => k.months === m) || null;
  };

  const getTerritory = (regionId, index, vt) => {
    const region = D.regions.find((r) => r.id === regionId);
    if (!region || !vt) return null;
    if (index === null || index === undefined || index === '') return null;
    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= region.rows.length) return null;
    const row = region.rows[idx];
    const kt = vt.ktColumn === 4 ? row.kt4 : row.kt3;
    return { region, row, index: idx, kt };
  };

  // Основной расчёт. Возвращает null, если данных недостаточно или они некорректны.
  const computeQuote = (state) => {
    const vt = getVehicleType(state.vehicleType);
    if (!vt) return null;
    const owner = state.owner === 'legal' ? 'legal' : 'individual';
    const base = getBaseRate(vt, owner);
    if (!base) return null;
    const territory = getTerritory(state.regionId, state.territoryIndex, vt);
    if (!territory) return null;
    const km = getKm(vt, state.hp);
    if (km.applied && km.value == null) return null;
    const ks = getKs(state.months);
    if (!ks) return null;

    const mode = state.driverMode === 'unlimited' ? 'unlimited' : 'limited';
    let kbmValue = null, kbmClass = null, kvsValue = 1, kvsApplied = false, kvsBase = null;
    let kvsDriverIndex = -1, kvsRow = null, kvsExpIndex = -1, koValue = null;
    const kvsDetails = [];

    if (mode === 'unlimited') {
      koValue = owner === 'legal' ? D.ko.unlimitedLegal : D.ko.unlimitedIndividual;
      const cls = owner === 'legal'
        ? String(state.unlimitedKbm || D.kbmUnlimitedClass)
        : D.kbmUnlimitedClass;
      kbmValue = getKbm(cls);
      if (kbmValue == null) return null;
      kbmClass = cls;
    } else {
      koValue = D.ko.limited;
      const drivers = Array.isArray(state.drivers) ? state.drivers : [];
      if (!drivers.length) return null;
      for (let i = 0; i < drivers.length; i++) {
        const res = validateDriver(vt, drivers[i]);
        if (!res.ok) return null;
        kvsDetails.push(res);
      }
      let maxKbm = -1, maxKvs = -1;
      kvsDetails.forEach((res, i) => {
        if (res.kbm > maxKbm) { maxKbm = res.kbm; kbmClass = res.kbmClass; }
        if (res.kvs > maxKvs) { maxKvs = res.kvs; kvsDriverIndex = i; }
      });
      kbmValue = maxKbm;
      kvsBase = maxKvs;
      kvsRow = kvsDetails[kvsDriverIndex].row;
      kvsExpIndex = kvsDetails[kvsDriverIndex].expIndex;
      kvsApplied = true;
      kvsValue = owner === 'legal' ? maxKvs * D.kvs.legalEntityMultiplier : maxKvs;
    }

    const product = territory.kt * kbmValue * kvsValue * koValue * km.value * ks.value;
    const min = base.min * product;
    const max = base.max * product;

    return {
      vt, owner, base,
      hp: km.applied ? Number(state.hp) : null,
      km,
      region: territory.region,
      territory: territory.row,
      territoryIndex: territory.index,
      kt: territory.kt,
      ks, months: Number(state.months),
      koValue,
      driverMode: mode,
      drivers: kvsDetails,
      driverCount: mode === 'limited' ? kvsDetails.length : 0,
      kbm: { value: kbmValue, cls: kbmClass },
      kvs: {
        value: kvsValue, applied: kvsApplied, base: kvsBase,
        driverIndex: kvsDriverIndex, row: kvsRow, expIndex: kvsExpIndex,
        legalMultiplier: owner === 'legal' ? D.kvs.legalEntityMultiplier : 1
      },
      product,
      min, max,
      minRounded: Math.round(min / 10) * 10,
      maxRounded: Math.round(max / 10) * 10,
      mid: (min + max) / 2
    };
  };

  window.OSAGO_CALC = {
    getVehicleType, getBaseRate, getKbm, kbmNote, getKvsTable, getKvs, getKvsRow,
    validateDriver, getKm, getKs, getTerritory, computeQuote
  };
})();
