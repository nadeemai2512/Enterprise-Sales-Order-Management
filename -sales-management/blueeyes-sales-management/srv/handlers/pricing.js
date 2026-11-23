/**
 * Pricing engine for the BlueEyes Sales Management service.
 *
 * Pure functions: given a customer and a list of order lines (each with its
 * product master data), compute the per-line and order-level monetary totals,
 * the applied discount percentages, the tax, the credit impact and the
 * recommended approval level. All money math goes through srv/utils/calculations
 * so rounding is deterministic.
 *
 * The same module is used by both the live preview action (calculateOrderPreview)
 * and the submit action (submitOrder), guaranteeing that what the user sees
 * before submitting is exactly what is persisted.
 */
'use strict';

const {
    DEFAULT_TAX_RATE,
    APPROVAL,
    APPROVAL_LEVEL,
    VOLUME_DISCOUNT_LADDER,
    TIER_BONUS,
} = require('../utils/constants');
const calc = require('../utils/calculations');

/**
 * Volume-discount percentage for a given quantity, read from the ladder
 * (highest matching threshold wins). Returns 0 when no threshold matches.
 */
function volumeDiscountPct(quantity) {
    const qty = Number(quantity) || 0;
    for (const rung of VOLUME_DISCOUNT_LADDER) {
        if (qty >= rung.minQty) return rung.pct;
    }
    return 0;
}

/** Tier bonus percentage for the customer's segmentation tier. */
function tierBonusPct(customerTier) {
    const tier = String(customerTier || 'STANDARD').toUpperCase();
    return TIER_BONUS[tier] != null ? TIER_BONUS[tier] : TIER_BONUS.STANDARD;
}

/**
 * Compute one priced line.
 *
 * The applied discount is the volume discount plus the tier bonus, but never
 * more than the product's MaxDiscountAllowed (so sales reps cannot exceed the
 * product policy). The cap is applied to the combined percentage.
 *
 * @param {object} line   { productID, quantity, unitPrice }
 * @param {object} product product master row (BasePrice, MaxDiscountAllowed, IsActive, StockAvailable)
 * @param {object} customer customer row (CustomerTier, ...)
 * @returns {{
 *   productID: string, quantity: number, unitPrice: number,
 *   AppliedDiscountPct: number, GrossLineTotal: number,
 *   DiscountAmount: number, LineTotal: number
 * }}
 */
function priceLine(line, product, customer) {
    const quantity = Number(line.quantity) || 0;
    // Use the line's unitPrice if supplied, otherwise fall back to the product
    // base price (covers the case where the UI omits unitPrice).
    const unitPrice = Number(line.unitPrice != null ? line.unitPrice : product && product.BasePrice) || 0;

    const gross = calc.grossLineTotal(quantity, unitPrice);
    const volumePct = volumeDiscountPct(quantity);
    const bonusPct = tierBonusPct(customer && customer.CustomerTier);
    const requestedPct = volumePct + bonusPct;

    const cap = Number(product && product.MaxDiscountAllowed) || 0;
    const appliedPct = Math.min(requestedPct, cap);
    const discount = calc.discountAmount(gross, appliedPct);
    const net = calc.lineTotal(gross, discount);

    return {
        productID: line.productID || (product && product.ID),
        quantity,
        unitPrice: calc.round(unitPrice),
        AppliedDiscountPct: calc.round(appliedPct, 2),
        GrossLineTotal: gross,
        DiscountAmount: discount,
        LineTotal: net,
    };
}

/**
 * Price a whole order: aggregate the line totals into the header amounts and
 * compute tax from the default GST rate.
 *
 * @param {Array} lines  lines produced by priceLine (or raw input lines)
 * @param {object} opts  { productByID, customer, taxRate }
 */
function priceOrder(lines, opts) {
    const productByID = opts && opts.productByID ? opts.productByID : {};
    const customer = opts && opts.customer ? opts.customer : null;
    const taxRate = opts && opts.taxRate != null ? Number(opts.taxRate) : DEFAULT_TAX_RATE;

    const priced = (lines || []).map(function (l) {
        // Accept either raw input lines or already-priced lines.
        if (l.LineTotal != null && l.GrossLineTotal != null && l.AppliedDiscountPct != null) {
            return {
                productID: l.productID || l.Product_ID,
                quantity: Number(l.quantity != null ? l.quantity : l.Quantity) || 0,
                unitPrice: Number(l.unitPrice != null ? l.unitPrice : l.UnitPrice) || 0,
                AppliedDiscountPct: Number(l.AppliedDiscountPct),
                GrossLineTotal: Number(l.GrossLineTotal),
                DiscountAmount: Number(l.DiscountAmount != null ? l.DiscountAmount : 0),
                LineTotal: Number(l.LineTotal),
            };
        }
        return priceLine(l, productByID[l.productID || l.Product_ID], customer);
    });

    const gross = calc.sum(priced.map(function (p) { return p.GrossLineTotal; }));
    const discount = calc.sum(priced.map(function (p) { return p.DiscountAmount; }));
    const net = calc.subMoney(gross, discount);
    const tax = calc.taxAmount(net, taxRate);
    const total = calc.totalAmount(net, tax);

    return {
        lines: priced,
        header: {
            GrossAmount: gross,
            DiscountAmount: discount,
            NetAmount: net,
            TaxRate: calc.round(taxRate, 2),
            TaxAmount: tax,
            TotalAmount: total,
        },
    };
}

/**
 * Determine the recommended approval level for an order from its total amount
 * and the credit-overrun percentage (overrun relative to the credit limit).
 *
 *   AUTO  - within the auto-approval threshold and no credit overrun
 *   L1    - within the L1 threshold and overrun at most the L1 band
 *   L2    - above L1 threshold or overrun beyond the L1 band
 *
 * @returns {{ level: string, reason: string }}
 */
function determineApprovalLevel(totalAmount, creditOverrunPct) {
    const amt = Number(totalAmount) || 0;
    const overrun = Number(creditOverrunPct) || 0;

    if (amt <= APPROVAL.AUTO_MAX_AMOUNT && overrun === 0) {
        return {
            level: APPROVAL_LEVEL.AUTO,
            reason: 'Amount ' + amt + ' is within the auto-approval limit (' +
                APPROVAL.AUTO_MAX_AMOUNT + ') and the customer is within credit.',
        };
    }
    if (amt <= APPROVAL.L1_MAX_AMOUNT && overrun <= APPROVAL.CREDIT_OVERRUN_L1_PCT) {
        return {
            level: APPROVAL_LEVEL.L1,
            reason: 'Amount ' + amt + ' requires Sales Manager approval; credit overrun ' +
                overrun + '% is within the L1 band.',
        };
    }
    return {
        level: APPROVAL_LEVEL.L2,
        reason: 'Amount ' + amt + ' or credit overrun ' + overrun +
            '% exceeds the L1 threshold; Finance Director approval required.',
    };
}

module.exports = {
    volumeDiscountPct,
    tierBonusPct,
    priceLine,
    priceOrder,
    determineApprovalLevel,
};
