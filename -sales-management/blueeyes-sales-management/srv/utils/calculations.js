/**
 * Money-safe calculation helpers.
 *
 * All monetary arithmetic in the application flows through these helpers so
 * that rounding is deterministic and never relies on floating-point math.
 * We use a simple scaled-integer approach: round to `scale` decimals using
 * "half away from zero" (standard commercial rounding).
 */
'use strict';

const { MONEY, PERCENT } = require('./constants');

/**
 * Round a number to `scale` decimals using half-away-from-zero.
 *
 * Uses string-based exponent shifting (`Number(\`${n}e${scale}\`)`) instead of
 * `n * 10**scale` to avoid binary floating-point representation errors such as
 * `1.005 * 100 === 100.49999999999999` (which would round down to 1 instead of
 * up to 1.01). The string form preserves the decimal digits as written.
 * @param {number} value
 * @param {number} [scale=2]
 * @returns {number}
 */
function round(value, scale = MONEY.SCALE) {
    if (value === null || value === undefined || Number.isNaN(value)) return 0;
    const sign = value < 0 ? -1 : 1;
    const abs = Math.abs(value);
    const factor = Math.pow(10, scale);
    const shifted = Number(`${abs}e${scale}`);
    return sign * Math.round(shifted) / factor;
}

/** Sum a list of numbers, applying `round` to the total. */
function sum(values, scale = MONEY.SCALE) {
    return round(values.reduce((acc, v) => acc + (Number(v) || 0), 0), scale);
}

/** Multiply two money values and round to MONEY.SCALE. */
function mulMoney(a, b) {
    return round((Number(a) || 0) * (Number(b) || 0), MONEY.SCALE);
}

/** Apply a percentage to a base value: base * (pct / 100). */
function applyPercent(base, pct, scale = MONEY.SCALE) {
    return round((Number(base) || 0) * ((Number(pct) || 0) / 100), scale);
}

/** Subtract b from a with money rounding. */
function subMoney(a, b) {
    return round((Number(a) || 0) - (Number(b) || 0), MONEY.SCALE);
}

/** Add a and b with money rounding. */
function addMoney(a, b) {
    return round((Number(a) || 0) + (Number(b) || 0), MONEY.SCALE);
}

/**
 * Gross line total = quantity * unit price.
 */
function grossLineTotal(quantity, unitPrice) {
    return mulMoney(quantity, unitPrice);
}

/**
 * Discount amount for one line = gross * (appliedPct / 100).
 */
function discountAmount(gross, appliedPct) {
    return applyPercent(gross, appliedPct);
}

/**
 * Net line total = gross - discount.
 */
function lineTotal(gross, discount) {
    return subMoney(gross, discount);
}

/**
 * Tax amount = net * (taxRate / 100).
 */
function taxAmount(net, taxRate) {
    return applyPercent(net, taxRate);
}

/**
 * Total = net + tax.
 */
function totalAmount(net, tax) {
    return addMoney(net, tax);
}

/**
 * Credit utilization as a percentage (0-100+). Returns 0 when creditLimit
 * is missing or zero to avoid division-by-zero.
 */
function creditUtilization(currentExposure, totalAmount, creditLimit) {
    const limit = Number(creditLimit) || 0;
    if (limit <= 0) return 0;
    const exposure = addMoney(currentExposure, totalAmount);
    return round((exposure / limit) * 100, PERCENT.SCALE);
}

/**
 * Projected exposure = currentExposure + totalAmount.
 */
function newExposure(currentExposure, totalAmount) {
    return addMoney(currentExposure, totalAmount);
}

/**
 * Credit overrun = max(0, newExposure - creditLimit).
 */
function creditOverrun(newExposureValue, creditLimit) {
    const overrun = subMoney(newExposureValue, creditLimit);
    return overrun > 0 ? overrun : 0;
}

/**
 * Credit-overrun percentage relative to creditLimit.
 * Returns 0 when there is no overrun or the limit is non-positive.
 */
function creditOverrunPct(newExposureValue, creditLimit) {
    const limit = Number(creditLimit) || 0;
    if (limit <= 0) return 0;
    const overrun = subMoney(newExposureValue, limit);
    if (overrun <= 0) return 0;
    return round((overrun / limit) * 100, PERCENT.SCALE);
}

/** Remaining credit = max(0, creditLimit - currentExposure). */
function remainingCredit(creditLimit, currentExposure) {
    const rem = subMoney(creditLimit, currentExposure);
    return rem > 0 ? rem : 0;
}

module.exports = {
    round,
    sum,
    mulMoney,
    applyPercent,
    subMoney,
    addMoney,
    grossLineTotal,
    discountAmount,
    lineTotal,
    taxAmount,
    totalAmount,
    creditUtilization,
    newExposure,
    creditOverrun,
    creditOverrunPct,
    remainingCredit,
};
